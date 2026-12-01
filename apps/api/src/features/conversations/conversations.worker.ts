import OpenAI from 'openai';
import { createHash } from 'node:crypto';
import type { Job } from 'pg-boss';
import type { PoolClient } from 'pg';
import { type ChatwootConversationScope, getChatwootConversationScope, getChatwootMessage, isAllowedInbox, isPublicIncomingMessage, loadRecentConversationHistory } from './conversation-context';
import { getChatwootReplyIdentity, getExpectedAgentBotId } from './chatwoot-reply-identity';
import { client, decrypt, integration } from '../../worker/context';
import { generateGroundedReply } from './reply-generation';
import { releaseTokenBudget, reserveTokenBudget, settleTokenBudget } from '../assistant/token-budget';
import { handoffMessage, recordActivity } from '../bot-activity/activity-recorder';
import { ChatwootApiClient, ChatwootApiError, ChatwootInvalidResponseError } from '../integrations/chatwoot-api.client';

export interface ConversationJobData {
  tenantId: string;
  payload: Record<string, any>;
  connectionRevision?: number;
  activityId?: string | null;
}

type ConversationJob = Job<ConversationJobData>;
type ActivityLogger = (
  key: string,
  stage: string,
  message: string,
  status?:
    | 'processing'
    | 'generated'
    | 'delivered'
    | 'needs_human'
    | 'skipped'
    | 'failed'
    | 'delivery_unconfirmed',
  reply?: string | null,
) => Promise<void>;

async function readChatwootScope(
  database: PoolClient,
  scope: ChatwootConversationScope,
  connectionRevision: number,
) {
  const policy = (await database.query(
    `SELECT active,active_channel,connection_revision,monthly_token_limit,
      request_token_limit,monthly_audio_seconds
    FROM tenants WHERE id=$1`,
    [scope.tenantId],
  )).rows[0];

  if (
    !policy?.active
    || policy.active_channel !== 'chatwoot'
    || Number(policy.connection_revision) !== connectionRevision
  ) return { reason: 'paused' as const };

  const chatIntegration = (await database.query(
    "SELECT config FROM integrations WHERE tenant_id=$1 AND provider='chatwoot'",
    [scope.tenantId],
  )).rows[0];
  const config = chatIntegration?.config || {};
  const savedInbox = scope.inboxId
    ? await database.query(
      'SELECT enabled FROM inboxes WHERE tenant_id=$1 AND external_id=$2',
      [scope.tenantId, scope.inboxId],
    )
    : { rowCount: 0, rows: [] };

  if (
    String(config.accountId || '') !== scope.accountId
    || (savedInbox.rowCount
      ? !savedInbox.rows[0].enabled
      : !isAllowedInbox(config.inboxIds, scope.inboxId))
  ) return { reason: 'inbox-disabled' as const };

  return { policy, config };
}

async function currentChatwootScope(scope: ChatwootConversationScope, revision: number) {
  const database = await client(scope.tenantId);

  try {
    const result = await readChatwootScope(database, scope, revision);

    await database.query('COMMIT');
    return result;
  } catch (error) {
    await database.query('ROLLBACK');
    throw error;
  } finally {
    database.release();
  }
}

async function logScopeStop(
  log: ActivityLogger,
  reason: 'paused' | 'inbox-disabled',
  phase: string,
) {
  await log(
    `${reason}-${phase}`,
    'validation',
    reason === 'paused'
      ? 'The workspace or Chatwoot assistant channel is paused or changed.'
      : 'This Chatwoot account or inbox is not enabled for the assistant.',
    'skipped',
  );
}

