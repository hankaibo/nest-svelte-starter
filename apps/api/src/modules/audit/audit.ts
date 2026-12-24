import type { DbExecutor } from '@core/database/database.js';
import { auditEvents } from '@core/database/schema/index.js';

export interface AuditEntry {
  tenantId: string;
  actorId: string | null;
  action: string;
  data?: Record<string, unknown>;
}

/** Append-only audit row; call inside the same transaction as the change it records. */
export async function audit(tx: DbExecutor, entry: AuditEntry): Promise<void> {
  await tx.insert(auditEvents).values({
    tenantId: entry.tenantId,
    actorId: entry.actorId,
    action: entry.action,
    data: entry.data ?? {},
  });
}