import { useState } from 'react';
import { Activity, ArrowUpRight, AudioLines, Gauge, Plus, Users, Wallet } from 'lucide-react';
import { api } from '../../shared/api/client';
import { Field } from '../../shared/ui/FormFields';
import './AdminPage.css';
import { TenantUsers } from './TenantUsers';

type Tenant = {
  id: string;
  name: string;
  active: boolean;
  users: number;
  monthly_token_limit: number | string;
  request_token_limit: number | string;
  monthly_audio_seconds: number | string;
  monthly_tokens_used?: number | string;
  monthly_audio_seconds_used?: number | string;
  archived_at?: string | null;
  purge_status?: string;
  purge_error?: string | null;
};

type TenantEdit = {
  name?: string;
  monthlyTokenLimit?: number;
  requestTokenLimit?: number;
  monthlyAudioSeconds?: number;
};

type AdminPageProps = {
  tenants: Tenant[];
  setSection: (section: string) => void;
};

const formatCount = (value: number | string | undefined) => Number(value || 0).toLocaleString();

export function AdminOverview({ tenants, setSection }: AdminPageProps) {
  const totals = tenants.reduce((result, tenant) => ({
    users: result.users + Number(tenant.users || 0),
    tokens: result.tokens + Number(tenant.monthly_tokens_used || 0),
    audioSeconds: result.audioSeconds + Number(tenant.monthly_audio_seconds_used || 0),
  }), { users: 0, tokens: 0, audioSeconds: 0 });

  return (
    <div className='admin-overview'>
      <div className='stat-grid'>
        <article className='stat-card'>
          <div className='stat-top'>
            <span>WORKSPACES</span>
            <Users size={16} />
          </div>
          <b>
            {tenants.length}
            <small>provisioned</small>
          </b>
          <p>{tenants.filter(tenant => tenant.active).length} active</p>
        </article>
        <article className='stat-card'>
          <div className='stat-top'>
            <span>ADMIN ACCOUNTS</span>
            <Activity size={16} />
          </div>
          <b>{formatCount(totals.users)}</b>
          <p>Across all workspaces</p>
        </article>
        <article className='stat-card'>
          <div className='stat-top'>
            <span>AI TOKENS THIS MONTH</span>
            <Wallet size={16} />
          </div>
          <b>{formatCount(totals.tokens)}</b>
          <p>UTC calendar month</p>
        </article>
        <article className='stat-card'>
          <div className='stat-top'>
            <span>TRANSCRIPTION</span>
            <AudioLines size={16} />
          </div>
          <b>
            {formatCount(totals.audioSeconds)}
            <small>sec</small>
          </b>
          <p>Audio processed this month</p>
        </article>
      </div>

      <section className='panel'>
        <div className='panel-heading'>
          <div>
            <p className='eyebrow'>CONTROL PLANE</p>
            <h3>Choose a workspace task</h3>
          </div>
        </div>
        <div className='admin-shortcuts'>
          <button className='admin-shortcut' onClick={() => setSection('Tenants')}>
            <Users size={18} />
            <span>
              <b>Manage tenants</b>
              <small>Provision workspaces, set quotas, and control access.</small>
            </span>
            <ArrowUpRight size={15} />
          </button>
          <button className='admin-shortcut' onClick={() => setSection('Usage')}>
            <Gauge size={18} />
            <span>
              <b>Review usage</b>
              <small>Compare token and transcription use with tenant limits.</small>
            </span>
            <ArrowUpRight size={15} />
          </button>
          <button className='admin-shortcut' onClick={() => setSection('Settings')}>
            <Activity size={18} />
            <span>
              <b>Platform settings</b>
              <small>Check runtime models, service configuration, and API limits.</small>
            </span>
            <ArrowUpRight size={15} />
          </button>
        </div>
      </section>
    </div>
  );
}

