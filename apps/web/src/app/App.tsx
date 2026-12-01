import React, { lazy, Suspense, useEffect, useState } from 'react';
import { Activity, ArrowUpRight, BookOpen, Check, Headphones, LayoutDashboard, LogOut, Menu, MessageSquare, Plug, Settings, Users, Wallet, X } from 'lucide-react';
import { AdminOverview, AdminTenantsPage, AdminUsagePage } from '../features/admin/AdminPage';
import { AdminSettingsPage } from '../features/admin/AdminSettingsPage';
import { TenantOverview } from '../features/dashboard/DashboardPage';
import { AssistantChannelPage } from '../features/channels/AssistantChannelPage';
import { AIAndCrmPage } from '../features/integrations/AIAndCrmPage';
import { Knowledge } from '../features/knowledge/KnowledgePage';
import { MemoryPage } from '../features/memory/MemoryPage';
import { SettingsPage } from '../features/settings/SettingsPage';
import { BotActivityPage } from '../features/bot-activity/BotActivityPage';
import './style.css';
import './portal-redesign.css';
import { api } from '../shared/api/client';

const DeveloperApiPage = lazy(() =>
  import('../features/developer-api/DeveloperApiPage').then(module => ({
    default: module.DeveloperApiPage,
  }))
);

type User = { userId: string; tenantId: string | null; role: 'platform_admin' | 'tenant_admin'; };

function AccountLinkPage(
  { token, purpose }: { token: string; purpose: 'reset' | 'invite' | 'email_change'; },
) {
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [message, setMessage] = useState('');
  const [done, setDone] = useState(false);

  const title = purpose === 'invite'
    ? 'Accept invitation'
    : purpose === 'email_change'
    ? 'Confirm email change'
    : 'Reset password';
  const endpoint = purpose === 'invite'
    ? '/auth/accept-invitation'
    : purpose === 'email_change'
    ? '/auth/confirm-email'
    : '/auth/reset-password';

  return (
    <main className='login'>
      <section className='login-card'>
        <h1>{title}</h1>
        {done
          ? (
            <p>
              {purpose === 'email_change' ? 'Email address updated.' : 'Password updated.'}{' '}
              <a href='#/'>Sign in</a>
            </p>
          )
          : purpose === 'email_change'
          ? (
            <form
              onSubmit={async event => {
                event.preventDefault();
                try {
                  await api(endpoint, { method: 'POST', body: JSON.stringify({ token }) });
                  window.history.replaceState(
                    null,
                    '',
                    `${window.location.pathname}#/confirm-email`,
                  );
                  setDone(true);
                } catch (error) {
                  setMessage(error instanceof Error ? error.message : 'Could not confirm email');
                }
              }}
            >
              {message && <p role='alert'>{message}</p>}
              <button className='primary' type='submit'>Confirm email change</button>
            </form>
          )
          : (
            <form
              onSubmit={async event => {
                event.preventDefault();
                if (password !== confirmation) {
                  setMessage('Passwords do not match');
                  return;
                }
                try {
                  await api(endpoint, {
                    method: 'POST',
                    body: JSON.stringify({ token, password }),
                  });
                  window.history.replaceState(
                    null,
                    '',
                    `${window.location.pathname}#/${
                      purpose === 'invite' ? 'accept-invitation' : 'reset-password'
                    }`,
                  );
                  setDone(true);
                } catch (error) {
                  setMessage(error instanceof Error ? error.message : 'Could not reset password');
                }
              }}
            >
              <label className='field'>
                New password<input
                  type='password'
                  autoComplete='new-password'
                  minLength={6}
                  maxLength={72}
                  required
                  value={password}
                  onChange={event => setPassword(event.target.value)}
                />
              </label>
              <label className='field'>
                Confirm password<input
                  type='password'
                  autoComplete='new-password'
                  minLength={6}
                  maxLength={72}
                  required
                  value={confirmation}
                  onChange={event => setConfirmation(event.target.value)}
                />
              </label>
              {message && <p role='alert'>{message}</p>}
              <button className='primary' type='submit'>Reset password</button>
            </form>
          )}
      </section>
    </main>
  );
}

const sectionPaths: Record<string, string> = {
  Overview: 'overview',
  Tenants: 'tenants',
  Usage: 'usage',
  Settings: 'settings',
  'Assistant channel': 'assistant-channel',
  Knowledge: 'knowledge',
  'AI & CRM': 'ai-crm',
  'Conversation memory': 'memory',
  'Developer API': 'developer-api',
  'Bot activity': 'bot-activity',
};

