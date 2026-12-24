import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { FilesRepository } from './files.repository.js';

/**
 * Drift repair: recomputes `tenant_usage.storage_bytes` from active `files` rows once a day.
 * Accounting normally happens in the upload/delete transaction; this is the safety net.
 */
@Injectable()
export class FilesMaintenanceService {
  private readonly logger = new Logger(FilesMaintenanceService.name);

  constructor(private readonly repository: FilesRepository) {}

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async reconcileStorageUsage(): Promise<number> {
    const repaired = await this.repository.reconcileStorageUsage();
    if (repaired > 0) {
      this.logger.log(`files usage reconcile: repaired ${repaired} tenant(s)`);
    }
    return repaired;
  }
}