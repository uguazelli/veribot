import { Controller, ForbiddenException, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthGuard, CurrentSession, Session } from '../auth/auth';
import { OpenApiDocumentService } from './openapi-document.service';

@ApiTags('Developer API documentation')
@ApiBearerAuth()
@Controller('api/developer')
@UseGuards(AuthGuard)
export class DeveloperApiDocsController {
  constructor(private readonly document: OpenApiDocumentService) {}

  @Get('openapi.json')
  @ApiOperation({ summary: 'Download the versioned client API OpenAPI document' })
  openApi(@CurrentSession() session: Session) {
    if (session.role !== 'tenant_admin' || !session.tenantId) {
      throw new ForbiddenException({
        code: 'tenant_admin_required',
        message: 'A tenant administrator session is required.',
      });
    }

    return this.document.get();
  }
}
