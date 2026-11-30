import { useState } from 'react';
import { ChevronDown, Copy, UserPlus, Users } from 'lucide-react';
import { api } from '../../shared/api/client';

type TenantUser = {
  id: string;
  email: string;
  email_verified_at: string | null;
  suspended_at: string | null;
};

type IssuedLink = { url: string; expiresInSeconds: number; };

export function TenantUsers(
  { tenantId, notice }: { tenantId: string; notice: (message: string) => void; },
) {
  const [users, setUsers] = useState<TenantUser[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState('');
  const [newEmail, setNewEmail] = useState<Record<string, string>>({});
  const [issued, setIssued] = useState<IssuedLink | null>(null);

  const load = async () => {
    try {
      setUsers(await api(`/api/admin/tenants/${tenantId}/users`));
    } catch (error) {
      notice(error instanceof Error ? error.message : 'Could not load users');
    }
  };

  const issue = async (path: string, body?: unknown) => {
    setIssued(null);
    try {
      const result = await api(path, {
        method: 'POST',
        body: body ? JSON.stringify(body) : undefined,
      });

      setIssued(result);
    } catch (error) {
      notice(error instanceof Error ? error.message : 'Could not issue account link');
    }
  };

  const invite = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await api(`/api/admin/tenants/${tenantId}/users`, {
        method: 'POST',
        body: JSON.stringify({ email }),
      });

      setEmail('');
      setIssued(result);
      await load();
      notice('Invitation created. Copy the link and share it privately.');
    } catch (error) {
      notice(error instanceof Error ? error.message : 'Could not invite user');
    } finally {
      setBusy(false);
    }
  };

  const change = async (
    user: TenantUser,
    action: 'suspend' | 'reactivate' | 'remove' | 'cancel-invitation',
  ) => {
    if (action === 'remove' && !window.confirm(`Remove ${user.email} from this workspace?`)) return;
    if (
      action === 'cancel-invitation'
      && !window.confirm(`Cancel the pending invitation for ${user.email}?`)
    ) return;
    setBusy(true);
    try {
      await api(`/api/admin/tenants/${tenantId}/users/${user.id}/${action}`, { method: 'POST' });
      await load();
      notice('User updated');
    } catch (error) {
      notice(error instanceof Error ? error.message : 'Could not update user');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className='tenant-users'>
      <button
        className='text-button'
        type='button'
        aria-expanded={!!users}
        onClick={() => users ? setUsers(null) : void load()}
      >
        <Users size={16} aria-hidden='true' /> {users ? 'Hide users' : 'Manage users'} <ChevronDown size={15} aria-hidden='true' />
      </button>
      {users && (
        <div className='tenant-users-content'>
          <div className='tenant-users-heading'><div><h4>Workspace users</h4><p>Manage access for this workspace.</p></div><span>{users.length} {users.length === 1 ? 'user' : 'users'}</span></div>
          <form className='tenant-user-invite' onSubmit={invite}>
            <label className='field'>
              Email address<input placeholder='name@company.com'
                type='email'
                required
                autoComplete='email'
                value={email}
                onChange={event => setEmail(event.target.value)}
              />
            </label>
            <button className='primary' type='submit' disabled={busy || !email.trim()}>
              <UserPlus size={16} aria-hidden='true' /> {busy ? 'Creating…' : 'Invite admin'}
            </button>
          </form>
          {issued && (
            <div className='issued-link' role='status'>
              <label className='field'>
                One-time link · expires in {Math.round(issued.expiresInSeconds / 3600)}{' '}
                hours<input readOnly value={issued.url} />
              </label>
              <button
                type='button'
                className='text-button'
                onClick={() =>
                  void navigator.clipboard.writeText(issued.url).then(() => notice('Link copied'))}
              >
                <Copy size={15} aria-hidden='true' /> Copy link
              </button>
            </div>
          )}
          {users.length === 0 && <p>No users in this workspace.</p>}
          {users.map(user => {
            const pending = !user.email_verified_at;
            const status = user.suspended_at
              ? 'Suspended'
              : pending
              ? 'Invitation pending'
              : 'Active';

            return (
              <article className='tenant-user-row' key={user.id}>
                <div className='tenant-user-identity'><span className='tenant-user-avatar' aria-hidden='true'>{user.email.charAt(0).toUpperCase()}</span><div><b>{user.email}</b><span className='tenant-user-status'>{status} · Tenant admin</span></div></div>
                <details className='tenant-user-actions'><summary>Manage <ChevronDown size={14} aria-hidden='true' /></summary><div className='tenant-user-action-content'>
                {pending
                  ? (
                    <button
                      className='text-button'
                      type='button'
                      disabled={busy}
                      onClick={() =>
                        void issue(`/api/admin/tenants/${tenantId}/users/${user.id}/invite-link`)}
                    >
                      Copy / replace invitation
                    </button>
                  )
                  : (
                    <>
                      <button
                        className='text-button'
                        type='button'
                        disabled={busy || !!user.suspended_at}
                        onClick={() =>
                          void issue(`/api/admin/tenants/${tenantId}/users/${user.id}/reset-link`)}
                      >
                        Reset password
                      </button>
                      <label className='field'>
                        New email<input
                          type='email'
                          value={newEmail[user.id] || ''}
                          onChange={event =>
                            setNewEmail(current => ({ ...current, [user.id]: event.target.value }))}
                        />
                      </label>
                      <button
                        className='text-button'
                        type='button'
                        disabled={busy || !newEmail[user.id]?.trim()}
                        onClick={() =>
                          void issue(`/api/admin/tenants/${tenantId}/users/${user.id}/email-link`, {
                            email: newEmail[user.id],
                          })}
                      >
                        Issue email change link
                      </button>
                    </>
                  )}
                <button
                  className='text-button'
                  type='button'
                  disabled={busy}
                  onClick={() => void change(user, user.suspended_at ? 'reactivate' : 'suspend')}
                >
                  {user.suspended_at ? 'Reactivate' : 'Suspend'}
                </button>
                <button
                  className='text-button'
                  type='button'
                  disabled={busy}
                  onClick={() => void change(user, pending ? 'cancel-invitation' : 'remove')}
                >
                  {pending ? 'Cancel invitation' : 'Remove user'}
                </button>
                </div></details>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
