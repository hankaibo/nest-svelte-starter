import { signUpSchema } from '@starter/contracts';
export { signUpSchema };
export type SignUpDto = import('zod').infer<typeof signUpSchema>;
