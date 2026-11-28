import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { AuthGuard, CurrentSession, Session } from '../auth/auth';
import { CreateApiKeyDto } from './create-api-key.dto';
import { ApiKeysService } from './api-keys.service';

@ApiTags('Developer API keys')
@ApiBearerAuth()
@Controller('api/developer/keys')
@UseGuards(AuthGuard)
export class ApiKeysController {
  constructor(private readonly service: ApiKeysService) {}

  @Get()
  @ApiOperation({ summary: 'List API keys for this workspace' })
  list(@CurrentSession() session: Session) {
    return this.service.list(this.tenantId(session));
  }

  @Post()
  @ApiOperation({ summary: 'Create a scoped API key. The secret is returned once.' })
  async create(
    @CurrentSession() session: Session,
    @Body() body: CreateApiKeyDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'no-store');

    return this.service.create(this.tenantId(session), session.userId, body.name, body.permissions);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Revoke an API key in this workspace' })
  async revoke(
    @CurrentSession() session: Session,
    @Param('id', new ParseUUIDPipe({ version: '4' })) id: string,
  ) {
    await this.service.revoke(this.tenantId(session), session.userId, id);
  }

  private tenantId(session: Session): string {
    if (session.role !== 'tenant_admin' || !session.tenantId) {
      throw new ForbiddenException({
        code: 'tenant_admin_required',
        message: 'A tenant administrator session is required.',
      });
    }

    return session.tenantId;
  }
}
