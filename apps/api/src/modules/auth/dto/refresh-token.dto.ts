import { refreshTokenSchema } from '@starter/contracts';
export { refreshTokenSchema };
export type RefreshTokenDto = import('zod').infer<typeof refreshTokenSchema>;
