import { Session } from '../auth/auth';
import { ChatwootApiClient, ChatwootApiError, ChatwootEndpointUnsupportedError } from '../integrations/chatwoot-api.client';
import { PortalService } from './portal.service';

describe('PortalService Chatwoot discovery', () => {
  const session = { tenantId: 'tenant-1', role: 'tenant_admin' } as Session;

  function createService(
    accounts: unknown = [],
    inboxes: unknown = [],
    agentBot: unknown = null,
    currentIntegration: unknown = null,
  ) {
    const db = {
      tenant: jest.fn(async (_tenantId: string, operation: (client: any) => unknown) => {
        const client = {
          query: jest.fn(async (query: string) => {
            if (query.includes('SELECT config,encrypted_secret')) {
              return { rows: currentIntegration ? [currentIntegration] : [] };
            }
            if (query.includes('SELECT external_id,enabled')) return { rows: [] };
            return { rows: [] };
          }),
        };

        return operation(client);
      }),
    };
    const chatwootApi = {
      listAccounts: jest.fn().mockResolvedValue(accounts),
      listInboxes: jest.fn().mockResolvedValue(inboxes),
      getInboxAgentBot: jest.fn().mockResolvedValue(agentBot),
    };

    return {
      service: new PortalService(db as any, chatwootApi as unknown as ChatwootApiClient),
      db,
      chatwootApi,
    };
  }

  it('auto-selects the only accessible account and reports the assigned bot', async () => {
    const { service, chatwootApi } = createService(
      [{ id: '3', name: 'Support' }],
      [{ id: '12', name: 'WhatsApp', channel: 'WhatsApp' }],
      { id: '7', name: 'VeriBot' },
    );

    const result = await service.discoverChatwoot(session, {
      config: { baseUrl: 'https://chatwoot.example.com' },
      userApiToken: 'user-token',
    });

    expect(result).toMatchObject({
      accountDiscoverySupported: true,
      selectedAccountId: '3',
      selectedAccountName: 'Support',
      inboxes: [{
        id: '12',
        name: 'WhatsApp',
        agentBot: { id: '7', name: 'VeriBot' },
      }],
    });
    expect(chatwootApi.listInboxes).toHaveBeenCalledWith(
      'https://chatwoot.example.com',
      '3',
      'user-token',
    );
  });

  it('requires an explicit selection when a user can access multiple accounts', async () => {
    const { service, chatwootApi } = createService([
      { id: '3', name: 'Support' },
      { id: '5', name: 'Sales' },
    ]);

    const result = await service.discoverChatwoot(session, {
      config: { baseUrl: 'https://chatwoot.example.com' },
      userApiToken: 'user-token',
    });

    expect(result).toMatchObject({
      needsAccountSelection: true,
      selectedAccountId: null,
      accounts: [
        { id: '3', name: 'Support' },
        { id: '5', name: 'Sales' },
      ],
    });
    expect(chatwootApi.listInboxes).not.toHaveBeenCalled();
  });

  it('allows a manual account ID only when profile account discovery is unsupported', async () => {
    const { service, chatwootApi } = createService([], [
      { id: '12', name: 'WhatsApp', channel: 'WhatsApp' },
    ]);

    chatwootApi.listAccounts.mockRejectedValue(new ChatwootEndpointUnsupportedError());

    const fallback = await service.discoverChatwoot(session, {
      config: { baseUrl: 'https://chatwoot.example.com' },
      userApiToken: 'user-token',
    });
    const result = await service.discoverChatwoot(session, {
      config: { baseUrl: 'https://chatwoot.example.com', accountId: '3' },
      userApiToken: 'user-token',
    });

    expect(fallback).toMatchObject({ needsManualAccountId: true, inboxes: [] });
    expect(result).toMatchObject({
      accountDiscoverySupported: false,
      needsManualAccountId: false,
      selectedAccountId: '3',
    });
    expect(chatwootApi.listInboxes).toHaveBeenCalledWith(
      'https://chatwoot.example.com',
      '3',
      'user-token',
    );
  });

  it('explains that inbox discovery needs a user token when Chatwoot returns 401', async () => {
    const { service, chatwootApi } = createService();

    chatwootApi.listAccounts.mockRejectedValue(new ChatwootApiError(401, '/api/v1/profile'));

    await expect(service.discoverChatwoot(session, {
      config: { baseUrl: 'https://chatwoot.example.com' },
      userApiToken: 'agent-bot-token',
    })).rejects.toThrow(/Agent Bot token cannot load accounts or inboxes/);
  });

  it('requires the new Agent Bot secret when migrating an older account-webhook connection', async () => {
    const { service, chatwootApi } = createService(
      [],
      [],
      null,
      {
        config: { baseUrl: 'https://chatwoot.example.com', accountId: '3' },
        encrypted_secret: 'legacy-encrypted-secret',
      },
    );

    jest.spyOn(service, 'decrypt').mockReturnValue(JSON.stringify({
      apiToken: 'saved-user-token',
      webhookSecret: 'old-account-webhook-secret',
    }));

    await expect(service.saveIntegration(session, 'chatwoot', {
      config: { baseUrl: 'https://chatwoot.example.com', accountId: '3', inboxIds: ['12'] },
      agentBotAccessToken: 'new-agent-bot-token',
    })).rejects.toThrow(/webhook secret are required/);
    expect(chatwootApi.listAccounts).not.toHaveBeenCalled();
  });
});
