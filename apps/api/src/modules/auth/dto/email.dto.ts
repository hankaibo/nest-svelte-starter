import { emailOnlySchema } from '@starter/contracts';
export { emailOnlySchema };
export type EmailDto = import('zod').infer<typeof emailOnlySchema>;
