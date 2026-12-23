import { updateProfileSchema } from '@starter/contracts';
export { updateProfileSchema };
export type UpdateProfileDto = import('zod').infer<typeof updateProfileSchema>;
