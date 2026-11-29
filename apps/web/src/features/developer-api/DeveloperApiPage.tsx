import { type ComponentProps, type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDownToLine, Check, Clipboard, Code2, KeyRound, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import SwaggerUI from 'swagger-ui-react';
import { api } from '../../shared/api/client';
import './DeveloperApiPage.css';
import 'swagger-ui-react/swagger-ui.css';

type ApiKeyPermission = 'usage:read' | 'inboxes:read' | 'assistant:reply';

type ApiKeyMetadata = {
  id: string;
  name: string;
  key_prefix: string;
  permissions: ApiKeyPermission[];
  created_at: string;
  expires_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  status: 'active' | 'expired' | 'revoked';
};

type CreatedApiKey = {
  key: string;
  apiKey: ApiKeyMetadata;
};

const permissionOptions: { value: ApiKeyPermission; label: string; description: string; }[] = [
  {
    value: 'usage:read',
    label: 'Read usage',
    description: 'Monthly token and audio usage totals.',
  },
  {
    value: 'inboxes:read',
    label: 'Read inboxes',
    description: 'Inbox IDs, names, channels, and enabled state.',
  },
  {
    value: 'assistant:reply',
    label: 'Generate replies',
    description: 'Send a message turn to the active Direct API assistant.',
  },
];

const formatDate = (value: string | null) =>
  value
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value))
    : 'Never';

const sessionRequestInterceptor: NonNullable<
  ComponentProps<typeof SwaggerUI>['requestInterceptor']
> = request => {
  const requestUrl = new URL(request.url, window.location.href);

  if (requestUrl.pathname === '/api/developer/openapi.json') {
    const sessionToken = localStorage.getItem('vb-token');

    if (sessionToken) {
      request.headers = { ...request.headers, Authorization: `Bearer ${sessionToken}` };
    }
  }

  return request;
};

