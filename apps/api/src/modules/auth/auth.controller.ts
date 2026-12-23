import { Body, Controller, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { zBody } from '@shared/zod-validation.pipe.js';
import type { AuthUser } from '@modules/users/user.types.js';
import { AuthService } from './auth.service.js';
import { AccountPolicy } from './policies/account.policy.js';
import { emailOnlySchema, type EmailDto } from './dto/email.dto.js';
import { refreshTokenSchema, type RefreshTokenDto } from './dto/refresh-token.dto.js';
import { signInSchema, type SignInDto } from './dto/sign-in.dto.js';
import { signUpSchema, type SignUpDto } from './dto/sign-up.dto.js';
import {
  resetPasswordSchema,
  tokenOnlySchema,
  type ResetPasswordDto,
  type TokenDto,
} from './dto/token.dto.js';
import { updateProfileSchema, type UpdateProfileDto } from './dto/update-profile.dto.js';

const AUTH_RATE_LIMIT = { default: { limit: 20, ttl: 60_000 } };

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post('sign-up')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Register with email + password and start a session' })
  signUp(@Body(zBody(signUpSchema)) dto: SignUpDto) {
    return this.authService.signUp(dto);
  }

  @Public()
  @Post('sign-in')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Sign in with email + password (sets the session cookie)' })
  signIn(@Body(zBody(signInSchema)) dto: SignInDto) {
    return this.authService.signIn(dto);
  }

  @Public()
  @Post('sign-out')
  @HttpCode(200)
  @ApiOperation({ summary: 'End this browser session' })
  async signOut() {
    return { success: await this.authService.signOut() };
  }

  @Get('me')
  @ApiCookieAuth()
  @Can(AccountPolicy, 'signedIn')
  @ApiOperation({ summary: 'Current user' })
  me(@CurrentUser() user: AuthUser) {
    return user;
  }

  @Patch('me')
  @ApiCookieAuth()
  @Can(AccountPolicy, 'signedIn')
  @ApiOperation({ summary: 'Update the current user profile' })
  updateMe(@CurrentUser('id') userId: string, @Body(zBody(updateProfileSchema)) dto: UpdateProfileDto) {
    return this.authService.updateProfile(userId, dto.displayName);
  }

  @Post('sign-out-everywhere')
  @HttpCode(200)
  @ApiCookieAuth()
  @Can(AccountPolicy, 'signedIn')
  @ApiOperation({ summary: 'End every session and refresh-token family of this user' })
  async signOutEverywhere(@CurrentUser('id') userId: string) {
    await this.authService.signOutEverywhere(userId);
    return { success: true };
  }

  @Post('email/verification')
  @HttpCode(202)
  @Throttle(AUTH_RATE_LIMIT)
  @ApiCookieAuth()
  @Can(AccountPolicy, 'signedIn')
  @ApiOperation({ summary: 'Send (or resend) a verification link to the current email address' })
  sendVerification(@CurrentUser() user: AuthUser) {
    return this.authService.sendVerification(user);
  }

  @Public()
  @Post('email/verify')
  @HttpCode(200)
  @Throttle(AUTH_RATE_LIMIT)
  @ApiOperation({ summary: 'Verify an email address with the token from the link' })
  async verifyEmail(@Body(zBody(tokenOnlySchema)) dto: TokenDto) {
    const { email } = await this.authService.verifyEmail(dto.token);
    return { success: true, email };
  }

  @Public()
  @Post('password/forgot')
  @HttpCode(202)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Request a password reset link (always answers 202)' })
  forgotPassword(@Body(zBody(emailOnlySchema)) dto: EmailDto) {
    this.authService.requestPasswordReset(dto.email);
    return { message: 'If that email exists, a reset link has been sent.' };
  }

  @Public()
  @Post('password/reset')
  @HttpCode(200)
  @Throttle(AUTH_RATE_LIMIT)
  @ApiOperation({ summary: 'Set a new password with the token from the reset link and sign in' })
  resetPassword(@Body(zBody(resetPasswordSchema)) dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto.token, dto.password);
  }

  @Public()
  @Post('magic-link')
  @HttpCode(202)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Send a one-time sign-in link (always answers 202)' })
  requestMagicLink(@Body(zBody(emailOnlySchema)) dto: EmailDto) {
    return this.authService.requestMagicLink(dto.email);
  }

  @Public()
  @Post('magic-link/consume')
  @HttpCode(200)
  @Throttle(AUTH_RATE_LIMIT)
  @ApiOperation({ summary: 'Sign in with the token from the magic link' })
  consumeMagicLink(@Body(zBody(tokenOnlySchema)) dto: TokenDto) {
    return this.authService.consumeMagicLink(dto.token);
  }

  @Public()
  @Post('token')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Issue an access token + refresh token (for non-browser clients)' })
  issueTokens(@Body(zBody(signInSchema)) dto: SignInDto) {
    return this.authService.issueTokens(dto);
  }

  @Public()
  @Post('token/refresh')
  @HttpCode(200)
  @ApiOperation({ summary: 'Rotate a refresh token into a fresh token pair' })
  refresh(@Body(zBody(refreshTokenSchema)) dto: RefreshTokenDto) {
    return this.authService.refresh(dto.refreshToken);
  }

  @Public()
  @Post('token/revoke')
  @HttpCode(200)
  @ApiOperation({ summary: 'Revoke the refresh-token family of this device' })
  async revoke(@Body(zBody(refreshTokenSchema)) dto: RefreshTokenDto) {
    return { success: await this.authService.revokeRefreshToken(dto.refreshToken) };
  }
}
