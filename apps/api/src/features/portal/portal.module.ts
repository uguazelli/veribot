import { Module } from '@nestjs/common';
import { DbService } from '../../database/db.service';
import { PortalService } from './portal.service';

@Module({
  providers: [DbService, PortalService],
  exports: [DbService, PortalService],
})
export class PortalModule {}
