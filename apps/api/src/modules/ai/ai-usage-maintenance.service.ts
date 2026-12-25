import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AiMeterService } from './ai-meter.service.js';

/** Reservations older than this are considered abandoned (crash or failed reconciliation). */
export const STALE_AI_RESERVATION_MS = 60 * 60 * 1000;

/**
 * Releases AI quota reservations whose pending event never got settled. The pending event row is
 * the durable replay record, so this job is idempotent and safe to run alongside a slow call
 * (only rows still `pending` after the cutoff are touched).
 */
@Injectable()
export class AiUsageMaintenanceService {
  private readonly logger = new Logger(AiUsageMaintenanceService.name);

  constructor(private readonly meter: AiMeterService) {}

  @Cron('*/10 * * * *', { waitForCompletion: true })
  async handleCron(): Promise<void> {
    try {
      const released = await this.finalizeStaleReservations();
      if (released > 0) {
        this.logger.log(`Released ${released} stale AI reservation(s)`);
      }
    } catch (error) {
      this.logger.error(
        `Failed to release stale AI reservations: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }
  }

  async finalizeStaleReservations(now: Date = new Date()): Promise<number> {
    return this.meter.finalizeStaleReservations(new Date(now.getTime() - STALE_AI_RESERVATION_MS));
  }
}