async function botOwnsConversation(
  chatwoot: ChatwootApiClient,
  scope: ChatwootConversationScope,
  base: string,
  apiToken: string,
  botId: string,
  phase: 'before-generation' | 'before-send',
  log: ActivityLogger,
) {
  try {
    const owner = await chatwoot.getConversationOwner(
      base,
      scope.accountId,
      scope.conversationId,
      scope.inboxId,
      apiToken,
    );

    if (owner.type === 'agent_bot' && owner.id === botId) return true;

    const message = owner.type === 'human'
      ? 'A human agent owns the conversation; the assistant will not reply.'
      : owner.type === 'unassigned'
      ? 'The conversation has no assigned bot; the assistant will not reply.'
      : 'Another bot owns the conversation; the assistant will not reply.';

    await log(`ownership-${phase}-${owner.type}`, 'ownership', message, 'skipped');
  } catch (error) {
    const message = error instanceof ChatwootApiError
      ? `Could not verify conversation ownership (Chatwoot HTTP ${error.status}). Check the Chatwoot account and user token.`
      : error instanceof ChatwootInvalidResponseError
      ? 'Chatwoot returned an unsupported ownership response. Check the connection or upgrade Chatwoot.'
      : 'Could not reach Chatwoot to verify conversation ownership. Check the connection.';

    await log(`ownership-${phase}-failed`, 'ownership', message, 'failed');
  }

  return false;
}

function sameChatwootConnection(
  expected: Record<string, any>,
  actual: Record<string, any>,
  secrets: Record<string, any>,
) {
  const expectedId = getExpectedAgentBotId(expected, secrets);

  return Boolean(
    expectedId
      && expectedId === getExpectedAgentBotId(actual, secrets)
      && String(expected.accountId || '') === String(actual.accountId || '')
      && String(expected.baseUrl || '') === String(actual.baseUrl || '')
      && String(expected.callbackMode || '') === String(actual.callbackMode || ''),
  );
}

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
  const { tenantId, activityId } = job.data;
  const log = (
    key: string,
    stage: string,
    message: string,
    status?:
      | 'processing'
      | 'generated'
      | 'delivered'
      | 'needs_human'
      | 'skipped'
      | 'failed'
      | 'delivery_unconfirmed',
    reply?: string | null,
  ) =>
    recordActivity(tenantId, activityId, {
      key: `${job.retryCount || 0}:${key}`,
      stage,
      message,
      status,
      ...(reply !== undefined ? { reply } : {}),
    });

  await log(
    'processing',
    'processing',
    job.retryCount
      ? `Processing retry ${job.retryCount}.`
      : 'The assistant worker started processing.',
    'processing',
  );
  try {
    await processMessageAttempt(job, log);
  } catch (error) {
    await log(
      'failed',
      'processing',
      'The assistant could not complete this request. Check the AI and Chatwoot connections.',
      'failed',
    );
    throw error;
  }
}

