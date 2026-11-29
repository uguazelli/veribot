import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { DbService } from '../../database/db.service';

export const API_KEY_PERMISSIONS = ['usage:read', 'inboxes:read', 'assistant:reply'] as const;
export type ApiKeyPermission = (typeof API_KEY_PERMISSIONS)[number];

export interface ApiKeyMetadata {
  id: string;
  name: string;
  key_prefix: string;
  permissions: ApiKeyPermission[];
  created_at: string;
  expires_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  status: 'active' | 'expired' | 'revoked';
}

@Injectable()
export class ApiKeysService {
  constructor(private readonly db: DbService) {}

  async list(tenantId: string): Promise<ApiKeyMetadata[]> {
    return this.db.tenant(tenantId, async client => {
      const result = await client.query<ApiKeyMetadata>(
        `
        SELECT id, name, key_prefix, permissions, created_at, expires_at, last_used_at, revoked_at,
          CASE
            WHEN revoked_at IS NOT NULL THEN 'revoked'
            WHEN expires_at <= now() THEN 'expired'
            ELSE 'active'
          END AS status
        FROM api_keys
        WHERE tenant_id = $1
        ORDER BY created_at DESC, id
      `,
        [tenantId],
      );

      return result.rows;
    });
  }

  async create(tenantId: string, userId: string, name: string, permissions: string[]) {
    const normalizedName = name?.trim();
    const uniquePermissions = [...new Set(permissions || [])];

    if (!normalizedName || normalizedName.length > 80) {
      throw new BadRequestException({
        code: 'invalid_key_name',
        message: 'Name must be between 1 and 80 characters.',
      });
    }

    if (
      !uniquePermissions.length
      || uniquePermissions.some(permission =>
        !API_KEY_PERMISSIONS.includes(permission as ApiKeyPermission)
      )
    ) {
      throw new BadRequestException({
        code: 'invalid_permissions',
        message: 'Select at least one supported permission.',
      });
    }

    const secret = randomBytes(32).toString('base64url');

    return this.db.tenant(tenantId, async client => {
      const tenant = await client.query<{ active: boolean; }>(
        'SELECT active FROM tenants WHERE id = $1',
        [tenantId],
      );

      if (!tenant.rows[0]?.active) {
        throw new ForbiddenException({
          code: 'tenant_paused',
          message: 'Resume the workspace before creating an API key.',
        });
      }

      const inserted = await client.query<ApiKeyMetadata>(
        `
        INSERT INTO api_keys(tenant_id, created_by, name, key_prefix, key_hash, permissions, expires_at)
        VALUES ($1, $2, $3, '', $4, $5, now() + interval '90 days')
        RETURNING id, name, key_prefix, permissions, created_at, expires_at, last_used_at, revoked_at,
          'active'::text AS status
      `,
        [tenantId, userId, normalizedName, this.digest(secret), uniquePermissions],
      );
      const metadata = inserted.rows[0];
      const keyPrefix = `vb_live_${tenantId.slice(0, 8)}_${metadata.id.slice(0, 8)}`;

      await client.query('UPDATE api_keys SET key_prefix = $1 WHERE id = $2', [
        keyPrefix,
        metadata.id,
      ]);
      await client.query(
        `INSERT INTO api_key_events(tenant_id, api_key_id, actor_user_id, event_type) VALUES ($1, $2, $3, 'created')`,
        [tenantId, metadata.id, userId],
      );

      return {
        key: `vb_live_${tenantId}_${metadata.id}_${secret}`,
        apiKey: { ...metadata, key_prefix: keyPrefix },
      };
    });
  }

  async revoke(tenantId: string, userId: string, keyId: string): Promise<void> {
    await this.db.tenant(tenantId, async client => {
      const revoked = await client.query(
        'UPDATE api_keys SET revoked_at = now() WHERE tenant_id = $1 AND id = $2 AND revoked_at IS NULL RETURNING id',
        [tenantId, keyId],
      );

      if (revoked.rowCount) {
        await client.query(
          `INSERT INTO api_key_events(tenant_id, api_key_id, actor_user_id, event_type) VALUES ($1, $2, $3, 'revoked')`,
          [tenantId, keyId, userId],
        );

        return;
      }

      const existing = await client.query(
        'SELECT revoked_at FROM api_keys WHERE tenant_id = $1 AND id = $2',
        [tenantId, keyId],
      );

      if (!existing.rowCount) {
        throw new NotFoundException({ code: 'api_key_not_found', message: 'API key not found.' });
      }
    });
  }

  async authenticate(tenantId: string, keyId: string, secret: string) {
    return this.db.tenant(tenantId, async client => {
      const result = await client.query<
        {
          id: string;
          tenant_id: string;
          key_hash: Buffer;
          permissions: ApiKeyPermission[];
          active: boolean;
          revoked_at: Date | null;
          expires_at: Date;
        }
      >(
        `
        SELECT api_keys.id, api_keys.tenant_id, api_keys.key_hash, api_keys.permissions, api_keys.revoked_at,
          api_keys.expires_at, tenants.active
        FROM api_keys
        JOIN tenants ON tenants.id = api_keys.tenant_id
        WHERE api_keys.tenant_id = $1 AND api_keys.id = $2
      `,
        [tenantId, keyId],
      );
      const record = result.rows[0];

      if (
        !record || !this.matches(this.digest(secret), record.key_hash) || record.revoked_at
        || record.expires_at <= new Date()
      ) {
        return null;
      }

      return {
        id: record.id,
        tenantId: record.tenant_id,
        permissions: record.permissions,
        active: record.active,
      };
    });
  }

  async markUsed(tenantId: string, keyId: string) {
    await this.db.tenant(tenantId, async client => {
      await client.query(
        'UPDATE api_keys SET last_used_at = now() WHERE tenant_id = $1 AND id = $2 AND revoked_at IS NULL AND expires_at > now()',
        [tenantId, keyId],
      );
    });
  }

  private digest(value: string): Buffer {
    return createHash('sha256').update(value).digest();
  }

  private matches(left: Buffer, right: Buffer): boolean {
    return left.length === right.length && timingSafeEqual(left, right);
  }
}
