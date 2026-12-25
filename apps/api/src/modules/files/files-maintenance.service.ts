import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { FilesRepository } from './files.repository.js';
import { FilesService } from './files.service.js';

/**
 * Drift repair: recomputes `tenant_usage.storage_bytes` from active `files` rows once a day.
 * Accounting normally happens in the upload/delete transaction; this is the safety net.
 */
@Injectable()
export class FilesMaintenanceService {
  private readonly logger = new Logger(FilesMaintenanceService.name);

  constructor(
    private readonly repository: FilesRepository,
    private readonly filesService: FilesService,
  ) {}

  /** Releases abandoned direct-upload reservations and removes their objects. */
  @Cron(CronExpression.EVERY_10_MINUTES)
  async expireUploadIntents(): Promise<number> {
    try {
      const expired = await this.filesService.expireUploadIntents();
      if (expired > 0) {
        this.logger.log(`files upload intents: expired ${expired} reservation(s)`);
      }
      return expired;
    } catch (error) {
      this.logger.error(
        `files upload intent cleanup failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      return 0;
    }
  }

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async reconcileStorageUsage(): Promise<number> {
    try {
      const repaired = await this.repository.reconcileStorageUsage();
      if (repaired > 0) {
        this.logger.log(`files usage reconcile: repaired ${repaired} tenant(s)`);
      }
      return repaired;
    } catch (error) {
      this.logger.error(
        `files usage reconcile failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      return 0;
    }
  }
}