import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { hash } from 'bcryptjs';
import { PgBoss } from 'pg-boss';
import { DbService } from '../../database/db.service';
import { createDatabaseConnectionString } from '../../database/pool';
import { AccountLinksService } from '../auth/account-links.service';

@Injectable()
export class TenantUsersService {
  constructor(private readonly db: DbService, private readonly links: AccountLinksService) {}

  async list(tenantId: string) {
    return this.db.tenant(tenantId, async client => {
      const tenant = await client.query('SELECT id FROM tenants WHERE id=$1', [tenantId]);

      if (!tenant.rowCount) throw new NotFoundException('Workspace not found');
      return (await client.query(
        `SELECT id,email,role,email_verified_at,suspended_at,created_at FROM users
         WHERE tenant_id=$1 ORDER BY email`,
        [tenantId],
      )).rows;
    });
  }

  async invite(tenantId: string, email: string, actorId: string) {
    if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      throw new BadRequestException('Provide a valid email address');
    }
    const normalized = email.trim().toLowerCase();
    const user = await this.db.tenant(tenantId, async client => {
      const tenant = await client.query(
        'SELECT id,archived_at FROM tenants WHERE id=$1 FOR UPDATE',
        [tenantId],
      );

      if (!tenant.rowCount || tenant.rows[0].archived_at) {
        throw new NotFoundException('Active workspace not found');
      }
      const result = await client.query(
        `INSERT INTO users(tenant_id,email,password_hash,role)
         VALUES($1,$2,$3,'tenant_admin') RETURNING id,email`,
        [tenantId, normalized, await hash(randomBytes(32).toString('base64url'), 12)],
      );

      return result.rows[0];
    }).catch(error => {
      if ((error as { code?: string; }).code === '23505') {
        throw new ConflictException('That email is already in use');
      }
      throw error;
    });
    const link = await this.links.issue(tenantId, user.id, 'invite', actorId);

