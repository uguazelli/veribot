import { useCallback, useEffect, useState } from 'react';
import { Activity, KeyRound, RefreshCw, Server, ShieldCheck } from 'lucide-react';
import { api } from '../../shared/api/client';
import './AdminSettingsPage.css';

type PlatformSettings = {
  environment: string;
  webOrigin: string | null;
  encryptionKeyConfigured: boolean;
  ai: {
    platformKeyConfigured: boolean;
    chatModel: string;
    embeddingModel: string;
    transcriptionModel: string;
  };
  clientApiLimits: {
    ipPerMinute: number;
    keyPerMinute: number;
    tenantPerMinute: number;
  };
};

function SettingRow({ label, value }: { label: string; value: string; }) {
  return (
    <div className='admin-setting-row'>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function ConfiguredBadge({ configured }: { configured: boolean; }) {
  return (
    <span className={`badge ${configured ? 'badge-green' : 'badge-muted'}`}>
      <i /> {configured ? 'Configured' : 'Not configured'}
    </span>
  );
}

export function AdminSettingsPage() {
  const [settings, setSettings] = useState<PlatformSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');

    try {
      setSettings(await api('/api/admin/settings'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load platform settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <div className='admin-settings'>
      <section className='panel admin-settings-intro'>
        <div className='admin-settings-intro-icon'>
          <ShieldCheck size={19} />
        </div>
        <div>
          <p className='eyebrow'>PLATFORM CONFIGURATION</p>
          <h3>Runtime settings</h3>
          <p className='muted'>
            These values come from the API environment. Secrets are never returned to the portal.
            Change deployment values in <code>.env</code> and restart the services.
          </p>
        </div>
        <button
          className='secondary admin-settings-refresh'
          type='button'
          onClick={() => void refresh()}
          disabled={loading}
        >
          <RefreshCw size={14} /> {loading ? 'Refreshing…' : 'Refresh settings'}
        </button>
      </section>

      {error && <p className='error' role='alert'>{error}</p>}
      {loading && !settings
        ? <p className='muted'>Loading platform configuration…</p>
        : settings && (
          <div className='admin-settings-grid'>
            <section className='panel admin-settings-card'>
              <div className='panel-heading'>
                <div>
                  <p className='eyebrow'>AI SERVICES</p>
                  <h3>Model routing</h3>
                </div>
                <Activity size={17} aria-hidden='true' />
              </div>
              <dl className='admin-setting-list'>
                <div className='admin-setting-row'>
                  <dt>Platform OpenAI key</dt>
                  <dd>
                    <ConfiguredBadge configured={settings.ai.platformKeyConfigured} />
                  </dd>
                </div>
                <SettingRow label='Chat model' value={settings.ai.chatModel} />
                <SettingRow label='Embedding model' value={settings.ai.embeddingModel} />
                <SettingRow label='Transcription model' value={settings.ai.transcriptionModel} />
              </dl>
            </section>

            <section className='panel admin-settings-card'>
              <div className='panel-heading'>
                <div>
                  <p className='eyebrow'>DEPLOYMENT</p>
                  <h3>Service configuration</h3>
                </div>
                <Server size={17} aria-hidden='true' />
              </div>
              <dl className='admin-setting-list'>
                <SettingRow label='Environment' value={settings.environment} />
                <SettingRow label='Portal origin' value={settings.webOrigin || 'Not configured'} />
                <div className='admin-setting-row'>
                  <dt>Credential encryption key</dt>
                  <dd>
                    <ConfiguredBadge configured={settings.encryptionKeyConfigured} />
                  </dd>
                </div>
              </dl>
            </section>

            <section className='panel admin-settings-card'>
              <div className='panel-heading'>
                <div>
                  <p className='eyebrow'>CLIENT API</p>
                  <h3>Request limits</h3>
                </div>
                <KeyRound size={17} aria-hidden='true' />
              </div>
              <dl className='admin-setting-list'>
                <SettingRow
                  label='Per source IP'
                  value={`${settings.clientApiLimits.ipPerMinute} requests per minute`}
                />
                <SettingRow
                  label='Per API key'
                  value={`${settings.clientApiLimits.keyPerMinute} requests per minute`}
                />
                <SettingRow
                  label='Per workspace'
                  value={`${settings.clientApiLimits.tenantPerMinute} requests per minute`}
                />
              </dl>
            </section>
          </div>
        )}
    </div>
  );
}
