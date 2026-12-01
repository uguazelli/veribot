import { getChatwootReplyIdentity, getExpectedAgentBotId } from './chatwoot-reply-identity';

describe('getChatwootReplyIdentity', () => {
  it('uses the Agent Bot token without client-supplied sender fields in Agent Bot mode', () => {
    expect(getChatwootReplyIdentity(
      { callbackMode: 'agent_bot', agentBotId: '7' },
      { apiToken: 'user-token', agentBotAccessToken: 'bot-token', agentBotId: '7' },
    )).toEqual({ token: 'bot-token', senderFields: {} });
  });

  it('preserves the existing sender path for legacy account-webhook connections', () => {
    expect(getChatwootReplyIdentity(
      { agentBotId: '7' },
      { apiToken: 'user-token', agentBotId: '7' },
    )).toEqual({
      token: 'user-token',
      senderFields: { sender_type: 'AgentBot', sender_id: '7' },
    });
  });
});

describe('getExpectedAgentBotId', () => {
  it('uses the discovered ID in Agent Bot mode and accepts numeric IDs', () => {
    expect(getExpectedAgentBotId({ callbackMode: 'agent_bot', agentBotId: '7' }, {})).toBe('7');
    expect(getExpectedAgentBotId({ agentBotId: 7 as unknown as string }, {})).toBe('7');
  });

  it('uses a legacy encrypted ID when no configured ID exists', () => {
    expect(getExpectedAgentBotId({}, { agentBotId: '7' })).toBe('7');
  });

  it('rejects missing, invalid, or contradictory bot identities', () => {
    expect(getExpectedAgentBotId({ callbackMode: 'agent_bot' }, { agentBotId: '7' })).toBeNull();
    expect(getExpectedAgentBotId({ agentBotId: '7' }, { agentBotId: '8' })).toBeNull();
    expect(getExpectedAgentBotId({ agentBotId: 'other' }, {})).toBeNull();
  });
});
