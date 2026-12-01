type ChatwootReplyConfig = {
  callbackMode?: string;
  agentBotId?: string;
};

type ChatwootReplySecrets = {
  apiToken?: string;
  agentBotAccessToken?: string;
  agentBotId?: string;
};

export function getExpectedAgentBotId(
  config: ChatwootReplyConfig,
  secrets: ChatwootReplySecrets,
) {
  const configuredId = String(config.agentBotId || '').trim();
  const legacyId = String(secrets.agentBotId || '').trim();

  if (configuredId && legacyId && configuredId !== legacyId) return null;

  const id = config.callbackMode === 'agent_bot' ? configuredId : legacyId || configuredId;

  return /^[1-9]\d*$/.test(id) ? id : null;
}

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
