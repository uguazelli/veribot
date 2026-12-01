import { Controller, ForbiddenException, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { AuthGuard, CurrentSession, Session } from '../auth/auth';
import { BotActivityService } from './bot-activity.service';

@Controller()
@UseGuards(AuthGuard)
export class BotActivityController {
  constructor(private readonly activity: BotActivityService) {}

  @Get('api/bot-activity')
  tenantList(@CurrentSession() session: Session, @Query() query: Record<string, string>) {
    return this.activity.list(this.tenantId(session), query);
  }

  @Get('api/bot-activity/:id')
  tenantDetail(@CurrentSession() session: Session, @Param('id', ParseUUIDPipe) id: string) {
    return this.activity.detail(this.tenantId(session), id);
  }

  @Get('api/admin/tenants/:tenantId/bot-activity')
  adminList(
    @CurrentSession() session: Session,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Query() query: Record<string, string>,
  ) {
    this.assertAdmin(session);
    return this.activity.list(tenantId, query);
  }

  @Get('api/admin/tenants/:tenantId/bot-activity/:id')
  adminDetail(
    @CurrentSession() session: Session,
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    this.assertAdmin(session);
    return this.activity.detail(tenantId, id, session.userId);
  }

  private tenantId(session: Session) {
    if (session.role !== 'tenant_admin' || !session.tenantId) throw new ForbiddenException();
    return session.tenantId;
  }

  private assertAdmin(session: Session) {
    if (session.role !== 'platform_admin') throw new ForbiddenException();
  }
}
