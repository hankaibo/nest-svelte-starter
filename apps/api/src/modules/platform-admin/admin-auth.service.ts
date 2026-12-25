import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import type {
  AdminChangePasswordInput,
  AdminCreateInput,
  AdminPlatformAuditEvent,
  AdminResetPasswordInput,
  AdminSignInInput,
  AdminToken,
  AdminUser,
  PlatformAdminRole,
} from '@starter/contracts';
import type { PlatformAdminRow } from '@core/database/schema/index.js';
import { AdminJwtService } from './admin-jwt.service.js';
import { PlatformAdminRepository } from './platform-admin.repository.js';

export const MAX_FAILED_LOGIN_ATTEMPTS = 5;
export const ACCOUNT_LOCK_SECONDS = 15 * 60;

const roleOf = (role: string): PlatformAdminRole => (role === 'superadmin' ? 'superadmin' : 'admin');

export const toAdminUser = (admin: PlatformAdminRow): AdminUser => ({
  id: admin.id,
  email: admin.email,
  displayName: admin.displayName,
  role: roleOf(admin.role),
  disabledAt: admin.disabledAt ? admin.disabledAt.toISOString() : null,
  createdAt: admin.createdAt.toISOString(),
});

const superAdminRequired = (): ForbiddenException =>
  new ForbiddenException({
    statusCode: 403,
    message: 'Requires the superadmin role',
    code: 'ADMIN_FORBIDDEN',
  });

@Injectable()
export class AdminAuthService {
  constructor(
    private readonly repository: PlatformAdminRepository,
    private readonly adminJwtService: AdminJwtService,
    private readonly hasher: PasswordHasher,
  ) {}

  /**
   * Sign-in always verifies a password (with a dummy hash for unknown emails) and answers 401
   * for every failure, so responses do not reveal valid admin emails. A locked account can still
   * sign in with the correct password, which clears the failure state; wrong passwords never
   * return 429, so an attacker cannot use lockout to deny a legitimate admin access.
   */
  async signIn(input: AdminSignInInput): Promise<AdminToken> {
    const admin = await this.repository.findByEmail(input.email);
    const valid = await this.hasher.verify(input.password, admin?.passwordHash);
    if (!admin || !valid || admin.disabledAt) {
      if (admin && !admin.disabledAt && !valid) {
        await this.repository.recordFailedLogin(
          admin.id,
          MAX_FAILED_LOGIN_ATTEMPTS,
          ACCOUNT_LOCK_SECONDS,
        );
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
    const passwordHash = await this.hasher.hash(input.newPassword);
    const updated = await this.repository.transaction(async (tx) => {
      const row = await this.repository.updatePassword(admin.id, passwordHash, tx);
      if (!row) return null;
      await this.repository.recordAudit(tx, {
        actorAdminId: admin.id,
        targetAdminId: admin.id,
        action: 'platform_admin.password_changed',
        data: {},
      });
      return row;
    });
    if (!updated) throw new NotFoundException('Admin not found');
    const { accessToken } = await this.adminJwtService.sign(updated.id, updated.email, updated.tokenVersion);
    return { accessToken, user: toAdminUser(updated) };
  }

  async listAdmins(actorId: string): Promise<AdminUser[]> {
    await this.requireSuperAdmin(actorId);
    const admins = await this.repository.list();
    return admins.map(toAdminUser);
  }

  async listPlatformAuditEvents(actorId: string, limit: number): Promise<AdminPlatformAuditEvent[]> {
    await this.requireSuperAdmin(actorId);
    const rows = await this.repository.listAuditEvents(limit);
    return rows.map((row) => ({
      id: row.event.id,
      actorAdminId: row.event.actorAdminId,
      actorEmail: row.actorEmail,
      actorDisplayName: row.actorDisplayName,
      targetAdminId: row.event.targetAdminId,
      targetEmail: row.targetEmail,
      targetDisplayName: row.targetDisplayName,
      action: row.event.action,
      data: row.event.data,
      createdAt: row.event.createdAt.toISOString(),
    }));
  }

  async createAdmin(actorId: string, input: AdminCreateInput): Promise<AdminUser> {
    await this.requireSuperAdmin(actorId);
    const passwordHash = await this.hasher.hash(input.password);
    const email = input.email.trim().toLowerCase();
    return this.repository.transaction(async (tx) => {
      await this.repository.lockGovernance(tx);
      const existing = await this.repository.findByEmail(email, tx);
      if (existing) {
        throw new ConflictException('Admin with this email already exists');
      }
      const created = await this.repository.create(
        {
          email,
          passwordHash,
          displayName: input.displayName?.trim() || null,
          role: 'admin',
        },
        tx,
      );
      await this.repository.recordAudit(tx, {
        actorAdminId: actorId,
        targetAdminId: created.id,
        action: 'platform_admin.created',
        data: { email: created.email, role: created.role },
      });
      return toAdminUser(created);
    });
  }

  async setAdminStatus(actorId: string, targetId: string, disabled: boolean): Promise<AdminUser> {
    await this.requireSuperAdmin(actorId);
    if (disabled && targetId === actorId) {
      throw new BadRequestException('Cannot disable your own account');
    }
    return this.repository.transaction(async (tx) => {
      await this.repository.lockGovernance(tx);
      const target = await this.repository.lockById(tx, targetId);
      if (!target) throw new NotFoundException('Admin not found');

      if (!disabled) {
        if (!target.disabledAt) return toAdminUser(target);
        const updated = await this.repository.setDisabled(target.id, false, tx);
        if (!updated) throw new NotFoundException('Admin not found');
        await this.repository.recordAudit(tx, {
          actorAdminId: actorId,
          targetAdminId: target.id,
          action: 'platform_admin.enabled',
          data: { role: target.role },
        });
        return toAdminUser(updated);
      }

      if (target.disabledAt) return toAdminUser(target);
      if (target.role === 'superadmin') {
        const activeSuperAdmins = await this.repository.countActive(tx, 'superadmin');
        if (activeSuperAdmins <= 1) {
          throw new ConflictException('At least one active superadmin is required');
        }
      }
      const updated = await this.repository.setDisabled(target.id, true, tx);
      if (!updated) throw new NotFoundException('Admin not found');
      await this.repository.recordAudit(tx, {
        actorAdminId: actorId,
        targetAdminId: target.id,
        action: 'platform_admin.disabled',
        data: { role: target.role },
      });
      return toAdminUser(updated);
    });
  }

  async resetPassword(actorId: string, targetId: string, input: AdminResetPasswordInput): Promise<AdminUser> {
    await this.requireSuperAdmin(actorId);
    if (targetId === actorId) {
      throw new BadRequestException('Cannot reset your own password; use change-password instead');
    }
    const passwordHash = await this.hasher.hash(input.password);
    return this.repository.transaction(async (tx) => {
      const target = await this.repository.lockById(tx, targetId);
      if (!target) throw new NotFoundException('Admin not found');
      const updated = await this.repository.updatePassword(target.id, passwordHash, tx);
      if (!updated) throw new NotFoundException('Admin not found');
      await this.repository.recordAudit(tx, {
        actorAdminId: actorId,
        targetAdminId: target.id,
        action: 'platform_admin.password_reset',
        data: { role: target.role },
      });
      return toAdminUser(updated);
    });
  }

  private async requireSuperAdmin(actorId: string): Promise<PlatformAdminRow> {
    const actor = await this.repository.findById(actorId);
    if (!actor || actor.disabledAt || roleOf(actor.role) !== 'superadmin') {
      throw superAdminRequired();
    }
    return actor;
  }
}