    return { user, ...link };
  }

  async accountLink(
    tenantId: string,
    userId: string,
    actorId: string,
    purpose: 'invite' | 'reset' | 'email_change',
    email?: string,
  ) {
    return this.links.issue(tenantId, userId, purpose, actorId, email);
  }

  async change(tenantId: string, userId: string, action: string, actorId: string) {
    if (!['suspend', 'reactivate', 'remove', 'cancel-invitation'].includes(action)) {
      throw new BadRequestException('Invalid user action');
    }
    return this.db.tenant(tenantId, async client => {
      const tenant = await client.query('SELECT id FROM tenants WHERE id=$1 FOR UPDATE', [
        tenantId,
      ]);

      if (!tenant.rowCount) throw new NotFoundException('Workspace not found');
      const result = await client.query(
        `SELECT id,email_verified_at,suspended_at FROM users
         WHERE id=$1 AND tenant_id=$2 AND role='tenant_admin' FOR UPDATE`,
        [userId, tenantId],
      );
      const user = result.rows[0];

      if (!user) throw new NotFoundException('User not found');
      if (action === 'cancel-invitation' && user.email_verified_at) {
        throw new ConflictException('Invitation has already been accepted');
      }
      if (['suspend', 'remove'].includes(action) && user.email_verified_at && !user.suspended_at) {
        const count = await client.query(
          `SELECT count(*)::int AS count FROM users WHERE tenant_id=$1 AND role='tenant_admin'
           AND email_verified_at IS NOT NULL AND suspended_at IS NULL`,
          [tenantId],
        );

        if (count.rows[0].count <= 1) {
          throw new ConflictException('A workspace must have an active administrator');
        }
      }
      if (action === 'remove' || action === 'cancel-invitation') {
        await client.query('DELETE FROM users WHERE id=$1 AND tenant_id=$2', [userId, tenantId]);
      } else {
        await client.query(
          `UPDATE users SET suspended_at=CASE WHEN $3='suspend' THEN now() ELSE NULL END,
           session_version=session_version+1 WHERE id=$1 AND tenant_id=$2`,
          [userId, tenantId, action],
        );
        if (action === 'suspend') {
          await client.query(
            'UPDATE password_tokens SET consumed_at=now() WHERE user_id=$1 AND consumed_at IS NULL',
            [userId],
          );
        }
      }
      await client.query(
        'INSERT INTO admin_user_events(actor_id,tenant_id,target_id,action) VALUES($1,$2,$3,$4)',
        [actorId, tenantId, userId, action],
      );
      return { success: true };
    });
  }

  async archive(tenantId: string, actorId: string) {
    return this.lifecycle(tenantId, actorId, 'archive');
  }

  async restore(tenantId: string, actorId: string) {
    return this.lifecycle(tenantId, actorId, 'restore');
  }

  private async lifecycle(tenantId: string, actorId: string, action: 'archive' | 'restore') {
    const client = await this.db.pool.connect();

    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.auth_lookup','on',true)");
      const tenant = await client.query(
        'SELECT id,name,archived_at,purge_status FROM tenants WHERE id=$1 FOR UPDATE',
        [tenantId],
      );

      if (!tenant.rowCount) throw new NotFoundException('Workspace not found');
      if (action === 'restore' && !tenant.rows[0].archived_at) {
        throw new ConflictException('Workspace is not archived');
      }
      if (action === 'archive' && tenant.rows[0].archived_at) {
        throw new ConflictException('Workspace is already archived');
      }
      if (action === 'restore' && tenant.rows[0].purge_status === 'pending') {
        throw new ConflictException('Workspace purge is in progress');
      }
      if (action === 'archive') {
        await client.query(
          "UPDATE tenants SET active=false,archived_at=now(),purge_status='none',purge_error=NULL WHERE id=$1",
          [tenantId],
        );
        await client.query(
          'UPDATE users SET session_version=session_version+1 WHERE tenant_id=$1',
          [tenantId],
        );
        await client.query(
          'UPDATE password_tokens SET consumed_at=now() WHERE user_id IN (SELECT id FROM users WHERE tenant_id=$1) AND consumed_at IS NULL',
          [tenantId],
        );
      } else {
        await client.query(
          "UPDATE tenants SET active=false,archived_at=NULL,purge_status='none',purge_error=NULL WHERE id=$1",
          [tenantId],
        );
        await client.query(
          'UPDATE users SET session_version=session_version+1 WHERE tenant_id=$1',
          [tenantId],
        );
      }
      await client.query(
        'INSERT INTO admin_tenant_events(actor_id,tenant_id,tenant_name,action) VALUES($1,$2,$3,$4)',
        [actorId, tenantId, tenant.rows[0].name, action],
      );
      await client.query('COMMIT');
      return { success: true };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async purge(tenantId: string, confirmName: string, actorId: string) {
    const client = await this.db.pool.connect();

    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.auth_lookup','on',true)");
      const found = await client.query(
        'SELECT id,name,archived_at,purge_status FROM tenants WHERE id=$1 FOR UPDATE',
        [tenantId],
      );

      if (!found.rowCount) {
        await client.query('COMMIT');
        return { success: true, alreadyPurged: true };
      }
      const name = found.rows[0].name;

      if (!found.rows[0].archived_at) {
        throw new ConflictException('Archive the workspace before purging it');
      }
      if (confirmName !== name) {
        throw new BadRequestException('Workspace name confirmation does not match');
      }
      if (found.rows[0].purge_status === 'pending') {
        await client.query('COMMIT');
        return { success: true, pending: true };
      }
      await client.query("UPDATE tenants SET purge_status='pending',purge_error=NULL WHERE id=$1", [
        tenantId,
      ]);

      await client.query('COMMIT');
      const boss = new PgBoss({ connectionString: createDatabaseConnectionString() });

      try {
        await boss.start();
        await boss.createQueue('tenant-purge');
        await boss.send('tenant-purge', { tenantId, actorId }, { singletonKey: tenantId });
      } finally {
        await boss.stop();
      }
      return { success: true, pending: true };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      await this.db.pool.query(
        "UPDATE tenants SET purge_status='failed',purge_error=$2 WHERE id=$1 AND purge_status='pending'",
        [tenantId, (error as Error).message.slice(0, 500)],
      ).catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async purgeTenantNow(tenantId: string, actorId: string) {
    const client = await this.db.pool.connect();
    let name = '';

    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.auth_lookup','on',true)");
      const found = await client.query(
        'SELECT name,archived_at,purge_status FROM tenants WHERE id=$1 FOR UPDATE',
        [tenantId],
      );

      if (!found.rowCount) {
        await client.query('COMMIT');
        return;
      }
      name = found.rows[0].name;
      if (!found.rows[0].archived_at || found.rows[0].purge_status !== 'pending') {
        await client.query('COMMIT');
        return;
      }
      const sources = await client.query('SELECT id FROM knowledge_sources WHERE tenant_id=$1', [
        tenantId,
      ]);

      await client.query('COMMIT');
      await this.cancelTenantJobs(tenantId);
      for (const source of sources.rows) {
        for (const extension of ['.md', '.txt']) {
          await unlink(join(process.env.UPLOAD_DIR || './uploads', `${source.id}${extension}`))
            .catch(error => {
              if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
            });
        }
      }
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.auth_lookup','on',true)");
      await client.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
      await client.query(
        "SELECT id FROM tenants WHERE id=$1 AND archived_at IS NOT NULL AND purge_status='pending' FOR UPDATE",
        [tenantId],
      );
      await client.query(
        "INSERT INTO admin_tenant_events(actor_id,tenant_id,tenant_name,action) VALUES($1,NULL,$2,'purge')",
        [actorId, name],
      );
      await client.query('DELETE FROM admin_user_events WHERE tenant_id=$1', [tenantId]);
      await client.query(
        "DELETE FROM tenants WHERE id=$1 AND archived_at IS NOT NULL AND purge_status='pending'",
        [tenantId],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (name) {
        await this.db.pool.query(
          "UPDATE tenants SET purge_status='failed',purge_error=$2 WHERE id=$1",
          [tenantId, (error as Error).message.slice(0, 500)],
        ).catch(() => undefined);
      }
      throw error;
    } finally {
      client.release();
    }
  }

  private async cancelTenantJobs(tenantId: string) {
    const boss = new PgBoss({ connectionString: createDatabaseConnectionString() });
    const queues = ['chatwoot-message', 'idle-summary', 'index-source'];

    await boss.start();
    try {
      for (const queue of queues) {
        const jobs = await boss.findJobs(queue, { data: { tenantId }, limit: 100000 });
        const ids = jobs.filter(job => ['created', 'retry', 'active'].includes(job.state)).map(
          job => job.id,
        );

        if (ids.length) await boss.cancel(queue, ids);
      }
    } finally {
      await boss.stop();
    }
  }
}
