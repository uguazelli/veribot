import { getChatwootReplyIdentity } from './chatwoot-reply-identity';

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
