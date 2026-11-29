import { getChatwootConversationScope, getChatwootMessage, isAllowedInbox, isPublicIncomingMessage, loadRecentConversationHistory } from './conversation-context';

const tenantId = 'tenant-a';
const accountId = 'account-1';
const conversationId = 'conversation-10';

function event(overrides: Record<string, unknown> = {}) {
  return {
    event: 'message_created',
    id: 'message-1',
    content: 'A customer message',
    message_type: 0,
    private: false,
    account: { id: accountId },
    conversation: { id: conversationId, inbox_id: 'inbox-1' },
    inbox: { id: 'inbox-1' },
    ...overrides,
  };
}

describe('Chatwoot conversation context', () => {
  it('extracts a complete tenant, account, and conversation scope', () => {
    expect(getChatwootConversationScope(tenantId, event())).toEqual({
      tenantId,
      accountId,
      conversationId,
      inboxId: 'inbox-1',
      messageId: 'message-1',
    });
  });

  it('supports account and conversation identifiers nested in a message envelope', () => {
    expect(getChatwootConversationScope(tenantId, {
      message: {
        id: 'message-2',
        message_type: 'incoming',
        content: 'Nested event',
        conversation: { id: conversationId, account_id: accountId, inbox_id: 'inbox-1' },
      },
    })).toEqual({
      tenantId,
      accountId,
      conversationId,
      inboxId: 'inbox-1',
      messageId: 'message-2',
    });
  });

  it('rejects ambiguous or incomplete identifiers instead of guessing', () => {
    expect(getChatwootConversationScope(
      tenantId,
      event({
        conversation: { id: 'conversation-11' },
        conversation_id: 'conversation-10',
      }),
    )).toBeNull();
    expect(getChatwootConversationScope(tenantId, event({ account: undefined }))).toBeNull();
  });

  it('only accepts public incoming messages', () => {
    expect(isPublicIncomingMessage(getChatwootMessage(event()))).toBe(true);
    expect(isPublicIncomingMessage(getChatwootMessage(event({ private: true })))).toBe(false);
    expect(isPublicIncomingMessage(getChatwootMessage(event({ message_type: 1 })))).toBe(false);
  });

  it('fails closed when an inbox is selected but the event has no matching inbox', () => {
    expect(isAllowedInbox('inbox-1,inbox-2', 'inbox-2')).toBe(true);
    expect(isAllowedInbox(['inbox-1'], null)).toBe(false);
    expect(isAllowedInbox(['inbox-1'], 'inbox-2')).toBe(false);
  });

  it('queries only the requested tenant, account, and conversation', async () => {
    const fakeEvents = [
      {
        tenantId,
        accountId,
        conversationId,
        content: 'Older message in this conversation',
        message_type: '0',
      },
      {
        tenantId,
        accountId,
        conversationId,
        content: 'Newer message in this conversation',
        message_type: '1',
      },
      {
        tenantId,
        accountId,
        conversationId: 'conversation-11',
        content: 'Message from a different customer',
        message_type: '0',
      },
      {
        tenantId: 'tenant-b',
        accountId: 'account-2',
        conversationId,
        content: 'Message from a different tenant',
        message_type: '0',
      },
    ];

    const query = jest.fn(async (_sql: string, parameters: string[]) => ({
      rows: fakeEvents.filter(event =>
        event.tenantId === parameters[0]
        && event.accountId === parameters[1]
        && event.conversationId === parameters[2]
      ).reverse().map(({ content, message_type }) => ({ content, message_type })),
    }));
    const database = { query } as never;

    const history = await loadRecentConversationHistory(database, {
      tenantId,
      accountId,
      conversationId,
      inboxId: 'inbox-1',
      messageId: 'message-1',
    });

    const [sql, parameters] = query.mock.calls[0];

    expect(sql).toContain('tenant_id = $1');
    expect(sql).toContain(') = $2');
    expect(sql).toContain(') = $3');
    expect(sql).toContain("<> 'true'");
    expect(parameters).toEqual([tenantId, accountId, conversationId]);
    expect(history.map(message => message.content)).toEqual([
      'Older message in this conversation',
      'Newer message in this conversation',
    ]);
    expect(history.map(message => message.content).join(' ')).not.toContain('different customer');
    expect(history.map(message => message.content).join(' ')).not.toContain('different tenant');
  });
});
