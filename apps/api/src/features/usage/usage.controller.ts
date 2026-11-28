import { Controller, Get, UseGuards } from '@nestjs/common';
import { AuthGuard, CurrentSession, Session } from '../auth/auth';
import { PortalService } from '../portal/portal.service';

@Controller('api/usage')
@UseGuards(AuthGuard)
export class UsageController {
  constructor(private readonly service: PortalService) {}

  @Get()
  usage(@CurrentSession() session: Session) {
    return this.service.usage(session);
  }
}
