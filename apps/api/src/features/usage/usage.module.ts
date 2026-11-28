import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PortalModule } from '../portal/portal.module';
import { UsageController } from './usage.controller';

@Module({
  imports: [AuthModule, PortalModule],
  controllers: [UsageController],
})
export class UsageModule {}
