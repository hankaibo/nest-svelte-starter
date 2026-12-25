import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import type {
  AdminChangePasswordInput,
  AdminCreateInput,
  AdminResetPasswordInput,
  AdminSignInInput,
  AdminToken,
  AdminUser,
} from '@starter/contracts';
import type { PlatformAdminRow } from '@core/database/schema/index.js';
import { AdminJwtService } from './admin-jwt.service.js';
import { PlatformAdminRepository } from './platform-admin.repository.js';

export const MAX_FAILED_LOGIN_ATTEMPTS = 5;
export const ACCOUNT_LOCK_SECONDS = 15 * 60;

export const toAdminUser = (admin: PlatformAdminRow): AdminUser => ({
  id: admin.id,
  email: admin.email,
  displayName: admin.displayName,
  disabledAt: admin.disabledAt ? admin.disabledAt.toISOString() : null,
  createdAt: admin.createdAt.toISOString(),
});

const accountLocked = (): HttpException =>
  new HttpException(
    {
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      message: 'Too many failed sign-in attempts; try again later',
      code: 'ADMIN_ACCOUNT_LOCKED',
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );

@Injectable()
export class AdminAuthService {
  constructor(
    private readonly repository: PlatformAdminRepository,
    private readonly adminJwtService: AdminJwtService,
    private readonly hasher: PasswordHasher,
  ) {}

  async signIn(input: AdminSignInInput): Promise<AdminToken> {
    const admin = await this.repository.findByEmail(input.email);
    if (admin?.lockedUntil && admin.lockedUntil.getTime() > Date.now()) {
      throw accountLocked();
    }
    if (!admin || admin.disabledAt) {
      throw new UnauthorizedException();
    }
    const valid = await this.hasher.verify(input.password, admin.passwordHash);
    if (!valid) {
      const { lockedUntil } = await this.repository.recordFailedLogin(
        admin.id,
        MAX_FAILED_LOGIN_ATTEMPTS,
        ACCOUNT_LOCK_SECONDS,
      );
      if (lockedUntil && lockedUntil.getTime() > Date.now()) {
        throw accountLocked();
      }
      throw new UnauthorizedException();
    }
    if (admin.failedLoginAttempts > 0 || admin.lockedUntil) {
      await this.repository.clearLoginFailures(admin.id);
    }
    const { accessToken } = await this.adminJwtService.sign(admin.id, admin.email, admin.tokenVersion);
    return { accessToken, user: toAdminUser(admin) };
  }

  async changePassword(adminId: string, input: AdminChangePasswordInput): Promise<AdminToken> {
    const admin = await this.repository.findById(adminId);
    if (!admin || admin.disabledAt) {
      throw new UnauthorizedException();
    }
    const valid = await this.hasher.verify(input.currentPassword, admin.passwordHash);
    if (!valid) {
      throw new UnauthorizedException('Current password is incorrect');
    }
    const updated = await this.repository.updatePassword(admin.id, await this.hasher.hash(input.newPassword));
    if (!updated) throw new NotFoundException('Admin not found');
    const { accessToken } = await this.adminJwtService.sign(updated.id, updated.email, updated.tokenVersion);
    return { accessToken, user: toAdminUser(updated) };
  }

  async listAdmins(): Promise<AdminUser[]> {
    const admins = await this.repository.list();
    return admins.map(toAdminUser);
  }

  async createAdmin(input: AdminCreateInput): Promise<AdminUser> {
    const existing = await this.repository.findByEmail(input.email);
    if (existing) {
      throw new ConflictException('Admin with this email already exists');
    }
    const created = await this.repository.create({
      email: input.email.trim().toLowerCase(),
      passwordHash: await this.hasher.hash(input.password),
      displayName: input.displayName?.trim() || null,
    });
    return toAdminUser(created);
  }

  async setAdminStatus(actorId: string, targetId: string, disabled: boolean): Promise<AdminUser> {
    const target = await this.repository.findById(targetId);
    if (!target) throw new NotFoundException('Admin not found');
    if (!disabled) {
      const updated = target.disabledAt ? await this.repository.setDisabled(target.id, false) : target;
      return toAdminUser(updated!);
    }
    if (target.id === actorId) {
      throw new BadRequestException('Cannot disable your own account');
    }
    if (target.disabledAt) return toAdminUser(target);
    const activeCount = await this.repository.countActive();
    if (activeCount <= 1) {
      throw new ConflictException('At least one active platform admin is required');
    }
    const updated = await this.repository.setDisabled(target.id, true);
    if (!updated) throw new NotFoundException('Admin not found');
    return toAdminUser(updated);
  }

  async resetPassword(targetId: string, input: AdminResetPasswordInput): Promise<AdminUser> {
    const target = await this.repository.findById(targetId);
    if (!target) throw new NotFoundException('Admin not found');
    const updated = await this.repository.updatePassword(target.id, await this.hasher.hash(input.password));
    if (!updated) throw new NotFoundException('Admin not found');
    return toAdminUser(updated);
  }
}
