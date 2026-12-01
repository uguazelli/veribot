import { Injectable } from '@nestjs/common';
import { DbService } from '../../database/db.service';

export interface ClientApiContext {
  tenantId: string;
  keyId: string;
  requestId?: string;
}

@Injectable()
export class ClientApiService {
  constructor(private readonly db: DbService) {}

  async usage(context: ClientApiContext) {
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));

    return this.db.tenant(context.tenantId, async client => {
      const result = await client.query<{ tokens: string; audio_seconds: string; }>(
        `
        SELECT coalesce(sum(tokens), 0)::text AS tokens,
          coalesce(sum(audio_seconds), 0)::text AS audio_seconds
        FROM usage_events
        WHERE tenant_id = $1 AND created_at >= $2 AND created_at < $3
      `,
        [context.tenantId, monthStart, monthEnd],
      );

      return {
        monthStart: monthStart.toISOString(),
        monthEnd: monthEnd.toISOString(),
        tokens: result.rows[0].tokens,
        audioSeconds: result.rows[0].audio_seconds,
      };
    });
  }

  async inboxes(context: ClientApiContext) {
    return this.db.tenant(context.tenantId, async client => {
      const result = await client.query<
        { id: string; name: string; channel: string; enabled: boolean; }
      >(
        `
        SELECT id, name, channel, enabled
        FROM inboxes
        WHERE tenant_id = $1
        ORDER BY name, id
      `,
        [context.tenantId],
      );

      return result.rows;
    });
  }
}
