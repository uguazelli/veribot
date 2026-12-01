import { createHmac } from 'node:crypto';
import { DbService } from '../../database/db.service';
import { startActivity } from '../bot-activity/activity-recorder';
import { ChatwootApiClient } from '../integrations/chatwoot-api.client';
import { PortalService } from './portal.service';

const mockSend = jest.fn(async (_queue: string, ..._options: unknown[]) => 'job-id');

jest.mock('pg-boss', () => ({
  PgBoss: jest.fn().mockImplementation(() => ({
    start: jest.fn(),
    createQueue: jest.fn(),
    send: mockSend,
    stop: jest.fn(),
  })),
}));
jest.mock(
  '../../database/pool',
  () => ({ createDatabaseConnectionString: jest.fn(() => 'postgresql://example.invalid/test') }),
);
jest.mock('../bot-activity/activity-recorder', () => ({
  activityCorrelation: (...parts: string[]) => parts.join(':'),
  startActivity: jest.fn(async () => 'activity-id'),
  recordActivity: jest.fn(async () => undefined),
}));

describe('Chatwoot webhook activity', () => {
  const tenantId = 'a0000000-0000-4000-8000-000000000001';
  const payload = {
    event: 'message_created',
    id: 7,
    message_type: 0,
    content: 'Private customer input',
    account: { id: 1 },
    conversation: { id: 2, inbox_id: 3 },
  };
  const raw = Buffer.from(JSON.stringify(payload));
  let received: Set<string>;
  let service: PortalService;

  beforeEach(() => {
    jest.clearAllMocks();
    received = new Set();
    const db = {
      tenant: jest.fn(async (_tenant: string, work: (client: any) => Promise<unknown>) => {
        const pending = new Set(received);
        const database = {
          query: jest.fn(async (sql: string, values: unknown[] = []) => {
            if (sql.includes('SELECT encrypted_secret FROM integrations')) {
              return { rows: [{ encrypted_secret: 'encrypted' }] };
            }
            if (sql.includes('SELECT active,active_channel,connection_revision')) {
              return {
                rows: [{
                  active: true,
                  active_channel: 'chatwoot',
                  connection_revision: 1,
                  summary_idle_minutes: 15,
                }],
              };
            }
            if (sql.includes('INSERT INTO webhook_events')) {
              const id = String(values[1]);
              const duplicate = pending.has(id);

              pending.add(id);
              return { rows: duplicate ? [] : [{ id: 1 }], rowCount: duplicate ? 0 : 1 };
            }
            return { rows: [], rowCount: 0 };
          }),
        };
        const result = await work(database);

        received = pending;
        return result;
      }),
    };

    service = new PortalService(db as unknown as DbService, {} as ChatwootApiClient);
    jest.spyOn(service, 'decrypt').mockReturnValue(
      JSON.stringify({ webhookSecret: 'test-signing-secret' }),
    );
  });

  it('deduplicates the same message even if the delivery ID changes', async () => {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = `sha256=${
      createHmac('sha256', 'test-signing-secret').update(`${timestamp}.`).update(raw).digest('hex')
    }`;
    const first = await service.acceptWebhook(
      tenantId,
      raw,
      signature,
      timestamp,
      'delivery-1',
      payload,
    );
    const duplicate = await service.acceptWebhook(
      tenantId,
      raw,
      signature,
      timestamp,
      'delivery-2',
      payload,
    );

    expect(first.duplicate).toBe(false);
    expect(duplicate.duplicate).toBe(true);
    expect(mockSend.mock.calls.filter(call => call[0] === 'chatwoot-message')).toHaveLength(1);
    expect(startActivity).toHaveBeenCalledTimes(1);
  });

  it('does not create activity for an invalid webhook signature', async () => {
    const timestamp = String(Math.floor(Date.now() / 1000));

    await expect(
      service.acceptWebhook(tenantId, raw, 'sha256=invalid', timestamp, 'delivery-1', payload),
    ).rejects.toThrow('Invalid webhook signature');
    expect(startActivity).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('rolls back deduplication when the job cannot be queued, allowing a later delivery to retry', async () => {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = `sha256=${
      createHmac('sha256', 'test-signing-secret').update(`${timestamp}.`).update(raw).digest('hex')
    }`;

    mockSend.mockRejectedValueOnce(new Error('queue unavailable'));
    await expect(service.acceptWebhook(tenantId, raw, signature, timestamp, 'delivery-1', payload))
      .rejects.toThrow('Could not queue this webhook. Try again.');
    const retried = await service.acceptWebhook(
      tenantId,
      raw,
      signature,
      timestamp,
      'delivery-2',
      payload,
    );

    expect(retried.duplicate).toBe(false);
    expect(mockSend.mock.calls.filter(call => call[0] === 'chatwoot-message')).toHaveLength(2);
  });
});
