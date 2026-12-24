import { z } from 'zod';
import { uuidSchema } from './common.js';
import { tenantUsageSchema } from './entitlements.js';
import { FILE_VISIBILITIES } from './files.js';
import { TENANT_ROLE_VALUES } from './tenant-auth.js';

/**
 * Optional body for `DELETE /users/me`. When supplied and Apple revocation credentials are
 * configured, the authorization code is exchanged and the resulting Apple grant revoked.
 */
export const deleteAccountSchema = z
  .object({
    authorizationCode: z.string().trim().min(1).max(4096).optional(),
  })
  .default({});

export const accountExportFileSchema = z.object({
  id: uuidSchema,
  purpose: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  sha256: z.string().nullable(),
  visibility: z.enum(FILE_VISIBILITIES),
  createdAt: z.string().datetime(),
  /** Download URL (private files get a short-lived signed URL, public files their permanent URL). */
  downloadUrl: z.string().nullable(),
  downloadUrlExpiresAt: z.string().datetime().nullable(),
});

/** Business data available in the scaffold; apps add their own tables here (see README P4). */
export const accountExportBusinessSchema = z.object({
  sampleItems: z.array(
    z.object({
      id: uuidSchema,
      title: z.string(),
      content: z.string().nullable(),
      createdAt: z.string().datetime(),
      updatedAt: z.string().datetime(),
    }),
  ),
});

export const accountExportTenantSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  slug: z.string(),
  plan: z.string(),
  role: z.enum(TENANT_ROLE_VALUES),
  usage: tenantUsageSchema,
  files: z.array(accountExportFileSchema),
  business: accountExportBusinessSchema,
});

export const accountExportSchema = z.object({
  exportedAt: z.string().datetime(),
  user: z.object({
    id: uuidSchema,
    displayName: z.string().nullable(),
    avatarUrl: z.string().nullable(),
    createdAt: z.string().datetime(),
  }),
  identities: z.array(
    z.object({
      provider: z.string(),
      email: z.string().nullable(),
      createdAt: z.string().datetime(),
    }),
  ),
  memberships: z.array(
    z.object({
      tenantId: uuidSchema,
      tenantName: z.string(),
      role: z.enum(TENANT_ROLE_VALUES),
      status: z.string(),
      joinedAt: z.string().datetime(),
    }),
  ),
  tenants: z.array(accountExportTenantSchema),
});

export type DeleteAccountInput = z.infer<typeof deleteAccountSchema>;
export type AccountExport = z.infer<typeof accountExportSchema>;
export type AccountExportFile = z.infer<typeof accountExportFileSchema>;
export type AccountExportTenant = z.infer<typeof accountExportTenantSchema>;