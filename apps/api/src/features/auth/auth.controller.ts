import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PortalService } from '../portal/portal.service';
import { AuthGuard, CurrentSession, Session } from './auth';

@Controller()
export class AuthController {
  constructor(private readonly service: PortalService, private readonly jwt: JwtService) {}

  @Post('auth/login')
  async login(@Body() body: any) {
    const user = await this.service.login(body.email || '', body.password || '');

    return {
      accessToken: await this.jwt.signAsync({ sub: user.id }),
      user: { ...user, userId: user.id },
    };
  }

  @UseGuards(AuthGuard)
  @Get('api/me')
  me(@CurrentSession() session: Session) {
    return session;
  }
}
