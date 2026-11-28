import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { PortalModule } from '../portal/portal.module';
import { KnowledgeController } from './knowledge.controller';

@Module({
  imports: [AuthModule, PortalModule],
  controllers: [KnowledgeController],
})
export class KnowledgeModule {}
