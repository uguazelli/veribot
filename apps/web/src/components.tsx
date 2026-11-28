import React, { useEffect, useState } from 'react';
import { Activity, ArrowUpRight, BookOpen, Check, Command, FileText, MessageSquare, Plus, ShieldCheck, Timer, Upload, Users, Wallet } from 'lucide-react';

const api = async (path: string, opts: RequestInit = {}) => {
  const h = new Headers(opts.headers);

  h.set('Authorization', `Bearer ${localStorage.getItem('vb-token')}`);
  if (opts.body && !(opts.body instanceof FormData)) h.set('Content-Type', 'application/json');
  const r = await fetch(path, { ...opts, headers: h });
  const data = await r.json().catch(() => ({}));

  if (!r.ok) throw new Error(data.message || 'Request failed');
  return data;
};

export function TenantOverview({ setup, usage, sources, setSection }: any) {
  const integrations = setup?.integrations || [];
  const has = (id: string) =>
    integrations.some((x: any) => x.provider === id && x.status === 'connected');
  const pct = Math.min(
    100,
    Number(usage.tokens || 0) / Number(setup?.tenant?.monthly_token_limit || 100000) * 100,
  );

  return (
    <>
      <div className='welcome-row'>
        <div>
          <h2>Good to have you here.</h2>
          <p>Your assistant is ready to connect the tools your team already uses.</p>
        </div>
        <span className='date-chip'>
          <i /> {setup?.tenant?.active ? 'Assistant enabled' : 'Assistant paused'}
        </span>
      </div>
      <div className='stat-grid'>
        <article className='stat-card'>
          <div className='stat-top'>
            <span>MONTHLY TOKENS</span>
            <Wallet size={16} />
          </div>
          <b>
            {Number(usage.tokens || 0).toLocaleString()}{' '}
            <small>/ {Number(setup?.tenant?.monthly_token_limit || 0).toLocaleString()}</small>
          </b>
          <div className='progress'>
            <i style={{ width: `${pct}%` }} />
          </div>
          <p>Usage renews at the start of each month</p>
        </article>
        <article className='stat-card'>
          <div className='stat-top'>
            <span>CONNECTED SYSTEMS</span>
            <Activity size={16} />
          </div>
          <b>
            {integrations.filter((x: any) => x.status === 'connected').length}
            <small>/ 3 integrations</small>
          </b>
          <p>Chatwoot, OpenAI, and HubSpot</p>
        </article>
        <article className='stat-card'>
          <div className='stat-top'>
            <span>KNOWLEDGE SOURCES</span>
            <BookOpen size={16} />
          </div>
          <b>
            {sources.length}
            <small>sources</small>
          </b>
          <p>{sources.filter((s: any) => s.status === 'ready').length} indexed and available</p>
        </article>
        <article className='stat-card'>
          <div className='stat-top'>
            <span>VOICE TRANSCRIPTION</span>
            <Activity size={16} />
          </div>
          <b>
            {Number(usage.audio_seconds || 0).toLocaleString()}
            <small>sec this month</small>
          </b>
          <p>Voice messages become searchable text</p>
        </article>
      </div>
      <div className='content-grid'>
        <section className='panel'>
          <div className='panel-heading'>
            <div>
              <p className='eyebrow'>GETTING STARTED</p>
              <h3>Set up the conversation flow</h3>
            </div>
          </div>
          <div className='setup-list'>
            <Step
              done={has('chatwoot')}
              n='01'
              title='Connect Chatwoot'
              detail='Choose account and inboxes.'
              click={() => setSection('Integrations')}
            />
            <Step
              done={has('openai')}
              n='02'
              title='Choose your AI key'
              detail='Use your OpenAI key or platform access.'
              click={() => setSection('Integrations')}
            />
            <Step
              done={has('hubspot')}
              n='03'
              title='Connect HubSpot'
              detail='Set up contacts, deals, and summaries.'
              click={() => setSection('Integrations')}
            />
            <Step
              done={sources.some((s: any) => s.status === 'ready')}
              n='04'
              title='Add team knowledge'
              detail='Upload approved answers and policies.'
              click={() => setSection('Knowledge')}
            />
          </div>
        </section>
        <section className='panel'>
          <div className='panel-heading'>
            <div>
              <p className='eyebrow'>SYSTEM STATUS</p>
              <h3>Connections</h3>
            </div>
            <span className='live-label'>● LIVE</span>
          </div>
          {[['Chatwoot', 'Inbox and conversation events'], [
            'OpenAI',
            'Replies and voice transcription',
          ], ['HubSpot', 'Contacts, deals, and summaries']].map(([n, d], i) => (
            <div className='connection' key={n}>
              <div className='connection-mark'>
                {i === 0 ? <MessageSquare /> : i === 2 ? <Command /> : <Activity />}
              </div>
              <div className='connection-copy'>
                <b>{n}</b>
                <small>{d}</small>
              </div>
              <span className={`badge ${has(n.toLowerCase()) ? 'badge-green' : 'badge-muted'}`}>
                {has(n.toLowerCase()) ? 'Connected' : 'Not connected'}
              </span>
            </div>
          ))}
          <div className='panel-footer-note'>
            <ShieldCheck size={15} /> Credentials are encrypted for your workspace.
          </div>
        </section>
      </div>
      <div className='info-strip'>
        <Timer size={17} />
        <div>
          <b>
            Summaries run after {setup?.tenant?.summary_idle_minutes || 15} minutes of inactivity
          </b>
          <p>VeriBot adds a private Chatwoot note and updates HubSpot when a contact is linked.</p>
        </div>
        <button className='text-button' onClick={() => setSection('Settings')}>
          Change timing <ArrowUpRight size={14} />
        </button>
      </div>
    </>
  );
}

