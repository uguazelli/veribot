import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import { Request, Response } from 'express';
import { API_KEY_PERMISSION } from './api-key-permission.decorator';
import { ApiKeyPermission, ApiKeysService } from './api-keys.service';
import { ClientApiRateLimitService } from './client-api-rate-limit.service';

type ClientRequest = Request & {
  clientApi?: { tenantId: string; keyId: string; permissions: ApiKeyPermission[]; };
  clientApiRequestId?: string;
};

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly apiKeys: ApiKeysService,
    private readonly rateLimits: ClientApiRateLimitService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<ClientRequest>();
    const response = context.switchToHttp().getResponse<Response>();
    const requestId = randomUUID();

    request.clientApiRequestId = requestId;
    response.setHeader('X-Request-ID', requestId);

    await this.rateLimits.assertAllowed(
      'ip',
      request.ip || request.socket.remoteAddress || 'unknown',
      this.limit('CLIENT_API_IP_LIMIT', 120),
      requestId,
      response,
    );

    const credential = request.header('X-API-Key');
    const parsed = credential?.match(
      /^vb_live_([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})_([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})_([A-Za-z0-9_-]{43})$/,
    );

    if (!credential || !parsed) throw this.invalidKey(requestId);

    const [, tenantHint, keyId, secret] = parsed;
    const verified = await this.apiKeys.authenticate(tenantHint, keyId, secret);

    if (!verified) throw this.invalidKey(requestId);
    if (!verified.active) {
      throw new ForbiddenException({
        code: 'tenant_paused',
        message: 'This workspace is paused.',
        requestId,
      });
    }

    const keyRequestCount = await this.rateLimits.assertAllowed(
      'key',
      verified.id,
      this.limit('CLIENT_API_KEY_LIMIT', 60),
      requestId,
      response,
    );

    await this.rateLimits.assertAllowed(
      'tenant',
      verified.tenantId,
      this.limit('CLIENT_API_TENANT_LIMIT', 240),
      requestId,
      response,
    );

    const permission = this.reflector.getAllAndOverride<ApiKeyPermission>(API_KEY_PERMISSION, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (permission && !verified.permissions.includes(permission)) {
      throw new ForbiddenException({
        code: 'insufficient_permission',
        message: 'This API key does not include the required permission.',
        requestId,
      });
    }

    await this.apiKeys.markUsed(verified.tenantId, verified.id);
    request.clientApi = {
      tenantId: verified.tenantId,
      keyId: verified.id,
      permissions: verified.permissions,
    };
    response.setHeader('X-RateLimit-Limit', String(this.limit('CLIENT_API_KEY_LIMIT', 60)));
    response.setHeader(
      'X-RateLimit-Remaining',
      String(Math.max(0, this.limit('CLIENT_API_KEY_LIMIT', 60) - keyRequestCount)),
    );

    return true;
  }

  private invalidKey(requestId: string) {
    return new UnauthorizedException({
      code: 'invalid_api_key',
      message: 'API key is missing or invalid.',
      requestId,
    });
  }

  private limit(variable: string, defaultValue: number): number {
    const configured = Number(process.env[variable]);

    return Number.isSafeInteger(configured) && configured > 0 ? configured : defaultValue;
  }
}
