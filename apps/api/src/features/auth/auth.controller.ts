import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { JwtService } from '@nestjs/jwt';
import { PortalService } from '../portal/portal.service';
import { AuthGuard, CurrentSession, Session } from './auth';
import { AccountLinksService } from './account-links.service';

@Controller()
export class AuthController {
  constructor(
    private readonly service: PortalService,
    private readonly jwt: JwtService,
    private readonly links: AccountLinksService,
  ) {}

  @Post('auth/login')
  async login(@Body() body: any, @Req() req: Request) {
    await this.links.limit(req.ip || 'unknown', 'login');
    const user = await this.service.login(body.email || '', body.password || '');

    return {
      accessToken: await this.jwt.signAsync({ sub: user.id, version: user.session_version }),
      user: { ...user, userId: user.id },
    };
  }

  @Post('auth/reset-password')
  async resetPassword(@Body() body: any, @Req() req: Request) {
    await this.links.limit(req.ip || 'unknown', 'reset');
    return this.links.redeemReset(body.token, body.password);
  }

  @Post('auth/accept-invitation')
  async acceptInvitation(@Body() body: any, @Req() req: Request) {
    await this.links.limit(req.ip || 'unknown', 'invite');
    return this.links.redeem(body.token, 'invite', body.password);
  }

  @Post('auth/confirm-email')
  async confirmEmail(@Body() body: any, @Req() req: Request) {
    await this.links.limit(req.ip || 'unknown', 'email-change');
    return this.links.redeem(body.token, 'email_change');
  }

  @UseGuards(AuthGuard)
  @Get('api/me')
  me(@CurrentSession() session: Session) {
    return session;
  }
}
