import { z } from 'zod';
import { displayNameSchema, emailSchema, passwordSchema, uuidSchema } from './common.js';

/**
 * Password policy for platform-admin credentials created or reset via the API/seed.
 * Sign-in keeps the wider `passwordSchema` so existing credentials can still authenticate.
 */
export const adminPasswordSchema = z
  .string()
  .min(12, 'Password must be 12-128 characters long')
  .max(128, 'Password must be 12-128 characters long')
  .refine(
    (value) => /[a-z]/.test(value) && /[A-Z]/.test(value) && /[0-9]/.test(value) && /[^A-Za-z0-9]/.test(value),
    'Password must include lowercase, uppercase, digit and symbol characters'
  )
  .refine((value) => !/^(password|change-me|changeme)/i.test(value), 'Password must not be a default password');

export const adminSignInSchema = z.object({
  email: emailSchema,
  password: passwordSchema
});

export const adminCreateSchema = z.object({
  email: emailSchema,
  password: adminPasswordSchema,
  displayName: displayNameSchema
});

export const adminStatusSchema = z.object({
  disabled: z.boolean()
});

export const adminResetPasswordSchema = z.object({
  password: adminPasswordSchema
});

export const adminChangePasswordSchema = z.object({
  currentPassword: passwordSchema,
  newPassword: adminPasswordSchema
});

export const platformAdminRoleSchema = z.enum(['superadmin', 'admin']);

export const adminUserSchema = z.object({
  id: uuidSchema,
  email: emailSchema,
  displayName: z.string().nullable(),
  role: platformAdminRoleSchema,
  disabledAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime()
});

export const adminTokenSchema = z.object({
  accessToken: z.string().min(1),
  user: adminUserSchema
});

export type AdminSignInInput = z.infer<typeof adminSignInSchema>;
export type AdminCreateInput = z.infer<typeof adminCreateSchema>;
export type AdminStatusInput = z.infer<typeof adminStatusSchema>;
export type AdminResetPasswordInput = z.infer<typeof adminResetPasswordSchema>;
export type AdminChangePasswordInput = z.infer<typeof adminChangePasswordSchema>;
export type PlatformAdminRole = z.infer<typeof platformAdminRoleSchema>;
export type AdminUser = z.infer<typeof adminUserSchema>;
export type AdminToken = z.infer<typeof adminTokenSchema>;
