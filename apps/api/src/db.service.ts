import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

@Injectable()
export class DbService implements OnModuleInit, OnModuleDestroy {
  readonly pool = new Pool({ connectionString: process.env.DATABASE_URL });
  async onModuleInit() {
    await this.pool.query(
      await readFile(join(process.cwd(), 'infra/migrations/001_initial.sql'), 'utf8'),
    );
    const email = process.env.BOOTSTRAP_ADMIN_EMAIL;
    const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;

    if (email && password && password !== 'change-this-before-deploying') {
      const bcrypt = await import('bcryptjs');

      await this.pool.query(
        `INSERT INTO users(email,password_hash,role,email_verified_at) VALUES($1,$2,'platform_admin',now()) ON CONFLICT(email) DO NOTHING`,
        [email.toLowerCase(), await bcrypt.hash(password, 12)],
      );
    }
  }

  async onModuleDestroy() {
    await this.pool.end();
  }

  async tenant<T>(tenantId: string, work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
      const result = await work(client);

      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
