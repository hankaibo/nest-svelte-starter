import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { Storage, detectContentType } from '@nestjs/storage';
import type {
  CreateFileInput,
  FileList,
  FileQuery,
  FileRecord,
  FileStatus,
  FileUrl,
  FileVisibility,
} from '@starter/contracts';
import { FILE_STATUSES, FILE_VISIBILITIES } from '@starter/contracts';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DbExecutor, DrizzleDb } from '@core/database/database.js';
import type { FileRow } from '@core/database/schema/index.js';
import { EntitlementService } from '@modules/entitlements/entitlement.service.js';
import type { Membership } from '@modules/tenants/membership.js';
import { requireTenantId } from '@modules/tenants/tenant-context.js';
import {
  FILE_ALLOWED_CONTENT_TYPES,
  FILE_EXTENSION_BY_CONTENT_TYPE,
  FILE_SIGNED_URL_TTL_SECONDS,
} from './constants.js';
import { decodeFileCursor, encodeFileCursor } from './files.cursor.js';
import { FilesRepository } from './files.repository.js';

export const FILE_DELETED_TOPIC = 'file.deleted';

export interface FileDeletedPayload {
  fileId: string;
  tenantId: string;
  key: string;
}

/** Multer memory-storage file (we intentionally avoid @types/multer). */
export interface MemoryUpload {
  fieldname: string;
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

const asVisibility = (value: string): FileVisibility =>
  FILE_VISIBILITIES.includes(value as FileVisibility) ? (value as FileVisibility) : 'private';

const asStatus = (value: string): FileStatus =>
  FILE_STATUSES.includes(value as FileStatus) ? (value as FileStatus) : 'active';

export const toFileRecord = (row: FileRow): FileRecord => ({
  id: row.id,
  tenantId: row.tenantId,
  uploadedBy: row.uploadedBy ?? null,
  purpose: row.purpose,
  visibility: asVisibility(row.visibility),
  status: asStatus(row.status),
  contentType: row.contentType,
  sizeBytes: Number(row.sizeBytes),
  sha256: row.sha256 ?? null,
  createdAt: row.createdAt.toISOString(),
  deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
});

/** Uploads report an exhausted storage quota as 413 with the same machine-readable code as P1. */
const storageQuotaExceeded = (): PayloadTooLargeException =>
  new PayloadTooLargeException({
    statusCode: 413,
    message: 'Quota exceeded for storage',
    code: 'QUOTA_EXCEEDED',
    resource: 'storage',
  });

@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly repository: FilesRepository,
    private readonly outbox: Outbox<DbExecutor>,
    private readonly entitlementService: EntitlementService,
    private readonly storage: Storage,
  ) {}

  publicUrl(key: string): string {
    return this.storage.disk().url(key);
  }

  /** Best-effort cleanup for avatars and failed uploads; the database is the source of truth. */
  async removeKey(key: string | null | undefined): Promise<void> {
    if (!key) return;
    try {
      await this.storage.disk().delete(key);
    } catch (error) {
      this.logger.warn(`Failed to delete stored file ${key}: ${(error as Error).message}`);
    }
  }

  findActivePublicByKey(key: string): Promise<FileRow | null> {
    return this.repository.findActivePublicByKey(key);
  }

  async upload(
    membership: Membership | null | undefined,
    input: CreateFileInput,
    file: MemoryUpload | undefined,
  ): Promise<FileRecord> {
    const tenantId = requireTenantId(membership);
    const operator = membership!;
    if (!file?.buffer) {
      throw new BadRequestException('file is required');
    }
    if (input.visibility === 'public' && operator.role === 'member') {
      throw new ForbiddenException('Requires the admin role to upload public files');
    }

    const detected = detectContentType(file.buffer);
    const extension = detected ? FILE_EXTENSION_BY_CONTENT_TYPE[detected] : undefined;
    if (!detected || !extension) {
      throw new UnsupportedMediaTypeException(
        `File type not allowed. Allowed types: ${FILE_ALLOWED_CONTENT_TYPES.join(', ')}`,
      );
    }
    const sizeBytes = file.buffer.length;
    if (sizeBytes === 0) {
      throw new BadRequestException('file is empty');
    }

    // Fast pre-check before writing anything to the disk (403 QUOTA_EXCEEDED → 413 here).
    try {
      await this.entitlementService.assertAllowed(tenantId, { kind: 'storage', addBytes: sizeBytes });
    } catch (error) {
      if (
        error instanceof ForbiddenException &&
        (error.getResponse() as { code?: string } | undefined)?.code === 'QUOTA_EXCEEDED'
      ) {
        throw storageQuotaExceeded();
      }
      throw error;
    }
    const limits = await this.entitlementService.getLimits(tenantId);

    const key = `tenants/${tenantId}/${input.visibility}/${randomUUID()}${extension}`;
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const disk = this.storage.disk();
    await disk.put(key, file.buffer, {
      contentType: detected,
      contentLength: sizeBytes,
      ...(input.visibility === 'public'
        ? { cacheControl: 'public, max-age=31536000, immutable' }
        : {}),
    });

    try {
      const row = await this.db.transaction(async (tx) => {
        await this.repository.lockTenant(tx, tenantId);
        const used = await this.repository.findStorageBytes(tenantId, tx);
        if (used + sizeBytes > limits.storageBytes) {
          throw storageQuotaExceeded();
        }
        const inserted = await this.repository.insertFile(tx, {
          tenantId,
          uploadedBy: operator.userId,
          key,
          sizeBytes,
          contentType: detected,
          sha256,
          purpose: input.purpose,
          visibility: input.visibility,
        });
        await this.repository.setStorageBytes(tx, tenantId, used + sizeBytes);
        return inserted;
      });
      return toFileRecord(row);
    } catch (error) {
      // DB write failed or the transactional re-check rejected the upload: remove the object.
      await this.removeKey(key);
      throw error;
    }
  }

  async list(membership: Membership | null | undefined, query: FileQuery): Promise<FileList> {
    const tenantId = requireTenantId(membership);
    let cursor;
    if (query.cursor) {
      cursor = decodeFileCursor(query.cursor);
      if (!cursor) throw new BadRequestException('Invalid cursor');
    }
    const rows = await this.repository.list(tenantId, {
      purpose: query.purpose,
      cursor,
      limit: query.limit,
    });
    const hasMore = rows.length > query.limit;
    const page = hasMore ? rows.slice(0, query.limit) : rows;
    const last = page[page.length - 1];
    return {
      data: page.map(toFileRecord),
      nextCursor: hasMore && last ? encodeFileCursor(last) : null,
    };
  }

  async getUrl(membership: Membership | null | undefined, id: string): Promise<FileUrl> {
    const tenantId = requireTenantId(membership);
    const file = await this.repository.findActiveById(tenantId, id);
    if (!file) throw new NotFoundException('File not found');

    if (file.visibility === 'public') {
      return { url: this.publicUrl(file.key), visibility: 'public', expiresAt: null };
    }
    const url = await this.storage.disk().signedUrl(file.key, {
      expiresIn: `${FILE_SIGNED_URL_TTL_SECONDS}s`,
      disposition: 'inline',
    });
    return {
      url,
      visibility: 'private',
      expiresAt: new Date(Date.now() + FILE_SIGNED_URL_TTL_SECONDS * 1000).toISOString(),
    };
  }

  async remove(membership: Membership | null | undefined, id: string): Promise<void> {
    const tenantId = requireTenantId(membership);
    const operator = membership!;
    await this.db.transaction(async (tx) => {
      await this.repository.lockTenant(tx, tenantId);
      const file = await this.repository.findActiveById(tenantId, id, tx);
      if (!file) throw new NotFoundException('File not found');
      if (operator.role === 'member' && file.uploadedBy !== operator.userId) {
        throw new ForbiddenException('Only the uploader or an admin can delete this file');
      }
      const deleted = await this.repository.softDelete(tx, tenantId, id);
      if (!deleted) throw new NotFoundException('File not found');

      const used = await this.repository.findStorageBytes(tenantId, tx);
      await this.repository.setStorageBytes(tx, tenantId, Math.max(0, used - deleted.sizeBytes));
      await this.outbox.add(tx, {
        topic: FILE_DELETED_TOPIC,
        key: deleted.id,
        payload: {
          fileId: deleted.id,
          tenantId,
          key: deleted.key,
        } satisfies FileDeletedPayload,
      });
    });
    // Skip the relay poll interval now that the row is committed.
    this.outbox.notify();
  }
}