import { useEffect, useState } from 'react';
import { ArrowRight, BrainCircuit, Check, KeyRound, ShieldCheck } from 'lucide-react';
import { api } from '../../shared/api/client';
import './AIAndCrmPage.css';

type Props = { setup: any; refresh: () => Promise<void>; notice: (message: string) => void; };

export function AIAndCrmPage({ setup, refresh, notice }: Props) {
  const ai = setup?.integrations?.find((item: any) => item.provider === 'openai');
  const crm = setup?.integrations?.find((item: any) => item.provider === 'hubspot');
  const [aiMode, setAiMode] = useState<'platform' | 'custom'>('platform');
  const [aiKey, setAiKey] = useState('');
  const [hubspotKey, setHubspotKey] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setAiMode(ai?.config?.aiMode || (ai?.has_secret ? 'custom' : 'platform'));
  }, [ai?.config?.aiMode, ai?.has_secret]);

  async function saveAi() {
    setBusy('ai');
    setError('');

    try {
      await api('/api/integrations/openai', {
        method: 'PUT',
        body: JSON.stringify({
          config: { aiMode },
          secret: aiMode === 'custom' ? aiKey : undefined,
        }),
      });
      setAiKey('');
      await refresh();
      notice('AI provider settings saved');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save AI settings.');
    } finally {
      setBusy('');
    }
  }

  async function saveHubSpot() {
    setBusy('hubspot');
    setError('');

    try {
      await api('/api/integrations/hubspot', {
        method: 'PUT',
        body: JSON.stringify({
          config: crm?.config || {},
          secret: hubspotKey,
        }),
      });
      setHubspotKey('');
      await refresh();
      notice('HubSpot connection saved');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save HubSpot settings.');
    } finally {
      setBusy('');
    }
  }

  return (
    <div className='systems-page'>
      <section className='systems-intro'>
        <span className='systems-intro-icon'>
          <BrainCircuit size={20} />
        </span>
        <div>
          <p className='eyebrow'>SHARED ASSISTANT SERVICES</p>
          <h2>Choose your AI provider and CRM</h2>
          <p>These services work with either Chatwoot or the Direct API channel.</p>
        </div>
      </section>
      {error && <p className='systems-error' role='alert'>{error}</p>}

      <section className='panel system-card'>
        <div className='system-card-heading'>
          <div className='system-provider-icon openai-mark'>AI</div>
          <div>
            <p className='eyebrow'>REPLY GENERATION · KNOWLEDGE SEARCH · TRANSCRIPTION</p>
            <h3>OpenAI</h3>
          </div>
          <span
            className={`badge ${
              aiMode === 'platform'
                ? (setup?.platformAiAvailable ? 'badge-green' : 'badge-muted')
                : ai?.has_secret
                ? 'badge-green'
                : 'badge-muted'
            }`}
          >
            <i />
            {aiMode === 'platform'
              ? (setup?.platformAiAvailable ? 'Platform service ready' : 'Platform key unavailable')
              : ai?.has_secret
              ? 'Custom key saved'
              : 'Key required'}
          </span>
        </div>
        <p className='systems-copy'>
          Choose which account pays for your workspace's AI requests. Platform usage still follows
          the limits configured for your workspace.
        </p>
        {aiMode === 'platform' && !setup?.platformAiAvailable && (
          <p className='systems-warning' role='status'>
            The platform AI key is not configured yet. Ask a platform administrator to add it, or
            choose your own OpenAI key.
          </p>
        )}
        <fieldset className='provider-choice'>
          <legend>AI billing and credentials</legend>
          <label className={`provider-choice-card ${aiMode === 'platform' ? 'chosen' : ''}`}>
            <input
              type='radio'
              name='ai-mode'
              value='platform'
              checked={aiMode === 'platform'}
              onChange={() => setAiMode('platform')}
            />
            <span>
              <b>Use VeriBot's AI</b>
              <small>Use the platform provider key, when configured.</small>
            </span>
            {aiMode === 'platform' && <Check size={16} />}
          </label>
          <label className={`provider-choice-card ${aiMode === 'custom' ? 'chosen' : ''}`}>
            <input
              type='radio'
              name='ai-mode'
              value='custom'
              checked={aiMode === 'custom'}
              onChange={() => setAiMode('custom')}
            />
            <span>
              <b>Use my OpenAI API key</b>
              <small>Your key is encrypted and used only for this workspace.</small>
            </span>
            {aiMode === 'custom' && <Check size={16} />}
          </label>
        </fieldset>
        {aiMode === 'custom' && (
          <label className='field system-secret-field'>
            OpenAI API key<input
              type='password'
              autoComplete='new-password'
              value={aiKey}
              onChange={event => setAiKey(event.target.value)}
              placeholder={ai?.has_secret ? 'Saved securely. Enter a new key to rotate.' : 'sk-…'}
            />
            <small>Leave blank to keep the saved key.</small>
          </label>
        )}
        <div className='system-card-footer'>
          <span>
            <ShieldCheck size={15} /> Credentials are encrypted and never returned by the API.
          </span>
          <button
            className='primary'
            type='button'
            disabled={busy === 'ai' || (aiMode === 'custom' && !ai?.has_secret && !aiKey)}
            onClick={() => void saveAi()}
          >
            {busy === 'ai' ? 'Saving…' : 'Save AI settings'} <ArrowRight size={15} />
          </button>
        </div>
      </section>

      <section className='panel system-card'>
        <div className='system-card-heading'>
          <div className='system-provider-icon hubspot-mark'>H</div>
          <div>
            <p className='eyebrow'>CONTACTS · QUALIFIED SALES · SUMMARIES</p>
            <h3>HubSpot</h3>
          </div>
          <span className={`badge ${crm?.status === 'connected' ? 'badge-green' : 'badge-muted'}`}>
            <i />
            {crm?.status === 'connected' ? 'Connected' : 'Not connected'}
          </span>
        </div>
        <p className='systems-copy'>
          Connect a HubSpot private app token. VeriBot matches contacts by email or WhatsApp number
          before it writes CRM records.
        </p>
        <label className='field system-secret-field'>
          Private app token<input
            type='password'
            autoComplete='new-password'
            value={hubspotKey}
            onChange={event => setHubspotKey(event.target.value)}
            placeholder={crm?.has_secret
              ? 'Saved securely. Enter a new token to rotate.'
              : 'Paste a HubSpot private app token'}
          />
          <small>Required permissions depend on the CRM actions enabled for this workspace.</small>
        </label>
        <div className='system-card-footer'>
          <span>
            <KeyRound size={15} /> Saved HubSpot tokens are never displayed.
          </span>
          <button
            className='primary'
            type='button'
            disabled={busy === 'hubspot' || (!hubspotKey && !crm?.has_secret)}
            onClick={() => void saveHubSpot()}
          >
            {busy === 'hubspot' ? 'Saving…' : 'Save HubSpot connection'} <ArrowRight size={15} />
          </button>
        </div>
      </section>
    </div>
  );
}
