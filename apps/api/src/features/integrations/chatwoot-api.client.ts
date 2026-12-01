export type ChatwootAccount = {
  id: string;
  name: string;
};

export type ChatwootInbox = {
  id: string;
  name: string;
  channel: string;
};

export type ChatwootAgentBot = {
  id: string;
  name: string;
};

export type ChatwootConversationOwner =
  | { type: 'agent_bot'; id: string; }
  | { type: 'human'; }
  | { type: 'unassigned'; };

export class ChatwootApiError extends Error {
  constructor(readonly status: number, readonly endpoint: string) {
    super(`Chatwoot request failed (${status})`);
  }
}

export class ChatwootEndpointUnsupportedError extends Error {
  constructor() {
    super('Chatwoot account discovery is not supported by this installation.');
  }
}

export class ChatwootNetworkError extends Error {
  constructor() {
    super('Chatwoot could not be reached.');
  }
}

export class ChatwootInvalidResponseError extends Error {
  constructor() {
    super('Chatwoot returned an unsupported response.');
  }
}

export class ChatwootApiClient {
  async listAccounts(baseUrl: string, userApiToken: string): Promise<ChatwootAccount[]> {
    let body: any;

    try {
      body = await this.get(baseUrl, '/api/v1/profile', userApiToken);
    } catch (error) {
      if (
        error instanceof ChatwootApiError
        && [404, 405].includes(error.status)
      ) throw new ChatwootEndpointUnsupportedError();
      throw error;
    }

    if (!Array.isArray(body?.accounts)) throw new ChatwootEndpointUnsupportedError();

    return body.accounts
      .filter((account: any) => account && account.id !== undefined)
      .map((account: any) => ({
        id: String(account.id),
        name: String(account.name || `Account ${account.id}`),
      }));
  }

  async listInboxes(
    baseUrl: string,
    accountId: string,
    userApiToken: string,
  ): Promise<ChatwootInbox[]> {
    const body = await this.get(
      baseUrl,
      `/api/v1/accounts/${encodeURIComponent(accountId)}/inboxes`,
      userApiToken,
    );
    const inboxes = Array.isArray(body)
      ? body
      : Array.isArray(body?.payload)
      ? body.payload
      : null;

    if (!inboxes) throw new ChatwootInvalidResponseError();

    return inboxes
      .filter((inbox: any) => inbox && inbox.id !== undefined)
      .map((inbox: any) => ({
        id: String(inbox.id),
        name: String(inbox.name || `Inbox ${inbox.id}`),
        channel: this.channelName(inbox),
      }));
  }

  async getInboxAgentBot(
    baseUrl: string,
    accountId: string,
    inboxId: string,
    userApiToken: string,
  ): Promise<ChatwootAgentBot | null> {
    let body: any;

    try {
      body = await this.get(
        baseUrl,
        `/api/v1/accounts/${encodeURIComponent(accountId)}/inboxes/${
          encodeURIComponent(inboxId)
        }/agent_bot`,
        userApiToken,
        true,
      );
    } catch (error) {
      if (error instanceof ChatwootApiError && error.status === 404) return null;
      throw error;
    }

    const bot = body?.agent_bot || body?.payload || body;

    if (!bot || bot.id === undefined) return null;

    return {
      id: String(bot.id),
      name: String(bot.name || `Agent Bot ${bot.id}`),
    };
  }

  async getConversationOwner(
    baseUrl: string,
    accountId: string,
    conversationId: string,
    inboxId: string | null,
    userApiToken: string,
  ): Promise<ChatwootConversationOwner> {
    const body = await this.get(
      baseUrl,
      `/api/v1/accounts/${encodeURIComponent(accountId)}/conversations/${
        encodeURIComponent(conversationId)
      }`,
      userApiToken,
    );

    if (
      !body || typeof body !== 'object'
      || String(body.account_id ?? '') !== accountId
      || String(body.id ?? '') !== conversationId
      || (inboxId !== null && String(body.inbox_id ?? '') !== inboxId)
      || !body.meta || typeof body.meta !== 'object'
    ) throw new ChatwootInvalidResponseError();

    const { assignee_type: type, assignee } = body.meta;

    if (type === 'User') return { type: 'human' };
    if (type === undefined || type === null) {
      if (assignee === undefined || assignee === null) return { type: 'unassigned' };
      throw new ChatwootInvalidResponseError();
    }

    if (type !== 'AgentBot' || !assignee || typeof assignee !== 'object') {
      throw new ChatwootInvalidResponseError();
    }

    const id = String(assignee.id ?? '').trim();

    if (!/^[1-9]\d*$/.test(id)) throw new ChatwootInvalidResponseError();

    return { type: 'agent_bot', id };
  }

  private async get(
    baseUrl: string,
    endpoint: string,
    userApiToken: string,
    allowNoContent = false,
  ) {
    let response: Response;

    try {
      response = await fetch(`${baseUrl}${endpoint}`, {
        headers: { api_access_token: userApiToken },
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
      });
    } catch {
      throw new ChatwootNetworkError();
    }

    if (response.status === 204 && allowNoContent) return null;
    if (!response.ok) throw new ChatwootApiError(response.status, endpoint);

    try {
      return await response.json();
    } catch {
      throw new ChatwootInvalidResponseError();
    }
  }

  private channelName(inbox: Record<string, any>) {
    const type = String(inbox.channel_type || inbox.channel || '').toLowerCase();

    if (type.includes('whatsapp')) return 'WhatsApp';
    if (type.includes('telegram')) return 'Telegram';
    if (type.includes('email')) return 'Email';

    return String(inbox.channel_type || 'Chatwoot');
  }
}
