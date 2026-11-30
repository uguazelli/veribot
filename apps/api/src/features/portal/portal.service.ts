import { BadRequestException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { extname } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { DbService } from '../../database/db.service';
import { createDatabaseConnectionString } from '../../database/pool';
import { decryptSecret, encryptSecret } from '../../database/secret-box';
import { Session } from '../auth/auth';
import { getChatwootWebhookUrl } from './chatwoot-webhook-url';

@Injectable()
export class PortalService {
  constructor(private readonly db: DbService) {}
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
    const accountId = String(config.accountId || current?.config?.accountId || '').trim();
    const apiToken = String(body.apiToken || currentSecret.apiToken || '').trim();

    if (!accountId || !apiToken) {
      throw new BadRequestException('Add the account ID and API token before loading inboxes.');
    }

    const response = await this.requestChatwootInboxes(baseUrl, accountId, apiToken);
    const previous = await this.db.tenant(
      session.tenantId!,
      async c =>
        (await c.query('SELECT external_id,enabled FROM inboxes WHERE tenant_id=$1', [
          session.tenantId,
        ])).rows,
    );
    const enabledById = new Map(
      previous.map((inbox: any) => [String(inbox.external_id), inbox.enabled]),
    );
    const configuredIds = new Set(this.selectedChatwootInboxIds(current?.config?.inboxIds));
    const legacyAll = Boolean(current && !configuredIds.size && !previous.length);

    return {
      inboxes: response.map((inbox: any) => ({
        id: String(inbox.id),
        name: String(inbox.name || `Inbox ${inbox.id}`),
        channel: this.chatwootChannel(inbox),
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
    const baseUrl = this.validateChatwootBaseUrl(config.baseUrl || current?.config?.baseUrl);
    const accountId = String(config.accountId || current?.config?.accountId || '').trim();
    const agentBotId = String(body.agentBotId || config.agentBotId || savedSecrets.agentBotId || '')
      .trim();
    const apiToken = String(body.apiToken || savedSecrets.apiToken || '').trim();
    const webhookSecret = String(body.webhookSecret || savedSecrets.webhookSecret || '').trim();

    if (!accountId || !agentBotId || !apiToken || !webhookSecret) {
      throw new BadRequestException(
        'Account ID, Agent Bot ID, API token, and signing secret are required.',
      );
    }

    const remoteInboxes = await this.requestChatwootInboxes(baseUrl, accountId, apiToken);
    const selectedIds = this.selectedChatwootInboxIds(config.inboxIds);
    const existingLegacyConfig = current?.config || {};
    const effectiveIds = selectedIds.length
      ? selectedIds
      : current && this.selectedChatwootInboxIds(existingLegacyConfig.inboxIds).length === 0
      ? remoteInboxes.map((inbox: any) => String(inbox.id))
      : [];
    const selectedSet = new Set(effectiveIds);
    const knownIds = new Set(remoteInboxes.map((inbox: any) => String(inbox.id)));

    if (!effectiveIds.length) {
      throw new BadRequestException('Select at least one Chatwoot inbox.');
    }
    if (effectiveIds.some(id => !knownIds.has(id))) {
      throw new BadRequestException(
        'One or more selected inboxes do not belong to this Chatwoot account.',
      );
    }

    const savedConfig = { baseUrl, accountId, agentBotId, inboxIds: effectiveIds };
    const encryptedSecret = this.encrypt(JSON.stringify({ apiToken, webhookSecret, agentBotId }));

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

      for (const inbox of remoteInboxes) {
        const externalId = String(inbox.id);

        await c.query(
          `INSERT INTO inboxes(tenant_id,external_id,name,channel,enabled)
          VALUES($1,$2,$3,$4,$5)
          ON CONFLICT(tenant_id,external_id) DO UPDATE SET
            name=EXCLUDED.name,channel=EXCLUDED.channel,enabled=EXCLUDED.enabled`,
          [
            session.tenantId,
            externalId,
            String(inbox.name || `Inbox ${externalId}`),
            this.chatwootChannel(inbox),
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

  private async requestChatwootInboxes(baseUrl: string, accountId: string, apiToken: string) {
    let response: Response;

    try {
      response = await fetch(
        `${baseUrl}/api/v1/accounts/${encodeURIComponent(accountId)}/inboxes`,
        {
          headers: { api_access_token: apiToken },
          signal: AbortSignal.timeout(10_000),
        },
      );
    } catch {
      throw new BadRequestException('Could not reach Chatwoot. Check the URL and try again.');
    }

    if (!response.ok) {
      throw new BadRequestException('Chatwoot rejected the account ID or API token.');
    }

    const data = await response.json() as { payload?: unknown; } | unknown[];
    const inboxes = Array.isArray(data)
      ? data
      : Array.isArray((data as any)?.payload)
      ? (data as any).payload
      : [];

    return inboxes.filter((inbox: any) => inbox && inbox.id !== undefined);
  }

  private selectedChatwootInboxIds(value: unknown) {
    const values = Array.isArray(value)
      ? value
      : typeof value === 'string'
      ? value.split(',')
      : [];

    return [...new Set(values.map(String).map(id => id.trim()).filter(Boolean))];
  }

  private chatwootChannel(inbox: Record<string, any>) {
    const type = String(inbox.channel_type || inbox.channel || '').toLowerCase();

    if (type.includes('whatsapp')) return 'WhatsApp';
    if (type.includes('telegram')) return 'Telegram';
    if (type.includes('email')) return 'Email';

    return String(inbox.channel_type || 'Chatwoot');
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

    if (!seconds || Math.abs(Date.now() / 1000 - seconds) > 300) {
      throw new UnauthorizedException('Stale webhook');
    }
    const result = await this.db.tenant(tenantId, async c => {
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
        return {
          queued: false,
          duplicate: false,
          inactive: true,
          connectionRevision: Number(tenant?.connection_revision || 0),
          summaryIdleMinutes: Number(tenant?.summary_idle_minutes) || 15,
        };
      }

      const eventId = `${tenantId}:${
        delivery
        || `${payload?.conversation?.id || payload?.conversation_id}:${
          payload?.message?.id || payload?.id
        }`
      }`;
      const result = await c.query(
        'INSERT INTO webhook_events(tenant_id,delivery_id,payload) VALUES($1,$2,$3) ON CONFLICT(delivery_id) DO NOTHING RETURNING id',
        [tenantId, eventId, JSON.stringify(payload)],
      );

      return {
        queued: Boolean(result.rowCount),
        duplicate: !result.rowCount,
        connectionRevision: Number(tenant.connection_revision),
        summaryIdleMinutes: Number(tenant.summary_idle_minutes) || 15,
      };
    });

    if (result.queued) {
      const { PgBoss } = await import('pg-boss');
      const boss = new PgBoss({ connectionString: createDatabaseConnectionString() });

      await boss.start();
      await boss.createQueue('chatwoot-message');
      await boss.createQueue('idle-summary');
      const jobData = {
        tenantId,
        payload,
        connectionRevision: result.connectionRevision,
      };

      await boss.send('chatwoot-message', jobData, {
        singletonKey: `${tenantId}:${delivery || `${payload?.conversation?.id}:${payload?.id}`}`,
      });
      const message = payload?.message || payload;

      if (!message?.private) {
        await boss.send('idle-summary', jobData, {
          startAfter: `${result.summaryIdleMinutes} minutes`,
          singletonKey: `idle:${tenantId}:${
            payload?.conversation?.id || payload?.conversation_id
          }:${message?.id || Date.now()}`,
        });
      }
      await boss.stop();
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
