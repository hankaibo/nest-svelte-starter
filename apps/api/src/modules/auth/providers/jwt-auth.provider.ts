import { Injectable } from '@nestjs/common';
import { AuthenticationRegistry, JwtBearerProvider, type JwtClaims } from '@nestjs/authentication';
import type { AuthUser } from '@modules/users/user.types.js';
import { UsersRepository } from '@modules/users/users.repository.js';

/**
 * `Authorization: Bearer <jwt>` for token clients (mobile apps, CLIs, tests).
 * Verifies the access tokens issued by this module's `accessToken` options.
 */
@Injectable()
export class JwtAuthProvider extends JwtBearerProvider<AuthUser> {
  constructor(
    private readonly usersRepository: UsersRepository,
    registry: AuthenticationRegistry,
  ) {
    super();
    // Providers run in ascending order; the cookie session (order 0) is tried first.
    registry.registerProvider(this, { order: 1 });
  }

  async validate(claims: JwtClaims): Promise<AuthUser | null> {
    return claims.sub ? this.usersRepository.findActiveById(claims.sub) : null;
  }
}
