import { updateNoteSchema } from '@starter/contracts';
export { updateNoteSchema };
export type UpdateNoteDto = import('zod').infer<typeof updateNoteSchema>;
