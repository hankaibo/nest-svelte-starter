import { adminSignInSchema, type AdminSignInInput } from '@starter/contracts';
import { zBody } from '@shared/zod-validation.pipe.js';

export const adminSignInPipe = zBody(adminSignInSchema);
export type { AdminSignInInput };
