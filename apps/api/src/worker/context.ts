import { createDecipheriv } from 'node:crypto';
import { createDatabasePool } from '../database/pool';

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
    return (await c.query('SELECT encrypted_secret,config FROM integrations WHERE provider=$1', [
      provider,
    ])).rows[0];
  } finally {
    await c.query('ROLLBACK');
    c.release();
  }
}

export function decrypt(value: string) {
  const key = Buffer.from(process.env.ENCRYPTION_KEY || '', 'hex');
  const [iv, tag, data] = value.split('.');
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'hex'));

  d.setAuthTag(Buffer.from(tag, 'hex'));
  return Buffer.concat([d.update(Buffer.from(data, 'hex')), d.final()]).toString();
}
