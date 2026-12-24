import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { TokenService } from '@nestjs/authentication';
import { Outbox } from '@nestjs/outbox';
import { Storage } from '@nestjs/storage';
import type {
  AccountExport,
  AccountExportFile,
  AccountExportTenant,
  DeleteAccountInput,
  TenantRole,
} from '@starter/contracts';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DbExecutor, DrizzleDb } from '@core/database/database.js';
import type { FileRow, SampleItemRow } from '@core/database/schema/index.js';
import { audit } from '@modules/audit/audit.js';
import { EntitlementService } from '@modules/entitlements/entitlement.service.js';
import {
  FILE_DELETED_TOPIC,
  FILE_UPLOAD_EXPIRED_TOPIC,
  type FileDeletedPayload,
  type FileUploadExpiredPayload,
} from '@modules/files/files.service.js';
import { AccountRepository } from './account.repository.js';
import { AppleTokenRevoker } from './apple-token.revoker.js';

/** Avatar objects are removed asynchronously through the outbox, like tenant files. */
export const USER_OBJECTS_DELETED_TOPIC = 'user.objects.deleted';

export interface UserObjectsDeletedPayload {
  userId: string;
  keys: string[];
}

const SIGNED_URL_TTL_SECONDS = 600;

const asRole = (value: string): TenantRole => (value === 'owner' || value === 'admin' ? value : 'member');

@Injectable()
export class AccountService {
  private readonly logger = new Logger(AccountService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly repository: AccountRepository,
    private readonly entitlementService: EntitlementService,
    private readonly tokenService: TokenService,
    private readonly storage: Storage,
    private readonly outbox: Outbox<DbExecutor>,
    private readonly appleTokenRevoker: AppleTokenRevoker,
  ) {}

  /**
   * Exports everything the platform stores about the user: profile, Apple identities,
   * memberships, and per active tenant the usage, file list with download URLs and business rows.
   */
  async exportAccount(userId: string): Promise<AccountExport> {
    const user = await this.repository.findUser(userId);
    if (!user) throw new NotFoundException('Account not found');

    const [identities, membershipRows] = await Promise.all([
      this.repository.listIdentities(userId),
      this.repository.listMembershipsWithTenants(userId),
    ]);
    const activeRows = membershipRows.filter(
      (row) => row.membership.status === 'active' && row.tenant.status === 'active',
    );
    const tenantIds = activeRows.map((row) => row.tenant.id);
    const [files, sampleItems, usageList] = await Promise.all([
      this.repository.listActiveFilesForTenants(tenantIds),
      this.repository.listSampleItemsForTenants(tenantIds),
      Promise.all(tenantIds.map((tenantId) => this.entitlementService.getUsage(tenantId))),
    ]);
    const disk = this.storage.disk();
    const now = Date.now();
    const expiresAt = new Date(now + SIGNED_URL_TTL_SECONDS * 1000).toISOString();

    const filesByTenant = new Map<string, FileRow[]>();
    for (const file of files) {
      const list = filesByTenant.get(file.tenantId) ?? [];
      list.push(file);
      filesByTenant.set(file.tenantId, list);
    }
    const sampleItemsByTenant = new Map<string, SampleItemRow[]>();
    for (const item of sampleItems) {
      const list = sampleItemsByTenant.get(item.tenantId) ?? [];
      list.push(item);
      sampleItemsByTenant.set(item.tenantId, list);
    }

    const tenants: AccountExportTenant[] = [];
    for (const [index, row] of activeRows.entries()) {
      const tenantFiles: AccountExportFile[] = [];
      for (const file of filesByTenant.get(row.tenant.id) ?? []) {
        let downloadUrl: string | null = null;
        let fileExpiresAt: string | null = null;
        try {
          if (file.visibility === 'public') {
            downloadUrl = disk.url(file.key);
          } else {
            downloadUrl = await disk.signedUrl(file.key, {
              expiresIn: `${SIGNED_URL_TTL_SECONDS}s`,
              disposition: 'inline',
            });
            fileExpiresAt = expiresAt;
          }
        } catch (error) {
          this.logger.warn(`Export could not sign file ${file.id}: ${(error as Error).message}`);
        }
        tenantFiles.push({
          id: file.id,
          purpose: file.purpose,
          contentType: file.contentType,
          sizeBytes: Number(file.sizeBytes),
          sha256: file.sha256 ?? null,
          visibility: file.visibility === 'public' ? 'public' : 'private',
          createdAt: file.createdAt.toISOString(),
          downloadUrl,
          downloadUrlExpiresAt: fileExpiresAt,
        });
      }
      tenants.push({
        id: row.tenant.id,
        name: row.tenant.name,
        slug: row.tenant.slug,
        plan: row.tenant.plan,
        role: asRole(row.membership.role),
        usage: usageList[index]!,
        files: tenantFiles,
        business: {
          sampleItems: (sampleItemsByTenant.get(row.tenant.id) ?? []).map((item) => ({
            id: item.id,
            title: item.title,
            content: item.content ?? null,
            createdAt: item.createdAt.toISOString(),
            updatedAt: item.updatedAt.toISOString(),
          })),
        },
      });
    }

    return {
      exportedAt: new Date().toISOString(),
      user: {
        id: user.id,
        displayName: user.displayName ?? null,
        avatarUrl: user.avatarKey ? disk.url(user.avatarKey) : null,
        createdAt: user.createdAt.toISOString(),
      },
      identities: identities.map((identity) => ({
        provider: identity.provider,
        email: identity.email ?? null,
        createdAt: identity.createdAt.toISOString(),
      })),
      memberships: membershipRows.map((row) => ({
        tenantId: row.tenant.id,
        tenantName: row.tenant.name,
        role: asRole(row.membership.role),
        status: row.membership.status,
        joinedAt: row.membership.createdAt.toISOString(),
      })),
      tenants,
    };
  }

