import { Body, Controller, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { AuthGuard, CurrentSession, Session } from '../auth/auth';
import { PortalService } from '../portal/portal.service';

@Controller()
@UseGuards(AuthGuard)
export class IntegrationsController {
  constructor(private readonly service: PortalService) {}

  @Put('api/integrations/:provider')
  save(@CurrentSession() session: Session, @Param('provider') provider: string, @Body() body: any) {
    return this.service.saveIntegration(session, provider, body);
  }

  @Post('api/integrations/chatwoot/discover')
  discoverChatwoot(@CurrentSession() session: Session, @Body() body: any) {
    return this.service.discoverChatwoot(session, body);
  }

  @Get('api/inboxes')
  inboxes(@CurrentSession() session: Session) {
    return this.service.inboxes(session);
  }

  @Post('api/inboxes')
  saveInbox(@CurrentSession() session: Session, @Body() body: any) {
    return this.service.saveInbox(session, body);
  }
}
