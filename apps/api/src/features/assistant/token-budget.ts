import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';

export interface TokenReservation {
  id: string;
  reservedTokens: number;
}

export async function reserveTokenBudget(
  database: Pick<PoolClient, 'query'>,
  tenantId: string,
  requestLimit: number,
): Promise<TokenReservation | null> {
  const tenant = await database.query<{
    monthly_token_limit: string;
    request_token_limit: number;
  }>(
    `SELECT monthly_token_limit, request_token_limit
    FROM tenants
    WHERE id = $1
    FOR UPDATE`,
    [tenantId],
  );

  if (!tenant.rowCount) return null;

  const monthStart = `date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`;
  const usage = await database.query<{ used_tokens: string; reserved_tokens: string; }>(
    `SELECT
      (SELECT coalesce(sum(tokens), 0)::bigint
        FROM usage_events
        WHERE tenant_id = $1 AND created_at >= ${monthStart}) AS used_tokens,
      (SELECT coalesce(sum(reserved_tokens), 0)::bigint
        FROM token_reservations
        WHERE tenant_id = $1 AND status = 'reserved' AND expires_at > now()
          AND created_at >= ${monthStart}) AS reserved_tokens`,
    [tenantId],
  );
  const monthlyLimit = Number(tenant.rows[0].monthly_token_limit);
  const remaining = monthlyLimit
    - Number(usage.rows[0].used_tokens)
    - Number(usage.rows[0].reserved_tokens);

  if (remaining <= 0) return null;

  const reservedTokens = Math.min(
    Math.max(1, Number(requestLimit) || Number(tenant.rows[0].request_token_limit)),
    remaining,
  );
  const id = randomUUID();

  await database.query(
    `INSERT INTO token_reservations(tenant_id, id, reserved_tokens)
    VALUES ($1, $2, $3)`,
    [tenantId, id, reservedTokens],
  );

  return { id, reservedTokens };
}

export async function settleTokenBudget(
  database: Pick<PoolClient, 'query'>,
  tenantId: string,
  reservationId: string,
  tokens: number,
  kind = 'reply',
) {
  const reservation = await database.query(
    `UPDATE token_reservations
    SET status = 'settled', settled_at = now()
    WHERE tenant_id = $1 AND id = $2 AND status = 'reserved'
    RETURNING id`,
    [tenantId, reservationId],
  );

  if (!reservation.rowCount) return false;

  await database.query(
    `INSERT INTO usage_events(tenant_id, kind, tokens)
    VALUES ($1, $2, $3)`,
    [tenantId, kind, Math.max(0, Math.ceil(tokens))],
  );

  return true;
}

export async function releaseTokenBudget(
  database: Pick<PoolClient, 'query'>,
  tenantId: string,
  reservationId: string,
) {
  await database.query(
    `UPDATE token_reservations
    SET status = 'released', settled_at = now()
    WHERE tenant_id = $1 AND id = $2 AND status = 'reserved'`,
    [tenantId, reservationId],
  );
}
