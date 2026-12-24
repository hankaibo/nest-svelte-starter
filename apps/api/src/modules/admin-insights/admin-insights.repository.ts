import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import type {
  AdminAuditQuery,
  AdminEventsOverview,
  AdminFileQuery,
  AdminFileSummary,
} from '@starter/contracts';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DrizzleDb } from '@core/database/database.js';
import { auditEvents, files, tenants, users, type AuditEventRow, type FileRow } from '@core/database/schema/index.js';

export interface AdminFileRow {
  file: FileRow;
  tenantName: string;
  uploaderName: string | null;
}

export interface AdminAuditRow {
  event: AuditEventRow;
  tenantName: string;
}

export interface RawPendingMessage {
  id: string;
  topic: string;
  key: string | null;
  attempts: number;
  last_error: string | null;
  created_at: string | number;
  available_at: string | number;
}

export interface RawDeadLetter {
  id: string;
  topic: string;
  attempts: number;
  reason: string;
  last_error: string | null;
  failed_at: string | number;
}

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, '\\$&');

@Injectable()
export class AdminInsightsRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  async listFiles(query: AdminFileQuery): Promise<[AdminFileRow[], number]> {
    const conditions: SQL[] = [];
    if (query.tenantId) conditions.push(eq(files.tenantId, query.tenantId));
    if (query.purpose) conditions.push(eq(files.purpose, query.purpose));
    if (query.visibility) conditions.push(eq(files.visibility, query.visibility));
    if (query.status) conditions.push(eq(files.status, query.status));
    const term = query.search?.trim();
    if (term) {
      const pattern = `%${escapeLike(term)}%`;
      conditions.push(
        or(
          ilike(tenants.name, pattern),
          ilike(tenants.slug, pattern),
          ilike(files.purpose, pattern),
          ilike(users.displayName, pattern),
        )!,
      );
    }
    const where = conditions.length > 0 ? and(...conditions) : undefined;
    const [rows, [{ count }]] = await Promise.all([
      this.db
        .select({ file: files, tenantName: tenants.name, uploaderName: users.displayName })
        .from(files)
        .innerJoin(tenants, eq(tenants.id, files.tenantId))
        .leftJoin(users, eq(users.id, files.uploadedBy))
        .where(where)
        .orderBy(desc(files.createdAt), desc(files.id))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit),
      this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(files)
        .innerJoin(tenants, eq(tenants.id, files.tenantId))
        .leftJoin(users, eq(users.id, files.uploadedBy))
        .where(where),
    ]);
    return [rows, count];
  }

  async fileSummary(): Promise<AdminFileSummary> {
    const result = await this.db.execute(sql`
      SELECT
        count(*) FILTER (WHERE status = 'active')::int AS active_count,
        COALESCE(SUM(size_bytes) FILTER (WHERE status = 'active'), 0)::bigint AS active_bytes,
        count(*) FILTER (WHERE status = 'deleted')::int AS deleted_count,
        count(DISTINCT tenant_id) FILTER (WHERE status = 'active')::int AS tenants_with_active_files
      FROM files
    `);
    const row = (result.rows?.[0] ?? {}) as Record<string, unknown>;
    return {
      activeCount: Number(row.active_count ?? 0),
      activeBytes: Number(row.active_bytes ?? 0),
      deletedCount: Number(row.deleted_count ?? 0),
      tenantsWithActiveFiles: Number(row.tenants_with_active_files ?? 0),
    };
  }

  async listAudit(query: AdminAuditQuery): Promise<[AdminAuditRow[], number]> {
    const conditions: SQL[] = [];
    if (query.tenantId) conditions.push(eq(auditEvents.tenantId, query.tenantId));
    if (query.actorType) conditions.push(eq(auditEvents.actorType, query.actorType));
    const term = query.action?.trim();
    if (term) conditions.push(ilike(auditEvents.action, `%${escapeLike(term)}%`));
    const where = conditions.length > 0 ? and(...conditions) : undefined;
    const [rows, [{ count }]] = await Promise.all([
      this.db
        .select({ event: auditEvents, tenantName: tenants.name })
        .from(auditEvents)
        .innerJoin(tenants, eq(tenants.id, auditEvents.tenantId))
        .where(where)
        .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit),
      this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(auditEvents)
        .innerJoin(tenants, eq(tenants.id, auditEvents.tenantId))
        .where(where),
    ]);
    return [rows, count];
  }

  async eventsOverview(limit: number): Promise<AdminEventsOverview> {
    const [summaryResult, pendingResult, deadResult] = await Promise.all([
      this.db.execute(sql`
        SELECT
          (SELECT count(*)::int FROM nest_outbox.messages) AS pending_messages,
          (SELECT count(*)::int FROM nest_outbox.messages WHERE attempts > 0) AS retrying_messages,
          (SELECT count(*)::int FROM nest_outbox.dead_letters) AS dead_letters,
          (SELECT count(*)::int FROM nest_outbox.inbox) AS inbox_processed
      `),
      this.db.execute(sql`
        SELECT id, topic, key, attempts, last_error, created_at, available_at
        FROM nest_outbox.messages
        ORDER BY seq DESC
        LIMIT ${limit}
      `),
      this.db.execute(sql`
        SELECT id, topic, attempts, reason, last_error, failed_at
        FROM nest_outbox.dead_letters
        ORDER BY failed_at DESC
        LIMIT ${limit}
      `),
    ]);
    const summaryRow = (summaryResult.rows?.[0] ?? {}) as Record<string, unknown>;
    const toIso = (value: string | number | Date): string => {
      const numeric = typeof value === 'number' ? value : Number(value);
      return new Date(Number.isFinite(numeric) ? numeric : String(value)).toISOString();
    };
    return {
      summary: {
        pendingMessages: Number(summaryRow.pending_messages ?? 0),
        retryingMessages: Number(summaryRow.retrying_messages ?? 0),
        deadLetters: Number(summaryRow.dead_letters ?? 0),
        inboxProcessed: Number(summaryRow.inbox_processed ?? 0),
      },
      pending: (pendingResult.rows as unknown as RawPendingMessage[]).map((row) => ({
        id: row.id,
        topic: row.topic,
        key: row.key ?? null,
        attempts: Number(row.attempts),
        lastError: row.last_error ?? null,
        createdAt: toIso(row.created_at),
        availableAt: toIso(row.available_at),
      })),
      deadLetters: (deadResult.rows as unknown as RawDeadLetter[]).map((row) => ({
        id: row.id,
        topic: row.topic,
        attempts: Number(row.attempts),
        reason: row.reason,
        lastError: row.last_error ?? null,
        failedAt: toIso(row.failed_at),
      })),
    };
  }
}
