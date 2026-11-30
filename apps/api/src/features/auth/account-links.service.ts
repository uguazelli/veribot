import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { hash } from 'bcryptjs';
import { DbService } from '../../database/db.service';

type LinkPurpose = 'invite' | 'reset' | 'email_change';

@Injectable()
export class AccountLinksService {
  constructor(private readonly db: DbService) {}

  async limit(ip: string, action: string) {
    const subject = createHmac(
      'sha256',
      process.env.JWT_SECRET || 'development-only-secret-change-me',
    )
      .update(`${action}:${ip}`).digest('hex');
    const result = await this.db.pool.query(
      `INSERT INTO auth_rate_limits(bucket_start,subject_hash,attempts)
       VALUES(date_trunc('minute',now()),$1,1)
       ON CONFLICT(bucket_start,subject_hash) DO UPDATE SET attempts=auth_rate_limits.attempts+1
       RETURNING attempts`,
      [subject],
    );

    if (result.rows[0].attempts > 10) throw new HttpException('Too many attempts', 429);
  }

  async issue(
    tenantId: string,
    userId: string,
    purpose: LinkPurpose,
    actorId: string,
    email?: string,
  ) {
    const { origin } = this.portalOrigin();

    if (purpose === 'email_change' && !this.validEmail(email)) {
      throw new BadRequestException('Provide a valid email address');
    }
    const secret = randomBytes(32).toString('base64url');
    const digest = createHash('sha256').update(secret).digest('hex');
    const validity = purpose === 'invite' ? "interval '48 hours'" : "interval '1 hour'";

    await this.db.tenant(tenantId, async client => {
      const result = await client.query(
        'SELECT id,email_verified_at,suspended_at FROM users WHERE tenant_id=$1 AND id=$2 FOR UPDATE',
        [tenantId, userId],
      );
      const user = result.rows[0];

      if (!user || user.suspended_at) throw new NotFoundException('User not found or suspended');
      if (purpose === 'invite' && user.email_verified_at) {
        throw new ConflictException('User has already accepted the invitation');
      }
      if (purpose === 'email_change') {
        const duplicate = await client.query(
          'SELECT id FROM users WHERE lower(email)=lower($1) AND id<>$2',
          [email, userId],
        );

        if (duplicate.rowCount) throw new ConflictException('That email is already in use');
      }
      await client.query(
        'UPDATE password_tokens SET consumed_at=now() WHERE user_id=$1 AND purpose=$2 AND consumed_at IS NULL',
        [userId, purpose],
      );
      await client.query(
        `INSERT INTO password_tokens(user_id,token_hash,purpose,expires_at,proposed_email)
         VALUES($1,$2,$3,now()+${validity},$4)`,
        [userId, digest, purpose, purpose === 'email_change' ? email!.trim().toLowerCase() : null],
      );
      await client.query(
        'INSERT INTO admin_user_events(actor_id,tenant_id,target_id,action) VALUES($1,$2,$3,$4)',
        [actorId, tenantId, userId, `${purpose}_link`],
      );
    });
    return {
      url: `${origin}/#/${
        purpose === 'invite'
          ? 'accept-invite'
          : purpose === 'reset'
          ? 'reset-password'
          : 'confirm-email'
      }/${secret}`,
      expiresInSeconds: purpose === 'invite' ? 172800 : 3600,
    };
  }

  async resetLink(tenantId: string, userId: string, actorId: string) {
    return this.issue(tenantId, userId, 'reset', actorId);
  }

  async redeem(token: string, purpose: LinkPurpose, password?: string) {
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
      throw new BadRequestException('Link is invalid or expired');
    }
    if (
      password !== undefined
      && (typeof password !== 'string' || password.length < 6 || password.length > 72)
    ) {
      throw new BadRequestException('Password must be between 6 and 72 characters');
    }
    const digest = createHash('sha256').update(token).digest('hex');
    const client = await this.db.pool.connect();

    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.auth_lookup','on',true)");
      const found = await client.query(
        `SELECT pt.id,pt.user_id,pt.purpose,pt.proposed_email,u.tenant_id,u.email_verified_at,u.suspended_at,t.active,t.archived_at
         FROM password_tokens pt JOIN users u ON u.id=pt.user_id
         LEFT JOIN tenants t ON t.id=u.tenant_id
         WHERE pt.token_hash=$1 AND pt.purpose=$2 AND pt.consumed_at IS NULL AND pt.expires_at>now() FOR UPDATE OF pt,u`,
        [digest, purpose],
      );
      const link = found.rows[0];

      if (!link || link.suspended_at || (link.tenant_id && link.archived_at)) {
        throw new BadRequestException('Link is invalid or expired');
      }
      if (link.purpose === 'email_change') {
        if (!link.proposed_email) throw new BadRequestException('Link is invalid or expired');
        const changed = await client.query(
          'UPDATE users SET email=$1,email_verified_at=now(),session_version=session_version+1 WHERE id=$2 RETURNING id',
          [link.proposed_email, link.user_id],
        );

        if (!changed.rowCount) throw new BadRequestException('Link is invalid or expired');
      } else {
        if (!password || (link.purpose === 'invite' && link.email_verified_at)) {
          throw new BadRequestException('Link is invalid or expired');
        }
        const passwordHash = await hash(password, 12);

        await client.query(
          'UPDATE users SET password_hash=$1,email_verified_at=coalesce(email_verified_at,now()),session_version=session_version+1 WHERE id=$2',
          [passwordHash, link.user_id],
        );
      }
      await client.query('UPDATE password_tokens SET consumed_at=now() WHERE id=$1', [link.id]);
      await client.query(
        'UPDATE password_tokens SET consumed_at=now() WHERE user_id=$1 AND purpose=$2 AND consumed_at IS NULL',
        [link.user_id, link.purpose],
      );
      await client.query('COMMIT');
      return { success: true, purpose: link.purpose };
    } catch (error) {
      await client.query('ROLLBACK');
      if ((error as { code?: string; }).code === '23505') {
        throw new ConflictException('That email is already in use');
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async redeemReset(token: string, password: string) {
    return this.redeem(token, 'reset', password);
  }

  private portalOrigin() {
    const value = process.env.PORTAL_PUBLIC_ORIGIN;

    if (!value) {
      throw new BadRequestException('Configure PORTAL_PUBLIC_ORIGIN to issue account links');
    }
    let url: URL;

    try {
      url = new URL(value);
    } catch {
      throw new BadRequestException('Invalid portal origin');
    }
    if (
      (url.protocol !== 'https:'
        && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))
      || url.pathname !== '/' || url.search || url.hash || url.username || url.password
    ) {
      throw new BadRequestException('Invalid portal origin');
    }
    return { origin: url.origin };
  }

  private validEmail(email?: string): email is string {
    return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  }
}
