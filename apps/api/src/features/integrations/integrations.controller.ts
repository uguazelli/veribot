import { Body, Controller, Get, HttpException, Param, Post, Put, UseGuards } from '@nestjs/common';
import { AuthGuard, CurrentSession, Session } from '../auth/auth';
import { PortalService } from '../portal/portal.service';
import { newActivityKey, recordActivity, startActivity } from '../bot-activity/activity-recorder';

@Controller()
@UseGuards(AuthGuard)
export class IntegrationsController {
  constructor(private readonly service: PortalService) {}

  @Put('api/integrations/:provider')
  async save(
    @CurrentSession() session: Session,
    @Param('provider') provider: string,
    @Body() body: any,
  ) {
    try {
      return await this.service.saveIntegration(session, provider, body);
    } catch (error) {
      if (provider === 'chatwoot') await this.recordSetupFailure(session, error, 'save');
      throw error;
    }
  }

  @Post('api/integrations/chatwoot/discover')
  async discoverChatwoot(@CurrentSession() session: Session, @Body() body: any) {
    try {
      return await this.service.discoverChatwoot(session, body);
    } catch (error) {
      await this.recordSetupFailure(session, error, 'discovery');
      throw error;
    }
  }

  @Get('api/inboxes')
  inboxes(@CurrentSession() session: Session) {
    return this.service.inboxes(session);
  }

  @Post('api/inboxes')
  saveInbox(@CurrentSession() session: Session, @Body() body: any) {
    return this.service.saveInbox(session, body);
  }

  private async recordSetupFailure(
    session: Session,
    error: unknown,
    operation: 'save' | 'discovery',
  ) {
    if (session.role !== 'tenant_admin' || !session.tenantId) return;
    const response = error instanceof HttpException ? error.getResponse() : null;
    const rawMessage = typeof response === 'string'
      ? response
      : typeof response === 'object' && response !== null && 'message' in response
      ? String(response.message)
      : '';
    const message = /rejected.*token|user access token/i.test(rawMessage)
      ? 'Chatwoot rejected the user token. Check the token in Chatwoot Profile settings.'
      : /permission|access.*account/i.test(rawMessage)
      ? 'The Chatwoot user cannot access the selected account or inbox. Check account permissions.'
      : /reach|network|unavailable/i.test(rawMessage)
      ? 'Could not reach Chatwoot. Check the server URL and network connection.'
      : /inbox|bot/i.test(rawMessage)
      ? 'Check the selected inboxes and their assigned Agent Bot in Chatwoot.'
      : 'Chatwoot setup could not be completed. Check the connection settings and try again.';
    const activityId = await startActivity({
      tenantId: session.tenantId,
      channel: 'chatwoot_setup',
      correlationKey: newActivityKey(),
    });

    await recordActivity(session.tenantId, activityId, {
      key: 'failed',
      stage: 'setup',
      status: 'failed',
      message: `${operation === 'save' ? 'Save failed.' : 'Discovery failed.'} ${message}`,
    });
  }
}
