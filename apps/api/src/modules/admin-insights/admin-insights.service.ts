import { Injectable } from '@nestjs/common';
import type {
  AdminAuditEvent,
  AdminAuditLogsResponse,
  AdminAuditQuery,
  AdminEventsOverview,
  AdminFileQuery,
  AdminFilesResponse,
  AdminFileRecord,
} from '@starter/contracts';
import { FILE_STATUSES, FILE_VISIBILITIES } from '@starter/contracts';
import type { FileStatus, FileVisibility } from '@starter/contracts';
import { toAuditEvent } from '@modules/audit/audit.repository.js';
import { paginate } from '@shared/pagination.js';
import { AdminInsightsRepository } from './admin-insights.repository.js';

const asVisibility = (value: string): FileVisibility =>
  FILE_VISIBILITIES.includes(value as FileVisibility) ? (value as FileVisibility) : 'private';

const asStatus = (value: string): FileStatus =>
  FILE_STATUSES.includes(value as FileStatus) ? (value as FileStatus) : 'active';

@Injectable()
export class AdminInsightsService {
  constructor(private readonly repository: AdminInsightsRepository) {}

  async listFiles(query: AdminFileQuery): Promise<AdminFilesResponse> {
    const [[rows, total], summary] = await Promise.all([
      this.repository.listFiles(query),
      this.repository.fileSummary(),
    ]);
    const data: AdminFileRecord[] = rows.map(({ file, tenantName, uploaderName }) => ({
      id: file.id,
      tenantId: file.tenantId,
      tenantName,
      uploadedBy: file.uploadedBy ?? null,
      uploaderName: uploaderName ?? null,
      purpose: file.purpose,
      visibility: asVisibility(file.visibility),
      status: asStatus(file.status),
      contentType: file.contentType,
      sizeBytes: Number(file.sizeBytes),
      sha256: file.sha256 ?? null,
      createdAt: file.createdAt.toISOString(),
      deletedAt: file.deletedAt ? file.deletedAt.toISOString() : null,
    }));
    return { ...paginate(data, total, query.page, query.limit), summary };
  }

  async listAuditLogs(query: AdminAuditQuery): Promise<AdminAuditLogsResponse> {
    const [rows, total] = await this.repository.listAudit(query);
    const data: AdminAuditEvent[] = rows.map(({ event, tenantName }) => ({
      ...toAuditEvent(event),
      tenantName,
    }));
    return paginate(data, total, query.page, query.limit);
  }

  eventsOverview(limit: number): Promise<AdminEventsOverview> {
    return this.repository.eventsOverview(limit);
  }
}

