import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { Storage, detectContentType, type StorageDisk } from '@nestjs/storage';
import type {
  CreateFileInput,
  CreateFileUploadIntentInput,
  FileList,
  FileQuery,
  FileRecord,
  FileStatus,
  FileUploadIntent,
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
  FILE_UPLOAD_INTENT_TTL_SECONDS,
} from './constants.js';
import { decodeFileCursor, encodeFileCursor } from './files.cursor.js';
import { FilesRepository } from './files.repository.js';

export const FILE_DELETED_TOPIC = 'file.deleted';
export const FILE_UPLOAD_EXPIRED_TOPIC = 'file.upload_expired';

export interface FileDeletedPayload {
  fileId: string;
  tenantId: string;
  key: string;
}

export interface FileUploadExpiredPayload {
  intentId: string;
  tenantId: string;
  /** Signed staging key (presigned PUT target). */
  key: string;
  /** Final non-presignable key when the object was moved during confirmation. */
  finalKey?: string | null;
}

/**
 * Deterministic final key for a direct upload: derived from the intent id so a crash after
 * moving the object (but before the DB commit) can recover on retry. The presigned PUT only
 * targets the staging key, so it can never overwrite this key after validation/hashing.
 */
export function uploadIntentFinalKey(intent: {
  id: string;
  tenantId: string;
  visibility: string;
  key: string;
  contentType: string;
}): string {
  const match = /\.[a-z0-9]+$/i.exec(intent.key);
  const extension = match?.[0] ?? FILE_EXTENSION_BY_CONTENT_TYPE[intent.contentType] ?? '';
  return `tenants/${intent.tenantId}/${intent.visibility}/${intent.id}${extension}`;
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

type Limits = Awaited<ReturnType<EntitlementService['getLimits']>>;

/** Reads only the first bytes of an object so content detection doesn't buffer whole photos. */
async function readObjectHead(disk: StorageDisk, key: string, bytes = 64): Promise<Buffer> {
  const download = await disk.get(key, { range: { start: 0, end: bytes - 1 } });
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of download.body) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      chunks.push(buffer);
      total += buffer.length;
      if (total >= bytes) break;
    }
  } finally {
    download.body.destroy();
  }
  return Buffer.concat(chunks).subarray(0, bytes);
}

