import { Injectable } from '@nestjs/common';
import { AuthenticationRegistry, JwtBearerProvider, type JwtClaims } from '@nestjs/authentication';
import { UsersRepository } from '@modules/users/users.repository.js';
import type { SessionUser } from './tenant-auth.types.js';

@Injectable()
export class TenantJwtProvider extends JwtBearerProvider<SessionUser> {
  constructor(
    private readonly usersRepository: UsersRepository,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this, { order: 0 });
  }

  protected async validate(claims: JwtClaims): Promise<SessionUser | null> {
    if (typeof claims.sub !== 'string') return null;
    // Tokens carry identity only; tenant membership is resolved per request by TenantGuard.
    return this.usersRepository.findSessionUser(claims.sub);
  }
}