export function AdminTenantsPage({
  tenants,
  refresh,
  notice,
}: {
  tenants: Tenant[];
  refresh: () => Promise<void>;
  notice: (message: string) => void;
}) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [invitation, setInvitation] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'paused' | 'archived'>('all');
  const [edits, setEdits] = useState<Record<string, TenantEdit>>({});
  const [creating, setCreating] = useState(false);
  const [savingId, setSavingId] = useState('');

  const createTenant = async () => {
    setCreating(true);

    try {
      const result = await api('/api/admin/tenants', {
        method: 'POST',
        body: JSON.stringify({ name, email }),
      });

      setInvitation(result.invitation.url);
      setName('');
      setEmail('');
      await refresh();
      notice('Workspace created');
    } catch (error) {
      notice(error instanceof Error ? error.message : 'Could not create the workspace.');
    } finally {
      setCreating(false);
    }
  };

  const saveTenant = async (tenant: Tenant, toggleActive = false) => {
    setSavingId(tenant.id);

    try {
      await api(`/api/admin/tenants/${tenant.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          ...edits[tenant.id],
          ...(toggleActive ? { active: !tenant.active } : {}),
        }),
      });
      setEdits(current => {
        const next = { ...current };

        delete next[tenant.id];
        return next;
      });
      await refresh();
      notice('Tenant settings updated');
    } catch (error) {
      notice(error instanceof Error ? error.message : 'Could not update tenant settings.');
    } finally {
      setSavingId('');
    }
  };

  const updateLimit = (tenantId: string, key: keyof TenantEdit, value: string) => {
    setEdits(current => ({
      ...current,
      [tenantId]: { ...current[tenantId], [key]: Number(value) },
    }));
  };

  const lifecycle = async (tenant: Tenant, action: 'archive' | 'restore' | 'purge') => {
    if (
      action === 'archive'
      && !window.confirm(
        `Archive ${tenant.name}? Sign-in and automation will stop. Data remains until you purge it.`,
      )
    ) return;
    if (action === 'restore' && !window.confirm(`Restore ${tenant.name} as paused?`)) return;
    let confirmName = '';

    if (action === 'purge') {
      confirmName = window.prompt(
        `Permanently delete ${tenant.name} and VeriBot data/uploads? External CRM records and database backups are not affected. Type the workspace name to confirm.`,
      ) || '';
      if (confirmName !== tenant.name) return;
    }
    setSavingId(tenant.id);
    try {
      const result = await api(`/api/admin/tenants/${tenant.id}/${action}`, {
        method: 'POST',
        ...(action === 'purge' ? { body: JSON.stringify({ confirmName }) } : {}),
      });

      await refresh();
      if (action === 'purge' && result.pending) {
        notice('Workspace purge queued. Status will update when cleanup finishes.');
        void (async () => {
          for (let attempt = 0; attempt < 12; attempt += 1) {
            await new Promise(resolve => window.setTimeout(resolve, 2000));
            const latest = await api('/api/admin/tenants');

            await refresh();
            const current = latest.find((item: Tenant) => item.id === tenant.id);

            if (!current || current.purge_status !== 'pending') break;
          }
        })();
      } else {
        notice(
          action === 'purge' && result.alreadyPurged
            ? 'Workspace was already purged'
            : `Workspace ${action}d`,
        );
      }
    } catch (error) {
      notice(error instanceof Error ? error.message : `Could not ${action} workspace`);
    } finally {
      setSavingId('');
    }
  };

  const visibleTenants = tenants.filter(tenant => {
    const status = tenant.archived_at ? 'archived' : tenant.active ? 'active' : 'paused';

    return (statusFilter === 'all' || status === statusFilter)
      && tenant.name.toLowerCase().includes(search.trim().toLowerCase());
  });

  return (
    <div className='admin-tenants'>
      <section className='panel create-tenant'>
        <p className='eyebrow'>NEW CUSTOMER</p>
        <h3>Provision a workspace</h3>
        <p className='muted'>Creates a tenant and its first administrator.</p>
        <div className='field-grid'>
          <Field label='Company name' value={name} change={setName} />
          <Field label='Admin email' value={email} change={setEmail} />
          <button
            className='primary'
            type='button'
            disabled={creating || !name.trim() || !email.trim()}
            onClick={() => void createTenant()}
          >
            <Plus size={15} /> {creating ? 'Creating workspace…' : 'Create workspace'}
          </button>
        </div>
        {invitation && (
          <div className='issued-link' role='status'>
            <label className='field'>
              First admin invitation · expires in 48 hours<input readOnly value={invitation} />
            </label>
            <button
              className='text-button'
              type='button'
              onClick={() =>
                void navigator.clipboard.writeText(invitation).then(() =>
                  notice('Invitation link copied')
                )}
            >
              Copy invitation link
            </button>
          </div>
        )}
      </section>

      <section className='panel tenants-panel'>
        <div className='panel-heading'>
          <div>
            <p className='eyebrow'>CUSTOMERS</p>
            <h3>
              Tenant controls <span className='count'>{tenants.length}</span>
            </h3>
          </div>
          <Users size={17} aria-hidden='true' />
        </div>
        <div className='tenant-filters'>
          <label className='field'>
            Search workspaces<input
              type='search'
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder='Workspace name'
            />
          </label>
          <label className='field'>
            Status<select
              value={statusFilter}
              onChange={event => setStatusFilter(event.target.value as typeof statusFilter)}
            >
              <option value='all'>All</option>
              <option value='active'>Active</option>
              <option value='paused'>Paused</option>
              <option value='archived'>Archived</option>
            </select>
          </label>
        </div>
        {visibleTenants.length === 0
          ? (
            <div className='admin-empty-state'>
              <Users size={20} />
              <b>No workspaces yet</b>
              <p>Provision a workspace above to get started.</p>
            </div>
          )
          : visibleTenants.map(tenant => (
            <div className='tenant-row' key={tenant.id}>
              <label>
                Workspace name
                <input
                  value={edits[tenant.id]?.name ?? tenant.name}
                  onChange={event =>
                    setEdits(current => ({
                      ...current,
                      [tenant.id]: { ...current[tenant.id], name: event.target.value },
                    }))}
                />
              </label>
              <span className={`badge ${tenant.active ? 'badge-green' : 'badge-muted'}`}>
                {tenant.archived_at
                  ? `Archived${tenant.purge_status === 'failed' ? ' · purge failed' : ''}`
                  : tenant.active
                  ? 'Active'
                  : 'Paused'}
              </span>
              <label>
                Monthly tokens
                <input
                  type='number'
                  min='0'
                  value={edits[tenant.id]?.monthlyTokenLimit ?? tenant.monthly_token_limit}
                  onChange={event =>
                    updateLimit(tenant.id, 'monthlyTokenLimit', event.target.value)}
                />
              </label>
              <label>
                Per request
                <input
                  type='number'
                  min='1'
                  value={edits[tenant.id]?.requestTokenLimit ?? tenant.request_token_limit}
                  onChange={event =>
                    updateLimit(tenant.id, 'requestTokenLimit', event.target.value)}
                />
              </label>
              <label>
                Audio seconds
                <input
                  type='number'
                  min='0'
                  value={edits[tenant.id]?.monthlyAudioSeconds ?? tenant.monthly_audio_seconds}
                  onChange={event =>
                    updateLimit(tenant.id, 'monthlyAudioSeconds', event.target.value)}
                />
              </label>
              <div className='tenant-action-bar'>
                <TenantUsers tenantId={tenant.id} notice={notice} />
                <div className='tenant-actions'>
              <button
                className='tenant-action tenant-action-save'
                type='button'
                disabled={savingId === tenant.id || !edits[tenant.id]
                  || !(edits[tenant.id]?.name ?? tenant.name).trim()}
                onClick={() => void saveTenant(tenant)}
              >
                Save changes
              </button>
              <button
                className='tenant-action'
                type='button'
                disabled={savingId === tenant.id || !!tenant.archived_at}
                onClick={() => void saveTenant(tenant, true)}
              >
                {savingId === tenant.id ? 'Saving…' : tenant.active ? 'Pause' : 'Activate'}
                <ArrowUpRight size={13} />
              </button>
              {tenant.purge_error && (
                <p className='error-text' role='alert'>Purge failed: {tenant.purge_error}</p>
              )}
              {tenant.archived_at
                ? (
                  <>
                    <button
                      className='tenant-action'
                      type='button'
                      disabled={savingId === tenant.id || tenant.purge_status === 'pending'}
                      onClick={() => void lifecycle(tenant, 'restore')}
                    >
                      Restore paused
                    </button>
                    <button
                      className='tenant-action danger-button'
                      type='button'
                      disabled={savingId === tenant.id || tenant.purge_status === 'pending'}
                      onClick={() => void lifecycle(tenant, 'purge')}
                    >
                      {tenant.purge_status === 'pending'
                        ? 'Purge pending'
                        : tenant.purge_status === 'failed'
                        ? 'Retry purge'
                        : 'Permanently purge'}
                    </button>
                  </>
                )
                : (
                  <button
                    className='tenant-action danger-button'
                    type='button'
                    disabled={savingId === tenant.id}
                    onClick={() => void lifecycle(tenant, 'archive')}
                  >
                    Archive
                  </button>
                )}
                </div>
              </div>
            </div>
          ))}
      </section>
    </div>
  );
}

function UsageMeter({
  label,
  used,
  limit,
}: {
  label: string;
  used: number | string | undefined;
  limit: number | string;
}) {
  const usedValue = Number(used || 0);
  const limitValue = Number(limit || 0);
  const percent = limitValue > 0 ? Math.min(100, (usedValue / limitValue) * 100) : 0;

  return (
    <div className='admin-usage-meter'>
      <div className='admin-usage-meter-heading'>
        <b>{label}</b>
        <span>{limitValue > 0 ? `${formatCount(limitValue)} limit` : 'No limit set'}</span>
      </div>
      <div
        className='admin-usage-progress'
        role='progressbar'
        aria-label={`${label} usage`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
      >
        <i style={{ width: `${percent}%` }} />
      </div>
      <p>{formatCount(usedValue)} used this month</p>
    </div>
  );
}

export function AdminUsagePage({ tenants }: { tenants: Tenant[]; }) {
  const totalTokens = tenants.reduce(
    (total, tenant) => total + Number(tenant.monthly_tokens_used || 0),
    0,
  );
  const totalAudio = tenants.reduce(
    (total, tenant) => total + Number(tenant.monthly_audio_seconds_used || 0),
    0,
  );

  return (
    <div className='admin-usage'>
      <div className='stat-grid'>
        <article className='stat-card'>
          <div className='stat-top'>
            <span>AI TOKENS</span>
            <Wallet size={16} />
          </div>
          <b>{formatCount(totalTokens)}</b>
          <p>Used by all workspaces this month</p>
        </article>
        <article className='stat-card'>
          <div className='stat-top'>
            <span>TRANSCRIPTION</span>
            <AudioLines size={16} />
          </div>
          <b>
            {formatCount(totalAudio)}
            <small>sec</small>
          </b>
          <p>Audio processed this month</p>
        </article>
      </div>
      <section className='panel admin-usage-panel'>
        <div className='panel-heading'>
          <div>
            <p className='eyebrow'>UTC CALENDAR MONTH</p>
            <h3>Usage by workspace</h3>
          </div>
          <span className='count'>{tenants.length} workspaces</span>
        </div>
        {tenants.length === 0
          ? <p className='muted'>Workspace usage will appear here after tenants are created.</p>
          : (
            <div className='admin-usage-list'>
              {tenants.map(tenant => (
                <article className='admin-usage-row' key={tenant.id}>
                  <div className='admin-usage-name'>
                    <b>{tenant.name}</b>
                    <span className={`badge ${tenant.active ? 'badge-green' : 'badge-muted'}`}>
                      {tenant.active ? 'Active' : 'Paused'}
                    </span>
                  </div>
                  <UsageMeter
                    label='AI tokens'
                    used={tenant.monthly_tokens_used}
                    limit={tenant.monthly_token_limit}
                  />
                  <UsageMeter
                    label='Transcription audio'
                    used={tenant.monthly_audio_seconds_used}
                    limit={tenant.monthly_audio_seconds}
                  />
                </article>
              ))}
            </div>
          )}
      </section>
    </div>
  );
}
