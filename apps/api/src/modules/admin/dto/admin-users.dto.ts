import { adminUsersQuerySchema, setUserStatusSchema, updateUserRolesSchema } from '@starter/contracts';
export { adminUsersQuerySchema, setUserStatusSchema, updateUserRolesSchema };
export type AdminUsersQueryDto = import('zod').infer<typeof adminUsersQuerySchema>;
export type UpdateUserRolesDto = import('zod').infer<typeof updateUserRolesSchema>;
export type SetUserStatusDto = import('zod').infer<typeof setUserStatusSchema>;
