import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PortalModule } from '../portal/portal.module';
import { ApiKeysController } from './api-keys.controller';
import { ApiKeysService } from './api-keys.service';
import { ApiKeyGuard } from './api-key.guard';
import { ClientApiRateLimitService } from './client-api-rate-limit.service';

@Module({
  imports: [AuthModule, PortalModule],
  controllers: [ApiKeysController],
  providers: [ApiKeysService, ApiKeyGuard, ClientApiRateLimitService],
  exports: [ApiKeysService, ApiKeyGuard, ClientApiRateLimitService],
})
export class ApiKeysModule {}
