import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { ApiKeysModule } from './features/api-keys/api-keys.module';
import { BotActivityModule } from './features/bot-activity/bot-activity.module';
import { AuthModule } from './features/auth/auth.module';
import { ClientApiModule } from './features/client-api/client-api.module';
import { DeveloperApiDocsModule } from './features/client-api/developer-api-docs.module';
import { ConversationsModule } from './features/conversations/conversations.module';
import { HealthModule } from './features/health/health.module';
import { IntegrationsModule } from './features/integrations/integrations.module';
import { KnowledgeModule } from './features/knowledge/knowledge.module';
import { PortalModule } from './features/portal/portal.module';
import { TenantsModule } from './features/tenants/tenants.module';
import { UsageModule } from './features/usage/usage.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: ['.env', '../../.env'] }),
    JwtModule.register({
      global: true,
      secret: process.env.JWT_SECRET || 'development-only-secret-change-me',
      signOptions: { expiresIn: '12h' },
    }),
    ApiKeysModule,
    BotActivityModule,
    AuthModule,
    ClientApiModule,
    DeveloperApiDocsModule,
    ConversationsModule,
    HealthModule,
    IntegrationsModule,
    KnowledgeModule,
    PortalModule,
    TenantsModule,
    UsageModule,
  ],
})
export class AppModule {}
