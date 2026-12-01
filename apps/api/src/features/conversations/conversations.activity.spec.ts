import { client, decrypt, integration } from '../../worker/context';
import { recordActivity } from '../bot-activity/activity-recorder';
import { releaseTokenBudget, reserveTokenBudget, settleTokenBudget } from '../assistant/token-budget';
import { generateGroundedReply } from './reply-generation';
import { processMessage } from './conversations.worker';

jest.mock(
  '../../worker/context',
  () => ({ client: jest.fn(), decrypt: jest.fn(), integration: jest.fn() }),
);
jest.mock('../bot-activity/activity-recorder', () => ({
  recordActivity: jest.fn(async () => undefined),
  handoffMessage: jest.fn(() => 'No indexed knowledge was available for this request.'),
}));
jest.mock('../assistant/token-budget', () => ({
  reserveTokenBudget: jest.fn(),
  settleTokenBudget: jest.fn(),
  releaseTokenBudget: jest.fn(),
}));
jest.mock('./reply-generation', () => ({ generateGroundedReply: jest.fn() }));

const data = {
  tenantId: 'a0000000-0000-4000-8000-000000000001',
  activityId: 'activity-id',
  connectionRevision: 1,
  payload: {
    id: 7,
    message_type: 0,
    content: 'Customer message',
    account: { id: 1 },
    conversation: { id: 2, inbox_id: 3, contact_id: 4 },
  },
};

const botOwner = () => ({ assignee_type: 'AgentBot', assignee: { id: 7 } });
const humanOwner = () => ({ assignee_type: 'User', assignee: { id: 17 } });

