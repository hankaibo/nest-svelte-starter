import { z } from 'zod';
import { uuidSchema } from './common.js';

/** Resource names are app-defined and stable across client releases, e.g. `sample_item`. */
export const SYNC_RESOURCE_PATTERN = /^[a-z0-9][a-z0-9_.-]{0,59}$/;

export const syncOperationSchema = z.enum(['upsert', 'delete']);
export type SyncOperation = z.infer<typeof syncOperationSchema>;

export const syncChangeSchema = z.object({
  /** Monotonic cursor; clients pass the last seen value back as `since`. */
  seq: z.string().regex(/^\d+$/),
  resource: z.string(),
  recordId: uuidSchema,
  operation: syncOperationSchema,
  version: z.number().int().positive(),
  /** Full resource snapshot for `upsert`; `null` for `delete` tombstones. */
  payload: z.unknown(),
  changedAt: z.string().datetime(),
});

export const syncChangeListSchema = z.object({
  cursor: z.string().regex(/^\d+$/),
  hasMore: z.boolean(),
  changes: z.array(syncChangeSchema),
});

export const syncPullQuerySchema = z.object({
  since: z.string().regex(/^\d+$/).default('0'),
  limit: z.coerce.number().int().min(1).max(500).default(200),
  /** Comma-separated resource names to narrow the feed. */
  resources: z.string().trim().max(1000).optional(),
});
export type SyncPullQuery = z.infer<typeof syncPullQuerySchema>;

export const syncPushChangeSchema = z.object({
  /** Stable per client mutation; retries return the stored result without re-applying. */
  idempotencyKey: z.string().trim().min(1).max(100),
  resource: z.string().regex(SYNC_RESOURCE_PATTERN),
  recordId: uuidSchema,
  operation: syncOperationSchema,
  /** Last server version the client saw; mismatch returns `conflict` instead of applying. */
  baseVersion: z.number().int().min(0).optional(),
  /** Full snapshot for `upsert`; omitted/`null` for `delete`. */
  payload: z.unknown().optional(),
});

export const syncPushSchema = z.object({
  clientId: z.string().trim().min(1).max(80).optional(),
  changes: z.array(syncPushChangeSchema).min(1).max(100),
});
export type SyncPushInput = z.infer<typeof syncPushSchema>;
export type SyncPushChange = z.infer<typeof syncPushChangeSchema>;

export const syncPushResultSchema = z.object({
  idempotencyKey: z.string(),
  resource: z.string(),
  recordId: uuidSchema,
  operation: syncOperationSchema,
  /**
   * `failed` isolates one rejected change (idempotency-key reuse, unknown resource or a
   * business validation error) without blocking the other changes in the batch.
   */
  status: z.enum(['applied', 'conflict', 'failed']),
  /** Server version after the change, or the current server version on conflict; `0` on failure. */
  version: z.number().int().min(0),
  /** Change-feed cursor for an applied mutation; `null` for a conflict or failure. */
  seq: z.string().regex(/^\d+$/).nullable(),
  /** Applied snapshot (`null` for deletes), server snapshot on conflict, `null` on failure. */
  payload: z.unknown(),
  /** Machine-readable failure code; `null` for applied/conflict. */
  errorCode: z.string().nullable(),
  /** Safe failure message for the client; `null` for applied/conflict. */
  errorMessage: z.string().nullable(),
});
export type SyncPushResult = z.infer<typeof syncPushResultSchema>;

export const syncPushResponseSchema = z.object({
  results: z.array(syncPushResultSchema),
});
export type SyncPushResponse = z.infer<typeof syncPushResponseSchema>;

export type SyncChange = z.infer<typeof syncChangeSchema>;
export type SyncChangeList = z.infer<typeof syncChangeListSchema>;