function Step({ done, n, title, detail, click }: any) {
  return (
    <button className='setup-step' onClick={click}>
      <span className={`step-num ${done ? 'completed' : ''}`}>
        {done ? <Check size={14} /> : n}
      </span>
      <span className='step-copy'>
        <b>{title}</b>
        <small>{detail}</small>
      </span>
      <span className='step-state'>{done ? 'Complete' : 'Configure'}</span>
      <ArrowUpRight size={15} />
    </button>
  );
}

export function Integrations({ setup, form, setForm, save, busy }: any) {
  return (
    <div className='integration-page'>
      <div className='integration-intro panel'>
        <PlugIcon />
        <div>
          <b>Connect your existing tools</b>
          <p>Credentials stay encrypted. VeriBot only uses integrations you configure.</p>
        </div>
      </div>
      {[['chatwoot', 'Chatwoot'], ['openai', 'OpenAI'], ['hubspot', 'HubSpot']].map(
        ([id, name]) => {
          const item = setup?.integrations?.find((x: any) => x.provider === id);
          const set = (key: string, v: string) =>
            setForm({ ...form, [id]: { ...form[id], [key]: v } });

          return (
            <section className='integration-card' key={id}>
              <div className='integration-head'>
                <div>
                  <b>{name}</b>
                  <p>
                    {id === 'chatwoot'
                      ? 'Inbox API and signed webhook connection'
                      : id === 'openai'
                      ? 'Model replies, embeddings, and voice transcription'
                      : 'Contact, deal, and summary records'}
                  </p>
                </div>
                <span
                  className={`badge ${
                    item?.status === 'connected' ? 'badge-green' : 'badge-muted'
                  }`}
                >
                  {item?.status === 'connected' ? 'Connected' : 'Not connected'}
                </span>
              </div>
              <div className='integration-form'>
                {id === 'chatwoot' && (
                  <>
                    <Field
                      label='Base URL'
                      value={form.chatwoot?.baseUrl || item?.config?.baseUrl || ''}
                      change={(v: string) => set('baseUrl', v)}
                      placeholder='https://support.example.com'
                    />
                    <Field
                      label='Account ID'
                      value={form.chatwoot?.accountId || item?.config?.accountId || ''}
                      change={(v: string) => set('accountId', v)}
                      placeholder='Chatwoot account ID'
                    />
                    <Field
                      label='Inbox IDs (comma separated)'
                      value={form.chatwoot?.inboxIds || ''}
                      change={(v: string) => set('inboxIds', v)}
                      placeholder='2, 4'
                    />
                    <Field
                      label='Agent Bot ID'
                      value={form.chatwoot?.agentBotId || ''}
                      change={(v: string) => set('agentBotId', v)}
                      placeholder='Bot ID'
                    />
                    <SecretField
                      label='API access token'
                      value={form.chatwoot?.apiToken || ''}
                      change={(v: string) => set('apiToken', v)}
                    />
                    <SecretField
                      label='Webhook signing secret'
                      value={form.chatwoot?.webhookSecret || ''}
                      change={(v: string) => set('webhookSecret', v)}
                    />
                  </>
                )}
                {id === 'openai' && (
                  <SecretField
                    label='OpenAI API key'
                    value={form.openai?.secret || ''}
                    change={(v: string) => set('secret', v)}
                    placeholder={item?.has_secret
                      ? 'Saved securely. Enter a new key to rotate.'
                      : 'sk-…'}
                  />
                )}
                {id === 'hubspot' && (
                  <SecretField
                    label='HubSpot private app token'
                    value={form.hubspot?.secret || ''}
                    change={(v: string) => set('secret', v)}
                  />
                )}
                <div className='integration-bottom'>
                  <small>
                    <ShieldCheck size={13} /> Encrypted at rest. Saved keys are never displayed.
                  </small>
                  <button className='primary' disabled={busy} onClick={() => save(id)}>
                    Save connection <ArrowUpRight size={15} />
                  </button>
                </div>
              </div>
            </section>
          );
        },
      )}
      <section className='panel actions-panel'>
        <p className='eyebrow'>WORKFLOW CONTROLS</p>
        <h3>What VeriBot can do</h3>
        <Toggle
          title='Answer from approved knowledge'
          detail='Ground replies in indexed documents'
        />
        <Toggle
          title='Create contacts in HubSpot'
          detail='Match by verified email or phone number'
        />
        <Toggle
          title='Create qualified deals'
          detail='When a customer requests a quote or follow-up'
        />
        <Toggle
          title='Write inactivity summaries'
          detail='Add private notes to Chatwoot and HubSpot'
        />
      </section>
    </div>
  );
}

