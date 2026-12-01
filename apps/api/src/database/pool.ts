import { Pool, PoolConfig } from 'pg';

export function createDatabaseConnectionString() {
  const connectionString = process.env.DATABASE_URL;

  if (!process.env.DB_HOST) {
    if (!connectionString) throw new Error('DATABASE_URL or DB_HOST must be configured');

    return connectionString;
  }

  const url = new URL(connectionString || 'postgresql://localhost/veribot');

  url.hostname = process.env.DB_HOST;
  url.port = process.env.DB_PORT || '5432';
  url.username = process.env.DB_USER || 'veribot';
  url.password = process.env.DB_PASSWORD || '';
  url.pathname = `/${process.env.DB_NAME || 'veribot'}`;

  return url.toString();
}

export function createDatabasePool(overrides: Partial<PoolConfig> = {}) {
  const config: PoolConfig = process.env.DB_HOST
    ? {
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT || 5432),
      database: process.env.DB_NAME || 'veribot',
      user: process.env.DB_USER || 'veribot',
      password: process.env.DB_PASSWORD,
    }
    : { connectionString: process.env.DATABASE_URL };

  return new Pool({ ...config, ...overrides });
}