describe('Chatwoot activity and ownership', () => {
  let active: boolean;
  let channel: string;
  let revision: number;
  let inboxEnabled: boolean;
  let chatConfig: Record<string, any>;
  let secrets: Record<string, string>;
  let owner: Record<string, unknown>;
  let fetchSpy: jest.SpyInstance;
  const previousPlatformKey = process.env.PLATFORM_OPENAI_API_KEY;
  const query = jest.fn(async (sql: string) => {
    if (sql.includes('SELECT active,active_channel,connection_revision')) {
      return {
        rows: [{
          active,
          active_channel: channel,
          connection_revision: revision,
          request_token_limit: 1000,
        }],
        rowCount: 1,
      };
    }
    if (sql.includes('SELECT config FROM integrations')) {
      return { rows: [{ config: { ...chatConfig } }], rowCount: 1 };
    }
    if (sql.includes('SELECT enabled FROM inboxes')) {
      return { rows: [{ enabled: inboxEnabled }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
  const connection = { query, release: jest.fn() };
  const response = () =>
    new Response(
      JSON.stringify({
        id: 2,
        account_id: 1,
        inbox_id: 3,
        meta: owner,
      }),
      { status: 200 },
    );
  const run = () => processMessage({ id: 'job', data, retryCount: 0 } as never);
  const events = () => (recordActivity as jest.Mock).mock.calls.map(call => call[2]);
  const requests = (method: 'GET' | 'POST') =>
    fetchSpy.mock.calls.filter(call => (call[1]?.method || 'GET') === method);

  beforeEach(() => {
    jest.clearAllMocks();
    active = true;
    channel = 'chatwoot';
    revision = 1;
    inboxEnabled = true;
    chatConfig = {
      baseUrl: 'https://chatwoot.invalid',
      accountId: '1',
      inboxIds: ['3'],
      callbackMode: 'agent_bot',
      agentBotId: '7',
    };
    secrets = { userApiToken: 'fake-user-token', agentBotAccessToken: 'fake-bot-token' };
    owner = botOwner();
    process.env.PLATFORM_OPENAI_API_KEY = 'isolated-test-key';
    (client as jest.Mock).mockResolvedValue(connection);
    (integration as jest.Mock).mockImplementation(async (_tenant: string, provider: string) =>
      provider === 'chatwoot'
        ? { config: { ...chatConfig }, encrypted_secret: 'encrypted' }
        : { config: { aiMode: 'platform' } }
    );
    (decrypt as jest.Mock).mockImplementation(() => JSON.stringify(secrets));
    (reserveTokenBudget as jest.Mock).mockResolvedValue({ id: 'reservation', reservedTokens: 500 });
    (generateGroundedReply as jest.Mock).mockResolvedValue({
      status: 'answered',
      reply: 'Hello from the assistant.',
      tokens: 20,
    });
    fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (_url, options) =>
      options?.method === 'POST' ? new Response('', { status: 200 }) : response()
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (previousPlatformKey === undefined) delete process.env.PLATFORM_OPENAI_API_KEY;
    else process.env.PLATFORM_OPENAI_API_KEY = previousPlatformKey;
  });

  it('checks bot ownership before generation and again immediately before sending', async () => {
    (reserveTokenBudget as jest.Mock).mockResolvedValueOnce({
      id: 'reservation',
      reservedTokens: 2000,
    });
    await run();

    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(requests('GET')).toHaveLength(2);
    expect(requests('POST')).toHaveLength(1);
    expect(fetchSpy.mock.invocationCallOrder[0]).toBeLessThan(
      (reserveTokenBudget as jest.Mock).mock.invocationCallOrder[0],
    );
    expect((generateGroundedReply as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(
      fetchSpy.mock.invocationCallOrder[1],
    );
    expect(requests('GET')[0][1]).toEqual(expect.objectContaining({
      headers: { api_access_token: 'fake-user-token' },
      redirect: 'error',
    }));
    expect(requests('POST')[0][1].headers.api_access_token).toBe('fake-bot-token');
    expect(generateGroundedReply).toHaveBeenCalledWith(
      expect.objectContaining({ maxTotalTokens: 2000 }),
    );
    expect(settleTokenBudget).toHaveBeenCalledWith(connection, data.tenantId, 'reservation', 20);
    expect(events()).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'generated', reply: 'Hello from the assistant.' }),
      expect.objectContaining({
        status: 'delivered',
        message: expect.stringContaining('Accepted by Chatwoot'),
      }),
    ]));
  });

  it.each([
    ['a human agent', humanOwner(), 'human agent'],
    ['no assignee', {}, 'no assigned bot'],
    ['another bot', { assignee_type: 'AgentBot', assignee: { id: 8 } }, 'Another bot'],
  ])('skips AI and quota when %s owns the conversation', async (_case, assignee, message) => {
    owner = assignee;

    await run();

    expect(reserveTokenBudget).not.toHaveBeenCalled();
    expect(generateGroundedReply).not.toHaveBeenCalled();
    expect(requests('POST')).toHaveLength(0);
    expect(events()).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'skipped', message: expect.stringContaining(message) }),
    ]));
  });

  it.each([
    ['no assignee type', { assignee: { id: 7 } }],
    ['an unknown assignee type', { assignee_type: 'Other', assignee: { id: 7 } }],
    ['a bot with no ID', { assignee_type: 'AgentBot', assignee: {} }],
  ])('fails safely for %s', async (_case, assignee) => {
    owner = assignee;

    await run();

    expect(reserveTokenBudget).not.toHaveBeenCalled();
    expect(generateGroundedReply).not.toHaveBeenCalled();
    expect(requests('POST')).toHaveLength(0);
    expect(events()).toEqual(expect.arrayContaining([
      expect.objectContaining({
        status: 'failed',
        message: expect.stringContaining('unsupported'),
      }),
    ]));
  });

  it.each([401, 403, 404, 500])('fails closed on an ownership HTTP %s response', async status => {
    fetchSpy.mockResolvedValueOnce(new Response('sensitive upstream details', { status }));

    await run();

    expect(reserveTokenBudget).not.toHaveBeenCalled();
    expect(generateGroundedReply).not.toHaveBeenCalled();
    expect(requests('POST')).toHaveLength(0);
    expect(events()).toEqual(expect.arrayContaining([
      expect.objectContaining({
        status: 'failed',
        message: expect.stringContaining(`HTTP ${status}`),
      }),
    ]));
    expect(JSON.stringify(events())).not.toContain('sensitive upstream details');
  });

  it.each(['timeout', 'redirect'])('fails closed without exposing a %s error', async name => {
    fetchSpy.mockRejectedValueOnce(new Error(`${name} containing a secret token`));

    await expect(run()).resolves.toBeUndefined();
    expect(generateGroundedReply).not.toHaveBeenCalled();
    expect(requests('POST')).toHaveLength(0);
    expect(events()).toEqual(expect.arrayContaining([
      expect.objectContaining({
        status: 'failed',
        message: expect.stringContaining('Could not reach'),
      }),
    ]));
    expect(JSON.stringify(events())).not.toContain('secret token');
  });

  it('fails closed on invalid JSON and on a response for another conversation', async () => {
    fetchSpy.mockResolvedValueOnce(new Response('not JSON'));
    await run();
    expect(generateGroundedReply).not.toHaveBeenCalled();
    expect(events()).toEqual(expect.arrayContaining([
      expect.objectContaining({
        status: 'failed',
        message: expect.stringContaining('unsupported'),
      }),
    ]));

    jest.clearAllMocks();
    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify({
        id: 999,
        account_id: 1,
        inbox_id: 3,
        meta: botOwner(),
      })),
    );
    await run();
    expect(generateGroundedReply).not.toHaveBeenCalled();
    expect(requests('POST')).toHaveLength(0);
  });

  it('rejects a missing or contradictory configured bot ID before contacting Chatwoot', async () => {
    delete chatConfig.agentBotId;
    await run();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(generateGroundedReply).not.toHaveBeenCalled();
    expect(events()).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'failed', message: expect.stringContaining('Reconnect') }),
    ]));

    jest.clearAllMocks();
    chatConfig.agentBotId = '7';
    secrets.agentBotId = '8';
    await run();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(reserveTokenBudget).not.toHaveBeenCalled();
  });

  it('supports a legacy bot ID stored only in encrypted secrets', async () => {
    delete chatConfig.callbackMode;
    delete chatConfig.agentBotId;
    secrets = { apiToken: 'legacy-user-token', agentBotId: '7' };

    await run();

    expect(requests('POST')).toHaveLength(1);
    const sent = JSON.parse(requests('POST')[0][1].body);

    expect(sent).toEqual(expect.objectContaining({ sender_type: 'AgentBot', sender_id: '7' }));
    expect(requests('POST')[0][1].headers.api_access_token).toBe('legacy-user-token');
  });

  it.each([
    ['a human takes over', humanOwner()],
    ['the bot is unassigned', {}],
    ['another bot takes over', { assignee_type: 'AgentBot', assignee: { id: 8 } }],
  ])(
    'does not send when %s during generation and settles actual usage',
    async (_case, newOwner) => {
      (generateGroundedReply as jest.Mock).mockImplementationOnce(async () => {
        owner = newOwner;
        return { status: 'answered', reply: 'Generated reply', tokens: 20 };
      });

      await run();

      expect(requests('GET')).toHaveLength(2);
      expect(requests('POST')).toHaveLength(0);
      expect(settleTokenBudget).toHaveBeenCalledWith(connection, data.tenantId, 'reservation', 20);
      expect(releaseTokenBudget).not.toHaveBeenCalled();
      expect(events()).toEqual(
        expect.arrayContaining([expect.objectContaining({ status: 'skipped' })]),
      );
    },
  );

  it('handles a human takeover while an AI request is still in flight', async () => {
    let startGeneration: () => void = () => undefined;
    let finishGeneration: (value: unknown) => void = () => undefined;
    const started = new Promise<void>(resolve => {
      startGeneration = resolve;
    });
    const generated = new Promise(resolve => {
      finishGeneration = resolve;
    });

    (generateGroundedReply as jest.Mock).mockImplementationOnce(() => {
      startGeneration();
      return generated;
    });

    const processing = run();

    await started;
    owner = humanOwner();
    finishGeneration({ status: 'answered', reply: 'Generated reply', tokens: 20 });
    await processing;

    expect(requests('POST')).toHaveLength(0);
    expect(settleTokenBudget).toHaveBeenCalledWith(connection, data.tenantId, 'reservation', 20);
    expect(events()).toEqual(expect.arrayContaining([
      expect.objectContaining({
        status: 'skipped',
        message: expect.stringContaining('human agent'),
      }),
    ]));
  });

  it('allows a future message after the configured bot takes ownership again', async () => {
    owner = humanOwner();
    await run();
    expect(generateGroundedReply).not.toHaveBeenCalled();

    owner = botOwner();
    await run();
    expect(generateGroundedReply).toHaveBeenCalledTimes(1);
    expect(requests('POST')).toHaveLength(1);
  });

  it('stops before reserving tokens if the inbox is disabled during the first check', async () => {
    fetchSpy.mockImplementationOnce(async () => {
      inboxEnabled = false;
      return response();
    });

    await run();

    expect(reserveTokenBudget).not.toHaveBeenCalled();
    expect(generateGroundedReply).not.toHaveBeenCalled();
    expect(requests('POST')).toHaveLength(0);
  });

  it.each(['workspace', 'channel', 'revision', 'inbox'])(
    'stops if the %s changes during generation',
    async change => {
      (generateGroundedReply as jest.Mock).mockImplementationOnce(async () => {
        if (change === 'workspace') active = false;
        if (change === 'channel') channel = 'direct_api';
        if (change === 'revision') revision = 2;
        if (change === 'inbox') inboxEnabled = false;
        return { status: 'answered', reply: 'Generated reply', tokens: 20 };
      });

      await run();

      expect(requests('POST')).toHaveLength(0);
      expect(settleTokenBudget).toHaveBeenCalledWith(connection, data.tenantId, 'reservation', 20);
      expect(events()).toEqual(
        expect.arrayContaining([expect.objectContaining({ status: 'skipped' })]),
      );
    },
  );

  it('fails closed if ownership cannot be rechecked after generation', async () => {
    fetchSpy.mockResolvedValueOnce(response()).mockRejectedValueOnce(new Error('secret'));

    await run();

    expect(requests('POST')).toHaveLength(0);
    expect(settleTokenBudget).toHaveBeenCalledWith(connection, data.tenantId, 'reservation', 20);
    expect(events()).toEqual(
      expect.arrayContaining([expect.objectContaining({ status: 'failed' })]),
    );
    expect(JSON.stringify(events())).not.toContain('secret');
  });

  it('reports Chatwoot delivery rejection without exposing the response body', async () => {
    fetchSpy.mockResolvedValueOnce(response()).mockResolvedValueOnce(response())
      .mockResolvedValueOnce(new Response('sensitive upstream details', { status: 403 }));

    await run();

    expect(events()).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'failed', message: expect.stringContaining('HTTP 403') }),
    ]));
    expect(JSON.stringify(events())).not.toContain('sensitive upstream details');
  });

  it('records an uncertain send without retrying it automatically', async () => {
    fetchSpy.mockResolvedValueOnce(response()).mockResolvedValueOnce(response())
      .mockRejectedValueOnce(new Error('network failure containing a token'));

    await expect(run()).resolves.toBeUndefined();
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(events()).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'delivery_unconfirmed' }),
    ]));
    expect(JSON.stringify(events())).not.toContain('network failure containing a token');
  });

  it('records a paused workspace before contacting any provider', async () => {
    active = false;
    await run();
    expect(integration).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(events()).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'skipped', message: expect.stringContaining('paused') }),
    ]));
  });

  it('records a disabled inbox before contacting any provider', async () => {
    inboxEnabled = false;
    await run();
    expect(integration).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(events()).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'skipped', message: expect.stringContaining('inbox') }),
    ]));
  });

  it('records quota and missing-knowledge stops', async () => {
    (reserveTokenBudget as jest.Mock).mockResolvedValueOnce(null);
    await run();
    expect(events()).toEqual(expect.arrayContaining([
      expect.objectContaining({
        status: 'skipped',
        message: expect.stringContaining('token limit'),
      }),
    ]));
    expect(generateGroundedReply).not.toHaveBeenCalled();

    jest.clearAllMocks();
    (reserveTokenBudget as jest.Mock).mockResolvedValue({ id: 'reservation', reservedTokens: 500 });
    (generateGroundedReply as jest.Mock).mockResolvedValue({
      status: 'needs_human',
      reply: null,
      tokens: 10,
      reason: 'knowledge_missing',
    });
    await run();
    expect(events()).toEqual(expect.arrayContaining([
      expect.objectContaining({
        status: 'needs_human',
        message: expect.stringContaining('knowledge'),
      }),
    ]));
    expect(requests('POST')).toHaveLength(0);
  });
});