export function DeveloperApiPage({ tenantActive = true }: { tenantActive?: boolean; }) {
  const [keys, setKeys] = useState<ApiKeyMetadata[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [name, setName] = useState('');
  const [permissions, setPermissions] = useState<ApiKeyPermission[]>([]);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [createdKey, setCreatedKey] = useState<CreatedApiKey | null>(null);
  const [copied, setCopied] = useState(false);
  const [revokingId, setRevokingId] = useState('');
  const [actionError, setActionError] = useState('');
  const [documentError, setDocumentError] = useState('');
  const baseUrl = useMemo(() => window.location.origin, []);

  const downloadOpenApi = async () => {
    try {
      const openApiDocument = await api('/api/developer/openapi.json');
      const file = new Blob([JSON.stringify(openApiDocument, null, 2)], {
        type: 'application/json',
      });
      const objectUrl = URL.createObjectURL(file);
      const link = window.document.createElement('a');

      link.href = objectUrl;
      link.download = 'veribot-client-api-v1.json';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (error) {
      setDocumentError(
        error instanceof Error ? error.message : 'Could not download the OpenAPI document.',
      );
    }
  };

  const refreshKeys = useCallback(async () => {
    setLoading(true);
    setLoadError('');

    try {
      setKeys(await api('/api/developer/keys'));
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Could not load API keys.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshKeys();
  }, [refreshKeys]);

  const createKey = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setCreating(true);
    setCreateError('');
    setCopied(false);

    try {
      const result: CreatedApiKey = await api('/api/developer/keys', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim(), permissions }),
      });

      setCreatedKey(result);
      setName('');
      setPermissions([]);
      await refreshKeys();
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'Could not create the API key.');
    } finally {
      setCreating(false);
    }
  };

  const revokeKey = async (apiKey: ApiKeyMetadata) => {
    if (
      !window.confirm(`Revoke “${apiKey.name}”? Any integration using this key will stop working.`)
    ) return;

    setRevokingId(apiKey.id);
    setActionError('');

    try {
      await api(`/api/developer/keys/${apiKey.id}`, { method: 'DELETE' });
      await refreshKeys();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not revoke this API key.');
    } finally {
      setRevokingId('');
    }
  };

  const copyKey = async () => {
    if (!createdKey) return;

    try {
      await navigator.clipboard.writeText(createdKey.key);
      setCopied(true);
    } catch {
      setCopied(false);
      setCreateError('Clipboard access is unavailable. Select and copy the key manually.');
    }
  };

  const curlExample =
    `curl --request POST --url '${baseUrl}/api/client/v1/assistant/replies' --header 'X-API-Key: YOUR_API_KEY' --header 'Content-Type: application/json' --data '{"conversationId":"3e9f6908-b75d-4d5d-a272-68576f4ad100","messageId":"4e9f6908-b75d-4d5d-a272-68576f4ad101","text":"Do you have availability next week?"}'`;

  return (
    <div className='developer-api-page'>
      <section className='panel developer-api-intro'>
        <div className='developer-api-intro-copy'>
          <span className='developer-api-icon'>
            <Code2 size={19} />
          </span>
          <div>
            <p className='eyebrow'>VERSIONED CLIENT API · V1</p>
            <h2>Connect your systems to VeriBot</h2>
            <p className='muted'>
              Use a scoped API key to request grounded assistant replies and read workspace usage or
              configured inboxes.
            </p>
          </div>
        </div>
        <button
          className='secondary developer-download'
          type='button'
          onClick={() => void downloadOpenApi()}
        >
          <ArrowDownToLine size={15} /> Download OpenAPI
        </button>
      </section>

      {!tenantActive && (
        <p className='developer-api-paused' role='status'>
          This workspace is paused. You can view documentation and revoke keys, but new keys and API
          requests are disabled.
        </p>
      )}

      <div className='developer-api-grid'>
        <section className='panel developer-key-create'>
          <div className='panel-heading'>
            <div>
              <p className='eyebrow'>CREDENTIALS</p>
              <h3>Create an API key</h3>
            </div>
            <KeyRound size={18} aria-hidden='true' />
          </div>
          <p className='muted'>
            Create one key for each integration so you can rotate or revoke access separately.
          </p>

          {createdKey && (
            <div className='created-key' aria-labelledby='created-key-title'>
              <div className='created-key-heading'>
                <div>
                  <b id='created-key-title'>Copy your new API key</b>
                  <p>This key is shown once. It will disappear when you leave this page.</p>
                </div>
                <ShieldCheck size={18} aria-hidden='true' />
              </div>
              <code className='created-key-value' tabIndex={0}>{createdKey.key}</code>
              <button className='secondary' type='button' onClick={copyKey}>
                {copied ? <Check size={15} /> : <Clipboard size={15} />}
                {copied ? 'Copied' : 'Copy key'}
              </button>
            </div>
          )}

          <form className='api-key-form' onSubmit={createKey}>
            <label className='field'>
              Key name
              <input
                value={name}
                onChange={event => setName(event.target.value)}
                maxLength={80}
                placeholder='e.g. Reporting service'
                required
              />
            </label>
            <fieldset className='permission-options'>
              <legend>Permissions</legend>
              {permissionOptions.map(option => (
                <label className='permission-option' key={option.value}>
                  <input
                    type='checkbox'
                    checked={permissions.includes(option.value)}
                    onChange={event =>
                      setPermissions(current =>
                        event.target.checked
                          ? [...current, option.value]
                          : current.filter(value =>
                            value !== option.value
                          )
                      )}
                  />
                  <span>
                    <b>{option.label}</b>
                    <small>{option.description}</small>
                  </span>
                </label>
              ))}
            </fieldset>
            {createError && <p role='alert' className='error'>{createError}</p>}
            <button
              className='primary'
              type='submit'
              disabled={creating || !permissions.length || !tenantActive}
            >
              <Plus size={15} /> {creating ? 'Creating key…' : 'Create API key'}
            </button>
          </form>
          <p className='key-expiry-note'>
            Keys expire after 90 days. Store them in a secret manager and send them only over HTTPS.
          </p>
        </section>

        <section className='panel developer-key-list'>
          <div className='panel-heading'>
            <div>
              <p className='eyebrow'>WORKSPACE ACCESS</p>
              <h3>
                API keys <span className='count'>{keys.length}</span>
              </h3>
            </div>
            <button
              className='icon-btn'
              type='button'
              aria-label='Refresh API keys'
              onClick={() => void refreshKeys()}
              disabled={loading}
            >
              <RefreshCw size={16} />
            </button>
          </div>
          {loadError && <p role='alert' className='error'>{loadError}</p>}
          {actionError && <p role='alert' className='error'>{actionError}</p>}
          {loading
            ? <p className='muted api-key-empty'>Loading API keys…</p>
            : keys.length === 0
            ? (
              <div className='api-key-empty'>
                <KeyRound size={21} />
                <b>No API keys yet</b>
                <p>Create a key for the service you want to connect.</p>
              </div>
            )
            : (
              <ul className='api-key-list'>
                {keys.map(apiKey => (
                  <li className='api-key-row' key={apiKey.id}>
                    <div className='api-key-row-top'>
                      <div className='api-key-name'>
                        <KeyRound size={15} />
                        <b>{apiKey.name}</b>
                      </div>
                      <span className={'api-key-status status-' + apiKey.status}>
                        {apiKey.status}
                      </span>
                    </div>
                    <code>{apiKey.key_prefix}…</code>
                    <div className='api-key-scopes'>
                      {apiKey.permissions.map(permission => (
                        <span key={permission}>{permission}</span>
                      ))}
                    </div>
                    <dl className='api-key-dates'>
                      <div>
                        <dt>Created</dt>
                        <dd>{formatDate(apiKey.created_at)}</dd>
                      </div>
                      <div>
                        <dt>Expires</dt>
                        <dd>{formatDate(apiKey.expires_at)}</dd>
                      </div>
                      <div>
                        <dt>Last used</dt>
                        <dd>{formatDate(apiKey.last_used_at)}</dd>
                      </div>
                    </dl>
                    {apiKey.status === 'active' && (
                      <button
                        className='text-button revoke-button'
                        type='button'
                        disabled={revokingId === apiKey.id}
                        onClick={() => void revokeKey(apiKey)}
                      >
                        <Trash2 size={14} /> {revokingId === apiKey.id ? 'Revoking…' : 'Revoke key'}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
        </section>
      </div>

      <section className='panel developer-quickstart'>
        <div className='panel-heading'>
          <div>
            <p className='eyebrow'>FIRST REQUEST</p>
            <h3>Call the API from your service</h3>
          </div>
          <span className='api-base-url'>{baseUrl}</span>
        </div>
        <p className='muted'>
          Add the API key in the <code>X-API-Key</code>{' '}
          header. Use stable UUIDs for each conversation and message; a repeated message returns its
          saved result.
        </p>
        <pre><code>{curlExample}</code></pre>
      </section>

      <section className='panel developer-openapi'>
        <div className='panel-heading'>
          <div>
            <p className='eyebrow'>INTERACTIVE REFERENCE</p>
            <h3>API documentation</h3>
          </div>
          <span className='badge badge-muted'>Usage · inboxes · assistant replies</span>
        </div>
        <p className='muted'>
          Use <b>Authorize</b>{' '}
          to try a request with an API key. Swagger keeps authorization in this page only.
        </p>
        {documentError && <p role='alert' className='error'>{documentError}</p>}
        <div className='swagger-reference'>
          <SwaggerUI
            url='/api/developer/openapi.json'
            docExpansion='list'
            deepLinking={false}
            persistAuthorization={false}
            requestInterceptor={sessionRequestInterceptor}
            tryItOutEnabled
          />
        </div>
      </section>
    </div>
  );
}
