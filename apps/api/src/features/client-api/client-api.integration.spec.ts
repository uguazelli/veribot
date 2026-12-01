import 'reflect-metadata';
import { HttpException, HttpStatus, INestApplication } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Reflector } from '@nestjs/core';
import { DbService } from '../../database/db.service';
import { ApiKeyGuard } from '../api-keys/api-key.guard';
import { ApiKeysService } from '../api-keys/api-keys.service';
import { ClientApiRateLimitService } from '../api-keys/client-api-rate-limit.service';
import { ClientApiController } from './client-api.controller';
import { ClientApiExceptionFilter } from './client-api-exception.filter';
import { ClientApiService } from './client-api.service';
import { ClientAssistantService } from './client-assistant.service';
import { recordActivity, startActivity } from '../bot-activity/activity-recorder';

jest.mock('../bot-activity/activity-recorder', () => ({
  startActivity: jest.fn(async () => 'paused-activity'),
  recordActivity: jest.fn(async () => undefined),
}));

const tenantA = 'a0000000-0000-4000-8000-000000000001';
const tenantB = 'a0000000-0000-4000-8000-000000000002';
const keyA = 'b0000000-0000-4000-8000-000000000001';
const keyB = 'b0000000-0000-4000-8000-000000000002';
const pausedKey = 'b0000000-0000-4000-8000-000000000003';
const rateLimitedKey = 'b0000000-0000-4000-8000-000000000004';
const scopeKey = 'b0000000-0000-4000-8000-000000000005';
const assistantKey = 'b0000000-0000-4000-8000-000000000006';
const pausedAssistantKey = 'b0000000-0000-4000-8000-000000000007';
const secret = 'A'.repeat(43);

