import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import type { AdminSignInInput, AdminToken, AdminUser } from '@starter/contracts';
import type { PlatformAdminRow } from '@core/database/schema/index.js';
import { AdminJwtService } from './admin-jwt.service.js';
import { PlatformAdminRepository } from './platform-admin.repository.js';

export const toAdminUser = (admin: PlatformAdminRow): AdminUser => ({
  id: admin.id,
  email: admin.email,
  displayName: admin.displayName,
  disabledAt: admin.disabledAt ? admin.disabledAt.toISOString() : null,
  createdAt: admin.createdAt.toISOString(),
});

@Injectable()
export class AdminAuthService {
  constructor(
    private readonly repository: PlatformAdminRepository,
    private readonly adminJwtService: AdminJwtService,
    private readonly hasher: PasswordHasher,
  ) {}

  async signIn(input: AdminSignInInput): Promise<AdminToken> {
    const admin = await this.repository.findByEmail(input.email);
    if (!admin || admin.disabledAt) {
      throw new UnauthorizedException();
    }
    const valid = await this.hasher.verify(input.password, admin.passwordHash);
    if (!valid) {
      throw new UnauthorizedException();
    }
    const { accessToken } = await this.adminJwtService.sign(admin.id, admin.email);
    return { accessToken, user: toAdminUser(admin) };
  }
}
