import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import {
  EmailVerificationService,
  MagicLinkService,
  PasswordHasher,
  PasswordResetService,
  RefreshTokenError,
  SessionService,
  SignInService,
  TokenService,
} from '@nestjs/authentication';
import { UsersRepository } from '@modules/users/users.repository.js';
import type { AuthUser } from '@modules/users/user.types.js';
import type { SignInDto } from './dto/sign-in.dto.js';
import type { SignUpDto } from './dto/sign-up.dto.js';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly usersRepository: UsersRepository,
    private readonly passwordHasher: PasswordHasher,
    private readonly signInService: SignInService,
    private readonly sessionService: SessionService,
    private readonly tokenService: TokenService,
    private readonly emailVerificationService: EmailVerificationService,
    private readonly passwordResetService: PasswordResetService,
    private readonly magicLinkService: MagicLinkService,
  ) {}

  async signUp(dto: SignUpDto): Promise<AuthUser> {
    if (await this.usersRepository.findByEmail(dto.email)) {
      throw new ConflictException('Email already registered');
    }
    const passwordHash = await this.passwordHasher.hash(dto.password);
    const user = await this.usersRepository.create(dto.email, {
      passwordHash,
      displayName: dto.displayName ?? null,
    });
    await this.signInService.signIn(user.id, { method: 'password' });
    await this.sendVerificationSafely(user);
    return user;
  }

  async signIn(dto: SignInDto): Promise<AuthUser> {
    const user = await this.verifyCredentials(dto.email, dto.password);
    await this.signInService.signIn(user.id, { method: 'password' });
    return user;
  }

  async issueTokens(dto: SignInDto) {
    const user = await this.verifyCredentials(dto.email, dto.password);
    return this.tokenService.issue(user.id, { method: 'password' });
  }

  async refresh(refreshToken: string) {
    try {
      return await this.tokenService.refresh(refreshToken);
    } catch (error) {
      if (error instanceof RefreshTokenError) {
        throw new UnauthorizedException('Refresh token is invalid, expired or reused');
      }
      throw error;
    }
  }

  async revokeRefreshToken(refreshToken: string): Promise<boolean> {
    return this.tokenService.revoke(refreshToken);
  }

  async signOut(): Promise<boolean> {
    return this.signInService.signOut();
  }

  async signOutEverywhere(userId: string): Promise<void> {
    await this.signInService.signOutEverywhere(userId);
  }

  async listSessions(userId: string) {
    const sessions = await this.sessionService.list(userId);
    return sessions.map((session) => ({
      id: session.id,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      lastActiveAt: session.lastActiveAt,
      metadata: session.metadata ?? null,
    }));
  }

  async revokeSession(userId: string, sessionId: string): Promise<void> {
    const revoked = await this.sessionService.revoke(sessionId, { userId });
    if (!revoked) {
      throw new BadRequestException('Session not found');
    }
  }

  async sendVerification(user: AuthUser): Promise<{ expiresAt: Date }> {
    return this.emailVerificationService.send({ id: user.id, email: user.email });
  }

  async verifyEmail(token: string): Promise<{ userId: string; email: string }> {
    const verified = await this.emailVerificationService.verify(token);
    if (!verified) {
      throw new BadRequestException('Verification link is invalid, expired or already used');
    }
    return verified;
  }

  requestPasswordReset(email: string): void {
    // Answers identically whether or not the address has an account; sending happens in the background.
    this.passwordResetService.request(email);
  }

  async resetPassword(token: string, password: string): Promise<AuthUser> {
    const result = await this.passwordResetService.reset(token, password, { signIn: true });
    if (!result) {
      throw new BadRequestException('Reset link is invalid, expired or already used');
    }
    const user = await this.usersRepository.findActiveById(result.userId);
    if (!user) {
      // The reset signed the account in before this check: end those sessions too.
      await this.signInService.signOutEverywhere(result.userId);
      throw new BadRequestException('Account no longer exists or is disabled');
    }
    return user;
  }

  async requestMagicLink(email: string): Promise<{ expiresAt: Date }> {
    const link = await this.magicLinkService.create(email);
    return { expiresAt: link.expiresAt };
  }

  async consumeMagicLink(token: string): Promise<AuthUser> {
    const result = await this.magicLinkService.consume(token);
    if (!result) {
      throw new BadRequestException('Magic link is invalid, expired or already used');
    }
    const user = await this.usersRepository.findById(result.session.userId);
    if (!user) {
      throw new BadRequestException('Account no longer exists');
    }
    return user;
  }

  async updateProfile(userId: string, displayName: string | null | undefined): Promise<AuthUser> {
    const user = await this.usersRepository.updateDisplayName(userId, displayName ?? null);
    if (!user) {
      throw new BadRequestException('Account no longer exists');
    }
    return user;
  }

  private async verifyCredentials(email: string, password: string): Promise<AuthUser> {
    const found = await this.usersRepository.findCredentials(email);
    // With no account (or no password), verify() checks a dummy hash so response
    // time does not reveal which emails are registered.
    const valid = await this.passwordHasher.verify(password, found?.passwordHash);
    if (!valid || !found?.passwordHash || found.disabledAt !== null) {
      throw new UnauthorizedException('Invalid email or password');
    }
    if (this.passwordHasher.needsRehash(found.passwordHash)) {
      await this.usersRepository.updatePassword(found.user.id, await this.passwordHasher.hash(password));
    }
    return found.user;
  }

  private async sendVerificationSafely(user: AuthUser): Promise<void> {
    try {
      await this.emailVerificationService.send({ id: user.id, email: user.email });
    } catch (error) {
      this.logger.warn(`Failed to send verification email to ${user.email}: ${(error as Error).message}`);
    }
  }
}
