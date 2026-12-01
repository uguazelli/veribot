import { BadRequestException, ForbiddenException, HttpException, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { extname } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { DbService } from '../../database/db.service';
import { createDatabaseConnectionString } from '../../database/pool';
import { decryptSecret, encryptSecret } from '../../database/secret-box';
import { ChatwootApiClient, ChatwootApiError, ChatwootEndpointUnsupportedError, ChatwootInvalidResponseError, ChatwootNetworkError } from '../integrations/chatwoot-api.client';
import { Session } from '../auth/auth';
import { getChatwootWebhookUrl } from './chatwoot-webhook-url';
import { getChatwootConversationScope, getChatwootMessage, isPublicIncomingMessage } from '../conversations/conversation-context';
import { activityCorrelation, recordActivity, startActivity } from '../bot-activity/activity-recorder';

@Injectable()
export class PortalService {
  constructor(
    private readonly db: DbService,
    private readonly chatwootApi: ChatwootApiClient,
  ) {}

  async login(email: string, password: string) {
    const client = await this.db.pool.connect();

    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.auth_lookup','on',true)");
      const found = await client.query(
        `SELECT u.id,u.tenant_id,u.role,u.password_hash,u.email_verified_at,u.suspended_at,u.session_version,
          t.active AS tenant_active,t.archived_at
         FROM users u LEFT JOIN tenants t ON t.id=u.tenant_id WHERE u.email=$1`,
        [email.toLowerCase()],
      );

      await client.query('COMMIT');
      const passwordMatches = found.rowCount
        ? await (await import('bcryptjs')).compare(password, found.rows[0].password_hash)
        : false;

      if (
        !found.rowCount || !found.rows[0].email_verified_at || found.rows[0].suspended_at
        || !passwordMatches || (found.rows[0].tenant_id && found.rows[0].archived_at)
      ) {
        throw new UnauthorizedException('Invalid email or password');
      }
      const { password_hash: _passwordHash, ...user } = found.rows[0];

      return user;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  encrypt(value: string) {
    return encryptSecret(value);
  }

  decrypt(value: string) {
    return decryptSecret(value);
  }

  async setup(session: Session) {
    const rows = await this.db.pool.query(
      `SELECT id,name,active,active_channel,connection_revision,monthly_token_limit,
        request_token_limit,monthly_audio_seconds,summary_idle_minutes,retention_days
      FROM tenants WHERE id=$1`,
      [session.tenantId],
    );

    if (!rows.rowCount) throw new NotFoundException();
    const integrations = await this.db.tenant(
      session.tenantId!,
      async c =>
        (await c.query(
          'SELECT provider,config,status,last_error,updated_at,(encrypted_secret IS NOT NULL) AS has_secret FROM integrations ORDER BY provider',
        )).rows,
    );

    return {
      tenant: rows.rows[0],
      integrations,
      platformAiAvailable: Boolean(process.env.PLATFORM_OPENAI_API_KEY?.trim()),
      chatwootWebhookUrl: getChatwootWebhookUrl(session.tenantId!),
    };
  }

  async updateTenant(session: Session, body: Record<string, unknown>) {
    const allowed = ['name', 'summary_idle_minutes'];
    const sets: string[] = [];
    const values: unknown[] = [];

    for (const key of allowed) {
      if (body[key] !== undefined) {
        values.push(body[key]);
        sets.push(`${key}=$${values.length}`);
      }
    }
    if (!sets.length) return this.setup(session);
    values.push(session.tenantId);
    await this.db.pool.query(
      `UPDATE tenants SET ${sets.join(',')} WHERE id=$${values.length}`,
      values,
    );
    return this.setup(session);
  }

  async saveIntegration(session: Session, provider: string, body: Record<string, any>) {
    if (!['chatwoot', 'openai', 'hubspot'].includes(provider)) {
      throw new BadRequestException('Unsupported integration');
    }
    const config = { ...(body.config || {}) };

    if (provider === 'chatwoot') {
      return this.saveChatwoot(session, body, config);
    }
    const secretValue = body.secret;
    const secret = typeof secretValue === 'string' && secretValue
      ? this.encrypt(secretValue)
      : null;
    const clearSecret = provider === 'openai' && config.aiMode === 'platform';

    if (provider === 'openai' && config.aiMode === 'custom' && !secret) {
      const saved = await this.db.tenant(session.tenantId!, async c =>
        c.query(
          "SELECT 1 FROM integrations WHERE tenant_id=$1 AND provider='openai' AND encrypted_secret IS NOT NULL",
          [session.tenantId],
        ));

      if (!saved.rowCount) {
        throw new BadRequestException('Enter an OpenAI API key to use custom AI.');
      }
    }

    await this.db.tenant(session.tenantId!, async c =>
      c.query(
        `INSERT INTO integrations(tenant_id,provider,config,encrypted_secret,status,last_error)
        VALUES($1,$2,$3,$4,'connected',NULL)
        ON CONFLICT(tenant_id,provider) DO UPDATE SET
          config=EXCLUDED.config,
          encrypted_secret=CASE WHEN $5 THEN NULL ELSE COALESCE(EXCLUDED.encrypted_secret,integrations.encrypted_secret) END,
          status='connected',last_error=NULL,updated_at=now()`,
        [session.tenantId, provider, JSON.stringify(config), secret, clearSecret],
      ));
    return this.setup(session);
  }

  async discoverChatwoot(session: Session, body: Record<string, any>) {
    const config = body.config || {};
    const current = await this.db.tenant(session.tenantId!, async c =>
      (await c.query(
        "SELECT config,encrypted_secret FROM integrations WHERE tenant_id=$1 AND provider='chatwoot'",
        [session.tenantId],
      )).rows[0]);
    const currentSecret = current?.encrypted_secret
      ? JSON.parse(this.decrypt(current.encrypted_secret))
      : {};
    const baseUrl = this.validateChatwootBaseUrl(config.baseUrl || current?.config?.baseUrl);
    const requestedAccountId = String(
      config.accountId !== undefined ? config.accountId : current?.config?.accountId || '',
    ).trim();
    const userApiToken = String(
      body.userApiToken || body.apiToken || currentSecret.userApiToken || currentSecret.apiToken
        || '',
    ).trim();

    if (!userApiToken) {
      throw new BadRequestException(
        'Enter a Chatwoot user access token from Profile settings. The Agent Bot token cannot discover accounts or inboxes.',
      );
    }

    let accounts: { id: string; name: string; }[] = [];
    let accountDiscoverySupported = true;

    try {
      accounts = await this.chatwootApi.listAccounts(baseUrl, userApiToken);
    } catch (error) {
      if (!(error instanceof ChatwootEndpointUnsupportedError)) {
        throw this.chatwootError(error);
      }
      accountDiscoverySupported = false;
    }

    if (accountDiscoverySupported && !accounts.length) {
      throw new BadRequestException(
        'This Chatwoot user has no available accounts. Ask a Chatwoot administrator to add the user to an account.',
      );
    }

    let accountId = requestedAccountId;

    if (accountDiscoverySupported) {
      const selectedAccount = accounts.find(account => account.id === accountId);

      if (accountId && !selectedAccount) {
        throw new BadRequestException(
          'This Chatwoot user token cannot access the selected account. Choose one of the discovered accounts.',
        );
      }
      if (!accountId && accounts.length === 1) accountId = accounts[0].id;
      if (!accountId && accounts.length > 1) {
        return {
          accounts,
          accountDiscoverySupported,
          needsAccountSelection: true,
          needsManualAccountId: false,
          selectedAccountId: null,
          selectedAccountName: null,
          inboxes: [],
        };
      }
    } else if (!accountId) {
      return {
        accounts: [],
        accountDiscoverySupported,
        needsAccountSelection: false,
        needsManualAccountId: true,
        selectedAccountId: null,
        selectedAccountName: null,
        inboxes: [],
      };
    } else if (!/^\d+$/.test(accountId)) {
      throw new BadRequestException('Enter the numeric Chatwoot account ID.');
    }

    const selectedAccount = accounts.find(account => account.id === accountId);
    let remoteInboxes: Awaited<ReturnType<ChatwootApiClient['listInboxes']>>;

    try {
      remoteInboxes = await this.chatwootApi.listInboxes(baseUrl, accountId, userApiToken);
    } catch (error) {
      throw this.chatwootError(error);
    }

    const previous = await this.db.tenant(
      session.tenantId!,
      async c =>
        (await c.query('SELECT external_id,enabled FROM inboxes WHERE tenant_id=$1', [
          session.tenantId,
        ])).rows,
    );
    const connectionChanged = Boolean(
      current && (
        String(current.config?.accountId || '') !== accountId
        || String(current.config?.baseUrl || '') !== baseUrl
      ),
    );
    const enabledById = new Map(
      (connectionChanged ? [] : previous)
        .map((inbox: any) => [String(inbox.external_id), inbox.enabled]),
    );
    const configuredIds = new Set(
      connectionChanged ? [] : this.selectedChatwootInboxIds(current?.config?.inboxIds),
    );
    const legacyAll = Boolean(
      current && !connectionChanged && !configuredIds.size && !previous.length,
    );
    const inboxesWithBots: Array<{
      id: string;
      name: string;
      channel: string;
      agentBot: { id: string; name: string; } | null;
    }> = [];

    for (let index = 0; index < remoteInboxes.length; index += 5) {
      const batch = remoteInboxes.slice(index, index + 5);
      const mapped = await Promise.all(batch.map(async inbox => {
        let agentBot: { id: string; name: string; } | null;

        try {
          agentBot = await this.chatwootApi.getInboxAgentBot(
            baseUrl,
            accountId,
            inbox.id,
            userApiToken,
          );
        } catch (error) {
          throw this.chatwootError(error);
        }

        return { ...inbox, agentBot };
      }));

      inboxesWithBots.push(...mapped);
    }

    return {
      accounts,
      accountDiscoverySupported,
      needsAccountSelection: false,
      needsManualAccountId: !accountDiscoverySupported && !accountId,
      selectedAccountId: accountId,
      selectedAccountName: selectedAccount?.name || null,
      inboxes: inboxesWithBots.map(inbox => ({
        id: inbox.id,
        name: inbox.name,
        channel: inbox.channel,
        agentBot: inbox.agentBot,
        selected: enabledById.get(String(inbox.id))
          ?? (configuredIds.size ? configuredIds.has(String(inbox.id)) : legacyAll),
      })),
    };
  }

  async setAssistantChannel(session: Session, requested: unknown) {
    if (session.role !== 'tenant_admin' || !session.tenantId) {
      throw new ForbiddenException('A tenant administrator session is required.');
    }

    if (!['chatwoot', 'direct_api', null].includes(requested as any)) {
      throw new BadRequestException('Choose Chatwoot, Direct API, or turn the assistant off.');
    }

    if (requested === 'chatwoot') {
      const ready = await this.db.tenant(session.tenantId!, async c =>
        (await c.query(
          `SELECT EXISTS (
            SELECT 1 FROM integrations
            WHERE tenant_id=$1 AND provider='chatwoot' AND status='connected'
          ) AS connected,
          EXISTS (
            SELECT 1 FROM inboxes WHERE tenant_id=$1 AND enabled=true
          ) AS has_inbox`,
          [session.tenantId],
        )).rows[0]);

      if (!ready.connected || !ready.has_inbox) {
        throw new BadRequestException('Connect Chatwoot and select at least one inbox first.');
      }
    }

    await this.db.tenant(session.tenantId!, async c => {
      await c.query(
        `UPDATE tenants
        SET active_channel=$1, connection_revision=connection_revision+1
        WHERE id=$2`,
        [requested, session.tenantId],
      );
    });

    return this.setup(session);
  }

  private async saveChatwoot(
    session: Session,
    body: Record<string, any>,
    config: Record<string, any>,
  ) {
    const current = await this.db.tenant(session.tenantId!, async c =>
      (await c.query(
        "SELECT config,encrypted_secret FROM integrations WHERE tenant_id=$1 AND provider='chatwoot'",
        [session.tenantId],
      )).rows[0]);
    const savedSecrets = current?.encrypted_secret
      ? JSON.parse(this.decrypt(current.encrypted_secret))
      : {};
    const isAgentBotConnection = current?.config?.callbackMode === 'agent_bot';
    const baseUrl = this.validateChatwootBaseUrl(config.baseUrl || current?.config?.baseUrl);
    const userApiToken = String(
      body.userApiToken || body.apiToken || savedSecrets.userApiToken || savedSecrets.apiToken
        || '',
    ).trim();
    const agentBotAccessToken = String(
      body.agentBotAccessToken || (isAgentBotConnection ? savedSecrets.agentBotAccessToken : '')
        || '',
    ).trim();
    const webhookSecret = String(
      body.webhookSecret || (isAgentBotConnection ? savedSecrets.webhookSecret : '') || '',
    ).trim();

    if (!userApiToken || !agentBotAccessToken || !webhookSecret) {
      throw new BadRequestException(
        'A user access token, the assigned Agent Bot access token, and that bot’s webhook secret are required.',
      );
    }

    const discovery = await this.discoverChatwoot(session, {
      config: { baseUrl, accountId: config.accountId },
      userApiToken,
    });
    const accountId = String(discovery.selectedAccountId || '').trim();

    if (!accountId || discovery.needsAccountSelection || discovery.needsManualAccountId) {
      throw new BadRequestException('Load and select a Chatwoot account before saving.');
    }

    const selectedIds = this.selectedChatwootInboxIds(config.inboxIds);
    const existingLegacyConfig = current?.config || {};
    const connectionChanged = Boolean(
      current && (
        String(current.config?.accountId || '') !== accountId
        || String(current.config?.baseUrl || '') !== baseUrl
      ),
    );
    const effectiveIds = selectedIds.length
      ? selectedIds
      : current
          && !connectionChanged
          && this.selectedChatwootInboxIds(existingLegacyConfig.inboxIds).length === 0
      ? discovery.inboxes.map((inbox: any) => String(inbox.id))
      : [];
    const selectedSet = new Set(effectiveIds);
    const availableInboxes = discovery.inboxes as Array<{
      id: string;
      name: string;
      channel: string;
      agentBot: { id: string; name: string; } | null;
    }>;
    const selectedInboxes = effectiveIds
      .map(id => availableInboxes.find(inbox => inbox.id === id))
      .filter(Boolean) as typeof availableInboxes;

    if (!effectiveIds.length) {
      throw new BadRequestException('Select at least one Chatwoot inbox.');
    }
    if (selectedInboxes.length !== effectiveIds.length) {
      throw new BadRequestException(
        'One or more selected inboxes do not belong to this Chatwoot account.',
      );
    }

    if (selectedInboxes.some(inbox => !inbox.agentBot)) {
      throw new BadRequestException(
        'Assign an Agent Bot to every selected inbox in Chatwoot before saving.',
      );
    }

    const selectedAgentBots = new Map(
      selectedInboxes.map(inbox => [inbox.agentBot!.id, inbox.agentBot!.name]),
    );

    if (selectedAgentBots.size !== 1) {
      throw new BadRequestException(
        'Selected inboxes must use the same Agent Bot. Use one bot token per VeriBot workspace.',
      );
    }

    const [agentBotId, agentBotName] = [...selectedAgentBots.entries()][0];
    const accountName = discovery.selectedAccountName || current?.config?.accountName || null;

    const savedConfig = {
      baseUrl,
      accountId,
      accountName,
      agentBotId,
      agentBotName,
      callbackMode: 'agent_bot',
      inboxIds: effectiveIds,
    };
    const encryptedSecret = this.encrypt(JSON.stringify({
      userApiToken,
      apiToken: userApiToken,
      agentBotAccessToken,
      webhookSecret,
    }));

    await this.db.tenant(session.tenantId!, async c => {
      await c.query(
        `INSERT INTO integrations(tenant_id,provider,config,encrypted_secret,status,last_error)
        VALUES($1,'chatwoot',$2,$3,'connected',NULL)
        ON CONFLICT(tenant_id,provider) DO UPDATE SET
          config=EXCLUDED.config, encrypted_secret=EXCLUDED.encrypted_secret,
          status='connected', last_error=NULL, updated_at=now()`,
        [session.tenantId, JSON.stringify(savedConfig), encryptedSecret],
      );
      await c.query('UPDATE inboxes SET enabled=false WHERE tenant_id=$1', [session.tenantId]);

      for (const inbox of availableInboxes) {
        const externalId = String(inbox.id);

        await c.query(
          `INSERT INTO inboxes(tenant_id,external_id,name,channel,enabled)
          VALUES($1,$2,$3,$4,$5)
          ON CONFLICT(tenant_id,external_id) DO UPDATE SET
            name=EXCLUDED.name,channel=EXCLUDED.channel,enabled=EXCLUDED.enabled`,
          [
            session.tenantId,
            externalId,
            inbox.name,
            inbox.channel,
            selectedSet.has(externalId),
          ],
        );
      }

      await c.query(
        'UPDATE tenants SET connection_revision=connection_revision+1 WHERE id=$1',
        [session.tenantId],
      );
    });

    return this.setup(session);
  }

  private chatwootError(error: unknown) {
    if (error instanceof ChatwootNetworkError) {
      return new BadRequestException(
        'Could not reach Chatwoot. Check the URL, network access, and that the server is running.',
      );
    }
    if (error instanceof ChatwootInvalidResponseError) {
      return new BadRequestException(
        'Chatwoot returned an unexpected response. Check the URL points to the Chatwoot server.',
      );
    }
    if (error instanceof ChatwootApiError) {
      if (error.status === 401) {
        return new BadRequestException(
          'Chatwoot rejected the user access token. Use the token from Chatwoot Profile settings; an Agent Bot token cannot load accounts or inboxes.',
        );
      }
      if (error.status === 403) {
        return new BadRequestException(
          'This Chatwoot user does not have permission to view the selected account or inboxes. Ask an account administrator to grant access.',
        );
      }
      if (error.status === 404) {
        return new BadRequestException(
          'Chatwoot could not find the selected account or inbox. Check the account choice and try again.',
        );
      }
      if (error.status >= 500) {
        return new BadRequestException(
          'Chatwoot is temporarily unavailable. Try again in a few minutes.',
        );
      }
      return new BadRequestException(
        'Chatwoot could not load this account. Check the user token and account access.',
      );
    }

    return new BadRequestException('Could not load Chatwoot setup. Check the connection details.');
  }

  private validateChatwootBaseUrl(value: unknown) {
    let url: URL;

    try {
      url = new URL(String(value || ''));
    } catch {
      throw new BadRequestException('Enter a valid Chatwoot base URL.');
    }

    if (
      !['https:', 'http:'].includes(url.protocol)
      || (process.env.NODE_ENV === 'production' && url.protocol !== 'https:')
      || url.username
      || url.password
      || url.search
      || url.hash
    ) throw new BadRequestException('Chatwoot must use a valid HTTPS URL in production.');

    return url.toString().replace(/\/$/, '');
  }

  private selectedChatwootInboxIds(value: unknown) {
    const values = Array.isArray(value)
      ? value
      : typeof value === 'string'
      ? value.split(',')
      : [];

    return [...new Set(values.map(String).map(id => id.trim()).filter(Boolean))];
  }

  async usage(session: Session) {
    return this.db.tenant(session.tenantId!, async c => {
      const res = await c.query(
        `SELECT coalesce(sum(tokens),0)::bigint AS tokens,coalesce(sum(audio_seconds),0)::bigint AS audio_seconds FROM usage_events WHERE created_at >= date_trunc('month',now())`,
      );

      return res.rows[0];
    });
  }

  async adminTenants() {
    const client = await this.db.pool.connect();

    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.auth_lookup','on',true)");
      const tenants = await client.query(`
        SELECT t.*,
          (SELECT count(*)::int FROM users u WHERE u.tenant_id = t.id) AS users,
          usage.monthly_tokens_used,
          usage.monthly_audio_seconds_used
        FROM tenants t
        LEFT JOIN LATERAL (
          SELECT coalesce(sum(ue.tokens), 0)::text AS monthly_tokens_used,
            coalesce(sum(ue.audio_seconds), 0)::text AS monthly_audio_seconds_used
          FROM usage_events ue
          WHERE ue.tenant_id = t.id
            AND ue.created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
        ) usage ON true
        ORDER BY t.created_at DESC, t.id
      `);

      await client.query('COMMIT');
      return tenants.rows;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  adminSettings() {
    const configuredLimit = (name: string, fallback: number) => {
      const value = Number(process.env[name]);

      return Number.isSafeInteger(value) && value > 0 ? value : fallback;
    };

    return {
      environment: process.env.NODE_ENV || 'development',
      webOrigin: process.env.WEB_ORIGIN || null,
      encryptionKeyConfigured: /^[a-f\d]{64}$/i.test(process.env.ENCRYPTION_KEY || ''),
      ai: {
        platformKeyConfigured: Boolean(process.env.PLATFORM_OPENAI_API_KEY?.trim()),
        chatModel: process.env.OPENAI_CHAT_MODEL || 'gpt-5.4-mini',
        embeddingModel: process.env.OPENAI_EMBEDDING_MODEL || 'text-embedding-3-small',
        transcriptionModel: process.env.OPENAI_TRANSCRIPTION_MODEL || 'gpt-transcribe',
      },
      clientApiLimits: {
        ipPerMinute: configuredLimit('CLIENT_API_IP_LIMIT', 120),
        keyPerMinute: configuredLimit('CLIENT_API_KEY_LIMIT', 60),
        tenantPerMinute: configuredLimit('CLIENT_API_TENANT_LIMIT', 240),
      },
    };
  }

  async createTenant(name: string, email: string, password?: string) {
    if (!name?.trim() || !email?.includes('@') || (password && password.length < 6)) {
      throw new BadRequestException('Provide a tenant name and valid admin email');
    }
    const client = await this.db.pool.connect();

    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.auth_lookup','on',true)");
      const tenant =
        (await client.query('INSERT INTO tenants(name) VALUES($1) RETURNING id,name,active', [
          name.trim(),
        ])).rows[0];

      await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenant.id]);
      const actualPassword = password
        || (await import('node:crypto')).randomBytes(32).toString('base64url');
      const user = await client.query(
        "INSERT INTO users(tenant_id,email,password_hash,role,email_verified_at) VALUES($1,$2,$3,'tenant_admin',$4) RETURNING id,email,role",
        [
          tenant.id,
          email.trim().toLowerCase(),
          await (await import('bcryptjs')).hash(actualPassword, 12),
          password ? new Date() : null,
        ],
      );

      await client.query('COMMIT');
      return { tenant, user: user.rows[0] };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async setTenant(id: string, body: Record<string, any>) {
    if (body.name !== undefined && (typeof body.name !== 'string' || !body.name.trim())) {
      throw new BadRequestException('Provide a workspace name');
    }
    if (body.active !== undefined && typeof body.active !== 'boolean') {
      throw new BadRequestException('Invalid active status');
    }
    for (
      const [key, minimum] of [['monthlyTokenLimit', 0], ['requestTokenLimit', 1], [
        'monthlyAudioSeconds',
        0,
      ], ['summaryIdleMinutes', 1]] as const
    ) {
      if (
        body[key] !== undefined
        && (!Number.isSafeInteger(Number(body[key])) || Number(body[key]) < minimum)
      ) throw new BadRequestException(`Invalid ${key}`);
    }
    const updated = await this.db.pool.query(
      `UPDATE tenants SET active=coalesce($1,active), monthly_token_limit=coalesce($2,monthly_token_limit),request_token_limit=coalesce($3,request_token_limit),monthly_audio_seconds=coalesce($4,monthly_audio_seconds),summary_idle_minutes=coalesce($5,summary_idle_minutes),name=coalesce($7,name) WHERE id=$6 AND archived_at IS NULL RETURNING id`,
      [
        body.active,
        body.monthlyTokenLimit,
        body.requestTokenLimit,
        body.monthlyAudioSeconds,
        body.summaryIdleMinutes,
        id,
        body.name?.trim(),
      ],
    );

    if (!updated.rowCount) throw new NotFoundException('Workspace not found or archived');
    return (await this.db.pool.query(
      'SELECT id,name,active,monthly_token_limit,request_token_limit,monthly_audio_seconds,summary_idle_minutes FROM tenants WHERE id=$1',
      [id],
    )).rows[0];
  }

  async integrationSecret(tenantId: string, provider: string) {
    const row = await this.db.tenant(
      tenantId,
      async c =>
        (await c.query(
          'SELECT encrypted_secret,config FROM integrations WHERE tenant_id=$1 AND provider=$2',
          [tenantId, provider],
        )).rows[0],
    );

    if (!row) throw new NotFoundException(`${provider} is not configured`);
    return {
      secret: row.encrypted_secret
        ? this.decrypt(row.encrypted_secret)
        : process.env.PLATFORM_OPENAI_API_KEY,
      config: row.config,
    };
  }

  async acceptWebhook(
    tenantId: string,
    raw: Buffer,
    signature: string,
    timestamp: string,
    delivery: string | undefined,
    payload: any,
  ) {
    const seconds = Number(timestamp);
    const scope = getChatwootConversationScope(tenantId, payload);
    const incoming = scope && isPublicIncomingMessage(getChatwootMessage(payload))
      && (!payload.event || payload.event === 'message_created');

    if (!seconds || Math.abs(Date.now() / 1000 - seconds) > 300) {
      throw new UnauthorizedException('Stale webhook');
    }
    let activityId: string | null = null;
    const startWebhookActivity = () =>
      incoming && scope
        ? startActivity({
          tenantId,
          channel: 'chatwoot',
          correlationKey: activityCorrelation(
            scope.accountId,
            scope.conversationId,
            scope.messageId,
          ),
          accountId: scope.accountId,
          conversationId: scope.conversationId,
          messageId: scope.messageId,
          inboxId: scope.inboxId,
        })
        : Promise.resolve(null);
    let result: { queued: boolean; duplicate: boolean; inactive?: boolean; };

    try {
      result = await this.db.tenant(tenantId, async c => {
        const row = (await c.query(
          "SELECT encrypted_secret FROM integrations WHERE tenant_id=$1 AND provider='chatwoot' AND encrypted_secret IS NOT NULL",
          [tenantId],
        )).rows[0];

        if (!row) throw new UnauthorizedException('Chatwoot is not configured');
        let secret: string;

        try {
          secret = JSON.parse(this.decrypt(row.encrypted_secret)).webhookSecret;
        } catch {
          throw new UnauthorizedException('Invalid webhook secret');
        }
        const expected = `sha256=${
          createHmac('sha256', secret).update(`${timestamp}.`).update(raw).digest('hex')
        }`;

        if (
          signature.length !== expected.length
          || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))
        ) throw new UnauthorizedException('Invalid webhook signature');
        const tenant = (await c.query(
          `SELECT active,active_channel,connection_revision,summary_idle_minutes
        FROM tenants WHERE id=$1`,
          [tenantId],
        )).rows[0];

        if (!tenant?.active || tenant.active_channel !== 'chatwoot') {
          activityId = await startWebhookActivity();
          return {
            queued: false,
            duplicate: false,
            inactive: true,
          };
        }

        const eventId = incoming && scope
          ? `${tenantId}:message:${
            activityCorrelation(scope.accountId, scope.conversationId, scope.messageId)
          }`
          : `${tenantId}:${
            delivery
            || `${payload?.conversation?.id || payload?.conversation_id}:${
              payload?.message?.id || payload?.id
            }`
          }`;
        const inserted = await c.query(
          'INSERT INTO webhook_events(tenant_id,delivery_id,payload) VALUES($1,$2,$3) ON CONFLICT(delivery_id) DO NOTHING RETURNING id',
          [tenantId, eventId, JSON.stringify(payload)],
        );

        if (!inserted.rowCount) return { queued: false, duplicate: true };

        activityId = await startWebhookActivity();
        const { PgBoss } = await import('pg-boss');
        const boss = new PgBoss({ connectionString: createDatabaseConnectionString() });

        try {
          await boss.start();
          await boss.createQueue('chatwoot-message');
          await boss.createQueue('idle-summary');
          const jobData = {
            tenantId,
            payload,
            connectionRevision: Number(tenant.connection_revision),
            activityId,
          };
          const transactionDb = {
            executeSql: (sql: string, values?: unknown[]) => c.query(sql, values),
          };

          await boss.send('chatwoot-message', jobData, {
            db: transactionDb,
            singletonKey: incoming && scope
              ? `${tenantId}:${
                activityCorrelation(scope.accountId, scope.conversationId, scope.messageId)
              }`
              : `${tenantId}:${delivery || `${payload?.conversation?.id}:${payload?.id}`}`,
          });
          const message = payload?.message || payload;

          if (!message?.private) {
            await boss.send('idle-summary', jobData, {
              db: transactionDb,
              startAfter: `${Number(tenant.summary_idle_minutes) || 15} minutes`,
              singletonKey: `idle:${tenantId}:${
                payload?.conversation?.id || payload?.conversation_id
              }:${message?.id || Date.now()}`,
            });
          }
        } finally {
          await boss.stop();
        }

        return { queued: true, duplicate: false };
      });
    } catch (error) {
      await recordActivity(tenantId, activityId, {
        key: 'queue-failed',
        stage: 'queue',
        status: 'failed',
        message: 'Could not queue the request for processing. A subsequent delivery can retry.',
      });
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException('Could not queue this webhook. Try again.');
    }

    if (result.inactive) {
      await recordActivity(tenantId, activityId, {
        key: 'inactive',
        stage: 'validation',
        status: 'skipped',
        message: 'The workspace or Chatwoot assistant channel is paused.',
      });
    } else if (result.queued) {
      await recordActivity(tenantId, activityId, {
        key: 'queued',
        stage: 'queue',
        status: 'queued',
        message: 'Queued for the assistant worker.',
      });
    }
    return {
      accepted: true,
      duplicate: result.duplicate,
      ...(result.inactive ? { ignored: true, reason: 'assistant_channel_inactive' } : {}),
    };
  }

  async uploadKnowledge(session: Session, file: Express.Multer.File) {
    const ext = extname(file.originalname).toLowerCase();

    if (!['.md', '.txt'].includes(ext)) {
      throw new BadRequestException('Upload a Markdown or text file');
    }
    if (file.size > Number(process.env.MAX_UPLOAD_BYTES || 10485760)) {
      throw new BadRequestException('File exceeds upload limit');
    }
    const sourceId = await this.db.tenant(
      session.tenantId!,
      async c =>
        (await c.query(
          'INSERT INTO knowledge_sources(tenant_id,name,status) VALUES($1,$2,$3) RETURNING id',
          [session.tenantId, file.originalname, 'queued'],
        )).rows[0].id,
    );
    const dir = process.env.UPLOAD_DIR || './uploads';

    await mkdir(dir, { recursive: true });
    const path = `${dir}/${sourceId}${ext}`;

    await writeFile(path, file.buffer);
    const { PgBoss } = await import('pg-boss');
    const boss = new PgBoss({ connectionString: createDatabaseConnectionString() });

    await boss.start();
    await boss.createQueue('index-source');
    await boss.send('index-source', { tenantId: session.tenantId, sourceId, path });
    await boss.stop();
    return { id: sourceId, name: file.originalname, status: 'queued' };
  }

  async sources(session: Session) {
    return this.db.tenant(
      session.tenantId!,
      async c =>
        (await c.query(
          'SELECT id,name,status,error,created_at FROM knowledge_sources ORDER BY created_at DESC',
        )).rows,
    );
  }

  async deleteSource(session: Session, id: string) {
    await this.db.tenant(session.tenantId!, async c => {
      await c.query('DELETE FROM knowledge_sources WHERE id=$1', [id]);
    });
    return { deleted: true };
  }

  async saveInbox(session: Session, body: any) {
    if (!body.externalId || !body.name || !body.channel) throw new BadRequestException();
    return this.db.tenant(
      session.tenantId!,
      async c =>
        (await c.query(
          `INSERT INTO inboxes(tenant_id,external_id,name,channel,enabled) VALUES($1,$2,$3,$4,$5) ON CONFLICT(tenant_id,external_id) DO UPDATE SET name=EXCLUDED.name,channel=EXCLUDED.channel,enabled=EXCLUDED.enabled RETURNING *`,
          [session.tenantId, body.externalId, body.name, body.channel, body.enabled !== false],
        )).rows[0],
    );
  }

  async inboxes(session: Session) {
    return this.db.tenant(
      session.tenantId!,
      async c => (await c.query('SELECT * FROM inboxes ORDER BY name')).rows,
    );
  }
}
