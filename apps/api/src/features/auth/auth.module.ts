import { Module } from '@nestjs/common';
import { PortalModule } from '../portal/portal.module';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth';

@Module({
  imports: [PortalModule],
  controllers: [AuthController],
  providers: [AuthGuard],
  exports: [AuthGuard],
})
export class AuthModule {}
