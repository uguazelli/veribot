import { BadRequestException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { extname } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { DbService } from '../../database/db.service';
import { Session } from '../auth/auth';

@Injectable()
export class PortalService {
  constructor(private readonly db: DbService) {}
  async login(email: string, password: string) {
    const client = await this.db.pool.connect();

    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.auth_lookup','on',true)");
      const found = await client.query(
        'SELECT id,tenant_id,role,password_hash,email_verified_at FROM users WHERE email=$1',
        [email.toLowerCase()],
      );

      await client.query('COMMIT');
      const passwordMatches = found.rowCount
        ? await (await import('bcryptjs')).compare(password, found.rows[0].password_hash)
        : false;

      if (!found.rowCount || !found.rows[0].email_verified_at || !passwordMatches) {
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
    const key = Buffer.from(process.env.ENCRYPTION_KEY || '', 'hex');

    if (key.length !== 32) {
      throw new Error('ENCRYPTION_KEY must be 32 bytes encoded as 64 hexadecimal characters');
    }
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);

    return `${iv.toString('hex')}.${cipher.getAuthTag().toString('hex')}.${data.toString('hex')}`;
  }

  decrypt(value: string) {
    const key = Buffer.from(process.env.ENCRYPTION_KEY || '', 'hex');

    if (key.length !== 32) throw new Error('Invalid encryption key');
    const [iv, tag, data] = value.split('.');
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'hex'));

    decipher.setAuthTag(Buffer.from(tag, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'hex')), decipher.final()]).toString();
  }

  async setup(session: Session) {
    const rows = await this.db.pool.query(
      'SELECT id,name,active,monthly_token_limit,request_token_limit,monthly_audio_seconds,summary_idle_minutes,retention_days FROM tenants WHERE id=$1',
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

    return { tenant: rows.rows[0], integrations };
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
      const url = new URL(config.baseUrl);

      if (
        !['https:', 'http:'].includes(url.protocol)
        || (process.env.NODE_ENV === 'production' && url.protocol !== 'https:')
      ) throw new BadRequestException('Chatwoot must use HTTPS in production');
      if (config.baseUrl.includes('@')) throw new BadRequestException('Invalid Chatwoot URL');
    }
    const secretValue = provider === 'chatwoot'
      ? JSON.stringify({
        apiToken: body.apiToken,
        webhookSecret: body.webhookSecret,
        agentBotId: body.agentBotId,
      })
      : body.secret;
    const secret = typeof secretValue === 'string' && secretValue
      ? this.encrypt(secretValue)
      : null;

    await this.db.tenant(session.tenantId!, async c =>
      c.query(
        `INSERT INTO integrations(tenant_id,provider,config,encrypted_secret,status,last_error) VALUES($1,$2,$3,$4,'connected',NULL)
       ON CONFLICT(tenant_id,provider) DO UPDATE SET config=EXCLUDED.config,encrypted_secret=COALESCE(EXCLUDED.encrypted_secret,integrations.encrypted_secret),status='connected',last_error=NULL,updated_at=now()`,
        [session.tenantId, provider, JSON.stringify(config), secret],
      ));
    return this.setup(session);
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

  async createTenant(name: string, email: string, password: string) {
    if (!name?.trim() || !email?.includes('@') || password?.length < 12) {
      throw new BadRequestException(
        'Provide a tenant name, valid email, and password with at least 12 characters',
      );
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
      const user = await client.query(
        "INSERT INTO users(tenant_id,email,password_hash,role,email_verified_at) VALUES($1,$2,$3,'tenant_admin',now()) RETURNING id,email,role",
        [tenant.id, email.toLowerCase(), await (await import('bcryptjs')).hash(password, 12)],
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
    await this.db.pool.query(
      `UPDATE tenants SET active=coalesce($1,active), monthly_token_limit=coalesce($2,monthly_token_limit),request_token_limit=coalesce($3,request_token_limit),monthly_audio_seconds=coalesce($4,monthly_audio_seconds),summary_idle_minutes=coalesce($5,summary_idle_minutes) WHERE id=$6`,
      [
        body.active,
        body.monthlyTokenLimit,
        body.requestTokenLimit,
        body.monthlyAudioSeconds,
        body.summaryIdleMinutes,
        id,
      ],
    );
    return (await this.db.pool.query(
      'SELECT id,name,active,monthly_token_limit,request_token_limit,monthly_audio_seconds,summary_idle_minutes FROM tenants WHERE id=$1',
      [id],
    )).rows[0];
  }

  async integrationSecret(tenantId: string, provider: string) {
    const row = await this.db.tenant(
      tenantId,
      async c =>
        (await c.query('SELECT encrypted_secret,config FROM integrations WHERE provider=$1', [
          provider,
        ])).rows[0],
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
    const match = await this.db.tenant(tenantId, async c => {
      const row = (await c.query(
        "SELECT encrypted_secret FROM integrations WHERE provider='chatwoot' AND encrypted_secret IS NOT NULL",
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
      const eventId = delivery
        || `${tenantId}:${payload?.conversation?.id || payload?.conversation_id}:${
          payload?.message?.id || payload?.id
        }`;
      const result = await c.query(
        'INSERT INTO webhook_events(tenant_id,delivery_id,payload) VALUES($1,$2,$3) ON CONFLICT(delivery_id) DO NOTHING RETURNING id',
        [tenantId, eventId, JSON.stringify(payload)],
      );

      return Boolean(result.rowCount);
    });

    if (match) {
      const { PgBoss } = await import('pg-boss');
      const boss = new PgBoss({ connectionString: process.env.DATABASE_URL });

      await boss.start();
      await boss.send('chatwoot-message', { tenantId, payload }, {
        singletonKey: delivery || `${payload?.conversation?.id}:${payload?.id}`,
      });
      const message = payload?.message || payload;

      if (!message?.private) {
        await boss.send('idle-summary', { tenantId, payload }, {
          startAfter: '15 minutes',
          singletonKey: `idle:${tenantId}:${
            payload?.conversation?.id || payload?.conversation_id
          }:${message?.id || Date.now()}`,
        });
      }
      await boss.stop();
    }
    return { accepted: true, duplicate: !match };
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
    const boss = new PgBoss({ connectionString: process.env.DATABASE_URL });

    await boss.start();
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
