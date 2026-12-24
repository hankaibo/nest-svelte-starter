import { z } from 'zod';
import { uuidSchema } from './common.js';
import { TENANT_ROLE_VALUES } from './tenant-auth.js';
import { tenantMemberSchema, tenantSchema, TENANT_STATUS_VALUES } from './tenants.js';

export const adminQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional(),
});

export const setTenantStatusSchema = z.object({
  status: z.enum(TENANT_STATUS_VALUES),
});

export const setTenantUserStatusSchema = z.object({
  disabled: z.boolean(),
});

/** Platform-level view of a user; a user may belong to several tenants. */
export const adminTenantUserSchema = z.object({
  id: uuidSchema,
  displayName: z.string().nullable(),
  avatarKey: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  disabledAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  tenantCount: z.number().int(),
});

export const adminTenantDetailSchema = tenantSchema.extend({
  members: z.array(tenantMemberSchema),
});

export const adminUserMembershipSchema = z.object({
  id: uuidSchema,
  tenantId: uuidSchema,
  tenantName: z.string(),
  tenantSlug: z.string(),
  role: z.enum(TENANT_ROLE_VALUES),
  status: z.string(),
  createdAt: z.string().datetime(),
});

export const adminUserDetailSchema = adminTenantUserSchema.extend({
  identities: z.array(
    z.object({
      provider: z.string(),
      providerSubject: z.string(),
      email: z.string().nullable(),
    }),
  ),
  memberships: z.array(adminUserMembershipSchema),
});

export type AdminQuery = z.infer<typeof adminQuerySchema>;
export type SetTenantStatusInput = z.infer<typeof setTenantStatusSchema>;
export type SetTenantUserStatusInput = z.infer<typeof setTenantUserStatusSchema>;
export type AdminTenantUser = z.infer<typeof adminTenantUserSchema>;
export type AdminTenantDetail = z.infer<typeof adminTenantDetailSchema>;
export type AdminUserMembership = z.infer<typeof adminUserMembershipSchema>;
export type AdminUserDetail = z.infer<typeof adminUserDetailSchema>;
