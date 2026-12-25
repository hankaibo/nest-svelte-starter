import { createHash } from 'node:crypto';
import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  SYNC_RESOURCE_PATTERN,
  type SyncChange,
  type SyncChangeList,
  type SyncOperation,
  type SyncPullQuery,
  type SyncPushChange,
  type SyncPushInput,
  type SyncPushResponse,
  type SyncPushResult,
} from '@starter/contracts';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DrizzleDb } from '@core/database/database.js';
import type { Membership } from '@modules/tenants/membership.js';
import { SyncRegistry } from './sync.registry.js';
import { SyncRepository } from './sync.repository.js';

const MAX_BIGINT = 9223372036854775807n;

const asOperation = (value: string): SyncOperation => (value === 'delete' ? 'delete' : 'upsert');

const canonicalize = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) sorted[key] = canonicalize(entry);
    }
    return sorted;
  }
  return value;
};

/** Fingerprint of everything that defines one push change, used to detect idempotency-key reuse. */
const hashSyncChange = (change: SyncPushInput['changes'][number]): string =>
  createHash('sha256')
    .update(
      JSON.stringify(
        canonicalize({
          resource: change.resource,
          recordId: change.recordId,
          operation: change.operation,
          baseVersion: change.baseVersion ?? null,
          payload: change.payload ?? null,
        }),
      ),
    )
    .digest('hex');

const failedResult = (
  change: SyncPushChange,
  errorCode: string,
  errorMessage: string,
): SyncPushResult => ({
  idempotencyKey: change.idempotencyKey,
  resource: change.resource,
  recordId: change.recordId,
  operation: change.operation,
  status: 'failed',
  version: 0,
  seq: null,
  payload: null,
  errorCode,
  errorMessage,
});

const defaultErrorCode = (status: number): string => {
  switch (status) {
    case HttpStatus.BAD_REQUEST:
      return 'bad_request';
    case HttpStatus.FORBIDDEN:
      return 'forbidden';
    case HttpStatus.NOT_FOUND:
      return 'not_found';
    case HttpStatus.CONFLICT:
      return 'conflict';
    case HttpStatus.UNPROCESSABLE_ENTITY:
      return 'validation_failed';
    default:
      return `http_${status}`;
  }
};

const describeClientError = (error: HttpException): { errorCode: string; errorMessage: string } => {
  const status = error.getStatus();
  const body = error.getResponse();
  if (typeof body === 'string') {
    return { errorCode: defaultErrorCode(status), errorMessage: body };
  }
  const record = body as Record<string, unknown>;
  const errorCode =
    typeof record.code === 'string' && record.code.length > 0
      ? record.code
      : defaultErrorCode(status);
  let errorMessage = error.message;
  if (typeof record.message === 'string') {
    errorMessage = record.message;
  } else if (Array.isArray(record.message)) {
    errorMessage = record.message.filter((item): item is string => typeof item === 'string').join('; ');
  } else if (!errorMessage && record.errors && typeof record.errors === 'object') {
    const first = Object.values(record.errors as Record<string, unknown>).find(
      (value): value is string => typeof value === 'string',
    );
    if (first) errorMessage = first;
  }
  return { errorCode, errorMessage: errorMessage || 'Sync change rejected' };
};

interface PgErrorDetails {
  sqlState: string;
  constraint: string | null;
  table: string | null;
}

/** Extracts a PostgreSQL SQLSTATE, including Drizzle's `DrizzleQueryError` cause chain. */
const extractPgError = (error: unknown): PgErrorDetails | null => {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current && typeof current === 'object'; depth += 1) {
    const record = current as { code?: unknown; constraint?: unknown; table?: unknown; cause?: unknown };
    if (typeof record.code === 'string' && /^[0-9A-Z]{5}$/.test(record.code)) {
      return {
        sqlState: record.code,
        constraint: typeof record.constraint === 'string' ? record.constraint : null,
        table: typeof record.table === 'string' ? record.table : null,
      };
    }
    current = record.cause;
  }
  return null;
};

