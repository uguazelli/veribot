import OpenAI from 'openai';
import { createHash } from 'node:crypto';
import type { Job } from 'pg-boss';
import { getChatwootConversationScope, getChatwootMessage, isAllowedInbox, isPublicIncomingMessage, loadRecentConversationHistory } from './conversation-context';
import { getChatwootReplyIdentity } from './chatwoot-reply-identity';
import { client, decrypt, integration } from '../../worker/context';
import { generateGroundedReply } from './reply-generation';
import { releaseTokenBudget, reserveTokenBudget, settleTokenBudget } from '../assistant/token-budget';

export interface ConversationJobData {
  tenantId: string;
  payload: Record<string, any>;
  connectionRevision?: number;
}

type ConversationJob = Job<ConversationJobData>;

async function releaseReservation(tenantId: string, reservationId: string) {
  const database = await client(tenantId);

  try {
    await releaseTokenBudget(database, tenantId, reservationId);
    await database.query('COMMIT');
  } catch (error) {
    await database.query('ROLLBACK');
    throw error;
  } finally {
    database.release();
  }
}

export async function processMessage(job: ConversationJob) {
  const { tenantId, payload } = job.data;
  const incoming = getChatwootMessage(payload);
  const scope = getChatwootConversationScope(tenantId, payload);

  if (!scope || !isPublicIncomingMessage(incoming)) return;

  const connection = await client(tenantId);
  let policy: Record<string, any>;
  let chatConfig: Record<string, any>;
  let contactId: string;
  let history: Awaited<ReturnType<typeof loadRecentConversationHistory>>;
  let reservationId: string;
  let reservedTokens: number;

  try {
    policy = (await connection.query(
      `SELECT active,active_channel,connection_revision,monthly_token_limit,
        request_token_limit,monthly_audio_seconds
      FROM tenants WHERE id=$1`,
      [tenantId],
    )).rows[0];

    if (
      !policy?.active
      || policy.active_channel !== 'chatwoot'
      || Number(policy.connection_revision) !== Number(job.data.connectionRevision ?? 0)
    ) {
      await connection.query('ROLLBACK');

      return;
    }

    const chatIntegration = (await connection.query(
      "SELECT config FROM integrations WHERE tenant_id=$1 AND provider='chatwoot'",
      [tenantId],
    )).rows[0];

    chatConfig = chatIntegration?.config || {};

    const savedInbox = scope.inboxId
      ? await connection.query(
        'SELECT enabled FROM inboxes WHERE tenant_id=$1 AND external_id=$2',
        [tenantId, scope.inboxId],
      )
      : { rowCount: 0, rows: [] };

    if (
      String(chatConfig.accountId || '') !== scope.accountId
      || (savedInbox.rowCount
        ? !savedInbox.rows[0].enabled
        : !isAllowedInbox(chatConfig.inboxIds, scope.inboxId))
    ) {
      await connection.query('ROLLBACK');

      return;
    }

    const contact = payload?.meta?.sender || incoming?.sender || payload?.sender || {};

    contactId = String(contact.id || payload?.conversation?.contact_id || '');

    if (!contactId) {
      await connection.query('ROLLBACK');

      return;
    }

    await connection.query(
      `INSERT INTO contacts(tenant_id,chatwoot_account_id,chatwoot_contact_id,email,phone)
      VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(tenant_id,chatwoot_account_id,chatwoot_contact_id)
      DO UPDATE SET
        email=coalesce(contacts.email,EXCLUDED.email),
        phone=coalesce(contacts.phone,EXCLUDED.phone),
        updated_at=now()`,
      [
        tenantId,
        scope.accountId,
        contactId,
        contact.email || null,
        contact.phone_number || null,
      ],
    );

    history = await loadRecentConversationHistory(connection, scope);

    const reservation = await reserveTokenBudget(
      connection,
      tenantId,
      Number(policy.request_token_limit),
    );

    if (!reservation) {
      await connection.query('ROLLBACK');

      return;
    }

    reservationId = reservation.id;
    reservedTokens = reservation.reservedTokens;

    await connection.query('COMMIT');
  } catch (error) {
    await connection.query('ROLLBACK');
    throw error;
  } finally {
    connection.release();
  }

  const [chat, openai] = await Promise.all([
    integration(tenantId, 'chatwoot'),
    integration(tenantId, 'openai'),
  ]);
  const key = openai?.config?.aiMode === 'platform'
    ? process.env.PLATFORM_OPENAI_API_KEY
    : openai?.encrypted_secret
    ? decrypt(openai.encrypted_secret)
    : process.env.PLATFORM_OPENAI_API_KEY;

  if (!key || !chat?.encrypted_secret) {
    await releaseReservation(tenantId, reservationId);
    throw new Error('Chatwoot or OpenAI is not configured');
  }

  const chatSecrets = JSON.parse(decrypt(chat.encrypted_secret));
  const apiToken = chatSecrets.apiToken || '';
  const replyIdentity = getChatwootReplyIdentity(chatConfig, chatSecrets);
  const base = String(chat.config?.baseUrl || '').replace(/\/$/, '');
  const configuredAccountId = String(chat.config?.accountId || '');

  if (!apiToken || !replyIdentity.token || !base || configuredAccountId !== scope.accountId) {
    await releaseReservation(tenantId, reservationId);
    return;
  }

  const query = String(incoming.content || '');
  let generated: Awaited<ReturnType<typeof generateGroundedReply>>;

  try {
    generated = await generateGroundedReply({
      tenantId,
      apiKey: key,
      query,
      history,
      maxOutputTokens: Math.min(700, reservedTokens),
    });
  } catch (error) {
    await releaseReservation(tenantId, reservationId);
    throw error;
  }
  const usageDatabase = await client(tenantId);

  try {
    const current = (await usageDatabase.query(
      'SELECT active,active_channel,connection_revision FROM tenants WHERE id=$1',
      [tenantId],
    )).rows[0];

    if (
      !current?.active
      || current.active_channel !== 'chatwoot'
      || Number(current.connection_revision) !== Number(job.data.connectionRevision ?? 0)
    ) {
      await releaseTokenBudget(usageDatabase, tenantId, reservationId);
      await usageDatabase.query('COMMIT');

      return;
    }

    await settleTokenBudget(usageDatabase, tenantId, reservationId, generated.tokens);
    await usageDatabase.query('COMMIT');
  } catch (error) {
    await usageDatabase.query('ROLLBACK');
    await releaseReservation(tenantId, reservationId);
    throw error;
  } finally {
    usageDatabase.release();
  }

  if (generated.status === 'needs_human' || !generated.reply) return;

  const ownership = await fetch(
    `${base}/api/v1/accounts/${scope.accountId}/conversations/${scope.conversationId}`,
    { headers: { api_access_token: apiToken } },
  );

  if (!ownership.ok) return;

  const state = await ownership.json();

  if (state?.meta?.assignee?.type === 'User') return;

  const stillOwned = await (async () => {
    const latestPolicy = await client(tenantId);

    try {
      const current = (await latestPolicy.query(
        'SELECT active,active_channel,connection_revision FROM tenants WHERE id=$1',
        [tenantId],
      )).rows[0];

      await latestPolicy.query('COMMIT');

      return Boolean(
        current?.active
          && current.active_channel === 'chatwoot'
          && Number(current.connection_revision) === Number(job.data.connectionRevision ?? 0),
      );
    } catch (error) {
      await latestPolicy.query('ROLLBACK');
      throw error;
    } finally {
      latestPolicy.release();
    }
  })();

  if (!stillOwned) return;

  await fetch(
    `${base}/api/v1/accounts/${scope.accountId}/conversations/${scope.conversationId}/messages`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', api_access_token: replyIdentity.token },
      body: JSON.stringify({
        content: generated.reply,
        message_type: 'outgoing',
        private: false,
        ...replyIdentity.senderFields,
        echo_id: createHash('sha256')
          .update(`${tenantId}:${scope.conversationId}:${scope.messageId}`)
          .digest('hex'),
      }),
    },
  );
}

