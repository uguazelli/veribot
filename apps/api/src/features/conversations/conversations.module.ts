import { Module } from '@nestjs/common';
import { PortalModule } from '../portal/portal.module';
import { ChatwootWebhookController } from './chatwoot-webhook.controller';

@Module({
  imports: [PortalModule],
  controllers: [ChatwootWebhookController],
})
export class ConversationsModule {}
