import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  PasswordResetHandler,
  type PasswordResetAccount,
  type PasswordResetLink,
} from '@nestjs/authentication';
import { Mailer, html } from '@nestjs/mail';
import { UsersRepository } from '@modules/users/users.repository.js';

@Injectable()
export class AppPasswordResetHandler extends PasswordResetHandler {
  constructor(
    private readonly usersRepository: UsersRepository,
    private readonly mailer: Mailer,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerHandler('passwordReset', this);
  }

  async findUser(email: string): Promise<PasswordResetAccount | null> {
    return this.usersRepository.findAccountByEmail(email);
  }

  async send(link: PasswordResetLink): Promise<void> {
    await this.mailer.send({
      to: link.email,
      subject: 'Reset your password',
      text: `Reset your password: ${link.url}\nThis link expires at ${link.expiresAt.toISOString()}. If you didn't ask for this, ignore this email.`,
      html: html`<p>We received a request to reset your password.</p>
        <p><a href="${link.url}">Choose a new password</a></p>
        <p>
          This link expires at ${link.expiresAt.toISOString()}. If you didn't ask for this, you can ignore
          this email.
        </p>`,
    });
  }

  async updatePassword(userId: string, passwordHash: string): Promise<void> {
    await this.usersRepository.updatePassword(userId, passwordHash);
  }
}
