import { Controller, Headers, Param, Post, Req } from '@nestjs/common';
import { PortalService } from '../portal/portal.service';

@Controller()
export class ChatwootWebhookController {
  constructor(private readonly service: PortalService) {}

  @Post('webhooks/chatwoot/:tenantId')
  webhook(
    @Req() request: any,
    @Param('tenantId') tenantId: string,
    @Headers('x-chatwoot-signature') signature: string,
    @Headers('x-chatwoot-timestamp') timestamp: string,
    @Headers('x-chatwoot-delivery') delivery: string,
  ) {
    return this.service.acceptWebhook(
      tenantId,
      request.rawBody,
      signature || '',
      timestamp || '',
      delivery,
      request.body,
    );
  }
}
