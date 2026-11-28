import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PortalModule } from '../portal/portal.module';
import { ClientApiModule } from './client-api.module';
import { DeveloperApiDocsController } from './developer-api-docs.controller';

@Module({
  imports: [AuthModule, PortalModule, ClientApiModule],
  controllers: [DeveloperApiDocsController],
})
export class DeveloperApiDocsModule {}