async function processMessageAttempt(
  job: ConversationJob,
  log: ActivityLogger,
) {
  const { tenantId, payload } = job.data;
  const incoming = getChatwootMessage(payload);
  const scope = getChatwootConversationScope(tenantId, payload);

  if (!scope || !isPublicIncomingMessage(incoming)) {
    await log(
      'ignored',
      'validation',
      'This event is not a public incoming message with a complete conversation identity.',
      'skipped',
    );
    return;
  }

  const revision = Number(job.data.connectionRevision ?? 0);
  const initial = await currentChatwootScope(scope, revision);

  if (initial.reason) {
    await logScopeStop(log, initial.reason, 'before-ownership');
    return;
  }

  const contact = payload?.meta?.sender || incoming?.sender || payload?.sender || {};
  const contactId = String(contact.id || payload?.conversation?.contact_id || '');

  if (!contactId) {
    await log(
      'missing-contact',
      'validation',
      'The Chatwoot message did not include a contact identity.',
      'skipped',
    );
    return;
  }

  const chat = await integration(tenantId, 'chatwoot');
  let chatSecrets: Record<string, any>;

  try {
    const decoded = chat?.encrypted_secret ? JSON.parse(decrypt(chat.encrypted_secret)) : null;

    chatSecrets = decoded && typeof decoded === 'object' && !Array.isArray(decoded) ? decoded : {};
  } catch {
    chatSecrets = {};
  }

  const chatConfig = initial.config;
  const apiToken = chatSecrets.userApiToken || chatSecrets.apiToken || '';
  const replyIdentity = getChatwootReplyIdentity(chatConfig, chatSecrets);
  const botId = getExpectedAgentBotId(chatConfig, chatSecrets);
  const base = String(chat?.config?.baseUrl || '').replace(/\/$/, '');

  if (
    !apiToken || !replyIdentity.token || !botId || !base
    || !sameChatwootConnection(chatConfig, chat?.config || {}, chatSecrets)
  ) {
    await log(
      'invalid-connection',
      'validation',
      'The Chatwoot connection or bot identity is incomplete or changed. Reconnect Chatwoot.',
      'failed',
    );
    return;
  }

  const chatwoot = new ChatwootApiClient();

  if (
    !await botOwnsConversation(
      chatwoot,
      scope,
      base,
      apiToken,
      botId,
      'before-generation',
      log,
    )
  ) return;

  const openai = await integration(tenantId, 'openai');
  const key = openai?.config?.aiMode === 'platform'
    ? process.env.PLATFORM_OPENAI_API_KEY
    : openai?.encrypted_secret
    ? decrypt(openai.encrypted_secret)
    : process.env.PLATFORM_OPENAI_API_KEY;

  if (!key) {
    await log(
      'not-configured',
      'validation',
      'Configure the AI provider before replying.',
      'failed',
    );
    return;
  }

  const connection = await client(tenantId);
  let history: Awaited<ReturnType<typeof loadRecentConversationHistory>>;
  let reservationId: string;
  let reservedTokens: number;

  try {
    const current = await readChatwootScope(connection, scope, revision);

    if (current.reason) {
      await connection.query('ROLLBACK');
      await logScopeStop(log, current.reason, 'before-generation');
      return;
    }

    if (!sameChatwootConnection(chatConfig, current.config, chatSecrets)) {
      await connection.query('ROLLBACK');
      await log(
        'connection-changed-before-generation',
        'validation',
        'The Chatwoot connection changed before generation.',
        'skipped',
      );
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
      Number(current.policy.request_token_limit),
    );

    if (!reservation) {
      await connection.query('ROLLBACK');
      await log(
        'quota',
        'validation',
        'The workspace monthly AI token limit was reached.',
        'skipped',
      );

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

  const query = String(incoming.content || '');
  let generated: Awaited<ReturnType<typeof generateGroundedReply>>;

  try {
    generated = await generateGroundedReply({
      tenantId,
      apiKey: key,
      query,
      history,
      maxTotalTokens: reservedTokens,
    });
  } catch (error) {
    await releaseReservation(tenantId, reservationId);
    throw error;
  }
  await log(
    'generated',
    'generation',
    generated.status === 'answered'
      ? 'The AI generated a reply.'
      : handoffMessage(generated.reason),
    'generated',
    generated.reply,
  );
  const usageDatabase = await client(tenantId);

  try {
    await settleTokenBudget(usageDatabase, tenantId, reservationId, generated.tokens);
    await usageDatabase.query('COMMIT');
  } catch (error) {
    await usageDatabase.query('ROLLBACK');
    await releaseReservation(tenantId, reservationId);
    throw error;
  } finally {
    usageDatabase.release();
  }

  if (generated.status === 'needs_human' || !generated.reply) {
    await log('handoff', 'handoff', handoffMessage(generated.reason), 'needs_human');
    return;
  }

  const latest = await currentChatwootScope(scope, revision);

  if (latest.reason) {
    await logScopeStop(log, latest.reason, 'before-send');
    return;
  }

  if (!sameChatwootConnection(chatConfig, latest.config, chatSecrets)) {
    await log(
      'connection-changed-before-send',
      'ownership',
      'The Chatwoot connection changed before sending.',
      'skipped',
    );
    return;
  }

  if (
    !await botOwnsConversation(
      chatwoot,
      scope,
      base,
      apiToken,
      botId,
      'before-send',
      log,
    )
  ) return;

  let delivery: Response;

  try {
    delivery = await fetch(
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
  } catch {
    await log(
      'delivery-unconfirmed',
      'delivery',
      'The connection failed while sending. Chatwoot may have received the reply; check the conversation before retrying.',
      'delivery_unconfirmed',
    );
    return;
  }

  if (!delivery.ok) {
    await log(
      'delivery-rejected',
      'delivery',
      `Chatwoot rejected the reply (HTTP ${delivery.status}). Check the bot token and inbox setup.`,
      'failed',
    );
    return;
  }
  await log(
    'delivered',
    'delivery',
    'Accepted by Chatwoot. Delivery to the customer channel is managed by Chatwoot.',
    'delivered',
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
