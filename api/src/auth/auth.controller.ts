import { Body, Controller, Get, Headers, HttpCode, Module, Post, Req, Res } from '@nestjs/common';
import { IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';
import type { Request, Response } from 'express';
import { CurrentUser, Public } from '../common/decorators.js';
import type { AuthUser } from '../common/decorators.js';
import { REFRESH_TTL_DAYS } from '../common/tokens.js';
import { AuthService, Session } from './auth.service.js';

class LoginDto {
  @IsString() @MaxLength(60) username: string;
  @IsString() @Length(1, 200) password: string;
}

class PinDto {
  @IsString() @MaxLength(60) username: string;
  @Matches(/^\d{4,6}$/) pin: string;
}

class RefreshDto {
  @IsOptional() @IsString() refreshToken?: string;
}

const COOKIE = 'rt';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @Res({ passthrough: true }) res: Response) {
    return this.withCookie(res, await this.auth.login(dto.username, dto.password));
  }

  /** Switch user on a shared device registered by the manager. */
  @Public()
  @Post('pin')
  @HttpCode(200)
  async pin(@Body() dto: PinDto, @Headers('x-device-token') device: string, @Res({ passthrough: true }) res: Response) {
    return this.withCookie(res, await this.auth.pinLogin(device ?? '', dto.username, dto.pin));
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Body() dto: RefreshDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = dto.refreshToken ?? (req.cookies?.[COOKIE] as string | undefined) ?? '';
    return this.withCookie(res, await this.auth.refresh(token));
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Body() dto: RefreshDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(dto.refreshToken ?? (req.cookies?.[COOKIE] as string | undefined) ?? '');
    res.clearCookie(COOKIE, { path: '/api/v1/auth' });
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user);
  }

  private withCookie(res: Response, session: Session) {
    res.cookie(COOKIE, session.refreshToken, {
      httpOnly: true,
      sameSite: 'strict',
      secure: process.env.NODE_ENV === 'production',
      path: '/api/v1/auth',
      maxAge: REFRESH_TTL_DAYS * 86_400_000,
    });
    return session;
  }
}

@Module({ controllers: [AuthController], providers: [AuthService], exports: [AuthService] })
export class AuthModule {}
