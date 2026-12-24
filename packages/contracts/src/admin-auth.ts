import { z } from 'zod';
import { emailSchema, passwordSchema, uuidSchema } from './common.js';

export const adminSignInSchema = z.object({
  email: emailSchema,
  password: passwordSchema
});

export const adminUserSchema = z.object({
  id: uuidSchema,
  email: emailSchema,
  displayName: z.string().nullable(),
  disabledAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime()
});

export const adminTokenSchema = z.object({
  accessToken: z.string().min(1),
  user: adminUserSchema
});

export type AdminSignInInput = z.infer<typeof adminSignInSchema>;
export type AdminUser = z.infer<typeof adminUserSchema>;
export type AdminToken = z.infer<typeof adminTokenSchema>;