/**
 * SQLSTATE classes 22 (data exception) and 23 (integrity constraint violation) are
 * deterministic for the same change: retrying an identical payload cannot succeed, so one
 * bad record should come back as `failed` instead of failing the whole HTTP batch as a 500.
 * Transient errors such as 40001/40P01 stay unclassified and propagate for a batch retry.
 */
const describeDeterministicDatabaseError = (
  error: unknown,
): { errorCode: string; errorMessage: string; details: PgErrorDetails } | null => {
  const details = extractPgError(error);
  if (!details) return null;
  const { sqlState } = details;
  if (!sqlState.startsWith('22') && !sqlState.startsWith('23')) return null;
  if (sqlState === '23505') {
    return {
      errorCode: 'SYNC_DUPLICATE_RECORD',
      errorMessage: 'Record conflicts with an existing record or unique value',
      details,
    };
  }
  if (sqlState === '23503') {
    return {
      errorCode: 'SYNC_RELATION_CONFLICT',
      errorMessage: 'Record references a missing or still-referenced item',
      details,
    };
  }
  return {
    errorCode: 'SYNC_CONSTRAINT_VIOLATION',
    errorMessage: 'Record contains a value rejected by a data constraint',
    details,
  };
};

@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly repository: SyncRepository,
    private readonly registry: SyncRegistry,
  ) {}

  async pull(membership: Membership, query: SyncPullQuery): Promise<SyncChangeList> {
    let since: bigint;
    try {
      since = BigInt(query.since);
    } catch {
      since = -1n;
    }
    if (since < 0n || since > MAX_BIGINT) {
      throw new UnprocessableEntityException({
        statusCode: 422,
        message: 'Validation failed',
        errors: { since: 'Cursor is out of range' },
      });
    }
    const resources = this.parseResources(query.resources);
    const rows = await this.repository.listChanges(membership.tenantId, since, query.limit, resources);
    const hasMore = rows.length > query.limit;
    const page = hasMore ? rows.slice(0, query.limit) : rows;
    const changes: SyncChange[] = page.map((row) => ({
      seq: row.seq.toString(),
      resource: row.resource,
      recordId: row.recordId,
      operation: asOperation(row.operation),
      version: row.version,
      payload: row.payload ?? null,
      changedAt: row.createdAt.toISOString(),
    }));
    return {
      cursor: page.length > 0 ? page[page.length - 1]!.seq.toString() : query.since,
      hasMore,
      changes,
    };
  }

  /**
   * Applies each change in its own transaction and reports a result per change.
   *
   * Isolating changes means one rejected operation (idempotency-key reuse, unknown resource,
   * validation error, cross-tenant conflict) comes back as `status: 'failed'` with its
   * `idempotencyKey`, while the healthy changes in the same batch still commit and the client
   * can quarantine just the failing operation. Unexpected server/DB errors still throw so the
   * client can retry the whole batch.
   */
  async push(membership: Membership, input: SyncPushInput): Promise<SyncPushResponse> {
    const results: SyncPushResult[] = [];
    for (const change of input.changes) {
      results.push(await this.pushOne(membership, change));
    }
    return { results };
  }

  private async pushOne(membership: Membership, change: SyncPushChange): Promise<SyncPushResult> {
    const requestHash = hashSyncChange(change);
    try {
      return await this.db.transaction(async (tx) => {
        // Serialize concurrent retries of the same idempotency key so the second sees the cache.
        await this.repository.lockKey(
          tx,
          `sync-idem:${membership.tenantId}:${change.idempotencyKey}`,
        );
        const cached = await this.repository.findMutation(tx, membership.tenantId, change.idempotencyKey);
        if (cached) {
          if (
            cached.response.resource !== change.resource ||
            cached.response.recordId !== change.recordId ||
            cached.response.operation !== change.operation ||
            (cached.requestHash !== null && cached.requestHash !== requestHash)
          ) {
            return failedResult(
              change,
              'SYNC_IDEMPOTENCY_CONFLICT',
              'Idempotency key already used for a different change',
            );
          }
          return cached.response;
        }

        const handler = this.registry.require(change.resource);
        await this.repository.lockRecord(
          tx,
          membership.tenantId,
          change.resource,
          change.recordId,
        );
        const currentVersion = await this.repository.currentVersion(
          tx,
          membership.tenantId,
          change.resource,
          change.recordId,
        );

        // Missing baseVersion is only accepted for a new record (currentVersion === 0); overwriting
        // an existing record requires an explicit baseVersion so lost updates are impossible.
        const versionMismatch =
          change.baseVersion !== undefined
            ? change.baseVersion !== currentVersion
            : currentVersion > 0;
        if (versionMismatch) {
          const currentPayload = handler.read
            ? await handler.read(tx, membership.tenantId, change.recordId)
            : null;
          const conflict: SyncPushResult = {
            idempotencyKey: change.idempotencyKey,
            resource: change.resource,
            recordId: change.recordId,
            operation: change.operation,
            status: 'conflict',
            version: currentVersion,
            seq: null,
            payload: currentPayload,
            errorCode: null,
            errorMessage: null,
          };
          await this.repository.insertMutation(tx, {
            tenantId: membership.tenantId,
            idempotencyKey: change.idempotencyKey,
            resource: change.resource,
            recordId: change.recordId,
            operation: change.operation,
            requestHash,
            response: conflict,
          });
          return conflict;
        }

        const outcome = await handler.apply(tx, {
          tenantId: membership.tenantId,
          userId: membership.userId,
          role: membership.role,
          recordId: change.recordId,
          operation: change.operation,
          payload: change.payload,
          baseVersion: change.baseVersion,
          idempotencyKey: change.idempotencyKey,
        });
        const payload = change.operation === 'delete' ? null : (outcome.payload ?? null);
        const recorded = await this.repository.appendChange(tx, {
          tenantId: membership.tenantId,
          resource: change.resource,
          recordId: change.recordId,
          operation: change.operation,
          payload,
          changedBy: membership.userId,
        });
        const result: SyncPushResult = {
          idempotencyKey: change.idempotencyKey,
          resource: change.resource,
          recordId: change.recordId,
          operation: change.operation,
          status: 'applied',
          version: recorded.version,
          seq: recorded.seq.toString(),
          payload,
          errorCode: null,
          errorMessage: null,
        };
        await this.repository.insertMutation(tx, {
          tenantId: membership.tenantId,
          idempotencyKey: change.idempotencyKey,
          resource: change.resource,
          recordId: change.recordId,
          operation: change.operation,
          requestHash,
          response: result,
        });
        return result;
      });
    } catch (error) {
      // Per-change 4xx errors are business rejections: roll back only this change and return it
      // as a failed result. 5xx/DB/network errors propagate so the whole request can be retried.
      if (error instanceof HttpException && error.getStatus() < 500) {
        const { errorCode, errorMessage } = describeClientError(error);
        return failedResult(change, errorCode, errorMessage);
      }
      const deterministic = describeDeterministicDatabaseError(error);
      if (deterministic) {
        this.logger.warn(
          `Sync change rejected by database constraint (tenant=${membership.tenantId}, resource=${change.resource}, recordId=${change.recordId}, sqlState=${deterministic.details.sqlState}, table=${deterministic.details.table ?? 'unknown'}, constraint=${deterministic.details.constraint ?? 'unknown'})`,
        );
        return failedResult(change, deterministic.errorCode, deterministic.errorMessage);
      }
      throw error;
    }
  }

  private parseResources(value: string | undefined): string[] {
    if (!value) return [];
    const resources = [
      ...new Set(
        value
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean),
      ),
    ];
    const invalid = resources.filter((resource) => !SYNC_RESOURCE_PATTERN.test(resource));
    if (invalid.length > 0) {
      throw new UnprocessableEntityException({
        statusCode: 422,
        message: 'Validation failed',
        errors: { resources: `Invalid sync resource: ${invalid.join(', ')}` },
      });
    }
    return resources;
  }
}
