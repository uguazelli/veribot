import React, { lazy, Suspense, useEffect, useState } from 'react';
import { Activity, ArrowUpRight, BookOpen, Check, ChevronDown, Headphones, LayoutDashboard, LogOut, MessageSquare, Plug, Settings, Users, Wallet } from 'lucide-react';
import { AdminOverview, AdminTenantsPage, AdminUsagePage } from '../features/admin/AdminPage';
import { AdminSettingsPage } from '../features/admin/AdminSettingsPage';
import { TenantOverview } from '../features/dashboard/DashboardPage';
import { InboxPage } from '../features/inboxes/InboxesPage';
import { Integrations } from '../features/integrations/IntegrationsPage';
import { Knowledge } from '../features/knowledge/KnowledgePage';
import { MemoryPage } from '../features/memory/MemoryPage';
import { SettingsPage } from '../features/settings/SettingsPage';
import './style.css';
import { api } from '../shared/api/client';

const DeveloperApiPage = lazy(() =>
  import('../features/developer-api/DeveloperApiPage').then(module => ({
    default: module.DeveloperApiPage,
  }))
);

type User = { userId: string; tenantId: string | null; role: 'platform_admin' | 'tenant_admin'; };

function Login({ onLogin }: { onLogin: (u: User) => void; }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  return (
    <main className='login'>
      <div className='login-brand'>
        <div className='mark'>V</div>
        <span>VERIDATA PRO</span>
      </div>
      <section className='login-card'>
        <p className='eyebrow'>CONVERSATION OPERATIONS</p>
        <h1>Sign in to VeriBot</h1>
        <p className='muted'>Manage connected inboxes, knowledge, and CRM actions.</p>
        <form
          onSubmit={async e => {
            e.preventDefault();
            try {
              const r = await api('/auth/login', {
                method: 'POST',
                body: JSON.stringify({ email, password }),
              });

              localStorage.setItem('vb-token', r.accessToken);
              onLogin(r.user);
            } catch (x: any) {
              setError(x.message);
            }
          }}
        >
          <label className='field'>
            Email address<input
              type='email'
              autoComplete='username'
              required
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
          </label>
          <label className='field'>
            Password<input
              type='password'
              autoComplete='current-password'
              required
              value={password}
              onChange={e => setPassword(e.target.value)}
            />
          </label>
          {error && <p role='alert' className='error'>{error}</p>}
          <button className='primary full'>
            Sign in <ArrowUpRight size={16} />
          </button>
        </form>
        <p className='login-foot'>Access is provisioned by your VeriBot administrator.</p>
      </section>
      <div className='login-note'>
        A Veridata Pro product <i /> Practical integration operations
      </div>
    </main>
  );
}

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [section, setSection] = useState('Overview');
  const [setup, setSetup] = useState<any>(null);
  const [usage, setUsage] = useState<any>({});
  const [sources, setSources] = useState<any[]>([]);
  const [tenants, setTenants] = useState<any[]>([]);
  const [form, setForm] = useState<any>({});
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');
  const notice = (s: string) => {
    setToast(s);
    setTimeout(() => setToast(''), 3500);
  };
  const refresh = async () => {
    try {
      const me = await api('/api/me');

      setUser(me);
      if (me.role === 'platform_admin') setTenants(await api('/api/admin/tenants'));
      else {
        setSetup(await api('/api/setup'));
        setUsage(await api('/api/usage'));
        setSources(await api('/api/knowledge'));
      }
    } catch {
      localStorage.removeItem('vb-token');
      setUser(null);
    }
  };

  useEffect(() => {
    if (localStorage.getItem('vb-token')) refresh();
  }, []);
  const save = async (provider: string) => {
    setBusy(true);
    try {
      const f = form[provider] || {};
      const config = provider === 'chatwoot'
        ? {
          baseUrl: f.baseUrl
            || setup?.integrations?.find((x: any) => x.provider === provider)?.config?.baseUrl,
          accountId: f.accountId
            || setup?.integrations?.find((x: any) => x.provider === provider)?.config?.accountId,
          inboxIds: f.inboxIds,
          agentBotId: f.agentBotId,
        }
        : {};

      await api(`/api/integrations/${provider}`, {
        method: 'PUT',
        body: JSON.stringify({
          config,
          secret: f.secret,
          apiToken: f.apiToken,
          webhookSecret: f.webhookSecret,
          agentBotId: f.agentBotId,
        }),
      });
      await refresh();
      notice('Connection settings saved');
    } catch (e: any) {
      notice(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (!user) {
    return (
      <Login
        onLogin={u => {
          setUser(u);
          setSection('Overview');
          refresh();
        }}
      />
    );
  }
  const admin = user.role === 'platform_admin';
  const nav = admin
    ? [['Overview', LayoutDashboard], ['Tenants', Users], ['Usage', Wallet], [
      'Settings',
      Settings,
    ]] as any
    : [
      ['Overview', LayoutDashboard],
      ['Inboxes', MessageSquare],
      ['Knowledge', BookOpen],
      ['Integrations', Plug],
      ['Conversation memory', Activity],
      ['Developer API', Plug],
      ['Settings', Settings],
    ] as any;

  return (
    <div className='app-shell'>
      <aside className='sidebar'>
        <div className='brand'>
          <div className='mark'>V</div>
          <div>
            <strong>VERIBOT</strong>
            <small>BY VERIDATA PRO</small>
          </div>
        </div>
        <div className='workspace-switch'>
          <div className='workspace-avatar'>
            {admin ? 'V' : (setup?.tenant?.name || 'T').slice(0, 1).toUpperCase()}
          </div>
          <div>
            <b>{admin ? 'Platform admin' : setup?.tenant?.name || 'Workspace'}</b>
            <small>{admin ? 'All tenants' : 'Pilot workspace'}</small>
          </div>
          <ChevronDown size={15} />
        </div>
        <div className='nav-caption'>WORKSPACE</div>
        <nav>
          {nav.map(([n, I]: any) => (
            <button
              key={n}
              type='button'
              aria-label={n}
              aria-current={section === n ? 'page' : undefined}
              title={n}
              onClick={() => setSection(n)}
              className={`nav-item ${section === n ? 'active' : ''}`}
            >
              <I size={17} />
              <span>{n}</span>
            </button>
          ))}
        </nav>
        <div className='sidebar-bottom'>
          <div className='help-box'>
            <Headphones size={17} />
            <span>
              <b>Need a hand?</b>
              <small>Review your setup</small>
            </span>
            <ArrowUpRight size={14} />
          </div>
          <button
            className='profile'
            onClick={() => {
              localStorage.removeItem('vb-token');
              setUser(null);
            }}
          >
            <div className='avatar'>{admin ? 'PA' : 'TA'}</div>
            <span>
              <b>{admin ? 'Platform admin' : 'Tenant admin'}</b>
              <small>{user.userId.slice(0, 8)}</small>
            </span>
            <LogOut size={16} />
          </button>
        </div>
      </aside>
      <main className='main'>
        <header className='topbar'>
          <div>
            <span>VeriBot</span>
            <em>/</em>
            <b>{section}</b>
          </div>
          <div className='top-actions'>
            <span className='env'>
              <i /> Pilot environment
            </span>
            <button className='icon-btn' aria-label='Refresh status' onClick={refresh}>
              <Activity size={17} />
            </button>
            <div className='top-avatar'>
              {admin ? 'V' : (setup?.tenant?.name || 'T').slice(0, 1).toUpperCase()}
            </div>
          </div>
        </header>
        <div className='page'>
          <div className='page-heading'>
            <div>
              <p className='eyebrow'>{admin ? 'CONTROL PLANE' : 'TENANT WORKSPACE'}</p>
              <h1>
                {section === 'Overview'
                  ? (admin ? 'Platform overview' : setup?.tenant?.name || 'Workspace overview')
                  : section}
              </h1>
              <p className='muted'>
                {admin
                  ? section === 'Overview'
                    ? 'Monitor workspace activity and jump to the controls you use most.'
                    : section === 'Tenants'
                    ? 'Provision workspaces, manage access, and set tenant budgets.'
                    : section === 'Usage'
                    ? 'Review monthly token and transcription usage across workspaces.'
                    : 'Review runtime services and client API limits for this deployment.'
                  : section === 'Developer API'
                  ? 'Manage scoped API keys and explore the versioned client API.'
                  : 'Connect your inbox and knowledge so every reply has the right context.'}
              </p>
            </div>
            <div className='heading-actions'>
              {!admin && (
                <button className='secondary' onClick={() => setSection('Integrations')}>
                  <Plug size={15} /> Configure integrations
                </button>
              )}
              <button className='primary' onClick={refresh}>
                <Activity size={15} /> Refresh status
              </button>
            </div>
          </div>
          {admin
            ? section === 'Overview'
              ? <AdminOverview tenants={tenants} setSection={setSection} />
              : section === 'Tenants'
              ? <AdminTenantsPage tenants={tenants} refresh={refresh} notice={notice} />
              : section === 'Usage'
              ? <AdminUsagePage tenants={tenants} />
              : <AdminSettingsPage />
            : (
              <>
                {section === 'Overview' && (
                  <TenantOverview
                    setup={setup}
                    usage={usage}
                    sources={sources}
                    setSection={setSection}
                  />
                )}
                {section === 'Integrations' && (
                  <Integrations
                    setup={setup}
                    form={form}
                    setForm={setForm}
                    save={save}
                    busy={busy}
                  />
                )}
                {section === 'Knowledge' && (
                  <Knowledge sources={sources} setSources={setSources} notice={notice} />
                )}
                {section === 'Inboxes' && <InboxPage />}
                {section === 'Conversation memory' && <MemoryPage />}
                {section === 'Settings' && (
                  <SettingsPage setup={setup} refresh={refresh} notice={notice} />
                )}
                {section === 'Developer API' && (
                  <Suspense fallback={<p className='muted'>Loading API tools…</p>}>
                    <DeveloperApiPage tenantActive={setup?.tenant?.active !== false} />
                  </Suspense>
                )}
              </>
            )}
        </div>
        <footer>
          <span>
            VERIDATA PRO <i /> VERIBOT
          </span>
          <span>Connected tools and usage for this workspace</span>
        </footer>
      </main>
      {toast && (
        <div className='toast' role='status'>
          <Check size={16} />
          {toast}
        </div>
      )}
    </div>
  );
}
