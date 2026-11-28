import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PortalModule } from '../portal/portal.module';
import { TenantsController } from './tenants.controller';

@Module({
  imports: [AuthModule, PortalModule],
  controllers: [TenantsController],
})
export class TenantsModule {}