const sectionFromHash = () => {
  const path = window.location.hash.replace(/^#\/?/, '');
  const match = Object.entries(sectionPaths).find(([, slug]) => slug === path);

  return match?.[0] || 'Overview';
};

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
  const [section, setSectionState] = useState(sectionFromHash);
  const [setup, setSetup] = useState<any>(null);
  const [usage, setUsage] = useState<any>({});
  const [sources, setSources] = useState<any[]>([]);
  const [tenants, setTenants] = useState<any[]>([]);
  const [toast, setToast] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const accountLinkMatch = window.location.hash.match(
    /^#\/(reset-password|accept-invite|confirm-email)\/([A-Za-z0-9_-]{43})$/,
  );
  const accountLinkToken = accountLinkMatch?.[2];
  const accountLinkPurpose = accountLinkMatch?.[1] === 'accept-invite'
    ? 'invite'
    : accountLinkMatch?.[1] === 'confirm-email'
    ? 'email_change'
    : 'reset';
  const setSection = (next: string) => {
    setSectionState(next);
    const path = sectionPaths[next] || sectionPaths.Overview;

    if (window.location.hash !== `#/${path}`) window.location.hash = `/${path}`;
    setMenuOpen(false);
  };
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
  useEffect(() => {
    const updateFromHash = () => setSectionState(sectionFromHash());

    window.addEventListener('hashchange', updateFromHash);

    return () => window.removeEventListener('hashchange', updateFromHash);
  }, []);

  if (
    accountLinkToken || window.location.hash === '#/reset-password'
    || window.location.hash === '#/accept-invitation' || window.location.hash === '#/confirm-email'
  ) return <AccountLinkPage token={accountLinkToken || ''} purpose={accountLinkPurpose} />;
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
    ? [['Overview', LayoutDashboard], ['Tenants', Users], ['Bot activity', Activity], [
      'Usage',
      Wallet,
    ], [
      'Settings',
      Settings,
    ]] as any
    : [
      ['Overview', LayoutDashboard],
      ['Assistant channel', MessageSquare],
      ['Bot activity', Activity],
      ['Knowledge', BookOpen],
      ['AI & CRM', Plug],
      ['Conversation memory', Activity],
      ['Developer API', Plug],
      ['Settings', Settings],
    ] as any;

  return (
    <div className={`app-shell ${menuOpen ? 'menu-open' : ''}`}>
      {menuOpen && (
        <button
          className='sidebar-scrim'
          type='button'
          aria-label='Close navigation'
          onClick={() => setMenuOpen(false)}
        />
      )}
      <aside className='sidebar' id='primary-navigation'>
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
        </div>
        <div className='nav-caption'>WORKSPACE</div>
        <nav aria-label='Primary navigation'>
          {nav.map(([n, I]: any) => (
            <a
              href={`#/${sectionPaths[n] || sectionPaths.Overview}`}
              key={n}
              aria-label={n}
              aria-current={section === n ? 'page' : undefined}
              title={n}
              onClick={() => setMenuOpen(false)}
              className={`nav-item ${section === n ? 'active' : ''}`}
            >
              <I size={17} />
              <span>{n}</span>
            </a>
          ))}
        </nav>
        <div className='sidebar-bottom'>
          <button
            className='help-box'
            type='button'
            onClick={() => setSection(admin ? 'Settings' : 'Assistant channel')}
          >
            <Headphones size={17} />
            <span>
              <b>Need a hand?</b>
              <small>Review your setup</small>
            </span>
            <ArrowUpRight size={14} />
          </button>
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
          <button
            className='mobile-menu-button'
            type='button'
            aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}
            aria-expanded={menuOpen}
            aria-controls='primary-navigation'
            onClick={() => setMenuOpen(value => !value)}
          >
            {menuOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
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
                    : section === 'Bot activity'
                    ? 'Inspect assistant requests and delivery outcomes for a workspace.'
                    : section === 'Tenants'
                    ? 'Provision workspaces, manage access, and set tenant budgets.'
                    : section === 'Usage'
                    ? 'Review monthly token and transcription usage across workspaces.'
                    : 'Review runtime services and client API limits for this deployment.'
                  : section === 'Bot activity'
                  ? 'See what the assistant generated and what happened to each request.'
                  : section === 'Developer API'
                  ? 'Manage scoped API keys and explore the versioned client API.'
                  : section === 'Assistant channel'
                  ? 'Choose Chatwoot or Direct API and configure the selected channel.'
                  : section === 'AI & CRM'
                  ? 'Choose your AI provider and connect HubSpot for this workspace.'
                  : 'Connect your inbox and knowledge so every reply has the right context.'}
              </p>
            </div>
            <div className='heading-actions'>
              {!admin && (
                <button
                  className='secondary'
                  onClick={() => setSection('Assistant channel')}
                >
                  <Plug size={15} /> Configure assistant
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
              : section === 'Bot activity'
              ? <BotActivityPage admin tenants={tenants} />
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
                {section === 'Assistant channel' && (
                  <AssistantChannelPage
                    setup={setup}
                    refresh={refresh}
                    notice={notice}
                    setSection={setSection}
                  />
                )}
                {section === 'Knowledge' && (
                  <Knowledge sources={sources} setSources={setSources} notice={notice} />
                )}
                {section === 'AI & CRM' && (
                  <AIAndCrmPage setup={setup} refresh={refresh} notice={notice} />
                )}
                {section === 'Conversation memory' && <MemoryPage />}
                {section === 'Bot activity' && <BotActivityPage admin={false} tenants={tenants} />}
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
