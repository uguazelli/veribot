import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, ArrowRight, Clock3, RefreshCw } from 'lucide-react';
import { api } from '../../shared/api/client';
import './bot-activity.css';

type Tenant = { id: string; name: string; };
type ActivityItem = {
  id: string;
  channel: string;
  status: string;
  requestId: string | null;
  conversationId: string | null;
  messageId: string | null;
  inboxId: string | null;
  createdAt: string;
};
type ActivityDetail = ActivityItem & {
  reply: string | null;
  expiresAt: string;
  events: { id: string; stage: string; message: string; createdAt: string; }[];
};
type Filters = { from: string; to: string; channel: string; status: string; search: string; };

const defaultFilters: Filters = { from: '', to: '', channel: '', status: '', search: '' };
const channelLabels: Record<string, string> = {
  chatwoot: 'Chatwoot',
  direct_api: 'Direct API',
  chatwoot_setup: 'Chatwoot setup',
};
const statusLabels: Record<string, string> = {
  received: 'Received',
  queued: 'Queued',
  processing: 'Processing',
  generated: 'Reply generated',
  delivered: 'Accepted by Chatwoot',
  returned: 'Returned by API',
  needs_human: 'Needs a person',
  skipped: 'Stopped',
  failed: 'Failed',
  delivery_unconfirmed: 'Delivery unconfirmed',
};

function dateTime(value: string) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(value),
  );
}

