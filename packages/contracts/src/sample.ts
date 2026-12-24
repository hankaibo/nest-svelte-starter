import { z } from 'zod';
import { uuidSchema } from './common.js';

export const createSampleItemSchema = z.object({
  title: z.string().trim().min(1).max(200),
  content: z.string().max(10_000).nullable().optional()
});

export const updateSampleItemSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    content: z.string().max(10_000).nullable().optional()
  })
  .refine((value) => value.title !== undefined || value.content !== undefined, {
    message: 'At least one field must be provided'
  });

export const querySampleItemsSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(200).optional()
});

export const sampleItemSchema = z.object({
  id: uuidSchema,
  tenantId: uuidSchema,
  createdBy: uuidSchema.nullable(),
  title: z.string(),
  content: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});

export type CreateSampleItemInput = z.infer<typeof createSampleItemSchema>;
export type UpdateSampleItemInput = z.infer<typeof updateSampleItemSchema>;
export type QuerySampleItemsInput = z.infer<typeof querySampleItemsSchema>;
export type SampleItem = z.infer<typeof sampleItemSchema>;
