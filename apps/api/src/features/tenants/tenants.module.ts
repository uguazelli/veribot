import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PortalModule } from '../portal/portal.module';
import { TenantsController } from './tenants.controller';
import { TenantUsersService } from './tenant-users.service';

@Module({
  imports: [AuthModule, PortalModule],
  controllers: [TenantsController],
  providers: [TenantUsersService],
})
export class TenantsModule {}