describe('Client API HTTP integration', () => {
  let app: INestApplication;
  let baseUrl: string;
  let rateLimitEnabled = false;

  const credentials = new Map([
    [`${tenantA}:${keyA}`, {
      secret,
      id: keyA,
      tenantId: tenantA,
      permissions: ['usage:read', 'inboxes:read'],
      active: true,
    }],
    [`${tenantB}:${keyB}`, {
      secret,
      id: keyB,
      tenantId: tenantB,
      permissions: ['usage:read', 'inboxes:read'],
      active: true,
    }],
    [`${tenantA}:${pausedKey}`, {
      secret,
      id: pausedKey,
      tenantId: tenantA,
      permissions: ['usage:read'],
      active: false,
    }],
    [`${tenantA}:${rateLimitedKey}`, {
      secret,
      id: rateLimitedKey,
      tenantId: tenantA,
      permissions: ['usage:read'],
      active: true,
    }],
    [`${tenantA}:${scopeKey}`, {
      secret,
      id: scopeKey,
      tenantId: tenantA,
      permissions: ['usage:read'],
      active: true,
    }],
    [`${tenantA}:${assistantKey}`, {
      secret,
      id: assistantKey,
      tenantId: tenantA,
      permissions: ['assistant:reply'],
      active: true,
    }],
    [`${tenantA}:${pausedAssistantKey}`, {
      secret,
      id: pausedAssistantKey,
      tenantId: tenantA,
      permissions: ['assistant:reply'],
      active: false,
    }],
  ]);

  const assistant = {
    reply: jest.fn(async (
      _context: unknown,
      request: { conversationId: string; messageId: string; },
    ) => ({
      conversationId: request.conversationId,
      messageId: request.messageId,
      status: 'answered',
      reply: 'Our team is available next week.',
    })),
  };

  const apiKeys = {
    authenticate: jest.fn(async (tenantId: string, keyId: string, suppliedSecret: string) => {
      const record = credentials.get(`${tenantId}:${keyId}`);

      return record?.secret === suppliedSecret ? record : null;
    }),
    markUsed: jest.fn(async () => undefined),
  };

  const rateLimits = {
    assertAllowed: jest.fn(
      async (
        dimension: string,
        _subject: string,
        _limit: number,
        requestId: string,
        response: { setHeader(name: string, value: string): void; },
      ) => {
        if (rateLimitEnabled && dimension === 'key') {
          response.setHeader('Retry-After', '12');
          throw new HttpException({
            code: 'rate_limit_exceeded',
            message: 'Try again shortly.',
            requestId,
            retryAfter: 12,
          }, HttpStatus.TOO_MANY_REQUESTS);
        }

        return 1;
      },
    ),
  };

  const db = {
    tenant: jest.fn(
      async (
        tenantId: string,
        work: (
          client: { query: (sql: string) => Promise<{ rows: unknown[]; }>; },
        ) => Promise<unknown>,
      ) => {
        const rowsByTenant: Record<
          string,
          {
            tokens: string;
            audio_seconds: string;
            inboxes: { id: string; name: string; channel: string; enabled: boolean; }[];
          }
        > = {
          [tenantA]: {
            tokens: '125',
            audio_seconds: '8',
            inboxes: [{
              id: 'c0000000-0000-4000-8000-000000000001',
              name: 'Alpha inbox',
              channel: 'WhatsApp',
              enabled: true,
            }],
          },
          [tenantB]: {
            tokens: '870',
            audio_seconds: '35',
            inboxes: [{
              id: 'c0000000-0000-4000-8000-000000000002',
              name: 'Beta inbox',
              channel: 'Telegram',
              enabled: false,
            }],
          },
        };
        const rows = rowsByTenant[tenantId];
        const client = {
          query: async (sql: string) => ({
            rows: sql.includes('usage_events')
              ? [{ tokens: rows.tokens, audio_seconds: rows.audio_seconds }]
              : rows.inboxes,
          }),
        };

        return work(client);
      },
    ),
  };

  const credential = (tenantId: string, keyId: string) => `vb_live_${tenantId}_${keyId}_${secret}`;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [ClientApiController],
      providers: [
        ClientApiService,
        { provide: ClientAssistantService, useValue: assistant },
        ApiKeyGuard,
        ClientApiExceptionFilter,
        { provide: Reflector, useValue: new Reflector() },
        { provide: ApiKeysService, useValue: apiKeys },
        { provide: ClientApiRateLimitService, useValue: rateLimits },
        { provide: DbService, useValue: db },
      ],
    }).compile();

    app = module.createNestApplication();
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address();

    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns only the tenant selected by the verified API key', async () => {
    const tenantAResponse = await fetch(`${baseUrl}/api/client/v1/usage`, {
      headers: { 'X-API-Key': credential(tenantA, keyA), 'X-Tenant-ID': tenantB },
    });
    const tenantBResponse = await fetch(`${baseUrl}/api/client/v1/usage`, {
      headers: { 'X-API-Key': credential(tenantB, keyB) },
    });
    const tenantAInboxesResponse = await fetch(`${baseUrl}/api/client/v1/inboxes`, {
      headers: { 'X-API-Key': credential(tenantA, keyA), 'X-Tenant-ID': tenantB },
    });
    const tenantBInboxesResponse = await fetch(`${baseUrl}/api/client/v1/inboxes`, {
      headers: { 'X-API-Key': credential(tenantB, keyB) },
    });
    const [tenantAUsage, tenantBUsage] = await Promise.all([
      tenantAResponse.json(),
      tenantBResponse.json(),
    ]);
    const [tenantAInboxes, tenantBInboxes] = await Promise.all([
      tenantAInboxesResponse.json(),
      tenantBInboxesResponse.json(),
    ]);

    expect(tenantAUsage.tokens).toBe('125');
    expect(tenantAUsage.audioSeconds).toBe('8');
    expect(tenantBUsage.tokens).toBe('870');
    expect(tenantAInboxes[0].name).toBe('Alpha inbox');
    expect(tenantBInboxes[0].name).toBe('Beta inbox');
    expect(db.tenant).toHaveBeenCalledWith(tenantA, expect.any(Function));
    expect(db.tenant).toHaveBeenCalledWith(tenantB, expect.any(Function));
  });

  it('rejects portal JWTs and credentials without a valid API key', async () => {
    const response = await fetch(`${baseUrl}/api/client/v1/usage`, {
      headers: { Authorization: 'Bearer portal-jwt' },
    });
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body).toMatchObject({ code: 'invalid_api_key', requestId: expect.any(String) });
  });

  it('enforces permissions and paused workspace state', async () => {
    const noScope = await fetch(`${baseUrl}/api/client/v1/inboxes`, {
      headers: { 'X-API-Key': credential(tenantA, scopeKey) },
    });
    const paused = await fetch(`${baseUrl}/api/client/v1/usage`, {
      headers: { 'X-API-Key': credential(tenantA, pausedKey) },
    });

    expect(noScope.status).toBe(403);
    expect((await noScope.json()).code).toBe('insufficient_permission');
    expect(paused.status).toBe(403);
    expect((await paused.json()).code).toBe('tenant_paused');
  });

  it('requires the assistant permission and serves the Direct API reply route', async () => {
    const payload = {
      conversationId: '3e9f6908-b75d-4d5d-a272-68576f4ad100',
      messageId: '4e9f6908-b75d-4d5d-a272-68576f4ad101',
      text: 'Do you have availability next week?',
    };
    const denied = await fetch(`${baseUrl}/api/client/v1/assistant/replies`, {
      method: 'POST',
      headers: {
        'X-API-Key': credential(tenantA, scopeKey),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    const response = await fetch(`${baseUrl}/api/client/v1/assistant/replies`, {
      method: 'POST',
      headers: {
        'X-API-Key': credential(tenantA, assistantKey),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    expect(denied.status).toBe(403);
    expect((await denied.json()).code).toBe('insufficient_permission');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: 'answered',
      reply: 'Our team is available next week.',
    });
    expect(assistant.reply).toHaveBeenCalledWith(
      {
        tenantId: tenantA,
        keyId: assistantKey,
        permissions: ['assistant:reply'],
        requestId: response.headers.get('X-Request-ID'),
      },
      payload,
    );
  });

  it('records a paused Direct API request after verifying its key', async () => {
    const response = await fetch(`${baseUrl}/api/client/v1/assistant/replies`, {
      method: 'POST',
      headers: {
        'X-API-Key': credential(tenantA, pausedAssistantKey),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        conversationId: '3e9f6908-b75d-4d5d-a272-68576f4ad100',
        messageId: '4e9f6908-b75d-4d5d-a272-68576f4ad101',
        text: 'Private fixture input',
      }),
    });

    expect(response.status).toBe(403);
    expect(startActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: tenantA,
        channel: 'direct_api',
        requestId: response.headers.get('X-Request-ID'),
      }),
    );
    expect(recordActivity).toHaveBeenCalledWith(
      tenantA,
      'paused-activity',
      expect.objectContaining({ status: 'skipped', message: 'The workspace is paused.' }),
    );
    expect(JSON.stringify((startActivity as jest.Mock).mock.calls)).not.toContain(
      'Private fixture input',
    );
  });

  it('returns request IDs and Retry-After for rate limited calls', async () => {
    rateLimitEnabled = true;
    const response = await fetch(`${baseUrl}/api/client/v1/usage`, {
      headers: { 'X-API-Key': credential(tenantA, rateLimitedKey) },
    });
    const body = await response.json();

    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('12');
    expect(body).toMatchObject({
      code: 'rate_limit_exceeded',
      retryAfter: 12,
      requestId: expect.any(String),
    });
    rateLimitEnabled = false;
  });

  it('publishes the versioned client routes in OpenAPI', () => {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('VeriBot Client API').setVersion('1.0.0').addApiKey({
        type: 'apiKey',
        in: 'header',
        name: 'X-API-Key',
      }, 'ApiKeyAuth').build(),
    );

    expect(Object.keys(document.paths).sort()).toEqual([
      '/api/client/v1/assistant/replies',
      '/api/client/v1/inboxes',
      '/api/client/v1/usage',
    ]);
    expect(document.paths['/api/client/v1/usage']?.get?.operationId).toBe('clientApiGetUsage');
    expect(document.paths['/api/client/v1/inboxes']?.get?.security).toEqual([{ ApiKeyAuth: [] }]);
  });

  it('creates a one-time credential, stores only its digest, and records revocation', async () => {
    const createdId = 'd0000000-0000-4000-8000-000000000001';
    let storedHash: Buffer | undefined;
    const metadata = {
      id: createdId,
      name: 'Reporting service',
      key_prefix: '',
      permissions: ['usage:read'],
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString(),
      last_used_at: null,
      revoked_at: null,
      status: 'active',
    };
    const client = {
      query: jest.fn(async (sql: string, values: unknown[] = []) => {
        if (sql.includes('SELECT active FROM tenants')) {
          return { rows: [{ active: true }], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO api_keys')) {
          storedHash = values[3] as Buffer;
          return { rows: [metadata], rowCount: 1 };
        }
        if (sql.includes('SELECT api_keys.id, api_keys.tenant_id')) {
          return {
            rows: [{
              id: createdId,
              tenant_id: tenantA,
              key_hash: storedHash,
              permissions: ['usage:read'],
              active: true,
              revoked_at: null,
              expires_at: new Date(Date.now() + 1000),
            }],
            rowCount: 1,
          };
        }
        if (sql.includes('UPDATE api_keys SET revoked_at')) {
          return { rows: [{ id: createdId }], rowCount: 1 };
        }

        return { rows: [], rowCount: 1 };
      }),
    };
    const database = {
      tenant: async (_tenantId: string, work: (transaction: typeof client) => Promise<unknown>) =>
        work(client),
    } as unknown as DbService;
    const service = new ApiKeysService(database);

    const created = await service.create(
      tenantA,
      'e0000000-0000-4000-8000-000000000001',
      'Reporting service',
      ['usage:read'],
    );
    const keyPrefix = `vb_live_${tenantA}_${createdId}_`;
    const createdSecret = created.key.slice(keyPrefix.length);
    const authenticated = await service.authenticate(tenantA, createdId, createdSecret);

    expect(created.key).toMatch(/^vb_live_[0-9a-f-]{36}_[0-9a-f-]{36}_[A-Za-z0-9_-]{43}$/);
    expect(storedHash).toBeInstanceOf(Buffer);
    expect(storedHash).toEqual(createHash('sha256').update(createdSecret).digest());
    expect(authenticated?.id).toBe(createdId);

    await service.revoke(tenantA, 'e0000000-0000-4000-8000-000000000001', createdId);
    expect(client.query).toHaveBeenCalledWith(expect.stringContaining("'revoked'"), [
      tenantA,
      createdId,
      'e0000000-0000-4000-8000-000000000001',
    ]);
  });
});
