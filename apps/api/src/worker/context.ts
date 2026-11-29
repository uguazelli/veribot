import { createDatabasePool } from '../database/pool';
import { decryptSecret } from '../database/secret-box';

const pool = createDatabasePool();

export function client(tenantId: string) {
  return pool.connect().then(async c => {
    await c.query('BEGIN');
    await c.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
    return c;
  });
}

export async function integration(tenantId: string, provider: string) {
  const c = await client(tenantId);

  try {
    return (await c.query(
      'SELECT encrypted_secret,config FROM integrations WHERE tenant_id=$1 AND provider=$2',
      [tenantId, provider],
    )).rows[0];
  } finally {
    await c.query('ROLLBACK');
    c.release();
  }
}

export function decrypt(value: string) {
  return decryptSecret(value);
}
