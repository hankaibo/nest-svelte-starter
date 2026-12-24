import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '@core/database/database.module.js';

export interface HealthResult {
  status: 'ok';
  database: 'up';
  uptime: number;
  timestamp: string;
}

@Injectable()
export class HealthService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async check(): Promise<HealthResult> {
    try {
      await this.pool.query('select 1');
    } catch {
      throw new ServiceUnavailableException({
        status: 'degraded',
        database: 'down',
        uptime: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
      });
    }

    return {
      status: 'ok',
      database: 'up',
      uptime: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }
}
