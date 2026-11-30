type ChatwootReplyConfig = {
  callbackMode?: string;
  agentBotId?: string;
};

type ChatwootReplySecrets = {
  apiToken?: string;
  agentBotAccessToken?: string;
  agentBotId?: string;
};

export function getChatwootReplyIdentity(
  config: ChatwootReplyConfig,
  secrets: ChatwootReplySecrets,
) {
  if (config.callbackMode === 'agent_bot') {
    return {
      token: secrets.agentBotAccessToken || '',
      senderFields: {},
    };
  }

  return {
    token: secrets.apiToken || '',
    senderFields: {
      sender_type: 'AgentBot',
      sender_id: secrets.agentBotId || config.agentBotId,
    },
  };
}
