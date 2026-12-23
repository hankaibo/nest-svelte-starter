import { z } from 'zod';

export const emailSchema = z
  .string()
  .trim()
  .pipe(z.email('Invalid email').max(254));

export const passwordSchema = z.string().min(8).max(128);
export const displayNameSchema = z.string().trim().max(80).optional();
export const uuidSchema = z.string().uuid();
export const tokenSchema = z.string().trim().min(1);

export const paginatedSchema = <T extends z.ZodTypeAny>(item: T) =>
  z.object({
    data: z.array(item),
    total: z.number().int().nonnegative(),
    page: z.number().int().positive(),
    limit: z.number().int().positive(),
    hasNextPage: z.boolean()
  });

export type Paginated<T> = {
  data: T[];
  total: number;
  page: number;
  limit: number;
  hasNextPage: boolean;
};
