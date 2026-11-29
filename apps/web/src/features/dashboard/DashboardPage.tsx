import { Activity, ArrowUpRight, BookOpen, Command, MessageSquare, ShieldCheck, Timer, Wallet } from 'lucide-react';
import { Step } from '../../shared/ui/SetupStep';

type Props = {
  setup: any;
  usage: any;
  sources: any[];
  setSection: (section: string) => void;
};

export function TenantOverview({ setup, usage, sources, setSection }: Props) {
  const integrations = setup?.integrations || [];
  const has = (provider: string) =>
    integrations.some((item: any) => item.provider === provider && item.status === 'connected');
  const activeChannel = setup?.tenant?.active_channel;
  const channelLabel = activeChannel === 'chatwoot'
    ? 'Chatwoot'
    : activeChannel === 'direct_api'
    ? 'Direct API'
    : 'Paused';
  const tokenLimit = Number(setup?.tenant?.monthly_token_limit || 0);
  const tokenUsage = Number(usage.tokens || 0);
  const tokenPct = tokenLimit ? Math.min(100, tokenUsage / tokenLimit * 100) : 0;
  const readySources = sources.filter(source => source.status === 'ready').length;

  return (
    <>
      <div className='welcome-row'>
        <div>
          <h2>Your assistant workspace</h2>
          <p>Configure where messages arrive, which AI answers, and what knowledge it can use.</p>
        </div>
        <span className='date-chip'>
          <i />
          {channelLabel} {activeChannel ? 'active' : 'not active'}
        </span>
      </div>

      <div className='stat-grid'>
        <article className='stat-card'>
          <div className='stat-top'>
            <span>MONTHLY TOKENS</span>
            <Wallet size={16} />
          </div>
          <b>
            {tokenUsage.toLocaleString()} <small>/ {tokenLimit.toLocaleString()}</small>
          </b>
          <div
            className='progress'
            aria-label={`${Math.round(tokenPct)}% of monthly AI tokens used`}
          >
            <i style={{ width: `${tokenPct}%` }} />
          </div>
          <p>Usage renews at the start of the UTC month</p>
        </article>
        <article className='stat-card'>
          <div className='stat-top'>
            <span>CONNECTED SYSTEMS</span>
            <Activity size={16} />
          </div>
          <b>
            {integrations.filter((item: any) => item.status === 'connected').length}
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
          <p>{readySources} indexed and available for retrieval</p>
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
              <p className='eyebrow'>SETUP CHECKLIST</p>
              <h3>Connect the pieces you need</h3>
            </div>
            <span className='count'>Workspace created</span>
          </div>
          <div className='setup-list'>
            <Step
              done={Boolean(activeChannel)}
              n='01'
              title='Choose an assistant channel'
              detail='Chatwoot or your Direct API.'
              click={() => setSection('Assistant channel')}
            />
            <Step
              done={has('openai')}
              n='02'
              title='Choose your AI provider'
              detail='Use the platform key or your own OpenAI key.'
              click={() => setSection('AI & CRM')}
            />
            <Step
              done={readySources > 0}
              n='03'
              title='Add team knowledge'
              detail='Only indexed sources can ground a reply.'
              click={() => setSection('Knowledge')}
            />
            <Step
              done={has('hubspot')}
              n='04'
              title='Connect HubSpot'
              detail='Link contacts and add conversation summaries.'
              click={() => setSection('AI & CRM')}
            />
          </div>
        </section>

        <section className='panel'>
          <div className='panel-heading'>
            <div>
              <p className='eyebrow'>CONNECTION STATUS</p>
              <h3>Services for this workspace</h3>
            </div>
            <span className='live-label'>● LIVE</span>
          </div>
          {[
            [
              'Chatwoot',
              'Inbox and conversation events',
              <MessageSquare key='chatwoot' />,
              has('chatwoot'),
            ],
            [
              'OpenAI',
              'Replies, knowledge search, and transcription',
              <Activity key='openai' />,
              has('openai'),
            ],
            [
              'HubSpot',
              'Contact records and conversation summaries',
              <Command key='hubspot' />,
              has('hubspot'),
            ],
          ].map(([name, detail, icon, connected]: any) => (
            <div className='connection' key={name}>
              <div className='connection-mark'>{icon}</div>
              <div className='connection-copy'>
                <b>{name}</b>
                <small>{detail}</small>
              </div>
              <span className={`badge ${connected ? 'badge-green' : 'badge-muted'}`}>
                <i />
                {connected ? 'Connected' : 'Not connected'}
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
            Quiet conversation summaries run after {setup?.tenant?.summary_idle_minutes || 15}{' '}
            minutes
          </b>
          <p>VeriBot adds a private Chatwoot note and updates HubSpot when a contact is linked.</p>
        </div>
        <button className='text-button' type='button' onClick={() => setSection('Settings')}>
          Change timing <ArrowUpRight size={14} />
        </button>
      </div>
    </>
  );
}
