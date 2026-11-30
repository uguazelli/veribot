import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Check, CircleHelp, Cloud, Link2, LoaderCircle, MessageSquareText, Radio, ShieldCheck, Unplug } from 'lucide-react';
import { api } from '../../shared/api/client';
import './AssistantChannelPage.css';

type Account = { id: string; name: string; };
type AgentBot = { id: string; name: string; };
type Inbox = {
  id: string;
  name: string;
  channel: string;
  agentBot: AgentBot | null;
  selected: boolean;
};

type Props = {
  setup: any;
  refresh: () => Promise<void>;
  notice: (message: string) => void;
  setSection: (section: string) => void;
};

export function AssistantChannelPage({ setup, refresh, notice, setSection }: Props) {
  const integration = setup?.integrations?.find((item: any) => item.provider === 'chatwoot');
  const isConnected = integration?.status === 'connected';
  const isActive = setup?.tenant?.active_channel === 'chatwoot';
  const isAgentBotConnection = integration?.config?.callbackMode === 'agent_bot';
  const [baseUrl, setBaseUrl] = useState('https://app.chatwoot.com');
  const [accountId, setAccountId] = useState('');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountDiscoverySupported, setAccountDiscoverySupported] = useState<boolean | null>(null);
  const [userApiToken, setUserApiToken] = useState('');
  const [agentBotAccessToken, setAgentBotAccessToken] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [inboxes, setInboxes] = useState<Inbox[]>([]);
  const [loadingInboxes, setLoadingInboxes] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selectingChannel, setSelectingChannel] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setBaseUrl(integration?.config?.baseUrl || 'https://app.chatwoot.com');
    setAccountId(integration?.config?.accountId || '');
    setAccounts([]);
    setAccountDiscoverySupported(null);
    setInboxes([]);
  }, [
    integration?.config?.baseUrl,
    integration?.config?.accountId,
  ]);

  const progress = useMemo(() => {
    const complete = 1
      + Number(Boolean(setup?.tenant?.active_channel))
      + Number(
        setup?.integrations?.some((item: any) =>
          item.provider === 'openai' && item.status === 'connected'
        ),
      )
      + Number(
        Boolean(
          setup?.integrations?.some((item: any) =>
            item.provider === 'hubspot' && item.status === 'connected'
          ),
        ),
      )
      + Number(
        Boolean(
          setup?.integrations?.some((item: any) =>
            item.provider === 'chatwoot' && item.status === 'connected'
          ),
        ),
      );

    return Math.round(complete / 5 * 100);
  }, [setup]);

  const discoverInboxes = useCallback(async (silent = false, requestedAccountId = accountId) => {
    setLoadingInboxes(true);
    setError('');

    try {
      const result = await api('/api/integrations/chatwoot/discover', {
        method: 'POST',
        body: JSON.stringify({
          config: { baseUrl, accountId: requestedAccountId },
          userApiToken,
        }),
      });

      setAccounts(result.accounts || []);
      setAccountDiscoverySupported(Boolean(result.accountDiscoverySupported));
      setAccountId(result.selectedAccountId || '');
      setInboxes(result.inboxes || []);
      if (!silent) notice(`Loaded ${result.inboxes?.length || 0} inboxes from Chatwoot`);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not load Chatwoot inboxes.';

      setError(message);
    } finally {
      setLoadingInboxes(false);
    }
  }, [accountId, baseUrl, notice, userApiToken]);

  async function saveChatwoot() {
    setSaving(true);
    setError('');

    try {
      await api('/api/integrations/chatwoot', {
        method: 'PUT',
        body: JSON.stringify({
          config: {
            baseUrl,
            accountId,
            inboxIds: inboxes.filter(inbox => inbox.selected).map(inbox => inbox.id),
          },
          userApiToken,
          agentBotAccessToken,
          webhookSecret,
        }),
      });
      setUserApiToken('');
      setAgentBotAccessToken('');
      setWebhookSecret('');
      await refresh();
      notice('Chatwoot settings saved securely');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save Chatwoot settings.');
    } finally {
      setSaving(false);
    }
  }

  async function activate(channel: 'chatwoot' | 'direct_api' | null) {
    setSelectingChannel(true);
    setError('');

    try {
      await api('/api/tenant/channel', {
        method: 'PUT',
        body: JSON.stringify({ channel }),
      });
      await refresh();
      notice(
        channel
          ? `${channel === 'chatwoot' ? 'Chatwoot' : 'Direct API'} is now active`
          : 'Assistant paused',
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not change the active channel.');
    } finally {
      setSelectingChannel(false);
    }
  }

  const selectedInboxes = inboxes.filter(inbox => inbox.selected).length;
  const selectedInboxRecords = inboxes.filter(inbox => inbox.selected);
  const selectedAgentBotIds = new Set(
    selectedInboxRecords.flatMap(inbox => inbox.agentBot ? [inbox.agentBot.id] : []),
  );
  const selectedInboxesReady = selectedInboxes > 0
    && selectedInboxRecords.every(inbox => inbox.agentBot)
    && selectedAgentBotIds.size === 1;
  const webhookUrl = setup?.chatwootWebhookUrl || '';

  return (
    <div className='channel-page'>
      <section className='channel-welcome'>
        <div>
          <p className='eyebrow'>YOUR ASSISTANT'S FRONT DOOR</p>
          <h2>Choose how messages reach VeriBot</h2>
          <p>
            One active channel at a time. You can switch later; saved credentials and settings stay
            in place.
          </p>
        </div>
        <div className='channel-progress' aria-label={`Setup ${progress}% complete`}>
          <div className='channel-progress-label'>
            <span>Workspace setup</span>
            <b>{progress}%</b>
          </div>
          <div className='channel-progress-track'>
            <i style={{ width: `${progress}%` }} />
          </div>
          <small>Workspace created · connect the systems you need</small>
        </div>
      </section>

      {error && (
        <div className='channel-error'>
          <p role='alert'>{error}</p>
          <button type='button' onClick={() => setError('')}>Dismiss</button>
        </div>
      )}

      <section className='channel-options' aria-label='Assistant channels'>
        <article className={`channel-option ${isActive ? 'is-active' : ''}`}>
          <div className='channel-option-top'>
            <span className='channel-option-icon'>
              <MessageSquareText size={20} />
            </span>
            {isActive && (
              <span className='channel-active'>
                <Check size={13} /> Active
              </span>
            )}
          </div>
          <h3>Chatwoot</h3>
          <p>Use your Chatwoot inboxes for WhatsApp, Telegram, and other supported channels.</p>
          <div className='channel-option-meta'>
            <span className={`badge ${isConnected ? 'badge-green' : 'badge-muted'}`}>
              {isConnected ? 'Connected' : 'Not connected'}
            </span>
            {isConnected && (
              <small>
                {selectedInboxes || setup?.integrations?.find((item: any) =>
                  item.provider === 'chatwoot'
                )?.config?.inboxIds?.length || 0} inboxes selected
              </small>
            )}
          </div>
        </article>

        <article
          className={`channel-option ${
            setup?.tenant?.active_channel === 'direct_api' ? 'is-active' : ''
          }`}
        >
          <div className='channel-option-top'>
            <span className='channel-option-icon api-icon'>
              <Radio size={20} />
            </span>
            {setup?.tenant?.active_channel === 'direct_api' && (
              <span className='channel-active'>
                <Check size={13} /> Active
              </span>
            )}
          </div>
          <h3>Direct API</h3>
          <p>
            Send a conversation turn from your application and receive the assistant reply in the
            same request.
          </p>
          <div className='channel-option-meta'>
            <span className='badge badge-muted'>Versioned API · v1</span>
          </div>
        </article>
      </section>

      <section className='channel-setup-grid'>
        <article className='panel channel-setup-card'>
          <div className='channel-section-heading'>
            <span className='channel-option-icon'>
              <Cloud size={18} />
            </span>
            <div>
              <p className='eyebrow'>CHATWOOT CONNECTION</p>
              <h3>Keep setup in one place</h3>
            </div>
          </div>
          <p className='channel-helper'>
            Use a Chatwoot user token to find accounts and inboxes, then connect the Agent Bot that
            will receive events and send VeriBot replies.
          </p>
          <div className='channel-form-grid'>
            <label className='field'>
              Chatwoot URL<input
                type='url'
                value={baseUrl}
                onChange={event => {
                  setBaseUrl(event.target.value);
                  setAccountId('');
                  setAccounts([]);
                  setAccountDiscoverySupported(null);
                  setInboxes([]);
                }}
                placeholder='https://app.chatwoot.com'
              />
            </label>
            {accountDiscoverySupported === true && accounts.length > 1 && (
              <label className='field' htmlFor='chatwoot-account'>
                Chatwoot account<select
                  id='chatwoot-account'
                  value={accountId}
                  onChange={event => {
                    const selectedAccountId = event.target.value;

                    setAccountId(selectedAccountId);
                    setInboxes([]);
                    if (selectedAccountId) {
                      void discoverInboxes(true, selectedAccountId);
                    }
                  }}
                >
                  <option value=''>Choose an account</option>
                  {accounts.map(account => (
                    <option key={account.id} value={account.id}>{account.name}</option>
                  ))}
                </select>
              </label>
            )}
            {accountDiscoverySupported === true && accounts.length === 1 && (
              <div className='field channel-account-summary'>
                <span>Chatwoot account</span>
                <b>{accounts[0].name}</b>
                <small>Account ID {accounts[0].id} was found from your user token.</small>
              </div>
            )}
            {accountDiscoverySupported === false && (
              <label className='field'>
                Account ID<input
                  inputMode='numeric'
                  value={accountId}
                  onChange={event => {
                    setAccountId(event.target.value);
                    setInboxes([]);
                  }}
                  placeholder='Enter the numeric account ID'
                />
                <small>
                  This Chatwoot version does not expose account discovery, so enter it once.
                </small>
              </label>
            )}
            <div className='field'>
              <div className='credential-label'>
                <label htmlFor='chatwoot-user-token'>Chatwoot user access token</label>
                <details className='credential-help'>
                  <summary aria-label='Where to find the Chatwoot user access token'>?</summary>
                  <p>
                    In Chatwoot, open your profile menu, choose Profile Settings, then copy the
                    Access Token. It must belong to a user who can access the account. Do not paste
                    the Agent Bot token here.
                  </p>
                </details>
              </div>
              <input
                id='chatwoot-user-token'
                type='password'
                autoComplete='new-password'
                value={userApiToken}
                onChange={event => {
                  setUserApiToken(event.target.value);
                  setAccountId('');
                  setAccounts([]);
                  setAccountDiscoverySupported(null);
                  setInboxes([]);
                }}
                placeholder={isConnected
                  ? 'Saved securely. Leave blank to keep it.'
                  : 'Paste your Chatwoot user access token'}
              />
              <small>
                Used to list inboxes, read history, and add private notes. Encrypted on save.
              </small>
            </div>
            <div className='field'>
              <div className='credential-label'>
                <label htmlFor='chatwoot-agent-bot-token'>Agent Bot access token</label>
                <details className='credential-help'>
                  <summary aria-label='Where to find the Agent Bot access token'>?</summary>
                  <p>
                    Copy the Access Token for the same bot you assign to the selected inboxes. In
                    Chatwoot, open Settings, then Bots, and use that bot’s token. VeriBot uses it to
                    send replies as the Agent Bot.
                  </p>
                </details>
              </div>
              <input
                id='chatwoot-agent-bot-token'
                type='password'
                autoComplete='new-password'
                value={agentBotAccessToken}
                onChange={event => setAgentBotAccessToken(event.target.value)}
                placeholder={isConnected && isAgentBotConnection
                  ? 'Saved securely. Leave blank to keep it.'
                  : isConnected
                  ? 'Required to upgrade this older connection'
                  : 'Paste the selected Agent Bot access token'}
              />
              <small>Different from your user token. Replies are sent as this bot.</small>
            </div>
            <div className='field'>
              <div className='credential-label'>
                <label htmlFor='chatwoot-webhook-secret'>Agent Bot webhook secret</label>
                <details className='credential-help'>
                  <summary aria-label='Where to find the Agent Bot webhook secret'>?</summary>
                  <p>
                    In Chatwoot, open Settings, then Bots, and copy the webhook secret for the
                    selected Agent Bot. It verifies events sent to that bot’s outgoing URL. If
                    switching from an account webhook, replace the old secret with this one.
                  </p>
                </details>
              </div>
              <input
                id='chatwoot-webhook-secret'
                type='password'
                autoComplete='new-password'
                value={webhookSecret}
                onChange={event => setWebhookSecret(event.target.value)}
                placeholder={isConnected && isAgentBotConnection
                  ? 'Saved securely. Leave blank to keep it.'
                  : isConnected
                  ? 'Required to upgrade this older connection'
                  : 'Paste the selected Agent Bot webhook secret'}
              />
              <small>Encrypted and used to verify the Agent Bot callback.</small>
            </div>
          </div>
          {isConnected && !isAgentBotConnection && (
            <p className='channel-migration-note' role='status'>
              This workspace uses the older account-webhook setup. To migrate safely, pause the
              assistant, save the Agent Bot access token and webhook secret here, set the bot URL
              below in Chatwoot, remove the old account webhook, then reactivate the assistant.
            </p>
          )}
          <div className='channel-inboxes-header'>
            <div>
              <b>Allowed inboxes</b>
              <small>Use one assigned Agent Bot for all selected inboxes.</small>
            </div>
            <button
              className='secondary'
              type='button'
              disabled={loadingInboxes || !baseUrl.trim()}
              onClick={() => void discoverInboxes()}
            >
              {loadingInboxes ? <LoaderCircle className='spin' size={15} /> : <Link2 size={15} />}
              {loadingInboxes ? 'Loading…' : 'Find accounts and inboxes'}
            </button>
          </div>
          {inboxes.length > 0
            ? (
              <div className='channel-inbox-list'>
                {inboxes.map(inbox => (
                  <label className='channel-inbox-row' key={inbox.id}>
                    <input
                      type='checkbox'
                      checked={inbox.selected}
                      onChange={event =>
                        setInboxes(current =>
                          current.map(item =>
                            item.id === inbox.id
                              ? { ...item, selected: event.target.checked }
                              : item
                          )
                        )}
                    />
                    <span>
                      <b>{inbox.name}</b>
                      <small>
                        {inbox.channel} · ID {inbox.id} · {inbox.agentBot
                          ? `Agent Bot: ${inbox.agentBot.name}`
                          : 'No Agent Bot assigned'}
                      </small>
                    </span>
                  </label>
                ))}
              </div>
            )
            : (
              <div className='channel-empty-inboxes'>
                <CircleHelp size={17} />
                <span>
                  <b>{accountId ? 'No inboxes found' : 'Find your Chatwoot accounts'}</b>
                  <small>
                    {accountDiscoverySupported === false && !accountId
                      ? 'Enter the account ID above, then load inboxes.'
                      : accountDiscoverySupported === true && accounts.length > 1 && !accountId
                      ? 'Choose an account above to load its inboxes.'
                      : 'Your user token is checked before inbox choices appear.'}
                  </small>
                </span>
              </div>
            )}
          {selectedInboxes > 0 && !selectedInboxesReady && (
            <p className='channel-inbox-warning' role='status'>
              {selectedInboxRecords.some(inbox =>
                  !inbox.agentBot
                )
                ? 'Assign an Agent Bot to every selected inbox in Chatwoot.'
                : 'Selected inboxes use different Agent Bots. Choose inboxes assigned to the same bot.'}
            </p>
          )}
          <div className='channel-webhook-box'>
            <div>
              <b>Agent Bot callback URL</b>
              <small>
                {webhookUrl
                  ? isAgentBotConnection
                    ? 'Set this as the Agent Bot outgoing URL and assign that bot to the selected inboxes. Do not also add an account-level message-created webhook.'
                    : 'Set this as the Agent Bot outgoing URL and assign that bot to the selected inboxes. Keep only one callback sender for message-created events.'
                  : 'Set a public HTTPS callback origin to connect Chatwoot from local HTTP.'}
              </small>
              <code>{webhookUrl || 'Public webhook URL is not configured'}</code>
            </div>
            <button
              className='secondary'
              type='button'
              disabled={!webhookUrl}
              onClick={() => {
                if (!webhookUrl) return;

                void navigator.clipboard.writeText(webhookUrl);
                notice('Webhook URL copied');
              }}
            >
              Copy URL
            </button>
          </div>
          <div className='channel-form-footer'>
            <span>
              <ShieldCheck size={15} /> Credentials stay encrypted and server-side.
            </span>
            <button
              className='primary'
              type='button'
              disabled={saving || loadingInboxes || !selectedInboxesReady}
              onClick={() => void saveChatwoot()}
            >
              {saving ? 'Saving…' : 'Save Chatwoot setup'} <ArrowRight size={15} />
            </button>
          </div>
          <p className='channel-note'>
            <Unplug size={14} />{' '}
            Saving a connection does not activate it. Set this callback URL in Chatwoot, assign the
            same bot to the selected inboxes, then activate Chatwoot above.
          </p>
        </article>

        <aside className='channel-side-column'>
          <article className='panel channel-activation-card'>
            <p className='eyebrow'>ACTIVE CHANNEL</p>
            <h3>
              {setup?.tenant?.active_channel
                ? (setup.tenant.active_channel === 'chatwoot'
                  ? 'Chatwoot is live'
                  : 'Direct API is live')
                : 'Assistant is paused'}
            </h3>
            <p className='channel-helper'>
              Switching channels stops replies from the previous connection, including work already
              queued.
            </p>
            <button
              className='primary full'
              type='button'
              disabled={selectingChannel || isActive || !isConnected}
              onClick={() => void activate('chatwoot')}
            >
              {selectingChannel
                ? 'Updating channel…'
                : isActive
                ? 'Chatwoot active'
                : 'Activate Chatwoot'}
            </button>
            <button
              className='secondary full'
              type='button'
              disabled={selectingChannel || setup?.tenant?.active_channel === 'direct_api'}
              onClick={() => void activate('direct_api')}
            >
              {setup?.tenant?.active_channel === 'direct_api'
                ? 'Direct API active'
                : 'Use Direct API'}
            </button>
            {setup?.tenant?.active_channel && (
              <button
                className='channel-pause-button'
                type='button'
                disabled={selectingChannel}
                onClick={() => void activate(null)}
              >
                Pause assistant
              </button>
            )}
          </article>
          <article className='panel channel-next-card'>
            <p className='eyebrow'>NEXT STEP</p>
            <h3>Choose your AI and CRM</h3>
            <p>
              Replies use your knowledge sources. HubSpot can receive qualified requests and
              conversation summaries.
            </p>
            <button className='text-button' type='button' onClick={() => setSection('AI & CRM')}>
              Configure AI & CRM <ArrowRight size={14} />
            </button>
          </article>
          <div className='channel-safety-note'>
            <ShieldCheck size={16} />
            <p>
              <b>Human control stays in place</b>
              <br />VeriBot checks conversation ownership before sending a public Chatwoot reply.
            </p>
          </div>
        </aside>
      </section>
    </div>
  );
}
