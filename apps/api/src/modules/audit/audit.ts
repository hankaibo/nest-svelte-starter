import type { DbExecutor } from '@core/database/database.js';
import type { AuditActorType } from '@starter/contracts';
import { auditEvents } from '@core/database/schema/index.js';

export interface AuditEntry {
  tenantId: string;
  /** `users.id` for `actorType: 'user'`, `platform_admins.id` for `actorType: 'platform_admin'`. */
  actorId: string | null;
  actorType?: AuditActorType;
  action: string;
  data?: Record<string, unknown>;
}

/** Append-only audit row; call inside the same transaction as the change it records. */
export async function audit(tx: DbExecutor, entry: AuditEntry): Promise<void> {
  await tx.insert(auditEvents).values({
    tenantId: entry.tenantId,
    actorId: entry.actorId,
    actorType: entry.actorType ?? 'user',
    action: entry.action,
    data: entry.data ?? {},
  });
}