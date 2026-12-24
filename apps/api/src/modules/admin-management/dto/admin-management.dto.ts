import {
  adminQuerySchema,
  setTenantStatusSchema,
  setTenantUserStatusSchema,
  type AdminQuery,
  type SetTenantStatusInput,
  type SetTenantUserStatusInput,
} from '@starter/contracts';
import { zBody } from '@shared/zod-validation.pipe.js';

export const adminQueryPipe = zBody(adminQuerySchema);
export const setTenantStatusPipe = zBody(setTenantStatusSchema);
export const setTenantUserStatusPipe = zBody(setTenantUserStatusSchema);
export type { AdminQuery, SetTenantStatusInput, SetTenantUserStatusInput };
