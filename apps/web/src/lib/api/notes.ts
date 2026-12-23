import { api } from './client.js';
import type { CreateNoteInput, Note, Paginated, UpdateNoteInput } from './types.js';

export interface ListNotesParams {
	page?: number;
	limit?: number;
	search?: string;
}

export const notesApi = {
	list(params: ListNotesParams = {}) {
		const query = new URLSearchParams();
		query.set('page', String(params.page ?? 1));
		query.set('limit', String(params.limit ?? 20));
		if (params.search?.trim()) {
			query.set('search', params.search.trim());
		}
		return api<Paginated<Note>>(`/notes?${query.toString()}`);
	},
	create(input: CreateNoteInput) {
		return api<Note>('/notes', { method: 'POST', body: input });
	},
	update(id: string, input: UpdateNoteInput) {
		return api<Note>(`/notes/${id}`, { method: 'PATCH', body: input });
	},
	remove(id: string) {
		return api<void>(`/notes/${id}`, { method: 'DELETE' });
	}
};
