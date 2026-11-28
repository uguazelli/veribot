import { Pool, PoolConfig } from 'pg';

export function createDatabasePool() {
  const config: PoolConfig = process.env.DB_HOST
    ? {
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT || 5432),
      database: process.env.DB_NAME || 'veribot',
      user: process.env.DB_USER || 'veribot',
      password: process.env.DB_PASSWORD,
    }
    : { connectionString: process.env.DATABASE_URL };

  return new Pool(config);
}
