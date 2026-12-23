import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  MagicLinkHandler,
  type MagicLink,
  type MagicLinkAccount,
} from '@nestjs/authentication';
import { Mailer, html } from '@nestjs/mail';
import { UsersRepository } from '@modules/users/users.repository.js';

/**
 * Magic links double as passwordless sign-up. To prevent account pre-hijacking,
 * a link will not sign in to an account that registered an email + password but
 * never verified the address.
 */
@Injectable()
export class AppMagicLinkHandler extends MagicLinkHandler {
  constructor(
    private readonly usersRepository: UsersRepository,
    private readonly mailer: Mailer,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerHandler('magicLink', this);
  }

  async send(link: MagicLink): Promise<void> {
    await this.mailer.send({
      to: link.email,
      subject: 'Your sign-in link',
      text: `Sign in: ${link.url}\nThis link expires at ${link.expiresAt.toISOString()} and only works in the browser that requested it.`,
      html: html`<p>Click the button below to sign in:</p>
        <p><a href="${link.url}">Sign in</a></p>
        <p>
          This link expires at ${link.expiresAt.toISOString()} and only works in the browser that requested
          it.
        </p>`,
    });
  }

  async resolveUser(email: string): Promise<MagicLinkAccount | null> {
    const existing = await this.usersRepository.findCredentials(email);
    if (existing) {
      if (existing.disabledAt) {
        return null;
      }
      if (existing.passwordHash && !existing.user.emailVerified) {
        return null;
      }
      if (!existing.user.emailVerified) {
        // The link proves ownership of the address.
        await this.usersRepository.markVerified(existing.user.id, existing.user.email);
      }
      return { id: existing.user.id, email: existing.user.email };
    }

    // Passwordless sign-up: the account starts verified because the link proved the address.
    const created = await this.usersRepository.create(email, { passwordHash: null, emailVerified: true });
    return { id: created.id, email: created.email };
  }
}
