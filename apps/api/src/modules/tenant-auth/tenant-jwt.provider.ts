import { Injectable } from '@nestjs/common';
import { AuthenticationRegistry, JwtBearerProvider, type JwtClaims } from '@nestjs/authentication';
import { UsersRepository } from '@modules/users/users.repository.js';
import type { AuthUser } from './tenant-auth.types.js';

@Injectable()
export class TenantJwtProvider extends JwtBearerProvider<AuthUser> {
  constructor(
    private readonly usersRepository: UsersRepository,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this, { order: 0 });
  }

  protected async validate(claims: JwtClaims): Promise<AuthUser | null> {
    if (typeof claims.sub !== 'string') return null;
    const user = await this.usersRepository.findAuthUser(claims.sub);
    if (!user || user.tenantId !== claims.tenantId || user.role !== claims.role) {
      return null;
    }
    return user;
  }
}
