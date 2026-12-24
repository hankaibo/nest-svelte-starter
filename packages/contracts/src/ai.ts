import { z } from 'zod';
import { uuidSchema } from './common.js';

export const AI_PROVIDER_KINDS = ['openai-compatible'] as const;
export type AiProviderKind = (typeof AI_PROVIDER_KINDS)[number];

/** Feature code doubles as the model name registered in `@nestjs/ai`. */
export const AI_FEATURE_CODE_PATTERN = /^[a-z0-9][a-z0-9_-]{0,59}$/;

/** The registry name used when a call does not name a model. */
export const AI_DEFAULT_FEATURE_CODE = 'default';

const isHttpUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password;
  } catch {
    return false;
  }
};

export const aiFeatureCodeSchema = z
  .string()
  .trim()
  .regex(AI_FEATURE_CODE_PATTERN, 'code must be lowercase letters, digits, "-" or "_" (max 60 chars)');

const baseUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .refine(isHttpUrl, 'baseUrl must be an http(s) URL without credentials');

export const createAiProviderSchema = z.object({
  name: z.string().trim().min(1).max(60),
  kind: z.enum(AI_PROVIDER_KINDS).default('openai-compatible'),
  baseUrl: baseUrlSchema,
  apiKey: z.string().trim().min(8).max(512),
  enabled: z.boolean().default(true),
});

export const updateAiProviderSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    baseUrl: baseUrlSchema.optional(),
    apiKey: z.string().trim().min(8).max(512).optional(),
    enabled: z.boolean().optional(),
  })
  .refine((value) => Object.values(value).some((field) => field !== undefined), {
    message: 'At least one field is required',
  });

export const testAiProviderSchema = z.object({
  model: z.string().trim().min(1).max(80).optional(),
});

/** Provider metadata returned to admins: the API key is write-only, only its last 4 characters come back. */
export const aiProviderSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  kind: z.enum(AI_PROVIDER_KINDS),
  baseUrl: z.string(),
  apiKeyLast4: z.string().nullable(),
  enabled: z.boolean(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const aiFeatureSchema = z.object({
  code: z.string(),
  providerId: uuidSchema,
  model: z.string(),
  maxOutputTokens: z.number().int().positive().nullable(),
  timeoutMs: z.number().int().positive(),
  enabled: z.boolean(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const upsertAiFeatureSchema = z.object({
  providerId: uuidSchema,
  model: z.string().trim().min(1).max(80),
  maxOutputTokens: z.number().int().min(1).max(128_000).nullable().optional(),
  timeoutMs: z.number().int().min(1_000).max(120_000).default(30_000),
  enabled: z.boolean().default(true),
});

export const aiProviderTestSchema = z.object({
  ok: z.literal(true),
  provider: z.string(),
  model: z.string(),
  latencyMs: z.number().int().nonnegative(),
  usage: z.object({
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    totalTokens: z.number().int().nonnegative(),
  }),
});

export type CreateAiProviderInput = z.infer<typeof createAiProviderSchema>;
export type UpdateAiProviderInput = z.infer<typeof updateAiProviderSchema>;
export type TestAiProviderInput = z.infer<typeof testAiProviderSchema>;
export type AiProvider = z.infer<typeof aiProviderSchema>;
export type AiFeature = z.infer<typeof aiFeatureSchema>;
export type UpsertAiFeatureInput = z.infer<typeof upsertAiFeatureSchema>;
export type AiProviderTestResult = z.infer<typeof aiProviderTestSchema>;