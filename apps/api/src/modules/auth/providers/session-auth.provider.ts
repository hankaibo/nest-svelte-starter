import { Injectable } from '@nestjs/common';
import { AuthenticationRegistry, SessionCookieProvider, type SessionRecord } from '@nestjs/authentication';
import type { AuthUser } from '@modules/users/user.types.js';
import { UsersRepository } from '@modules/users/users.repository.js';

/**
 * Cookie sessions. `validate()` runs on every request that carries a live
 * session cookie, so a deleted user loses access immediately.
 */
@Injectable()
export class SessionAuthProvider extends SessionCookieProvider<AuthUser> {
  constructor(
    private readonly usersRepository: UsersRepository,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this);
  }

  async validate(session: SessionRecord): Promise<AuthUser | null> {
    return this.usersRepository.findActiveById(session.userId);
  }
}
