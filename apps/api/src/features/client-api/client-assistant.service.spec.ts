import { ConflictException } from '@nestjs/common';
import { DbService } from '../../database/db.service';
import { ClientApiContext } from './client-api.service';
import { ClientAssistantService, DirectReplyRequest } from './client-assistant.service';
import { generateGroundedReply } from '../conversations/reply-generation';
import { recordActivity } from '../bot-activity/activity-recorder';

jest.mock('../conversations/reply-generation', () => ({
  generateGroundedReply: jest.fn(),
}));
jest.mock('../bot-activity/activity-recorder', () => ({
  startActivity: jest.fn(async () => 'activity-id'),
  recordActivity: jest.fn(async () => undefined),
  newActivityKey: jest.fn(() => 'request-id'),
  handoffMessage: jest.fn(() => 'A person should follow up.'),
}));

type StoredReply = {
  tenantId: string;
  conversationId: string;
  messageId: string;
  requestHash: Buffer;
  inputContent: string;
  reply: string | null;
  status: string;
};

function createDatabase() {
  const replies = new Map<string, StoredReply>();
  const reservations = new Set<string>();
  const tenantScopes: string[] = [];

  const db = {
    tenant: jest.fn(async (tenantId: string, work: (database: any) => Promise<unknown>) => {
      tenantScopes.push(tenantId);
      const database = {
        query: jest.fn(async (sql: string, values: any[] = []) => {
          if (sql.includes('SELECT active, active_channel, connection_revision')) {
            return {
              rows: [{
                active: true,
                active_channel: 'direct_api',
                connection_revision: 3,
                request_token_limit: 2000,
              }],
              rowCount: 1,
            };
          }
          if (sql.includes('SELECT active,active_channel,connection_revision')) {
            return {
              rows: [{ active: true, active_channel: 'direct_api', connection_revision: 3 }],
              rowCount: 1,
            };
          }
          if (sql.includes('DELETE FROM direct_api_replies')) return { rows: [], rowCount: 0 };
          if (sql.includes('SELECT request_hash, status, reply')) {
            const reply = replies.get(`${tenantId}:${values[1]}`);

            return {
              rows: reply
                ? [{ request_hash: reply.requestHash, status: reply.status, reply: reply.reply }]
                : [],
              rowCount: reply ? 1 : 0,
            };
          }
          if (sql.includes('INSERT INTO direct_api_replies(')) {
            const [, conversationId, messageId, requestHash, inputContent] = values;
            const processing = [...replies.values()].some(reply =>
              reply.tenantId === tenantId
              && reply.conversationId === conversationId
              && reply.status === 'processing'
            );

            if (processing) throw Object.assign(new Error('unique violation'), { code: '23505' });
            replies.set(`${tenantId}:${messageId}`, {
              tenantId,
              conversationId,
              messageId,
              requestHash,
              inputContent,
              reply: null,
              status: 'processing',
            });

            return { rows: [], rowCount: 1 };
          }
          if (
            sql.includes('UPDATE direct_api_replies') && sql.includes("SET status = 'processing'")
          ) {
            const reply = replies.get(`${tenantId}:${values[1]}`);

            if (reply) reply.status = 'processing';

            return { rows: [], rowCount: reply ? 1 : 0 };
          }
          if (sql.includes('SELECT input_content AS content, reply')) {
            const history = [...replies.values()]
              .filter(reply =>
                reply.tenantId === tenantId && reply.conversationId === values[1]
                && reply.status === 'answered'
              )
              .map(reply => ({ content: reply.inputContent, reply: reply.reply }));

            return { rows: history.slice(-12), rowCount: history.length };
          }
          if (sql.includes('FROM integrations')) {
            return {
              rows: [{ encrypted_secret: null, config: { aiMode: 'platform' } }],
              rowCount: 1,
            };
          }
          if (sql.includes('SELECT monthly_token_limit, request_token_limit')) {
            return {
              rows: [{ monthly_token_limit: '20000', request_token_limit: 2000 }],
              rowCount: 1,
            };
          }
          if (sql.includes('AS used_tokens')) {
            return { rows: [{ used_tokens: '0', reserved_tokens: '0' }], rowCount: 1 };
          }
          if (sql.includes('INSERT INTO token_reservations')) {
            reservations.add(String(values[1]));
            return { rows: [], rowCount: 1 };
          }
          if (sql.includes("SET status = 'settled'")) {
            return {
              rows: [{ id: values[1] }],
              rowCount: reservations.has(String(values[1])) ? 1 : 0,
            };
          }
          if (sql.includes('INSERT INTO usage_events')) return { rows: [], rowCount: 1 };
          if (sql.includes('UPDATE direct_api_replies') && sql.includes('SET status = $3')) {
            const reply = replies.get(`${tenantId}:${values[1]}`);

            if (reply) {
              reply.status = values[2];
              reply.reply = values[3];
            }

            return { rows: [], rowCount: reply ? 1 : 0 };
          }
          if (sql.includes("SET status = 'failed'")) {
            const reply = replies.get(`${tenantId}:${values[1]}`);

            if (reply) reply.status = 'failed';

            return { rows: [], rowCount: reply ? 1 : 0 };
          }
          if (sql.includes("SET status = 'released'")) return { rows: [], rowCount: 1 };

          return { rows: [], rowCount: 0 };
        }),
      };

      return work(database);
    }),
  };

  return { db, replies, tenantScopes };
}

