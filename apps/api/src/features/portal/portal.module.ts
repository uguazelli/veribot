import { Module } from '@nestjs/common';
import { DbService } from '../../database/db.service';
import { ChatwootApiClient } from '../integrations/chatwoot-api.client';
import { PortalService } from './portal.service';

@Module({
  providers: [DbService, ChatwootApiClient, PortalService],
  exports: [DbService, PortalService],
})
export class PortalModule {}
