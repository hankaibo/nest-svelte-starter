import { appleSignInSchema, refreshTokenSchema, updateTenantProfileSchema } from '@starter/contracts';
import { zBody } from '@shared/zod-validation.pipe.js';

export const appleSignInPipe = zBody(appleSignInSchema);
export const refreshTokenPipe = zBody(refreshTokenSchema);
export const updateTenantProfilePipe = zBody(updateTenantProfileSchema);
