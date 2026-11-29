import 'reflect-metadata';
import { PgBoss } from 'pg-boss';
import { createDatabaseConnectionString, createDatabasePool } from './database/pool';
import { ConversationJobData, processMessage, summarizeConversation } from './features/conversations/conversations.worker';
import { indexSource } from './features/knowledge/knowledge.worker';

const boss = new PgBoss({ connectionString: createDatabaseConnectionString() });
const retentionPool = createDatabasePool();

async function main() {
  await boss.start();
  await boss.createQueue('index-source');
  await boss.createQueue('chatwoot-message');
  await boss.createQueue('idle-summary');
  await boss.createQueue('direct-api-retention');
  await boss.schedule('direct-api-retention', '15 3 * * *');
  await boss.work('index-source', { batchSize: 1 }, async jobs => {
    const [job] = jobs;

    if (job) await indexSource(job);
  });
  await boss.work<ConversationJobData>('chatwoot-message', { batchSize: 1 }, async jobs => {
    const [job] = jobs;

    if (job) await processMessage(job);
  });
  await boss.work<ConversationJobData>('idle-summary', { batchSize: 1 }, async jobs => {
    const [job] = jobs;

    if (job) await summarizeConversation(job);
  });
  await boss.work('direct-api-retention', { batchSize: 1 }, async () => {
    const tenants = await retentionPool.query<{ id: string; }>('SELECT id FROM tenants');

    for (const tenant of tenants.rows) {
      const connection = await retentionPool.connect();

      try {
        await connection.query('BEGIN');
        await connection.query("SELECT set_config('app.tenant_id',$1,true)", [tenant.id]);
        await connection.query(
          'DELETE FROM direct_api_replies WHERE tenant_id=$1 AND expires_at <= now()',
          [tenant.id],
        );
        await connection.query(
          `DELETE FROM token_reservations
          WHERE tenant_id=$1 AND (expires_at <= now() OR (status <> 'reserved' AND created_at < now() - interval '30 days'))`,
          [tenant.id],
        );
        await connection.query('COMMIT');
      } catch (error) {
        await connection.query('ROLLBACK');
        throw error;
      } finally {
        connection.release();
      }
    }
  });
  console.log('VeriBot worker is running');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
