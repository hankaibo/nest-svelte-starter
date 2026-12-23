import { createNoteSchema } from '@starter/contracts';
export { createNoteSchema };
export type CreateNoteDto = import('zod').infer<typeof createNoteSchema>;