  /**
   * Deletes the account.
   *
   * - Personal tenant (only active member, caller is owner): the tenant and all its data are
   *   deleted; active file objects are removed via `file.deleted` outbox messages.
   * - Shared tenant where another active owner exists, or caller is admin/member: membership is
   *   removed and the tenant stays with the remaining owners.
   * - Shared tenant where caller is the last active owner but other active members remain:
   *   409 `TENANT_TRANSFER_REQUIRED` (promote another owner first); nothing is changed.
   * - Avatar object is removed via `user.objects.deleted`; refresh tokens are revoked;
   *   optionally the Sign in with Apple grant is revoked when an authorization code is provided.
   */
  async deleteAccount(userId: string, input: DeleteAccountInput): Promise<void> {
    const user = await this.repository.findUser(userId);
    if (!user) throw new NotFoundException('Account not found');
    const membershipRows = await this.repository.listMembershipsWithTenants(userId);
    const tenantIds = [...new Set(membershipRows.map((row) => row.tenant.id))].sort();
    let queuedDeletion = false;

    await this.db.transaction(async (tx) => {
      for (const tenantId of tenantIds) {
        const tenant = await this.repository.lockTenant(tx, tenantId);
        if (!tenant) continue;
        const membership = await this.repository.findMembership(tx, tenantId, userId);
        if (!membership) continue;

        if (membership.status !== 'active' || tenant.status !== 'active') {
          await this.repository.deleteMembership(tx, membership.id);
          continue;
        }

        if (membership.role !== 'owner') {
          await this.repository.deleteMembership(tx, membership.id);
          await audit(tx, {
            tenantId,
            actorId: userId,
            action: 'member.account_deleted',
            data: { role: asRole(membership.role) },
          });
          continue;
        }

        const others = await this.repository.countOtherActiveMembers(tx, tenantId, userId);
        if (others.owners > 0) {
          await this.repository.deleteMembership(tx, membership.id);
          await audit(tx, {
            tenantId,
            actorId: userId,
            action: 'member.account_deleted',
            data: { role: 'owner', remainingOwners: others.owners },
          });
          continue;
        }
        if (others.members > 0) {
          throw new ConflictException({
            statusCode: 409,
            message: 'Transfer ownership of shared tenants before deleting your account',
            code: 'TENANT_TRANSFER_REQUIRED',
            resource: tenantId,
          });
        }

        // Sole active member and owner: dissolve the personal tenant and clean up its objects.
        const activeFiles = await this.repository.listActiveFileKeys(tx, tenantId);
        for (const file of activeFiles) {
          await this.outbox.add(tx, {
            topic: FILE_DELETED_TOPIC,
            key: file.id,
            payload: { fileId: file.id, tenantId, key: file.key } satisfies FileDeletedPayload,
          });
          queuedDeletion = true;
        }
        const pendingIntents = await this.repository.listPendingUploadIntentKeys(tx, tenantId);
        for (const intent of pendingIntents) {
          await this.outbox.add(tx, {
            topic: FILE_UPLOAD_EXPIRED_TOPIC,
            key: `intent:${intent.id}`,
            payload: { intentId: intent.id, tenantId, key: intent.key } satisfies FileUploadExpiredPayload,
          });
          queuedDeletion = true;
        }
        await this.repository.deleteTenant(tx, tenantId);
      }

      if (user.avatarKey) {
        await this.outbox.add(tx, {
          topic: USER_OBJECTS_DELETED_TOPIC,
          key: `avatar:${userId}`,
          payload: { userId, keys: [user.avatarKey] } satisfies UserObjectsDeletedPayload,
        });
        queuedDeletion = true;
      }
      await this.repository.deleteUser(tx, userId);
    });

    if (queuedDeletion) {
      this.outbox.notify();
    }
    try {
      await this.tokenService.revokeAll(userId);
    } catch (error) {
      this.logger.error(
        `Failed to revoke refresh tokens for deleted account ${userId}: ${(error as Error).message}`,
      );
    }
    if (input.authorizationCode) {
      try {
        await this.appleTokenRevoker.revokeAuthorizationCode(input.authorizationCode);
      } catch (error) {
        this.logger.warn(
          `Apple token revocation failed after deleting account ${userId}: ${(error as Error).message}`,
        );
      }
    }
  }
}