/** Streams the whole object through SHA-256 so direct uploads get the same checksum as multipart. */
async function hashObject(disk: StorageDisk, key: string): Promise<string> {
  const download = await disk.get(key);
  const hash = createHash('sha256');
  try {
    for await (const chunk of download.body) {
      hash.update(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
  } finally {
    download.body.destroy();
  }
  return hash.digest('hex');
}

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

  /** Legacy flat avatar keys are only served while an active user still references them. */
  async isActiveAvatarKey(key: string): Promise<boolean> {
    return this.repository.isActiveAvatarKey(key);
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

  async removeKeys(keys: Array<string | null | undefined>): Promise<void> {
    const unique = [...new Set(keys.filter((key): key is string => Boolean(key)))];
    for (const key of unique) {
      await this.removeKey(key);
    }
  }

  /**
   * Moves the staged object to its final key once. If a previous attempt already moved it
   * (crash recovery or concurrent confirm), the existing final object is reused.
   */
  private async finalizeUploadedObject(
    disk: StorageDisk,
    stagingKey: string,
    finalKey: string,
  ): Promise<void> {
    if (await disk.exists(finalKey)) return;
    if (!(await disk.exists(stagingKey))) {
      throw new ConflictException('Upload has not been received');
    }
    try {
      await disk.move(stagingKey, finalKey);
    } catch (error) {
      // A concurrent confirm may have moved the same staging object first.
      if (!(await disk.exists(finalKey))) throw error;
    }
  }

  findActivePublicByKey(key: string): Promise<FileRow | null> {
    return this.repository.findActivePublicByKey(key);
  }

  private assertQuota(used: number, reserved: number, addBytes: number, limits: Limits): void {
    if (used + reserved + addBytes > limits.storageBytes) {
      throw storageQuotaExceeded();
    }
  }

  private async assertStorageAvailable(
    tenantId: string,
    addBytes: number,
    limits: Limits,
  ): Promise<void> {
    const [used, reserved] = await Promise.all([
      this.repository.findStorageBytes(tenantId),
      this.repository.sumReservedBytes(tenantId),
    ]);
    this.assertQuota(used, reserved, addBytes, limits);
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
    const limits = await this.entitlementService.getLimits(tenantId);
    await this.assertStorageAvailable(tenantId, sizeBytes, limits);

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
        const reserved = await this.repository.sumReservedBytes(tenantId, tx);
        this.assertQuota(used, reserved, sizeBytes, limits);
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

  /**
   * Reserves quota and returns a time-limited signed PUT URL. The client uploads straight to
   * LocalDisk (app-served signed route) or OSS (S3 presign), then calls `completeUploadIntent`.
   */
  async createUploadIntent(
    membership: Membership | null | undefined,
    input: CreateFileUploadIntentInput,
  ): Promise<FileUploadIntent> {
    const tenantId = requireTenantId(membership);
    const operator = membership!;
    if (input.visibility === 'public' && operator.role === 'member') {
      throw new ForbiddenException('Requires the admin role to upload public files');
    }
    const extension = FILE_EXTENSION_BY_CONTENT_TYPE[input.contentType];
    if (!extension) {
      throw new UnsupportedMediaTypeException(
        `File type not allowed. Allowed types: ${FILE_ALLOWED_CONTENT_TYPES.join(', ')}`,
      );
    }

    const key = `tenants/${tenantId}/${input.visibility}/${randomUUID()}${extension}`;
    const expiresAt = new Date(Date.now() + FILE_UPLOAD_INTENT_TTL_SECONDS * 1000);
    const signed = await this.storage.disk().signedUpload(key, {
      contentType: input.contentType,
      contentLength: input.sizeBytes,
      expiresIn: `${FILE_UPLOAD_INTENT_TTL_SECONDS}s`,
    });

    const limits = await this.entitlementService.getLimits(tenantId);
    const row = await this.db.transaction(async (tx) => {
      await this.repository.lockTenant(tx, tenantId);
      const used = await this.repository.findStorageBytes(tenantId, tx);
      const reserved = await this.repository.sumReservedBytes(tenantId, tx);
      this.assertQuota(used, reserved, input.sizeBytes, limits);
      return this.repository.insertUploadIntent(tx, {
        tenantId,
        uploadedBy: operator.userId,
        key,
        purpose: input.purpose,
        visibility: input.visibility,
        contentType: input.contentType,
        sizeBytes: input.sizeBytes,
        expiresAt,
      });
    });

    return {
      id: row.id,
      upload: {
        url: signed.url,
        method: signed.method,
        headers: signed.headers,
        expiresAt: signed.expiresAt.toISOString(),
      },
    };
  }

  /**
   * Verifies the object that landed in storage (existence, exact size, byte signature), then
   * books it as an active file in the same transaction as quota accounting. Retries are
   * idempotent: a completed intent returns its file again.
   */
  async completeUploadIntent(
    membership: Membership | null | undefined,
    intentId: string,
  ): Promise<FileRecord> {
    const tenantId = requireTenantId(membership);
    const intent = await this.repository.findUploadIntentById(tenantId, intentId);
    if (!intent) throw new NotFoundException('Upload intent not found');
    if (intent.status === 'completed' && intent.fileId) {
      const existing = await this.repository.findActiveById(tenantId, intent.fileId);
      if (existing) return toFileRecord(existing);
      throw new NotFoundException('File not found');
    }
    if (intent.status !== 'pending') {
      throw new ConflictException('Upload intent is no longer pending');
    }
    if (intent.expiresAt.getTime() <= Date.now()) {
      throw new ConflictException('Upload intent expired');
    }

    const disk = this.storage.disk();
    const finalKey = uploadIntentFinalKey(intent);
    await this.finalizeUploadedObject(disk, intent.key, finalKey);

    // Everything below reads the finalized key: the staging presign can no longer change it.
    const stat = await disk.stat(finalKey);
    if (stat.size !== intent.sizeBytes) {
      await this.removeKeys([finalKey, intent.key]);
      throw new UnprocessableEntityException('Uploaded file size does not match the intent');
    }
    const head = await readObjectHead(disk, finalKey);
    const detected = detectContentType(head);
    if (!detected || detected !== intent.contentType) {
      await this.removeKeys([finalKey, intent.key]);
      throw new UnsupportedMediaTypeException(
        `Uploaded bytes do not match declared type ${intent.contentType}. Allowed types: ${FILE_ALLOWED_CONTENT_TYPES.join(', ')}`,
      );
    }

    const sha256 = await hashObject(disk, finalKey);
    const limits = await this.entitlementService.getLimits(tenantId);
    const outcome = await this.db.transaction(async (tx) => {
      await this.repository.lockTenant(tx, tenantId);
      const locked = await this.repository.findUploadIntentById(tenantId, intentId, tx, true);
      if (!locked) throw new NotFoundException('Upload intent not found');
      if (locked.status === 'completed' && locked.fileId) {
        const existing = await this.repository.findActiveById(tenantId, locked.fileId, tx);
        if (!existing) throw new NotFoundException('File not found');
        return { kind: 'file' as const, row: existing };
      }
      if (locked.status !== 'pending') {
        throw new ConflictException('Upload intent is no longer pending');
      }
      if (locked.expiresAt.getTime() <= Date.now()) {
        throw new ConflictException('Upload intent expired');
      }

      const used = await this.repository.findStorageBytes(tenantId, tx);
      const reserved = await this.repository.sumReservedBytes(tenantId, tx, locked.id);
      if (used + reserved + locked.sizeBytes > limits.storageBytes) {
        await this.repository.markUploadIntentCancelled(tx, tenantId, locked.id);
        return { kind: 'quota' as const };
      }

      const inserted = await this.repository.insertFile(tx, {
        tenantId,
        uploadedBy: locked.uploadedBy,
        key: finalKey,
        sizeBytes: locked.sizeBytes,
        contentType: locked.contentType,
        sha256,
        purpose: locked.purpose,
        visibility: locked.visibility,
      });
      await this.repository.setStorageBytes(tx, tenantId, used + locked.sizeBytes);
      await this.repository.markUploadIntentCompleted(tx, tenantId, locked.id, inserted.id);
      return { kind: 'file' as const, row: inserted };
    });

    if (outcome.kind === 'quota') {
      await this.removeKeys([finalKey, intent.key]);
      throw storageQuotaExceeded();
    }
    return toFileRecord(outcome.row);
  }

  /** Marks expired pending intents and queues object cleanup; safe to run on a schedule. */
  async expireUploadIntents(limit = 100): Promise<number> {
    const expired = await this.db.transaction(async (tx) => {
      const rows = await this.repository.claimExpiredUploadIntents(tx, limit);
      for (const row of rows) {
        await this.outbox.add(tx, {
          topic: FILE_UPLOAD_EXPIRED_TOPIC,
          key: `intent:${row.id}`,
          payload: {
            intentId: row.id,
            tenantId: row.tenantId,
            key: row.key,
            finalKey: uploadIntentFinalKey(row),
          } satisfies FileUploadExpiredPayload,
        });
      }
      return rows;
    });
    if (expired.length > 0) this.outbox.notify();
    return expired.length;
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
