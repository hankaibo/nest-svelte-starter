import { signInSchema } from '@starter/contracts';
export { signInSchema };
export type SignInDto = import('zod').infer<typeof signInSchema>;
