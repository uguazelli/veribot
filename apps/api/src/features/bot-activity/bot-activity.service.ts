import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../../database/db.service';

interface ActivityFilters {
  from?: string;
  to?: string;
  channel?: string;
  status?: string;
  search?: string;
  page?: string;
}

const channels = ['chatwoot', 'direct_api', 'chatwoot_setup'];
const statuses = [
  'received',
  'queued',
  'processing',
  'generated',
  'delivered',
  'returned',
  'needs_human',
  'skipped',
  'failed',
  'delivery_unconfirmed',
];

@Injectable()
export class BotActivityService {
  constructor(private readonly db: DbService) {}

  async list(tenantId: string, filters: ActivityFilters) {
    const to = filters.to ? new Date(filters.to) : new Date();
    const from = filters.from
      ? new Date(filters.from)
      : new Date(to.getTime() - 24 * 60 * 60 * 1000);
    const page = Number(filters.page || 1);
    const channel = filters.channel || '';
    const status = filters.status || '';
    const search = (filters.search || '').trim();

    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
      throw new BadRequestException('Choose a valid activity date range.');
    }
    if (!Number.isSafeInteger(page) || page < 1 || page > 10000) {
      throw new BadRequestException('Choose a valid page.');
    }
    if (
      (channel && !channels.includes(channel)) || (status && !statuses.includes(status))
      || search.length > 128
    ) {
      throw new BadRequestException('Choose valid activity filters.');
    }

    return this.db.tenant(tenantId, async database => {
      const result = await database.query(
        `SELECT id, channel, request_id AS "requestId", conversation_id AS "conversationId",
          message_id AS "messageId", inbox_id AS "inboxId", status,
          created_at AS "createdAt", updated_at AS "updatedAt"
        FROM bot_activities
        WHERE tenant_id=$1 AND expires_at > now()
          AND created_at + make_interval(days => LEAST(30, GREATEST(1, (SELECT retention_days FROM tenants WHERE id=$1)))) > now()
          AND created_at >= $2 AND created_at <= $3
          AND ($4 = '' OR channel = $4) AND ($5 = '' OR status = $5)
          AND ($6 = '' OR position(lower($6) in lower(coalesce(conversation_id, ''))) > 0
            OR position(lower($6) in lower(coalesce(request_id, ''))) > 0)
        ORDER BY created_at DESC, id DESC LIMIT 51 OFFSET $7`,
        [tenantId, from.toISOString(), to.toISOString(), channel, status, search, (page - 1) * 50],
      );

      return { items: result.rows.slice(0, 50), page, hasMore: result.rows.length > 50 };
    });
  }

  async detail(tenantId: string, activityId: string, platformActorId?: string) {
    return this.db.tenant(tenantId, async database => {
      const result = await database.query(
        `SELECT id, channel, request_id AS "requestId", account_id AS "accountId",
          conversation_id AS "conversationId", message_id AS "messageId", inbox_id AS "inboxId",
          status, reply, created_at AS "createdAt", updated_at AS "updatedAt",
          LEAST(expires_at, created_at + make_interval(days => LEAST(30, GREATEST(1,
            (SELECT retention_days FROM tenants WHERE id=$1))))) AS "expiresAt"
        FROM bot_activities WHERE tenant_id=$1 AND id=$2 AND expires_at > now()
          AND created_at + make_interval(days => LEAST(30, GREATEST(1, (SELECT retention_days FROM tenants WHERE id=$1)))) > now()`,
        [tenantId, activityId],
      );

      if (!result.rows[0]) throw new NotFoundException('Activity not found or expired.');

      if (platformActorId) {
        await database.query("SELECT set_config('app.auth_lookup','on',true)");
        await database.query(
          'INSERT INTO bot_activity_access_events(tenant_id, activity_id, actor_id) VALUES ($1, $2, $3)',
          [tenantId, activityId, platformActorId],
        );
      }
      const events = await database.query(
        `SELECT id, stage, message, created_at AS "createdAt" FROM bot_activity_events
        WHERE tenant_id=$1 AND activity_id=$2 ORDER BY id`,
        [tenantId, activityId],
      );

      return { ...result.rows[0], events: events.rows };
    });
  }
}
