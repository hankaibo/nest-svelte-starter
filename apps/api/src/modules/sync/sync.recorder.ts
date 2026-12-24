import { Injectable } from '@nestjs/common';
import type { SyncOperation } from '@starter/contracts';
import type { DbExecutor } from '@core/database/database.js';
import { SyncRegistry } from './sync.registry.js';
import { SyncRepository, type AppendSyncChangeResult } from './sync.repository.js';

export interface RecordSyncChangeInput {
  tenantId: string;
  resource: string;
  recordId: string;
  operation: SyncOperation;
  payload: unknown;
  changedBy?: string | null;
}

/**
 * Write-side helper for normal REST endpoints. Call inside the same transaction as the
 * business write so the sync feed never misses or invents a change.
 */
@Injectable()
export class SyncRecorder {
  constructor(
    private readonly repository: SyncRepository,
    private readonly registry: SyncRegistry,
  ) {}

  async record(conn: DbExecutor, input: RecordSyncChangeInput): Promise<AppendSyncChangeResult> {
    this.registry.require(input.resource);
    return this.repository.appendChange(conn, input);
  }
}
