import type { DbExecutor } from '@core/database/database.js';
import type { SyncOperation, TenantRole } from '@starter/contracts';

export interface SyncApplyContext {
  tenantId: string;
  userId: string;
  role: TenantRole;
  recordId: string;
  operation: SyncOperation;
  /** Raw client payload; handlers validate it (typically with a Zod schema) for upserts. */
  payload: unknown;
  /** Server version the client last saw; `undefined` means unconditional apply. */
  baseVersion: number | undefined;
  idempotencyKey: string;
}

export interface SyncApplyOutcome {
  /** JSON-serializable snapshot returned to clients after an upsert; `null` for deletes. */
  payload: unknown;
}

/**
 * App modules register one handler per sync resource. `apply` runs inside the push
 * transaction and must upsert/delete the business row for `recordId` (idempotent).
 */
export interface SyncResourceHandler {
  resource: string;
  apply(conn: DbExecutor, context: SyncApplyContext): Promise<SyncApplyOutcome>;
  /** Optional current snapshot for `conflict` responses; `null` when the record is gone. */
  read?(conn: DbExecutor, tenantId: string, recordId: string): Promise<unknown>;
}
