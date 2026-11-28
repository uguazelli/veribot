import { Body, Controller, Delete, ForbiddenException, Get, Headers, Param, Post, Put, Req, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtService } from '@nestjs/jwt';
import { AppService } from './app.service';
import { AuthGuard, CurrentSession, Session } from './auth';

@Controller()
export class AppController {
  constructor(private readonly app: AppService, private readonly jwt: JwtService) {}
  @Get('health')
  health() {
    return { status: 'ok' };
  }

  @Post('auth/login')
  async login(@Body() body: any) {
    const user = await this.app.login(body.email || '', body.password || '');

    return {
      accessToken: await this.jwt.signAsync({ sub: user.id }),
      user: { ...user, userId: user.id },
    };
  }

  @Post('webhooks/chatwoot/:tenantId')
  async webhook(
    @Req() req: any,
    @Param('tenantId') tenantId: string,
    @Headers('x-chatwoot-signature') signature: string,
    @Headers('x-chatwoot-timestamp') timestamp: string,
    @Headers('x-chatwoot-delivery') delivery: string,
  ) {
    return this.app.acceptWebhook(
      tenantId,
      req.rawBody,
      signature || '',
      timestamp || '',
      delivery,
      req.body,
    );
  }

  @UseGuards(AuthGuard)
  @Get('api/me')
  me(@CurrentSession() session: Session) {
    return session;
  }

  @UseGuards(AuthGuard)
  @Get('api/setup')
  setup(@CurrentSession() session: Session) {
    return this.app.setup(session);
  }

  @UseGuards(AuthGuard)
  @Put('api/tenant')
  updateTenant(@CurrentSession() session: Session, @Body() body: any) {
    return this.app.updateTenant(session, body);
  }

  @UseGuards(AuthGuard)
  @Put('api/integrations/:provider')
  saveIntegration(
    @CurrentSession() session: Session,
    @Param('provider') provider: string,
    @Body() body: any,
  ) {
    return this.app.saveIntegration(session, provider, body);
  }

  @UseGuards(AuthGuard)
  @Get('api/inboxes')
  inboxes(@CurrentSession() session: Session) {
    return this.app.inboxes(session);
  }

  @UseGuards(AuthGuard)
  @Post('api/inboxes')
  inbox(@CurrentSession() session: Session, @Body() body: any) {
    return this.app.saveInbox(session, body);
  }

  @UseGuards(AuthGuard)
  @Get('api/knowledge')
  sources(@CurrentSession() session: Session) {
    return this.app.sources(session);
  }

  @UseGuards(AuthGuard)
  @Post('api/knowledge')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: Number(process.env.MAX_UPLOAD_BYTES || 10485760) },
    }),
  )
  upload(@CurrentSession() session: Session, @UploadedFile() file: Express.Multer.File) {
    return this.app.uploadKnowledge(session, file);
  }

  @UseGuards(AuthGuard)
  @Delete('api/knowledge/:id')
  deleteSource(@CurrentSession() session: Session, @Param('id') id: string) {
    return this.app.deleteSource(session, id);
  }

  @UseGuards(AuthGuard)
  @Get('api/usage')
  usage(@CurrentSession() session: Session) {
    return this.app.usage(session);
  }

  @UseGuards(AuthGuard)
  @Get('api/admin/tenants')
  tenants(@CurrentSession() session: Session) {
    if (session.role !== 'platform_admin') throw new ForbiddenException();
    return this.app.adminTenants();
  }

  @UseGuards(AuthGuard)
  @Post('api/admin/tenants')
  createTenant(@CurrentSession() session: Session, @Body() body: any) {
    if (session.role !== 'platform_admin') throw new ForbiddenException();
    return this.app.createTenant(body.name, body.email, body.password);
  }

  @UseGuards(AuthGuard)
  @Put('api/admin/tenants/:id')
  setTenant(@CurrentSession() session: Session, @Param('id') id: string, @Body() body: any) {
    if (session.role !== 'platform_admin') throw new ForbiddenException();
    return this.app.setTenant(id, body);
  }
}