export function BotActivityPage({ admin, tenants }: { admin: boolean; tenants: Tenant[]; }) {
  const [tenantId, setTenantId] = useState('');
  const [draft, setDraft] = useState<Filters>(defaultFilters);
  const [filters, setFilters] = useState<Filters>(defaultFilters);
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<ActivityItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState<ActivityDetail | null>(null);
  const [detailError, setDetailError] = useState('');
  const [detailLoading, setDetailLoading] = useState(false);
  const requestNumber = useRef(0);
  const detailNumber = useRef(0);
  const base = admin
    ? tenantId ? `/api/admin/tenants/${encodeURIComponent(tenantId)}/bot-activity` : ''
    : '/api/bot-activity';

  const load = useCallback(async (quiet = false) => {
    if (!base) return;
    const current = ++requestNumber.current;

    if (!quiet) setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page) });

      if (filters.from) params.set('from', new Date(filters.from).toISOString());
      if (filters.to) params.set('to', new Date(filters.to).toISOString());
      if (filters.channel) params.set('channel', filters.channel);
      if (filters.status) params.set('status', filters.status);
      if (filters.search.trim()) params.set('search', filters.search.trim());
      const result = await api(`${base}?${params}`);

      if (current !== requestNumber.current) return;
      setItems(result.items);
      setHasMore(result.hasMore);
      setError('');
    } catch (failure) {
      if (current === requestNumber.current) {
        setError(failure instanceof Error ? failure.message : 'Could not load activity.');
      }
    } finally {
      if (current === requestNumber.current) setLoading(false);
    }
  }, [base, filters, page]);

  useEffect(() => {
    if (!base) return;
    const pendingRequests = requestNumber;

    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load(true);
    }, 10_000);

    return () => {
      pendingRequests.current++;
      window.clearInterval(timer);
    };
  }, [base, load]);

  const openDetail = async (id: string) => {
    if (!base) return;
    const current = ++detailNumber.current;

    setSelectedId(id);
    setDetail(null);
    setDetailError('');
    setDetailLoading(true);
    try {
      const result = await api(`${base}/${encodeURIComponent(id)}`);

      if (current === detailNumber.current) setDetail(result);
    } catch (failure) {
      if (current === detailNumber.current) {
        setDetailError(
          failure instanceof Error ? failure.message : 'Could not load activity details.',
        );
      }
    } finally {
      if (current === detailNumber.current) setDetailLoading(false);
    }
  };

  return (
    <div className='bot-activity'>
      {admin && (
        <section className='panel activity-workspace'>
          <div>
            <p className='eyebrow'>WORKSPACE</p>
            <h2>Choose a tenant</h2>
            <p className='muted'>
              Activity and replies belong to the selected workspace. Opening a detail is audited.
            </p>
          </div>
          <label className='field'>
            Tenant
            <select
              value={tenantId}
              onChange={event => {
                requestNumber.current++;
                detailNumber.current++;
                setTenantId(event.target.value);
                setItems([]);
                setSelectedId('');
                setDetail(null);
                setDetailError('');
                setError('');
                setPage(1);
              }}
            >
              <option value=''>Select a workspace</option>
              {tenants.map(tenant => (
                <option value={tenant.id} key={tenant.id}>{tenant.name}</option>
              ))}
            </select>
          </label>
        </section>
      )}
      {(!admin || tenantId) && (
        <>
          <section className='panel activity-filters' aria-label='Activity filters'>
            <div className='activity-section-heading'>
              <div>
                <p className='eyebrow'>MONITORING</p>
                <h2>Find an activity</h2>
                <p className='muted'>
                  Last 24 hours by default. Results refresh every 10 seconds while this page is
                  visible.
                </p>
              </div>
              <button
                type='button'
                className='secondary'
                onClick={() => void load()}
                disabled={loading}
              >
                <RefreshCw size={15} /> Refresh
              </button>
            </div>
            <form
              onSubmit={event => {
                event.preventDefault();
                setPage(1);
                setSelectedId('');
                setDetail(null);
                setFilters({ ...draft });
              }}
            >
              <label className='field'>
                From<input
                  type='datetime-local'
                  value={draft.from}
                  onChange={event => setDraft({ ...draft, from: event.target.value })}
                />
              </label>
              <label className='field'>
                To<input
                  type='datetime-local'
                  value={draft.to}
                  onChange={event => setDraft({ ...draft, to: event.target.value })}
                />
              </label>
              <label className='field'>
                Channel<select
                  value={draft.channel}
                  onChange={event => setDraft({ ...draft, channel: event.target.value })}
                >
                  <option value=''>All channels</option>
                  {Object.entries(channelLabels).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </label>
              <label className='field'>
                Status<select
                  value={draft.status}
                  onChange={event => setDraft({ ...draft, status: event.target.value })}
                >
                  <option value=''>All statuses</option>
                  {Object.entries(statusLabels).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </label>
              <label className='field activity-search'>
                Conversation or request ID<input
                  value={draft.search}
                  maxLength={128}
                  placeholder='Search an ID'
                  onChange={event => setDraft({ ...draft, search: event.target.value })}
                />
              </label>
              <div className='activity-filter-actions'>
                <button className='primary' type='submit'>Apply filters</button>
                <button
                  type='button'
                  className='secondary'
                  onClick={() => {
                    setDraft(defaultFilters);
                    setFilters(defaultFilters);
                    setPage(1);
                    setSelectedId('');
                    setDetail(null);
                  }}
                >
                  Clear
                </button>
              </div>
            </form>
          </section>
          <div className={`activity-content ${selectedId ? 'has-detail' : ''}`}>
            <section className='panel activity-results' aria-label='Activity results'>
              <div className='activity-section-heading'>
                <div>
                  <p className='eyebrow'>ACTIVITY</p>
                  <h2>Recent requests</h2>
                </div>
                <span className='activity-count'>{items.length} on this page</span>
              </div>
              {error && <p role='alert' className='activity-error'>{error}</p>}
              {loading && !items.length && <p role='status' className='muted'>Loading activity…</p>}
              {!loading && !items.length && !error && (
                <div className='activity-empty'>
                  <Activity size={22} />
                  <b>No activity found</b>
                  <p>
                    Try a wider date range or a different filter. New activity appears after this
                    feature is enabled.
                  </p>
                </div>
              )}
              {items.length > 0 && (
                <ul className='activity-list'>
                  {items.map(item => (
                    <li key={item.id}>
                      <button
                        className={`activity-row ${selectedId === item.id ? 'selected' : ''}`}
                        type='button'
                        aria-pressed={selectedId === item.id}
                        onClick={() => void openDetail(item.id)}
                      >
                        <span className='activity-row-icon'>
                          <Activity size={17} />
                        </span>
                        <span className='activity-row-main'>
                          <b>{channelLabels[item.channel] || item.channel}</b>
                          <small>
                            {item.conversationId
                              ? `Conversation ${item.conversationId}`
                              : item.requestId
                              ? `Request ${item.requestId}`
                              : 'Connection setup'}
                          </small>
                          <small>{dateTime(item.createdAt)}</small>
                        </span>
                        <span className={`activity-badge status-${item.status}`}>
                          {statusLabels[item.status] || item.status}
                        </span>
                        <ArrowRight size={16} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className='activity-pagination'>
                <button
                  type='button'
                  className='secondary'
                  disabled={page === 1 || loading}
                  onClick={() => setPage(value => value - 1)}
                >
                  Previous
                </button>
                <span>Page {page}</span>
                <button
                  type='button'
                  className='secondary'
                  disabled={!hasMore || loading}
                  onClick={() => setPage(value => value + 1)}
                >
                  Next
                </button>
              </div>
            </section>
            {selectedId && (
              <section className='panel activity-detail' aria-label='Activity detail'>
                <div className='activity-section-heading'>
                  <div>
                    <p className='eyebrow'>REQUEST DETAIL</p>
                    <h2>What happened</h2>
                  </div>
                  <div className='activity-detail-actions'>
                    <button
                      type='button'
                      className='secondary'
                      disabled={detailLoading}
                      onClick={() => void openDetail(selectedId)}
                    >
                      Refresh detail
                    </button>
                    <button
                      type='button'
                      className='secondary'
                      onClick={() => {
                        detailNumber.current++;
                        setSelectedId('');
                        setDetail(null);
                      }}
                    >
                      Close
                    </button>
                  </div>
                </div>
                {detailLoading && <p role='status' className='muted'>Loading details…</p>}
                {detailError && <p role='alert' className='activity-error'>{detailError}</p>}
                {detail && (
                  <>
                    <span className={`activity-badge status-${detail.status}`}>
                      {statusLabels[detail.status] || detail.status}
                    </span>
                    <dl className='activity-meta'>
                      <div>
                        <dt>Channel</dt>
                        <dd>{channelLabels[detail.channel] || detail.channel}</dd>
                      </div>
                      {detail.conversationId && (
                        <div>
                          <dt>Conversation ID</dt>
                          <dd>{detail.conversationId}</dd>
                        </div>
                      )}
                      {detail.requestId && (
                        <div>
                          <dt>Request ID</dt>
                          <dd>{detail.requestId}</dd>
                        </div>
                      )}
                      {detail.messageId && (
                        <div>
                          <dt>Message ID</dt>
                          <dd>{detail.messageId}</dd>
                        </div>
                      )}
                    </dl>
                    {detail.reply && (
                      <div className='activity-reply'>
                        <p className='eyebrow'>GENERATED REPLY</p>
                        <p>{detail.reply}</p>
                        <small>Recognizable credentials are masked in this view.</small>
                      </div>
                    )}
                    <h3 className='activity-timeline-heading'>Timeline</h3>
                    <ol className='activity-timeline'>
                      {detail.events.map(event => (
                        <li key={event.id}>
                          <span className='activity-timeline-dot' />
                          <div>
                            <p>{event.message}</p>
                            <small>
                              <Clock3 size={12} /> {dateTime(event.createdAt)}
                            </small>
                          </div>
                        </li>
                      ))}
                    </ol>
                    <p className='activity-retention'>
                      Available until {dateTime(detail.expiresAt)}.
                    </p>
                  </>
                )}
              </section>
            )}
          </div>
        </>
      )}
    </div>
  );
}