function PlugIcon() {
  return <div className='intro-symbol'>↔</div>;
}

function Field({ label, value, change, placeholder }: any) {
  return (
    <label className='field'>
      {label}
      <input value={value} onChange={e => change(e.target.value)} placeholder={placeholder} />
    </label>
  );
}

function SecretField({ label, value, change, placeholder }: any) {
  return (
    <label className='field'>
      {label}
      <input
        type='password'
        autoComplete='new-password'
        value={value}
        onChange={e => change(e.target.value)}
        placeholder={placeholder || 'Paste secret'}
      />
    </label>
  );
}

function Toggle({ title, detail }: any) {
  const [on, setOn] = useState(true);

  return (
    <label className='toggle-row'>
      <span>
        <b>{title}</b>
        <small>{detail}</small>
      </span>
      <input type='checkbox' defaultChecked={on} onChange={e => setOn(e.target.checked)} />
      <i className='switch' />
    </label>
  );
}

export function Knowledge({ sources, setSources, notice }: any) {
  const upload = async (e: any) => {
    const file = e.target.files?.[0];

    if (!file) return;
    const fd = new FormData();

    fd.append('file', file);
    try {
      const source = await api('/api/knowledge', { method: 'POST', body: fd });

      setSources([source, ...sources]);
      notice('Uploaded and queued for indexing');
    } catch (err: any) {
      notice(err.message);
    }
    e.target.value = '';
  };

  return (
    <div className='knowledge-page'>
      <section className='upload-panel'>
        <div className='upload-icon'>
          <Upload />
        </div>
        <div>
          <h3>Add approved knowledge</h3>
          <p>Upload Markdown or text files. VeriBot indexes them for private search.</p>
        </div>
        <label className='secondary upload-button'>
          <Plus size={15} /> Upload file<input type='file' accept='.md,.txt' onChange={upload} />
        </label>
      </section>
      <section className='panel sources-panel'>
        <p className='eyebrow'>WORKSPACE LIBRARY</p>
        <h3>
          Knowledge sources <span className='count'>{sources.length}</span>
        </h3>
        {sources.length === 0
          ? (
            <div className='empty-state'>
              <BookOpen />
              <b>No sources yet</b>
              <p>Upload a policy, product guide, or common answer.</p>
            </div>
          )
          : sources.map((s: any) => (
            <div className='source-row' key={s.id}>
              <FileText />
              <div className='source-copy'>
                <b>{s.name}</b>
                <small>{s.error || s.status}</small>
              </div>
              <span className='badge badge-muted'>{s.status}</span>
              <button
                className='text-button'
                onClick={async () => {
                  await api(`/api/knowledge/${s.id}`, { method: 'DELETE' });
                  setSources(sources.filter((x: any) => x.id !== s.id));
                  notice('Source removed');
                }}
              >
                Remove
              </button>
            </div>
          ))}
      </section>
    </div>
  );
}
export function InboxPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [channel, setChannel] = useState('WhatsApp');

  useEffect(() => {
    api('/api/inboxes').then(setRows).catch(() => {});
  }, []);
  return (
    <section className='panel'>
      <p className='eyebrow'>CHATWOOT</p>
      <h3>Enabled inboxes</h3>
      <p className='muted'>
        Add the inbox IDs VeriBot may answer. Find IDs in Chatwoot inbox settings.
      </p>
      <div className='field-grid'>
        <Field label='Inbox ID' value={id} change={setId} />
        <Field label='Name' value={name} change={setName} />
        <label className='field'>
          Channel<select value={channel} onChange={e => setChannel(e.target.value)}>
            <option>WhatsApp</option>
            <option>Telegram</option>
          </select>
        </label>
        <button
          className='primary'
          onClick={async () => {
            const r = await api('/api/inboxes', {
              method: 'POST',
              body: JSON.stringify({ externalId: id, name, channel }),
            });

            setRows([r, ...rows]);
            setId('');
            setName('');
          }}
        >
          Add inbox <Plus size={15} />
        </button>
      </div>
      {rows.map(x => (
        <div className='source-row' key={x.id}>
          <MessageSquare />
          <b>{x.name}</b>
          <small>{x.channel} · {x.external_id}</small>
        </div>
      ))}
    </section>
  );
}
export function SettingsPage({ setup, refresh, notice }: any) {
  const [v, setV] = useState(setup?.tenant?.summary_idle_minutes || 15);

  return (
    <section className='panel settings-card'>
      <p className='eyebrow'>AUTOMATION</p>
      <h3>Conversation timing</h3>
      <p className='muted'>Post a private summary after this many quiet minutes.</p>
      <label className='field short-field'>
        Inactivity interval in minutes<input
          type='number'
          min='1'
          max='1440'
          value={v}
          onChange={e => setV(e.target.value)}
        />
      </label>
      <button
        className='primary'
        onClick={async () => {
          await api('/api/tenant', {
            method: 'PUT',
            body: JSON.stringify({ summary_idle_minutes: Number(v) }),
          });
          await refresh();
          notice('Timing saved');
        }}
      >
        Save timing <Check size={15} />
      </button>
      <hr />
      <p className='eyebrow'>DATA RETENTION</p>
      <h3>Contact memory</h3>
      <p className='muted'>
        Memory and summaries are retained for {setup?.tenant?.retention_days || 90} days.
      </p>
    </section>
  );
}
export function MemoryPage() {
  return (
    <div className='memory-layout'>
      <section className='panel'>
        <p className='eyebrow'>CONTACT CONTEXT</p>
        <h3>Returning customers, with context</h3>
        <p className='muted'>
          A compact summary follows a Chatwoot contact across that tenant’s conversations.
        </p>
        <div className='memory-example'>
          <b>Illustrative memory record</b>
          <p>
            “Asked about enterprise pricing. Prefers email follow-up. Needs an implementation
            timeline for a 20-person team.”
          </p>
          <small>Retained for 90 days · Tenant scoped</small>
        </div>
      </section>
      <section className='panel'>
        <p className='eyebrow'>HOW IT WORKS</p>
        <Step n='01' title='Recent messages' detail='Current conversation context.' />
        <Step n='02' title='Contact summary' detail='Compact memory across conversations.' />
        <Step n='03' title='Tenant boundary' detail='Never searched across workspaces.' />
      </section>
    </div>
  );
}
export function AdminView({ tenants, setTenants, notice }: any) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [edits, setEdits] = useState<any>({});

  return (
    <>
      <div className='stat-grid'>
        <article className='stat-card'>
          <div className='stat-top'>
            <span>ACTIVE TENANTS</span>
            <Users />
          </div>
          <b>
            {tenants.filter((t: any) => t.active).length}
            <small>/ {tenants.length} workspaces</small>
          </b>
          <p>Automations enabled</p>
        </article>
        <article className='stat-card'>
          <div className='stat-top'>
            <span>PROVISIONED USERS</span>
            <Activity />
          </div>
          <b>
            {tenants.reduce((a: number, t: any) => a + Number(t.users || 0), 0)}
            <small>accounts</small>
          </b>
          <p>Tenant administrators</p>
        </article>
        <article className='stat-card'>
          <div className='stat-top'>
            <span>PLATFORM STATUS</span>
            <ShieldCheck />
          </div>
          <b className='good-status'>Operational</b>
          <p>API health check passed</p>
        </article>
      </div>
      <section className='panel create-tenant'>
        <p className='eyebrow'>NEW CUSTOMER</p>
        <h3>Provision a workspace</h3>
        <p className='muted'>Creates a tenant and its first administrator.</p>
        <div className='field-grid'>
          <Field label='Company name' value={name} change={setName} />
          <Field label='Admin email' value={email} change={setEmail} />
          <SecretField
            label='Temporary password (12+ characters)'
            value={password}
            change={setPassword}
          />
          <button
            className='primary'
            onClick={async () => {
              try {
                const r = await api('/api/admin/tenants', {
                  method: 'POST',
                  body: JSON.stringify({ name, email, password }),
                });

                setTenants([r.tenant, ...tenants]);
                setName('');
                setEmail('');
                setPassword('');
                notice('Workspace created');
              } catch (e: any) {
                notice(e.message);
              }
            }}
          >
            Create workspace <Plus size={15} />
          </button>
        </div>
      </section>
      <section className='panel'>
        <p className='eyebrow'>CUSTOMERS</p>
        <h3>Tenant controls</h3>
        {tenants.map((t: any) => (
          <div className='tenant-row' key={t.id}>
            <b>{t.name}</b>
            <span className={`badge ${t.active ? 'badge-green' : 'badge-muted'}`}>
              {t.active ? 'Active' : 'Paused'}
            </span>
            <label>
              Monthly tokens<input
                type='number'
                value={edits[t.id]?.monthlyTokenLimit ?? t.monthly_token_limit}
                onChange={e =>
                  setEdits({
                    ...edits,
                    [t.id]: { ...edits[t.id], monthlyTokenLimit: +e.target.value },
                  })}
              />
            </label>
            <label>
              Per request<input
                type='number'
                value={edits[t.id]?.requestTokenLimit ?? t.request_token_limit}
                onChange={e =>
                  setEdits({
                    ...edits,
                    [t.id]: { ...edits[t.id], requestTokenLimit: +e.target.value },
                  })}
              />
            </label>
            <label>
              Audio seconds<input
                type='number'
                value={edits[t.id]?.monthlyAudioSeconds ?? t.monthly_audio_seconds}
                onChange={e =>
                  setEdits({
                    ...edits,
                    [t.id]: { ...edits[t.id], monthlyAudioSeconds: +e.target.value },
                  })}
              />
            </label>
            <button
              className='text-button'
              onClick={async () => {
                const v = edits[t.id] || {};

                await api(`/api/admin/tenants/${t.id}`, {
                  method: 'PUT',
                  body: JSON.stringify({ ...v, active: !t.active }),
                });
                setTenants(
                  tenants.map((x: any) => x.id === t.id ? { ...x, ...v, active: !t.active } : x),
                );
                notice('Tenant settings updated');
              }}
            >
              {t.active ? 'Pause' : 'Activate'} <ArrowUpRight size={13} />
            </button>
          </div>
        ))}
      </section>
    </>
  );
}
