import { z } from "zod";
import { TENANT_ROLE_VALUES } from "./tenant-auth.js";
import { uuidSchema } from "./common.js";

export const TENANT_STATUS_VALUES = ["active", "disabled"] as const;

/** `personal`: single-user tenant auto-provisioned per user; `team`: shared tenant. */
export const TENANT_KIND_VALUES = ["personal", "team"] as const;
export type TenantKind = (typeof TENANT_KIND_VALUES)[number];

/** Origin of the current `tenants.plan`: default free, admin manual override, or Apple IAP. */
export const PLAN_SOURCE_VALUES = ["default", "manual", "apple_iap"] as const;
export type PlanSource = (typeof PLAN_SOURCE_VALUES)[number];

export const tenantSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  slug: z.string(),
  kind: z.enum(TENANT_KIND_VALUES),
  status: z.enum(TENANT_STATUS_VALUES),
  plan: z.string(),
  planSource: z.enum(PLAN_SOURCE_VALUES),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const tenantMemberSchema = z.object({
  id: uuidSchema,
  tenantId: uuidSchema,
  userId: uuidSchema,
  displayName: z.string().nullable(),
  role: z.enum(TENANT_ROLE_VALUES),
  status: z.string(),
  createdAt: z.string().datetime(),
});

export const createTenantSchema = z.object({
  name: z.string().trim().min(1).max(100),
});

export const updateTenantSchema = z.object({
  name: z.string().trim().min(1).max(100),
});

/** A tenant the caller belongs to (GET /tenants, POST /tenants). */
export const myTenantSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  slug: z.string(),
  kind: z.enum(TENANT_KIND_VALUES),
  role: z.enum(TENANT_ROLE_VALUES),
  joinedAt: z.string().datetime(),
});

export const changeMemberRoleSchema = z.object({
  role: z.enum(TENANT_ROLE_VALUES),
});

export const AUDIT_ACTOR_TYPES = ["user", "platform_admin", "system"] as const;

export type AuditActorType = (typeof AUDIT_ACTOR_TYPES)[number];

export const auditEventSchema = z.object({
  id: uuidSchema,
  tenantId: uuidSchema,
  actorId: uuidSchema.nullable(),
  actorType: z.enum(AUDIT_ACTOR_TYPES),
  action: z.string(),
  data: z.record(z.string(), z.unknown()),
  createdAt: z.string().datetime(),
});

export const auditEventQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export type Tenant = z.infer<typeof tenantSchema>;
export type TenantStatus = z.infer<typeof tenantSchema>["status"];
export type TenantMember = z.infer<typeof tenantMemberSchema>;
export type CreateTenantInput = z.infer<typeof createTenantSchema>;
export type UpdateTenantInput = z.infer<typeof updateTenantSchema>;
export type MyTenant = z.infer<typeof myTenantSchema>;
export type ChangeMemberRoleInput = z.infer<typeof changeMemberRoleSchema>;
export type AuditEvent = z.infer<typeof auditEventSchema>;
export type AuditEventQuery = z.infer<typeof auditEventQuerySchema>;
