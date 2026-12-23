import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  EmailVerificationHandler,
  type EmailVerificationLink,
} from '@nestjs/authentication';
import { Mailer, html } from '@nestjs/mail';
import { UsersRepository } from '@modules/users/users.repository.js';
import type { AuthUser } from '@modules/users/user.types.js';

@Injectable()
export class AppEmailVerificationHandler extends EmailVerificationHandler {
  constructor(
    private readonly usersRepository: UsersRepository,
    private readonly mailer: Mailer,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerHandler('emailVerification', this);
  }

  async send(link: EmailVerificationLink): Promise<void> {
    await this.mailer.send({
      to: link.email,
      subject: 'Verify your email address',
      text: `Verify your email address: ${link.url}\nThis link expires at ${link.expiresAt.toISOString()}.`,
      html: html`<p>Welcome aboard!</p>
        <p>Click the link below to verify your email address:</p>
        <p><a href="${link.url}">Verify email</a></p>
        <p>This link expires at ${link.expiresAt.toISOString()}.</p>`,
    });
  }

  async markVerified(userId: string, email: string): Promise<boolean> {
    return this.usersRepository.markVerified(userId, email);
  }

  isVerified(user: unknown): boolean {
    return (user as AuthUser | null)?.emailVerified === true;
  }
}
