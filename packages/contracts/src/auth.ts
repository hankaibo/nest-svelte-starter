import { z } from 'zod';
import { displayNameSchema, emailSchema, passwordSchema, tokenSchema, uuidSchema } from './common.js';

export const signUpSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  displayName: displayNameSchema
});

export const signInSchema = z.object({
  email: emailSchema,
  password: passwordSchema
});

export const emailOnlySchema = z.object({
  email: emailSchema
});

export const tokenOnlySchema = z.object({
  token: tokenSchema
});

export const refreshTokenSchema = z.object({
  refreshToken: tokenSchema
});

export const resetPasswordSchema = z.object({
  token: tokenSchema,
  password: passwordSchema
});

export const updateProfileSchema = z.object({
  displayName: z.string().trim().max(80).nullable().optional()
});

export const authUserSchema = z.object({
  id: uuidSchema,
  email: emailSchema,
  displayName: z.string().nullable(),
  emailVerified: z.boolean(),
  roles: z.array(z.string()),
  createdAt: z.string().datetime(),
  avatarKey: z.string().nullable(),
  avatarUrl: z.string().nullable()
});

export const sessionSchema = z.object({
  id: z.string(),
  createdAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  lastActiveAt: z.string().datetime(),
  metadata: z.record(z.string(), z.unknown()).nullable()
});

export const issuedTokensSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  expiresIn: z.number().int().positive(),
  tokenType: z.literal('Bearer')
});

export type SignUpInput = z.infer<typeof signUpSchema>;
export type SignInInput = z.infer<typeof signInSchema>;
export type EmailOnlyInput = z.infer<typeof emailOnlySchema>;
export type TokenOnlyInput = z.infer<typeof tokenOnlySchema>;
export type RefreshTokenInput = z.infer<typeof refreshTokenSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type AuthUser = z.infer<typeof authUserSchema>;
export type SessionInfo = z.infer<typeof sessionSchema>;
export type IssuedTokens = z.infer<typeof issuedTokensSchema>;
