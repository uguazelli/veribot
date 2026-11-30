import { CanActivate, createParamDecorator, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { DbService } from '../../database/db.service';

export type Session = {
  userId: string;
  tenantId: string | null;
  role: 'platform_admin' | 'tenant_admin';
};
export const CurrentSession = createParamDecorator((_data, ctx): Session =>
  ctx.switchToHttp().getRequest().user
);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly jwt: JwtService, private readonly db: DbService) {}
  async canActivate(ctx: ExecutionContext) {
    const request = ctx.switchToHttp().getRequest();
    const token = request.headers.authorization?.replace(/^Bearer\s+/i, '');

    if (!token) throw new UnauthorizedException();
    try {
      const claims = await this.jwt.verifyAsync(token);
      const client = await this.db.pool.connect();
      let user;

      try {
        await client.query('BEGIN');
        await client.query("SELECT set_config('app.auth_lookup','on',true)");
        user = (await client.query(
          `SELECT u.id,u.tenant_id,u.role,u.session_version,t.active AS tenant_active,t.archived_at
        FROM users u LEFT JOIN tenants t ON t.id=u.tenant_id
        WHERE u.id=$1 AND u.email_verified_at IS NOT NULL AND u.suspended_at IS NULL`,
          [claims.sub],
        )).rows[0];
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
      if (
        !user || (claims.version ?? 0) !== user.session_version
        || (user.tenant_id && user.archived_at)
      ) throw new UnauthorizedException();
      request.user = { userId: user.id, tenantId: user.tenant_id, role: user.role };
      return true;
    } catch {
      throw new UnauthorizedException('Session expired or invalid');
    }
  }
}
