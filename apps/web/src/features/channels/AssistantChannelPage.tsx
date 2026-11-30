import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Check, CircleHelp, Cloud, Link2, LoaderCircle, MessageSquareText, Radio, ShieldCheck, Unplug } from 'lucide-react';
import { api } from '../../shared/api/client';
import './AssistantChannelPage.css';

type Inbox = { id: string; name: string; channel: string; selected: boolean; };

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
  const [baseUrl, setBaseUrl] = useState('https://app.chatwoot.com');
  const [accountId, setAccountId] = useState('');
  const [agentBotId, setAgentBotId] = useState('');
  const [apiToken, setApiToken] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [inboxes, setInboxes] = useState<Inbox[]>([]);
  const [loadingInboxes, setLoadingInboxes] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selectingChannel, setSelectingChannel] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setBaseUrl(integration?.config?.baseUrl || 'https://app.chatwoot.com');
    setAccountId(integration?.config?.accountId || '');
    setAgentBotId(integration?.config?.agentBotId || '');
  }, [
    integration?.config?.baseUrl,
    integration?.config?.accountId,
    integration?.config?.agentBotId,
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

  const discoverInboxes = useCallback(async (silent = false) => {
    setLoadingInboxes(true);
    setError('');

    try {
      const result = await api('/api/integrations/chatwoot/discover', {
        method: 'POST',
        body: JSON.stringify({ config: { baseUrl, accountId }, apiToken }),
      });

      setInboxes(result.inboxes || []);
      if (!silent) notice(`Loaded ${result.inboxes?.length || 0} inboxes from Chatwoot`);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Could not load Chatwoot inboxes.';

      if (!silent) setError(message);
    } finally {
      setLoadingInboxes(false);
    }
  }, [accountId, apiToken, baseUrl, notice]);

  useEffect(() => {
    if (isConnected && accountId) void discoverInboxes(true);
  }, [isConnected, accountId, discoverInboxes]);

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
            agentBotId,
            inboxIds: inboxes.filter(inbox => inbox.selected).map(inbox => inbox.id),
          },
          apiToken,
          webhookSecret,
          agentBotId,
        }),
      });
      setApiToken('');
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

      {error && <p className='channel-error' role='alert'>{error}</p>}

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
            Connect your account, choose the inboxes VeriBot can answer, and copy the webhook URL
            below.
          </p>
          <div className='channel-form-grid'>
            <label className='field'>
              Chatwoot URL<input
                type='url'
                value={baseUrl}
                onChange={event => setBaseUrl(event.target.value)}
                placeholder='https://app.chatwoot.com'
              />
            </label>
            <label className='field'>
              Account ID<input
                inputMode='numeric'
                value={accountId}
                onChange={event => setAccountId(event.target.value)}
                placeholder='Your Chatwoot account ID'
              />
            </label>
            <label className='field'>
              Agent Bot ID<input
                inputMode='numeric'
                value={agentBotId}
                onChange={event => setAgentBotId(event.target.value)}
                placeholder='The bot assigned to these conversations'
              />
            </label>
            <div className='field'>
              <div className='credential-label'><label htmlFor='chatwoot-user-token'>Chatwoot user access token</label><details className='credential-help'><summary aria-label='Where to find the Chatwoot user access token'>?</summary><p>In Chatwoot, open your profile settings and copy your user access token. Use a user who can access this account and its inboxes. The Agent Bot token cannot load inboxes.</p></details></div>
              <input id='chatwoot-user-token'
                type='password'
                autoComplete='new-password'
                value={apiToken}
                onChange={event => setApiToken(event.target.value)}
                placeholder={isConnected
                  ? 'Saved securely. Leave blank to keep it.'
                  : 'Paste your Chatwoot user access token'}
              />
              <small>Encrypted on save. VeriBot never displays saved tokens.</small>
            </div>
            <div className='field'>
              <div className='credential-label'><label htmlFor='chatwoot-webhook-secret'>Webhook signing secret</label><details className='credential-help'><summary aria-label='Where to find the webhook signing secret'>?</summary><p>Copy the signing secret from the Chatwoot webhook that sends events to the URL below. The secret must match the configured webhook sender.</p></details></div>
              <input id='chatwoot-webhook-secret'
                type='password'
                autoComplete='new-password'
                value={webhookSecret}
                onChange={event => setWebhookSecret(event.target.value)}
                placeholder={isConnected
                  ? 'Saved securely. Leave blank to keep it.'
                  : 'Use the secret configured in Chatwoot'}
              />
              <small>Used to verify that incoming events came from Chatwoot.</small>
            </div>
          </div>
          <div className='channel-inboxes-header'>
            <div>
              <b>Allowed inboxes</b>
              <small>Only selected inboxes can trigger automatic replies.</small>
            </div>
            <button
              className='secondary'
              type='button'
              disabled={loadingInboxes || !accountId}
              onClick={() => void discoverInboxes()}
            >
              {loadingInboxes ? <LoaderCircle className='spin' size={15} /> : <Link2 size={15} />}
              {loadingInboxes ? 'Loading…' : 'Load inboxes'}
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
                      <small>{inbox.channel} · ID {inbox.id}</small>
                    </span>
                  </label>
                ))}
              </div>
            )
            : (
              <div className='channel-empty-inboxes'>
                <CircleHelp size={17} />
                <span>
                  <b>Load inboxes to continue</b>
                  <small>Your credentials are checked before inbox choices appear.</small>
                </span>
              </div>
            )}
          <div className='channel-webhook-box'>
            <div>
              <b>Chatwoot webhook URL</b>
              <small>
                {webhookUrl
                  ? 'Configure message-created events to POST to this address.'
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
              disabled={saving || loadingInboxes || selectedInboxes === 0}
              onClick={() => void saveChatwoot()}
            >
              {saving ? 'Saving…' : 'Save Chatwoot setup'} <ArrowRight size={15} />
            </button>
          </div>
          <p className='channel-note'>
            <Unplug size={14} />{' '}
            Saving a connection does not activate it. Select and save at least one inbox, then
            activate Chatwoot above.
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
              disabled={selectingChannel || isActive || !isConnected || selectedInboxes === 0}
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
