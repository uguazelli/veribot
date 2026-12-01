import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Pool } from 'pg';
import { DbService } from '../../database/db.service';
import { BotActivityService } from './bot-activity.service';

const testUrl = process.env.VERIBOT_ACTIVITY_TEST_URL;
const databaseTests = testUrl ? describe : describe.skip;
const tenantA = 'a0000000-0000-4000-8000-000000000001';
const tenantB = 'a0000000-0000-4000-8000-000000000002';
const actor = 'c0000000-0000-4000-8000-000000000001';

databaseTests('Bot activity with PostgreSQL row security', () => {
  let admin: Pool;
  let app: Pool;
  let service: BotActivityService;
  let recorder: typeof import('./activity-recorder');
  let originalUrl: string | undefined;
  let originalHost: string | undefined;

  beforeAll(async () => {
    const url = new URL(testUrl!);

    if (
      url.pathname !== '/veribot_activity_test'
      || !['localhost', '127.0.0.1'].includes(url.hostname)
    ) {
      throw new Error(
        'Database tests require a disposable local database named veribot_activity_test.',
      );
    }
    admin = new Pool({ connectionString: testUrl });
    await admin.query(
      'DROP TABLE IF EXISTS bot_activity_access_events, bot_activity_events, bot_activities, tenants CASCADE',
    );
    await admin.query(
      "DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='veribot_activity_app') THEN DROP OWNED BY veribot_activity_app; DROP ROLE veribot_activity_app; END IF; END $$",
    );
    await admin.query(
      'CREATE TABLE tenants (id uuid PRIMARY KEY, retention_days integer NOT NULL DEFAULT 90)',
    );
    await admin.query(
      await readFile(join(process.cwd(), '../../infra/migrations/007_bot_activity.sql'), 'utf8'),
    );
    await admin.query(
      "CREATE ROLE veribot_activity_app LOGIN PASSWORD 'isolated_test_password' NOSUPERUSER",
    );
    await admin.query('GRANT USAGE ON SCHEMA public TO veribot_activity_app');
    await admin.query('GRANT SELECT ON tenants TO veribot_activity_app');
    await admin.query(
      'GRANT SELECT, INSERT, UPDATE, DELETE ON bot_activities, bot_activity_events, bot_activity_access_events TO veribot_activity_app',
    );
    await admin.query(
      'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO veribot_activity_app',
    );
    await admin.query('INSERT INTO tenants(id,retention_days) VALUES ($1,90),($2,90)', [
      tenantA,
      tenantB,
    ]);
    url.username = 'veribot_activity_app';
    url.password = 'isolated_test_password';
    app = new Pool({ connectionString: url.toString() });
    originalUrl = process.env.DATABASE_URL;
    originalHost = process.env.DB_HOST;
    process.env.DATABASE_URL = url.toString();
    delete process.env.DB_HOST;
    recorder = await import('./activity-recorder');
    const db = {
      tenant: async (tenantId: string, work: (connection: any) => Promise<unknown>) => {
        const connection = await app.connect();

        try {
          await connection.query('BEGIN');
          await connection.query("SELECT set_config('app.tenant_id',$1,true)", [tenantId]);
          const result = await work(connection);

          await connection.query('COMMIT');
          return result;
        } catch (error) {
          await connection.query('ROLLBACK');
          throw error;
        } finally {
          connection.release();
        }
      },
    };

    service = new BotActivityService(db as unknown as DbService);
  });

  afterAll(async () => {
    if (originalUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalUrl;
    if (originalHost === undefined) delete process.env.DB_HOST;
    else process.env.DB_HOST = originalHost;
    await app?.end();
    await admin?.end();
  });

  it('isolates tenants with forced RLS, redacts replies, and audits platform detail access', async () => {
    const idA = await recorder.startActivity({
      tenantId: tenantA,
      channel: 'direct_api',
      correlationKey: 'request-a',
      requestId: 'request-a',
      conversationId: 'conversation-a',
    });
    const idB = await recorder.startActivity({
      tenantId: tenantB,
      channel: 'direct_api',
      correlationKey: 'request-b',
      requestId: 'request-b',
      conversationId: 'conversation-b',
    });

    expect(idA).toBeTruthy();
    expect(idB).toBeTruthy();
    await recorder.recordActivity(tenantA, idA, {
      key: 'generated',
      stage: 'generation',
      status: 'generated',
      reply: 'The token is Bearer sk-abcdefghijklmnop1234.',
      message: 'The AI generated a reply.',
    });
    await recorder.recordActivity(tenantA, idA, {
      key: 'returned',
      stage: 'delivery',
      status: 'returned',
      message: 'Returned by API.',
    });
    await recorder.recordActivity(tenantA, idA, {
      key: 'late-queued',
      stage: 'queue',
      status: 'queued',
      message: 'Queued.',
    });

    const listA = await service.list(tenantA, {});
    const listB = await service.list(tenantB, {});

    expect(listA.items.map(item => item.id)).toEqual([idA]);
    expect(listB.items.map(item => item.id)).toEqual([idB]);
    expect(listA.items[0]).not.toHaveProperty('reply');
    await expect(service.detail(tenantB, idA!)).rejects.toThrow('Activity not found or expired.');
    const detail = await service.detail(tenantA, idA!, actor);

    expect(detail.status).toBe('returned');
    expect(detail.reply).toContain('[redacted]');
    expect(detail.reply).not.toContain('abcdefghijklmnop1234');
    expect(detail.events.map((event: any) => event.stage)).toEqual([
      'received',
      'generation',
      'delivery',
      'queue',
    ]);
    const audit = await admin.query(
      'SELECT tenant_id, activity_id, actor_id FROM bot_activity_access_events',
    );

    expect(audit.rows).toEqual([{ tenant_id: tenantA, activity_id: idA, actor_id: actor }]);
    const connection = await app.connect();

    try {
      await connection.query('BEGIN');
      await connection.query("SELECT set_config('app.tenant_id',$1,true)", [tenantA]);
      const crossTenant = await connection.query(
        'SELECT id FROM bot_activities WHERE tenant_id=$1',
        [tenantB],
      );
      const auditWithoutAdmin = await connection.query('SELECT id FROM bot_activity_access_events');

      expect(crossTenant.rows).toHaveLength(0);
      expect(auditWithoutAdmin.rows).toHaveLength(0);
      await connection.query('ROLLBACK');
    } finally {
      connection.release();
    }
  });

  it('shows a queue retry while preserving a later worker failure', async () => {
    const id = await recorder.startActivity({
      tenantId: tenantB,
      channel: 'chatwoot',
      correlationKey: 'queue-retry',
      conversationId: 'conversation-12345',
    });

    await recorder.recordActivity(tenantB, id, {
      key: 'queue-failed',
      stage: 'queue',
      status: 'failed',
      message: 'Could not queue.',
    });
    await recorder.recordActivity(tenantB, id, {
      key: 'queued',
      stage: 'queue',
      status: 'queued',
      message: 'Queued.',
    });
    expect((await service.detail(tenantB, id!)).status).toBe('queued');
    await recorder.recordActivity(tenantB, id, {
      key: '0:processing',
      stage: 'processing',
      status: 'processing',
      message: 'Worker started.',
    });
    await recorder.recordActivity(tenantB, id, {
      key: '0:failed',
      stage: 'processing',
      status: 'failed',
      message: 'Worker failed.',
    });
    await recorder.recordActivity(tenantB, id, {
      key: 'late-queued',
      stage: 'queue',
      status: 'queued',
      message: 'Queued.',
    });
    expect((await service.detail(tenantB, id!)).status).toBe('failed');
    const filtered = await service.list(tenantB, {
      channel: 'chatwoot',
      status: 'failed',
      search: '12345',
    });

    expect(filtered.items.map(item => item.id)).toEqual([id]);
    expect((await service.list(tenantB, { channel: 'direct_api', search: '12345' })).items)
      .toHaveLength(0);
  });

  it('honors a reduced retention setting and cascades activity and audit records on deletion', async () => {
    const id = await recorder.startActivity({
      tenantId: tenantA,
      channel: 'chatwoot',
      correlationKey: 'retention-test',
      conversationId: '123',
    });

    await service.detail(tenantA, id!, actor);
    await admin.query("UPDATE bot_activities SET created_at=now()-interval '2 days' WHERE id=$1", [
      id,
    ]);
    await admin.query('UPDATE tenants SET retention_days=1 WHERE id=$1', [tenantA]);
    await expect(service.detail(tenantA, id!)).rejects.toThrow('Activity not found or expired.');
    expect(
      (await service.list(tenantA, { from: '2000-01-01T00:00:00Z' })).items.some(item =>
        item.id === id
      ),
    ).toBe(false);
    await admin.query('DELETE FROM tenants WHERE id=$1', [tenantA]);
    expect((await admin.query('SELECT id FROM bot_activities WHERE tenant_id=$1', [tenantA])).rows)
      .toHaveLength(0);
    expect(
      (await admin.query('SELECT id FROM bot_activity_events WHERE tenant_id=$1', [tenantA])).rows,
    ).toHaveLength(0);
    expect(
      (await admin.query('SELECT id FROM bot_activity_access_events WHERE tenant_id=$1', [tenantA]))
        .rows,
    ).toHaveLength(0);
  });
});
