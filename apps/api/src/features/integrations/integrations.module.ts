import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PortalModule } from '../portal/portal.module';
import { IntegrationsController } from './integrations.controller';

@Module({
  imports: [AuthModule, PortalModule],
  controllers: [IntegrationsController],
})
export class IntegrationsModule {}
