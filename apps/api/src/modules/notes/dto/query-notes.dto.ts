import { queryNotesSchema } from '@starter/contracts';
export { queryNotesSchema };
export type QueryNotesDto = import('zod').infer<typeof queryNotesSchema>;