const context = (tenantId: string): ClientApiContext => ({
  tenantId,
  keyId: `${tenantId.slice(0, 8)}-0000-4000-8000-000000000001`,
});

const request = (conversationId: string, messageId: string, text: string): DirectReplyRequest => ({
  conversationId,
  messageId,
  text,
});

describe('ClientAssistantService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.PLATFORM_OPENAI_API_KEY = 'test-platform-key';
    (generateGroundedReply as jest.Mock).mockResolvedValue({
      status: 'answered',
      reply: 'We are open next week.',
      tokens: 73,
    });
  });

  it('replays a completed request and rejects changed content for the same message ID', async () => {
    const { db } = createDatabase();
    const service = new ClientAssistantService(db as unknown as DbService);
    const first = request(
      '3e9f6908-b75d-4d5d-a272-68576f4ad100',
      '4e9f6908-b75d-4d5d-a272-68576f4ad101',
      'Are you open next week?',
    );

    const firstResult = await service.reply(context('a0000000-0000-4000-8000-000000000001'), first);
    const replay = await service.reply(context('a0000000-0000-4000-8000-000000000001'), first);

    expect(firstResult).toEqual(replay);
    expect(generateGroundedReply).toHaveBeenCalledTimes(1);
    expect(generateGroundedReply).toHaveBeenCalledWith(
      expect.objectContaining({ maxTotalTokens: 2000 }),
    );
    expect(recordActivity).toHaveBeenCalledWith(
      expect.any(String),
      'activity-id',
      expect.objectContaining({
        key: 'cached',
        status: 'returned',
        message: expect.stringContaining('previous result'),
      }),
    );
    await expect(service.reply(
      context('a0000000-0000-4000-8000-000000000001'),
      { ...first, text: 'Different content' },
    )).rejects.toBeInstanceOf(ConflictException);
  });

  it('scopes idempotency records by tenant', async () => {
    const { db, tenantScopes } = createDatabase();
    const service = new ClientAssistantService(db as unknown as DbService);
    const turn = request(
      '3e9f6908-b75d-4d5d-a272-68576f4ad100',
      '4e9f6908-b75d-4d5d-a272-68576f4ad101',
      'Are you open next week?',
    );

    const tenantA = await service.reply(context('a0000000-0000-4000-8000-000000000001'), turn);
    const tenantB = await service.reply(context('a0000000-0000-4000-8000-000000000002'), turn);

    expect(tenantA.status).toBe('answered');
    expect(tenantB.status).toBe('answered');
    expect(generateGroundedReply).toHaveBeenCalledTimes(2);
    expect(tenantScopes).toContain('a0000000-0000-4000-8000-000000000001');
    expect(tenantScopes).toContain('a0000000-0000-4000-8000-000000000002');
  });

  it('rejects a second message while a conversation turn is processing', async () => {
    const { db } = createDatabase();
    const service = new ClientAssistantService(db as unknown as DbService);
    let finishGeneration: (() => void) | undefined;

    (generateGroundedReply as jest.Mock).mockImplementation(() =>
      new Promise(resolve => {
        finishGeneration = () => resolve({ status: 'answered', reply: 'Ready.', tokens: 12 });
      })
    );

    const first = service.reply(
      context('a0000000-0000-4000-8000-000000000001'),
      request(
        '3e9f6908-b75d-4d5d-a272-68576f4ad100',
        '4e9f6908-b75d-4d5d-a272-68576f4ad101',
        'First message',
      ),
    );

    await new Promise(resolve => setImmediate(resolve));

    await expect(service.reply(
      context('a0000000-0000-4000-8000-000000000001'),
      request(
        '3e9f6908-b75d-4d5d-a272-68576f4ad100',
        '5e9f6908-b75d-4d5d-a272-68576f4ad102',
        'Second message',
      ),
    )).rejects.toBeInstanceOf(ConflictException);

    finishGeneration?.();
    await expect(first).resolves.toMatchObject({ status: 'answered', reply: 'Ready.' });
  });
});
