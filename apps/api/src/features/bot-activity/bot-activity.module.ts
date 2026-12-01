import { Module } from '@nestjs/common';
import { PortalModule } from '../portal/portal.module';
import { AuthModule } from '../auth/auth.module';
import { BotActivityController } from './bot-activity.controller';
import { BotActivityService } from './bot-activity.service';

@Module({
  imports: [AuthModule, PortalModule],
  controllers: [BotActivityController],
  providers: [BotActivityService],
})
export class BotActivityModule {}
