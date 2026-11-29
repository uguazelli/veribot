import { Module } from '@nestjs/common';
import { ApiKeysModule } from '../api-keys/api-keys.module';
import { PortalModule } from '../portal/portal.module';
import { ClientApiController } from './client-api.controller';
import { ClientApiExceptionFilter } from './client-api-exception.filter';
import { ClientApiService } from './client-api.service';
import { ClientAssistantService } from './client-assistant.service';
import { OpenApiDocumentService } from './openapi-document.service';

@Module({
  imports: [ApiKeysModule, PortalModule],
  controllers: [ClientApiController],
  providers: [
    ClientApiExceptionFilter,
    ClientApiService,
    ClientAssistantService,
    OpenApiDocumentService,
  ],
  exports: [OpenApiDocumentService],
})
export class ClientApiModule {}
