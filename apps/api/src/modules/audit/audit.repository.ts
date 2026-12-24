import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import { AUDIT_ACTOR_TYPES, type AuditActorType, type AuditEvent } from '@starter/contracts';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DrizzleDb } from '@core/database/database.js';
import { auditEvents, type AuditEventRow } from '@core/database/schema/index.js';

export const toAuditEvent = (row: AuditEventRow): AuditEvent => ({
  id: row.id,
  tenantId: row.tenantId,
  actorId: row.actorId ?? null,
  actorType: AUDIT_ACTOR_TYPES.includes(row.actorType as AuditActorType)
    ? (row.actorType as AuditActorType)
    : 'user',
  action: row.action,
  data: row.data ?? {},
  createdAt: row.createdAt.toISOString(),
});

@Injectable()
export class AuditRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  async listLatest(tenantId: string, limit: number): Promise<AuditEvent[]> {
    const rows = await this.db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.tenantId, tenantId)))
      .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
      .limit(limit);
    return rows.map(toAuditEvent);
  }
}