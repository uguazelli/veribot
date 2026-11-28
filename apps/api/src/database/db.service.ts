import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PoolClient } from 'pg';
import { access, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createDatabasePool } from './pool';

@Injectable()
export class DbService implements OnModuleInit, OnModuleDestroy {
  readonly pool = createDatabasePool();
  async onModuleInit() {
    await this.applyMigrations();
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

  private async applyMigrations() {
    const client = await this.pool.connect();

    try {
      await client.query('SELECT pg_advisory_lock(hashtext($1))', ['veribot:schema-migrations']);
      await client.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          name text PRIMARY KEY,
          applied_at timestamptz NOT NULL DEFAULT now()
        )
      `);

      const candidates = [
        join(process.cwd(), 'infra/migrations'),
        join(process.cwd(), '../../infra/migrations'),
        join(__dirname, '../../../infra/migrations'),
        join(__dirname, '../../infra/migrations'),
      ];
      let directory: string | undefined;

      for (const candidate of candidates) {
        try {
          await access(candidate);
          directory = candidate;
          break;
        } catch {
          continue;
        }
      }

      if (!directory) throw new Error('SQL migrations directory was not found.');

      const names = (await readdir(directory)).filter(name => /^\d+.*\.sql$/.test(name)).sort();

      for (const name of names) {
        const existing = await client.query('SELECT 1 FROM schema_migrations WHERE name = $1', [
          name,
        ]);

        if (existing.rowCount) continue;

        await client.query('BEGIN');

        try {
          await client.query(await readFile(join(directory, name), 'utf8'));
          await client.query('INSERT INTO schema_migrations(name) VALUES ($1)', [name]);
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        }
      }
    } finally {
      await client.query('SELECT pg_advisory_unlock(hashtext($1))', ['veribot:schema-migrations']);
      client.release();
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
