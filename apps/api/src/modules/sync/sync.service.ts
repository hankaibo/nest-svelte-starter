import {
  ConflictException,
  Inject,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  SYNC_RESOURCE_PATTERN,
  type SyncChange,
  type SyncChangeList,
  type SyncOperation,
  type SyncPullQuery,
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

@Injectable()
export class SyncService {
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
   * Applies a batch atomically. Idempotency results and version checks are stored in the same
   * transaction as the business writes; any handler failure rolls the whole batch back.
   */
  async push(membership: Membership, input: SyncPushInput): Promise<SyncPushResponse> {
    const results = await this.db.transaction(async (tx) => {
      const applied: SyncPushResult[] = [];
      for (const change of input.changes) {
        const cached = await this.repository.findMutation(tx, membership.tenantId, change.idempotencyKey);
        if (cached) {
          if (
            cached.resource !== change.resource ||
            cached.recordId !== change.recordId ||
            cached.operation !== change.operation
          ) {
            throw new ConflictException('Idempotency key already used for a different change');
          }
          applied.push(cached);
          continue;
        }

        const handler = this.registry.require(change.resource);
        const currentVersion = await this.repository.currentVersion(
          tx,
          membership.tenantId,
          change.resource,
          change.recordId,
        );

        if (change.baseVersion !== undefined && change.baseVersion !== currentVersion) {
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
          };
          await this.repository.insertMutation(tx, {
            tenantId: membership.tenantId,
            idempotencyKey: change.idempotencyKey,
            resource: change.resource,
            recordId: change.recordId,
            operation: change.operation,
            response: conflict,
          });
          applied.push(conflict);
          continue;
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
        };
        await this.repository.insertMutation(tx, {
          tenantId: membership.tenantId,
          idempotencyKey: change.idempotencyKey,
          resource: change.resource,
          recordId: change.recordId,
          operation: change.operation,
          response: result,
        });
        applied.push(result);
      }
      return applied;
    });
    return { results };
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
