import { ChatwootApiClient, ChatwootApiError, ChatwootEndpointUnsupportedError, ChatwootInvalidResponseError, ChatwootNetworkError } from './chatwoot-api.client';

describe('ChatwootApiClient', () => {
  const client = new ChatwootApiClient();
  const baseUrl = 'https://chatwoot.example.com';

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('discovers accounts from the authenticated user profile', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          accounts: [{ id: 3, name: 'Support' }],
        }),
        { status: 200 },
      ),
    );

    await expect(client.listAccounts(baseUrl, 'user-token')).resolves.toEqual([
      { id: '3', name: 'Support' },
    ]);
    expect(fetchSpy).toHaveBeenCalledWith(
      `${baseUrl}/api/v1/profile`,
      expect.objectContaining({
        headers: { api_access_token: 'user-token' },
        redirect: 'error',
      }),
    );
  });

  it('identifies when account discovery is unsupported', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response(null, { status: 404 }));

    await expect(client.listAccounts(baseUrl, 'user-token'))
      .rejects.toBeInstanceOf(ChatwootEndpointUnsupportedError);
  });

  it('keeps invalid user-token responses distinguishable', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response(null, { status: 401 }));

    await expect(client.listAccounts(baseUrl, 'agent-bot-token'))
      .rejects.toMatchObject({ status: 401 });
  });

  it('lists inboxes and discovers their assigned Agent Bot', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            payload: [{ id: 12, name: 'WhatsApp', channel_type: 'Channel::Whatsapp' }],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            agent_bot: {
              id: 7,
              name: 'VeriBot',
              access_token: 'sensitive-bot-token',
              secret: 'sensitive-webhook-secret',
            },
          }),
          { status: 200 },
        ),
      );

    const inboxes = await client.listInboxes(baseUrl, '3', 'user-token');
    const agentBot = await client.getInboxAgentBot(baseUrl, '3', inboxes[0].id, 'user-token');

    expect(inboxes).toEqual([{ id: '12', name: 'WhatsApp', channel: 'WhatsApp' }]);
    expect(agentBot).toEqual({ id: '7', name: 'VeriBot' });
    expect(fetchSpy).toHaveBeenNthCalledWith(
      2,
      `${baseUrl}/api/v1/accounts/3/inboxes/12/agent_bot`,
      expect.any(Object),
    );
  });

  it('treats an unassigned inbox as having no Agent Bot', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response(null, { status: 404 }));

    await expect(client.getInboxAgentBot(baseUrl, '3', '12', 'user-token'))
      .resolves.toBeNull();
  });

  it('recognizes the empty Agent Bot response for an unassigned inbox', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ agent_bot: {} }), { status: 200 }),
    );

    await expect(client.getInboxAgentBot(baseUrl, '3', '12', 'user-token'))
      .resolves.toBeNull();
  });

  it('reads the assignee type and ID from Chatwoot conversation metadata', async () => {
    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({
        id: 12,
        account_id: 3,
        inbox_id: 9,
        meta: { assignee_type: 'AgentBot', assignee: { id: 7, name: 'VeriBot' } },
      })),
    );

    await expect(client.getConversationOwner(baseUrl, '3', '12', '9', 'user-token'))
      .resolves.toEqual({ type: 'agent_bot', id: '7' });
    expect(fetchSpy).toHaveBeenCalledWith(
      `${baseUrl}/api/v1/accounts/3/conversations/12`,
      expect.objectContaining({
        headers: { api_access_token: 'user-token' },
        redirect: 'error',
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it.each([
    {
      account_id: 4,
      id: 12,
      inbox_id: 9,
      meta: { assignee_type: 'AgentBot', assignee: { id: 7 } },
    },
    {
      account_id: 3,
      id: 13,
      inbox_id: 9,
      meta: { assignee_type: 'AgentBot', assignee: { id: 7 } },
    },
    {
      account_id: 3,
      id: 12,
      inbox_id: 10,
      meta: { assignee_type: 'AgentBot', assignee: { id: 7 } },
    },
    { account_id: 3, id: 12, inbox_id: 9, meta: { assignee: { type: 'User', id: 1 } } },
    { account_id: 3, id: 12, inbox_id: 9, meta: { assignee_type: 'AgentBot', assignee: {} } },
  ])('rejects mismatched scope or incomplete ownership metadata', async body => {
    jest.spyOn(global, 'fetch').mockResolvedValue(new Response(JSON.stringify(body)));

    await expect(client.getConversationOwner(baseUrl, '3', '12', '9', 'user-token'))
      .rejects.toBeInstanceOf(ChatwootInvalidResponseError);
  });

  it('does not follow redirects with Chatwoot credentials', async () => {
    jest.spyOn(global, 'fetch').mockRejectedValue(new Error('redirect rejected'));

    await expect(client.listAccounts(baseUrl, 'user-token'))
      .rejects.toBeInstanceOf(ChatwootNetworkError);
  });

  it('retains upstream HTTP status without exposing the response body', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue(
      new Response('private upstream detail', {
        status: 403,
      }),
    );

    await expect(client.listInboxes(baseUrl, '3', 'user-token'))
      .rejects.toBeInstanceOf(ChatwootApiError);
  });
});
