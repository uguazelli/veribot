import { Module } from '@nestjs/common';
import { PortalModule } from '../portal/portal.module';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth';
import { AccountLinksService } from './account-links.service';

@Module({
  imports: [PortalModule],
  controllers: [AuthController],
  providers: [AuthGuard, AccountLinksService],
  exports: [AuthGuard, AccountLinksService],
})
export class AuthModule {}
