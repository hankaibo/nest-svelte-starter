import { z } from 'zod';
import { tokenSchema, uuidSchema } from './common.js';

export const TENANT_ROLE_VALUES = ['owner', 'admin', 'member'] as const;

export const appleSignInSchema = z.object({
  identityToken: z.string().trim().min(1),
  displayName: z.string().trim().max(80).optional()
});

export const refreshTokenSchema = z.object({
  refreshToken: tokenSchema
});

export const updateTenantProfileSchema = z.object({
  displayName: z.string().trim().max(80).nullable().optional()
});

export const tenantAuthUserSchema = z.object({
  id: uuidSchema,
  displayName: z.string().nullable(),
  tenantId: uuidSchema,
  role: z.enum(TENANT_ROLE_VALUES),
  avatarKey: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  createdAt: z.string().datetime()
});

export const tokenPairSchema = z.object({
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1)
});

export const appleSignInResponseSchema = tokenPairSchema.extend({
  user: tenantAuthUserSchema
});

export type AppleSignInInput = z.infer<typeof appleSignInSchema>;
export type RefreshTokenInput = z.infer<typeof refreshTokenSchema>;
export type UpdateTenantProfileInput = z.infer<typeof updateTenantProfileSchema>;
export type TenantRole = z.infer<typeof tenantAuthUserSchema>['role'];
export type TenantAuthUser = z.infer<typeof tenantAuthUserSchema>;
export type TokenPair = z.infer<typeof tokenPairSchema>;
export type AppleSignInResponse = z.infer<typeof appleSignInResponseSchema>;
