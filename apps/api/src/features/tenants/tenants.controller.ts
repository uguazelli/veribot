import { Body, Controller, ForbiddenException, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { AuthGuard, CurrentSession, Session } from '../auth/auth';
import { PortalService } from '../portal/portal.service';
import { TenantUsersService } from './tenant-users.service';

@Controller()
@UseGuards(AuthGuard)
export class TenantsController {
  constructor(
    private readonly service: PortalService,
    private readonly tenantUsers: TenantUsersService,
  ) {}

  @Get('api/admin/tenants/:id/users')
  users(@CurrentSession() session: Session, @Param('id') id: string) {
    this.assertPlatformAdmin(session);
    return this.tenantUsers.list(id);
  }

  @Post('api/admin/tenants/:id/users/:userId/:action')
  changeUser(
    @CurrentSession() session: Session,
    @Param('id') id: string,
    @Param('userId') userId: string,
    @Param('action') action: string,
    @Body() body: any,
  ) {
    this.assertPlatformAdmin(session);
    if (action === 'reset-link') {
      return this.tenantUsers.accountLink(id, userId, session.userId, 'reset');
    }
    if (action === 'invite-link') {
      return this.tenantUsers.accountLink(id, userId, session.userId, 'invite');
    }
    if (action === 'email-link') {
      return this.tenantUsers.accountLink(id, userId, session.userId, 'email_change', body.email);
    }
    return this.tenantUsers.change(id, userId, action, session.userId);
  }

  @Post('api/admin/tenants/:id/users')
  inviteUser(@CurrentSession() session: Session, @Param('id') id: string, @Body() body: any) {
    this.assertPlatformAdmin(session);
    return this.tenantUsers.invite(id, body.email, session.userId);
  }

  @Get('api/setup')
  setup(@CurrentSession() session: Session) {
    return this.service.setup(session);
  }

  @Put('api/tenant')
  update(@CurrentSession() session: Session, @Body() body: any) {
    return this.service.updateTenant(session, body);
  }

  @Put('api/tenant/channel')
  setAssistantChannel(@CurrentSession() session: Session, @Body() body: any) {
    return this.service.setAssistantChannel(session, body.channel);
  }

  @Get('api/admin/tenants')
  list(@CurrentSession() session: Session) {
    this.assertPlatformAdmin(session);

    return this.service.adminTenants();
  }

  @Get('api/admin/settings')
  platformSettings(@CurrentSession() session: Session) {
    this.assertPlatformAdmin(session);

    return this.service.adminSettings();
  }

  @Post('api/admin/tenants')
  create(@CurrentSession() session: Session, @Body() body: any) {
    this.assertPlatformAdmin(session);
    return this.service.createTenant(body.name, body.email).then(async result => ({
      ...result,
      invitation: await this.tenantUsers.accountLink(
        result.tenant.id,
        result.user.id,
        session.userId,
        'invite',
      ),
    }));
  }

  @Put('api/admin/tenants/:id')
  updateLimits(@CurrentSession() session: Session, @Param('id') id: string, @Body() body: any) {
    this.assertPlatformAdmin(session);

    return this.service.setTenant(id, body);
  }

  @Post('api/admin/tenants/:id/archive')
  archive(@CurrentSession() session: Session, @Param('id') id: string) {
    this.assertPlatformAdmin(session);
    return this.tenantUsers.archive(id, session.userId);
  }

  @Post('api/admin/tenants/:id/restore')
  restore(@CurrentSession() session: Session, @Param('id') id: string) {
    this.assertPlatformAdmin(session);
    return this.tenantUsers.restore(id, session.userId);
  }

  @Post('api/admin/tenants/:id/purge')
  purge(@CurrentSession() session: Session, @Param('id') id: string, @Body() body: any) {
    this.assertPlatformAdmin(session);
    return this.tenantUsers.purge(id, body.confirmName, session.userId);
  }

  private assertPlatformAdmin(session: Session) {
    if (session.role !== 'platform_admin') throw new ForbiddenException();
  }
}
