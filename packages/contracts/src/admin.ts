import { z } from 'zod';

export const USER_ROLE_VALUES = ['user', 'admin'] as const;

export const adminUsersQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional()
});

export const updateUserRolesSchema = z.object({
  roles: z
    .array(z.enum(USER_ROLE_VALUES))
    .min(1)
    .max(USER_ROLE_VALUES.length)
    .refine((roles) => new Set(roles).size === roles.length, { message: 'roles must be unique' })
});

export const setUserStatusSchema = z.object({
  disabled: z.boolean()
});

export type AdminUsersQuery = z.infer<typeof adminUsersQuerySchema>;
export type UpdateUserRolesInput = z.infer<typeof updateUserRolesSchema>;
export type SetUserStatusInput = z.infer<typeof setUserStatusSchema>;
