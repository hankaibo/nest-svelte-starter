import { tokenOnlySchema, resetPasswordSchema } from '@starter/contracts';
export { tokenOnlySchema, resetPasswordSchema };
export type TokenDto = import('zod').infer<typeof tokenOnlySchema>;
export type ResetPasswordDto = import('zod').infer<typeof resetPasswordSchema>;
