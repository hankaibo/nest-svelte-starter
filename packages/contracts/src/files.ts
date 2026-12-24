import { z } from 'zod';
import { uuidSchema } from './common.js';

export const FILE_VISIBILITIES = ['private', 'public'] as const;
export type FileVisibility = (typeof FILE_VISIBILITIES)[number];

export const FILE_STATUSES = ['active', 'deleted'] as const;
export type FileStatus = (typeof FILE_STATUSES)[number];

/** App-defined purpose such as `clothing`, `medical_visit`, `avatar`: lowercase letters, digits, `-` or `_`. */
export const FILE_PURPOSE_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/;

export const filePurposeSchema = z
  .string()
  .trim()
  .regex(FILE_PURPOSE_PATTERN, 'purpose must be lowercase letters, digits, "-" or "_" (max 40 chars)');

export const createFileSchema = z.object({
  purpose: filePurposeSchema,
  visibility: z.enum(FILE_VISIBILITIES).default('private')
});

export const fileQuerySchema = z.object({
  purpose: filePurposeSchema.optional(),
  cursor: z.string().trim().min(1).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50)
});

export const fileSchema = z.object({
  id: uuidSchema,
  tenantId: uuidSchema,
  uploadedBy: uuidSchema.nullable(),
  purpose: z.string(),
  visibility: z.enum(FILE_VISIBILITIES),
  status: z.enum(FILE_STATUSES),
  contentType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  sha256: z.string().nullable(),
  createdAt: z.string().datetime(),
  deletedAt: z.string().datetime().nullable()
});

/** Keyset page over (createdAt desc, id desc). */
export const fileListSchema = z.object({
  data: z.array(fileSchema),
  nextCursor: z.string().nullable()
});

export const fileUrlSchema = z.object({
  url: z.string().min(1),
  visibility: z.enum(FILE_VISIBILITIES),
  /** null for public CDN URLs, ISO instant for private signed URLs. */
  expiresAt: z.string().datetime().nullable()
});

export type CreateFileInput = z.infer<typeof createFileSchema>;
export type FileQuery = z.infer<typeof fileQuerySchema>;
export type FileRecord = z.infer<typeof fileSchema>;
export type FileList = z.infer<typeof fileListSchema>;
export type FileUrl = z.infer<typeof fileUrlSchema>;

/** Image types accepted for direct uploads (the same byte-signature whitelist as multipart uploads). */
export const FILE_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic'] as const;
export type FileContentType = (typeof FILE_CONTENT_TYPES)[number];

/** Maximum size of a direct upload declared up front; the signed URL enforces the exact length. */
export const FILE_DIRECT_UPLOAD_MAX_BYTES = 50 * 1024 * 1024;

export const createFileUploadIntentSchema = z.object({
  purpose: filePurposeSchema,
  visibility: z.enum(FILE_VISIBILITIES).default('private'),
  contentType: z.enum(FILE_CONTENT_TYPES),
  sizeBytes: z.number().int().positive().max(FILE_DIRECT_UPLOAD_MAX_BYTES)
});

/** A time-limited signed PUT target; send `headers` exactly as returned. */
export const fileUploadIntentSchema = z.object({
  id: uuidSchema,
  upload: z.object({
    url: z.string().min(1),
    method: z.literal('PUT'),
    headers: z.record(z.string(), z.string()),
    expiresAt: z.string().datetime()
  })
});

export type CreateFileUploadIntentInput = z.infer<typeof createFileUploadIntentSchema>;
export type FileUploadIntent = z.infer<typeof fileUploadIntentSchema>;
