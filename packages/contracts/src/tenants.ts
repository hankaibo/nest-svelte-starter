import { z } from 'zod';
import { TENANT_ROLE_VALUES } from './tenant-auth.js';
import { uuidSchema } from './common.js';

export const TENANT_STATUS_VALUES = ['active', 'disabled'] as const;

export const tenantSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  slug: z.string(),
  status: z.enum(TENANT_STATUS_VALUES),
  plan: z.string(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});

export const tenantMemberSchema = z.object({
  id: uuidSchema,
  tenantId: uuidSchema,
  userId: uuidSchema,
  displayName: z.string().nullable(),
  role: z.enum(TENANT_ROLE_VALUES),
  status: z.string(),
  createdAt: z.string().datetime()
});

export type Tenant = z.infer<typeof tenantSchema>;
export type TenantStatus = z.infer<typeof tenantSchema>['status'];
export type TenantMember = z.infer<typeof tenantMemberSchema>;
