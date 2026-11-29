import { Body, Controller, ForbiddenException, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { AuthGuard, CurrentSession, Session } from '../auth/auth';
import { PortalService } from '../portal/portal.service';

@Controller()
@UseGuards(AuthGuard)
export class TenantsController {
  constructor(private readonly service: PortalService) {}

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

    return this.service.createTenant(body.name, body.email, body.password);
  }

  @Put('api/admin/tenants/:id')
  updateLimits(@CurrentSession() session: Session, @Param('id') id: string, @Body() body: any) {
    this.assertPlatformAdmin(session);

    return this.service.setTenant(id, body);
  }

  private assertPlatformAdmin(session: Session) {
    if (session.role !== 'platform_admin') throw new ForbiddenException();
  }
}