export async function summarizeConversation(job: ConversationJob) {
  const { tenantId, payload } = job.data;
  const scope = getChatwootConversationScope(tenantId, payload);
  const lastMessage = getChatwootMessage(payload);

  if (!scope || String(lastMessage.private).toLowerCase() === 'true') return;

  const connection = await client(tenantId);
  let active: boolean;
  let connectionRevision: number;
  let requestTokenLimit: number;

  try {
    const tenant = (await connection.query(
      `SELECT active,active_channel,connection_revision,request_token_limit
      FROM tenants WHERE id=$1`,
      [tenantId],
    )).rows[0];

    active = Boolean(
      tenant?.active
        && tenant.active_channel === 'chatwoot'
        && Number(tenant.connection_revision) === Number(job.data.connectionRevision ?? 0),
    );
    connectionRevision = Number(tenant?.connection_revision || 0);
    requestTokenLimit = Number(tenant?.request_token_limit || 12000);
    await connection.query('COMMIT');
  } catch (error) {
    await connection.query('ROLLBACK');
    throw error;
  } finally {
    connection.release();
  }

  if (!active) return;

  const chat = await integration(tenantId, 'chatwoot');
  const config = chat?.config || {};
  const secrets = chat?.encrypted_secret ? JSON.parse(decrypt(chat.encrypted_secret)) : {};

  if (
    !config.baseUrl
    || String(config.accountId || '') !== scope.accountId
    || !secrets.apiToken
  ) return;

  const base = String(config.baseUrl).replace(/\/$/, '');
  const response = await fetch(
    `${base}/api/v1/accounts/${scope.accountId}/conversations/${scope.conversationId}/messages`,
    { headers: { api_access_token: secrets.apiToken } },
  );

  if (!response.ok) return;

  const body = await response.json();
  const messages = Array.isArray(body)
    ? body
    : Array.isArray(body?.payload)
    ? body.payload
    : [];
  const publicMessages = messages.filter(
    (message: Record<string, any>) => String(message.private).toLowerCase() !== 'true',
  );
  const latest = publicMessages.at(-1);

  if (!latest || String(latest.id) !== scope.messageId) return;

  const recent = publicMessages.slice(-24).map((message: Record<string, any>) => {
    const speaker = message.message_type === 0 || message.message_type === 'incoming'
      ? 'Customer'
      : 'Team';

    return `${speaker}: ${message.content}`;
  }).join('\n');
  const openai = await integration(tenantId, 'openai');
  const key = openai?.config?.aiMode === 'platform'
    ? process.env.PLATFORM_OPENAI_API_KEY
    : openai?.encrypted_secret
    ? decrypt(openai.encrypted_secret)
    : process.env.PLATFORM_OPENAI_API_KEY;

  if (!key) return;

  const ai = new OpenAI({ apiKey: key });
  const budgetDatabase = await client(tenantId);
  let summaryReservation: Awaited<ReturnType<typeof reserveTokenBudget>>;

  try {
    summaryReservation = await reserveTokenBudget(
      budgetDatabase,
      tenantId,
      Math.min(220, requestTokenLimit),
    );
    await budgetDatabase.query(summaryReservation ? 'COMMIT' : 'ROLLBACK');
  } catch (error) {
    await budgetDatabase.query('ROLLBACK');
    throw error;
  } finally {
    budgetDatabase.release();
  }

  if (!summaryReservation) return;

  let generated: Awaited<ReturnType<typeof ai.responses.create>>;

  try {
    generated = await ai.responses.create({
      model: process.env.OPENAI_CHAT_MODEL || 'gpt-5.4-mini',
      input:
        `Write a concise internal summary with customer request, outcome, unresolved questions, and next action. Do not invent details.\n\n${recent}`,
      max_output_tokens: Math.min(220, summaryReservation.reservedTokens),
    });
  } catch (error) {
    await releaseReservation(tenantId, summaryReservation.id);
    throw error;
  }
  const summary = generated.output_text;

  if (!summary) {
    await releaseReservation(tenantId, summaryReservation.id);
    return;
  }

  const guard = await client(tenantId);
  let inserted: boolean;

  try {
    const current = (await guard.query(
      'SELECT active,active_channel,connection_revision FROM tenants WHERE id=$1',
      [tenantId],
    )).rows[0];

    if (
      !current?.active
      || current.active_channel !== 'chatwoot'
      || Number(current.connection_revision) !== connectionRevision
      || Number(current.connection_revision) !== Number(job.data.connectionRevision ?? 0)
    ) {
      await releaseTokenBudget(guard, tenantId, summaryReservation.id);
      await guard.query('COMMIT');

      return;
    }

    await settleTokenBudget(
      guard,
      tenantId,
      summaryReservation.id,
      Number(generated.usage?.total_tokens || 0),
      'summary',
    );
    const result = await guard.query(
      `INSERT INTO crm_actions(tenant_id,action_key,kind,status)
      VALUES($1,$2,'summary','complete')
      ON CONFLICT(tenant_id,action_key) DO NOTHING
      RETURNING id`,
      [tenantId, `summary:${scope.conversationId}:${latest.id}`],
    );

    inserted = Boolean(result.rowCount);
    await guard.query('COMMIT');
  } catch (error) {
    await guard.query('ROLLBACK');
    throw error;
  } finally {
    guard.release();
  }

  if (!inserted) return;

  await fetch(
    `${base}/api/v1/accounts/${scope.accountId}/conversations/${scope.conversationId}/messages`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', api_access_token: secrets.apiToken },
      body: JSON.stringify({
        content: `Conversation summary\n${summary}`,
        message_type: 'outgoing',
        private: true,
      }),
    },
  );

  const hubspot = await integration(tenantId, 'hubspot');

  if (!hubspot?.encrypted_secret) return;

  const token = decrypt(hubspot.encrypted_secret);
  const email = payload?.meta?.sender?.email || publicMessages.at(-1)?.sender?.email;

  if (!email) return;

  const found = await fetch('https://api.hubapi.com/crm/v3/objects/contacts/search', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filterGroups: [{ filters: [{ propertyName: 'email', operator: 'EQ', value: email }] }],
      properties: ['email'],
      limit: 1,
    }),
  });

  if (!found.ok) return;

  const contact = (await found.json()).results?.[0];

  if (!contact) return;

  await fetch('https://api.hubapi.com/crm/v3/objects/notes', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      properties: {
        hs_timestamp: new Date().toISOString(),
        hs_note_body: `Chatwoot conversation ${scope.conversationId}\n${summary}`,
      },
      associations: [{
        to: { id: contact.id },
        types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 202 }],
      }],
    }),
  });
}
