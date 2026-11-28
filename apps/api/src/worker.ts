import 'reflect-metadata';
import { PgBoss } from 'pg-boss';
import { processMessage, summarizeConversation } from './features/conversations/conversations.worker';
import { indexSource } from './features/knowledge/knowledge.worker';

const boss = new PgBoss({ connectionString: process.env.DATABASE_URL });

async function main() {
  await boss.start();
  await boss.work('index-source', indexSource);
  await boss.work('chatwoot-message', processMessage);
  await boss.work('idle-summary', summarizeConversation);
  console.log('VeriBot worker is running');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
