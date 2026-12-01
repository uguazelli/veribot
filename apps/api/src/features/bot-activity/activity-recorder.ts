import { createHash, randomUUID } from 'node:crypto';
import { createDatabasePool } from '../../database/pool';

let activityPool: ReturnType<typeof createDatabasePool> | undefined;

async function activityClient(tenantId: string) {
  activityPool ??= createDatabasePool({
    max: 2,
    connectionTimeoutMillis: 500,
    statement_timeout: 500,
    idleTimeoutMillis: 10_000,
    allowExitOnIdle: true,
  });
  const database = await activityPool.connect();

  try {
    await database.query('BEGIN');
    await database.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
    return database;
  } catch (error) {
    await database.query('ROLLBACK').catch(() => undefined);
    database.release();
    throw error;
  }
}

type ActivityChannel = 'chatwoot' | 'direct_api' | 'chatwoot_setup';
type ActivityStatus =
  | 'received'
  | 'queued'
  | 'processing'
  | 'generated'
  | 'delivered'
  | 'returned'
  | 'needs_human'
  | 'skipped'
  | 'failed'
  | 'delivery_unconfirmed';

export interface ActivityStart {
  tenantId: string;
  channel: ActivityChannel;
  correlationKey: string;
  requestId?: string;
  accountId?: string;
  conversationId?: string;
  messageId?: string;
  inboxId?: string | null;
}

export function safeIdentifier(value: unknown): string | null {
  const text = String(value ?? '');

  return /^[a-zA-Z0-9_.:-]{1,128}$/.test(text) && maskReply(text) === text ? text : null;
}

export function maskReply(value: string): string {
  return value.slice(0, 6000)
    .replace(
      /\b(vb_live_[a-zA-Z0-9_-]+|sk-[a-zA-Z0-9_-]{12,}|gh[pousr]_[a-zA-Z0-9_]{20,}|xox[baprs]-[a-zA-Z0-9-]+)\b/gi,
      '[redacted]',
    )
    .replace(/\bBearer\s+[a-zA-Z0-9._~-]+/gi, 'Bearer [redacted]')
    .replace(/\b(eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+)\b/g, '[redacted]')
    .replace(
      /\b(api[_ -]?key|access[_ -]?token|secret|password)\s*[:=]\s*[^\s,;]+/gi,
      '$1: [redacted]',
    );
}

// The activity system must never make an assistant request fail or wait indefinitely.
async function bestEffort<T>(work: () => Promise<T>, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const task = work().catch(() => fallback);
  const timeout = new Promise<T>(resolve => {
    timer = setTimeout(() => resolve(fallback), 750);
    timer.unref?.();
  });

  try {
    return await Promise.race([task, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function activityCorrelation(...parts: string[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

export async function startActivity(input: ActivityStart): Promise<string | null> {
  return bestEffort(async () => {
    const database = await activityClient(input.tenantId);

    try {
      const result = await database.query<{ id: string; }>(
        `INSERT INTO bot_activities(tenant_id, channel, correlation_key, request_id, account_id,
          conversation_id, message_id, inbox_id, expires_at)
        SELECT $1, $2, $3, $4, $5, $6, $7, $8,
          now() + make_interval(days => LEAST(30, GREATEST(1, retention_days)))
        FROM tenants WHERE id = $1
        ON CONFLICT (tenant_id, channel, correlation_key) DO UPDATE
          SET correlation_key = bot_activities.correlation_key
        RETURNING id`,
        [
          input.tenantId,
          input.channel,
          input.correlationKey,
          safeIdentifier(input.requestId),
          safeIdentifier(input.accountId),
          safeIdentifier(input.conversationId),
          safeIdentifier(input.messageId),
          safeIdentifier(input.inboxId),
        ],
      );
      const id = result.rows[0]?.id || null;

      if (id) {
        await database.query(
          `INSERT INTO bot_activity_events(tenant_id, activity_id, event_key, stage, message)
          VALUES ($1, $2, 'received', 'received', $3) ON CONFLICT DO NOTHING`,
          [
            input.tenantId,
            id,
            input.channel === 'chatwoot_setup' ? 'Chatwoot setup started.' : 'Request received.',
          ],
        );
      }
      await database.query('COMMIT');
      return id;
    } catch (error) {
      await database.query('ROLLBACK');
      throw error;
    } finally {
      database.release();
    }
  }, null);
}

export async function recordActivity(
  tenantId: string,
  activityId: string | null | undefined,
  event: {
    key: string;
    stage: string;
    message: string;
    status?: ActivityStatus;
    reply?: string | null;
  },
) {
  if (!activityId) return;

  await bestEffort(async () => {
    const database = await activityClient(tenantId);

    try {
      const result = await database.query(
        `INSERT INTO bot_activity_events(tenant_id, activity_id, event_key, stage, message)
        SELECT $1, id, $3, $4, $5 FROM bot_activities WHERE tenant_id=$1 AND id=$2
        ON CONFLICT DO NOTHING RETURNING id`,
        [tenantId, activityId, event.key, event.stage, event.message],
      );

      if (result.rowCount) {
        await database.query(
          `UPDATE bot_activities SET
            status = CASE
              WHEN status='failed' AND $3='queued'
                AND EXISTS (SELECT 1 FROM bot_activity_events e WHERE e.tenant_id=$1 AND e.activity_id=$2 AND e.event_key='queue-failed')
                AND NOT EXISTS (SELECT 1 FROM bot_activity_events e WHERE e.tenant_id=$1 AND e.activity_id=$2 AND e.stage='processing')
                THEN 'queued'
              WHEN status IN ('delivered','returned','needs_human','skipped','failed','delivery_unconfirmed')
              AND $3 IN ('received','queued','processing','generated') THEN status ELSE COALESCE($3, status) END,
            reply = CASE WHEN $4::boolean THEN $5 ELSE reply END,
            updated_at = now()
          WHERE tenant_id=$1 AND id=$2`,
          [
            tenantId,
            activityId,
            event.status || null,
            event.reply !== undefined,
            event.reply ? maskReply(event.reply) : null,
          ],
        );
      }
      await database.query('COMMIT');
    } catch (error) {
      await database.query('ROLLBACK');
      throw error;
    } finally {
      database.release();
    }
  }, undefined);
}

export function newActivityKey() {
  return randomUUID();
}

export function handoffMessage(reason?: string) {
  if (reason === 'knowledge_missing') return 'No indexed knowledge was available for this request.';
  if (reason === 'token_limit') return 'The per-request token limit left no room for a reply.';
  if (reason === 'invalid_model_response') {
    return 'The AI response could not be interpreted; a person should follow up.';
  }
  return 'The AI could not answer confidently; a person should follow up.';
}
