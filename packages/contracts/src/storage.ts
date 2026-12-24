import { z } from 'zod';

export const uploadedFileSchema = z.object({
  key: z.string().min(1),
  url: z.string().min(1),
  contentType: z.string().min(1),
  size: z.number().int().nonnegative()
});

export type UploadedFile = z.infer<typeof uploadedFileSchema>;
