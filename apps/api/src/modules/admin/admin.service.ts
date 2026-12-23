import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DrizzleDb } from '@core/database/database.js';
import type { AdminUsersQueryDto } from './dto/admin-users.dto.js';
import { AuthService } from '@modules/auth/auth.service.js';
import { UsersRepository } from '@modules/users/users.repository.js';
import type { AdminUserRecord, UserRole } from '@modules/users/user.types.js';

export const USER_ROLE_CHANGED_TOPIC = 'user.role_changed';
export const USER_STATUS_CHANGED_TOPIC = 'user.status_changed';

type DbOrTx = DrizzleDb | Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];

const SELF_LOCKOUT_MESSAGE = 'Cannot demote or disable yourself';

@Injectable()
export class AdminService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly outbox: Outbox<DbOrTx>,
    private readonly usersRepository: UsersRepository,
    private readonly authService: AuthService,
  ) {}

  /** Refuses a change that would leave no active admin. Locks the admins so concurrent changes queue. */
  private async assertAnotherActiveAdmin(tx: DbOrTx, targetId: string): Promise<void> {
    const admins = await this.usersRepository.lockActiveAdminIds(tx);
    if (admins.includes(targetId) && admins.length === 1) {
      throw new BadRequestException('At least one active admin must remain');
    }
  }

  listUsers(query: AdminUsersQueryDto): Promise<[AdminUserRecord[], number]> {
    return this.usersRepository.listPaginated(query);
  }

  async updateRoles(actorId: string, targetId: string, roles: UserRole[]): Promise<AdminUserRecord> {
    if (actorId === targetId && !roles.includes('admin')) {
      throw new BadRequestException(SELF_LOCKOUT_MESSAGE);
    }
    return this.db.transaction(async (tx) => {
      if (!roles.includes('admin')) {
        await this.assertAnotherActiveAdmin(tx, targetId);
      }
      const user = await this.usersRepository.updateRoles(targetId, roles, tx);
      if (!user) {
        throw new NotFoundException('User not found');
      }
      await this.outbox.add(tx, {
        topic: USER_ROLE_CHANGED_TOPIC,
        key: targetId,
        payload: { userId: targetId, actorId, roles },
      });
      return user;
    });
  }

  async setStatus(actorId: string, targetId: string, disabled: boolean): Promise<AdminUserRecord> {
    if (disabled && actorId === targetId) {
      throw new BadRequestException(SELF_LOCKOUT_MESSAGE);
    }
    const user = await this.db.transaction(async (tx) => {
      if (disabled) {
        await this.assertAnotherActiveAdmin(tx, targetId);
      }
      const updated = await this.usersRepository.setDisabled(targetId, disabled, tx);
      if (!updated) {
        throw new NotFoundException('User not found');
      }
      await this.outbox.add(tx, {
        topic: USER_STATUS_CHANGED_TOPIC,
        key: targetId,
        payload: { userId: targetId, actorId, disabled },
      });
      return updated;
    });
    if (disabled) {
      try {
        await this.authService.signOutEverywhere(targetId);
      } catch (error) {
        // Disabling already blocks access through providers and sign-in; revocation is best-effort.
        void error;
      }
    }
    return user;
  }
}
