import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PostgresOutboxStore } from '@nestjs/outbox/postgres';
import type { AppConfig } from '@core/config/app-config.type.js';

@Injectable()
export class OutboxMaintenanceService {
  private readonly logger = new Logger(OutboxMaintenanceService.name);

  constructor(
    private readonly store: PostgresOutboxStore,
    private readonly config: ConfigService<{ app: AppConfig }, true>,
  ) {}

  @Cron(CronExpression.EVERY_HOUR)
  async cleanup() {
    const cfg = this.config.get('app.outbox', { infer: true });
    if (!cfg.cleanupEnabled) return;

    const now = Date.now();
    const inboxBefore = now - cfg.inboxRetentionDays * 24 * 60 * 60 * 1000;
    const deadBefore = now - cfg.deadLetterRetentionDays * 24 * 60 * 60 * 1000;

    try {
      const [prunedInbox, purgedDeadLetters] = await Promise.all([
        this.store.pruneInbox(inboxBefore),
        this.store.purgeDeadLetters({ failedBefore: deadBefore }),
      ]);

      if (prunedInbox > 0 || purgedDeadLetters > 0) {
        this.logger.log(`outbox cleanup: prunedInbox=${prunedInbox} purgedDeadLetters=${purgedDeadLetters}`);
      }
    } catch (error) {
      this.logger.error(`outbox cleanup failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    }
  }
}
