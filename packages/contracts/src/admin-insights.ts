import { z } from 'zod';
import { uuidSchema } from './common.js';
import { FILE_STATUSES, FILE_VISIBILITIES } from './files.js';
import { AUDIT_ACTOR_TYPES, auditEventSchema } from './tenants.js';

const pageFields = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};

export const adminFileQuerySchema = z.object({
  ...pageFields,
  search: z.string().trim().max(100).optional(),
  tenantId: uuidSchema.optional(),
  purpose: z.string().trim().max(40).optional(),
  visibility: z.enum(FILE_VISIBILITIES).optional(),
  status: z.enum(FILE_STATUSES).optional(),
});

export const adminFileSchema = z.object({
  id: uuidSchema,
  tenantId: uuidSchema,
  tenantName: z.string(),
  uploadedBy: uuidSchema.nullable(),
  uploaderName: z.string().nullable(),
  purpose: z.string(),
  visibility: z.enum(FILE_VISIBILITIES),
  status: z.enum(FILE_STATUSES),
  contentType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  sha256: z.string().nullable(),
  createdAt: z.string().datetime(),
  deletedAt: z.string().datetime().nullable(),
});

export const adminFileSummarySchema = z.object({
  activeCount: z.number().int(),
  activeBytes: z.number().int().nonnegative(),
  deletedCount: z.number().int(),
  tenantsWithActiveFiles: z.number().int(),
});

export const adminFilesResponseSchema = z.object({
  data: z.array(adminFileSchema),
  total: z.number().int(),
  page: z.number().int(),
  limit: z.number().int(),
  hasNextPage: z.boolean(),
  summary: adminFileSummarySchema,
});

export const adminAuditQuerySchema = z.object({
  ...pageFields,
  tenantId: uuidSchema.optional(),
  action: z.string().trim().max(80).optional(),
  actorType: z.enum(AUDIT_ACTOR_TYPES).optional(),
});

export const adminAuditEventSchema = auditEventSchema.extend({
  tenantName: z.string(),
});

export const adminAuditLogsResponseSchema = z.object({
  data: z.array(adminAuditEventSchema),
  total: z.number().int(),
  page: z.number().int(),
  limit: z.number().int(),
  hasNextPage: z.boolean(),
});

export const adminEventsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const adminOutboxPendingMessageSchema = z.object({
  id: z.string(),
  topic: z.string(),
  key: z.string().nullable(),
  attempts: z.number().int(),
  lastError: z.string().nullable(),
  createdAt: z.string().datetime(),
  availableAt: z.string().datetime(),
});

export const adminOutboxDeadLetterSchema = z.object({
  id: z.string(),
  topic: z.string(),
  attempts: z.number().int(),
  reason: z.string(),
  lastError: z.string().nullable(),
  failedAt: z.string().datetime(),
});

export const adminEventsOverviewSchema = z.object({
  summary: z.object({
    pendingMessages: z.number().int(),
    retryingMessages: z.number().int(),
    deadLetters: z.number().int(),
    inboxProcessed: z.number().int(),
  }),
  pending: z.array(adminOutboxPendingMessageSchema),
  deadLetters: z.array(adminOutboxDeadLetterSchema),
});

export type AdminFileQuery = z.infer<typeof adminFileQuerySchema>;
export type AdminFileRecord = z.infer<typeof adminFileSchema>;
export type AdminFileSummary = z.infer<typeof adminFileSummarySchema>;
export type AdminFilesResponse = z.infer<typeof adminFilesResponseSchema>;
export type AdminAuditQuery = z.infer<typeof adminAuditQuerySchema>;
export type AdminAuditEvent = z.infer<typeof adminAuditEventSchema>;
export type AdminAuditLogsResponse = z.infer<typeof adminAuditLogsResponseSchema>;
export type AdminEventsQuery = z.infer<typeof adminEventsQuerySchema>;
export type AdminOutboxPendingMessage = z.infer<typeof adminOutboxPendingMessageSchema>;
export type AdminOutboxDeadLetter = z.infer<typeof adminOutboxDeadLetterSchema>;
export type AdminEventsOverview = z.infer<typeof adminEventsOverviewSchema>;