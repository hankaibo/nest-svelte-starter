import { z } from 'zod';

export const createNoteSchema = z.object({
  title: z.string().min(1, 'title must be longer than or equal to 1 characters').max(200),
  content: z.string().max(10_000).optional()
});

export const updateNoteSchema = z
  .object({
    title: z.string().min(1, 'title must be longer than or equal to 1 characters').max(200).optional(),
    content: z.string().max(10_000).optional()
  })
  .refine((value) => value.title !== undefined || value.content !== undefined, {
    message: 'At least one field must be provided'
  });

export const queryNotesSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(200).optional()
});

export const noteSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  title: z.string(),
  content: z.string(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});

export type CreateNoteInput = z.infer<typeof createNoteSchema>;
export type UpdateNoteInput = z.infer<typeof updateNoteSchema>;
export type QueryNotesInput = z.infer<typeof queryNotesSchema>;
export type Note = z.infer<typeof noteSchema>;
