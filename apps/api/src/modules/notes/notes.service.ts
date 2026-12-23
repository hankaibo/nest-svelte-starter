import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Outbox } from '@nestjs/outbox';
import { and, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DrizzleDb } from '@core/database/database.js';
import { notes, type NoteRow } from '@core/database/schema/notes.js';

export const NOTE_CREATED_TOPIC = 'note.created';

export interface NoteCreatedPayload {
  noteId: string;
  userId: string;
  title: string;
}

export interface CreateNoteInput {
  title: string;
  content?: string;
}

export interface UpdateNoteInput {
  title?: string;
  content?: string;
}

export interface QueryNotesInput {
  page: number;
  limit: number;
  search?: string;
}

type DbOrTx = DrizzleDb | Parameters<Parameters<DrizzleDb['transaction']>[0]>[0];

@Injectable()
export class NotesService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDb,
    private readonly outbox: Outbox<DbOrTx>,
  ) {}

  /**
   * Writes the note and its outbox message in one database transaction:
   * either both commit or neither does.
   */
  async create(userId: string, dto: CreateNoteInput): Promise<NoteRow> {
    return this.db.transaction(async (tx) => {
      const [note] = await tx
        .insert(notes)
        .values({
          userId,
          title: dto.title,
          content: dto.content ?? '',
        })
        .returning();
      await this.outbox.add(tx, {
        topic: NOTE_CREATED_TOPIC,
        key: note.id,
        payload: { noteId: note.id, userId: note.userId, title: note.title } satisfies NoteCreatedPayload,
      });
      return note;
    });
  }

  async findAll(userId: string, query: QueryNotesInput): Promise<[NoteRow[], number]> {
    const conditions = [eq(notes.userId, userId)];
    if (query.search?.trim()) {
      const term = `%${query.search.trim()}%`;
      conditions.push(or(ilike(notes.title, term), ilike(notes.content, term))!);
    }
    const where = and(...conditions);

    const [rows, [{ count }]] = await Promise.all([
      this.db
        .select()
        .from(notes)
        .where(where)
        .orderBy(desc(notes.updatedAt))
        .limit(query.limit)
        .offset((query.page - 1) * query.limit),
      this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(notes)
        .where(where),
    ]);

    return [rows, count];
  }

  async findOne(userId: string, id: string): Promise<NoteRow> {
    const [note] = await this.db
      .select()
      .from(notes)
      .where(and(eq(notes.id, id), eq(notes.userId, userId)))
      .limit(1);
    if (!note) {
      throw new NotFoundException('Note not found');
    }
    return note;
  }

  async update(userId: string, id: string, patch: UpdateNoteInput): Promise<NoteRow> {
    const values: Partial<typeof notes.$inferInsert> = { updatedAt: new Date() };
    if (patch.title !== undefined) values.title = patch.title;
    if (patch.content !== undefined) values.content = patch.content;

    const [note] = await this.db
      .update(notes)
      .set(values)
      .where(and(eq(notes.id, id), eq(notes.userId, userId)))
      .returning();
    if (!note) {
      throw new NotFoundException('Note not found');
    }
    return note;
  }

  async remove(userId: string, id: string): Promise<void> {
    const rows = await this.db
      .delete(notes)
      .where(and(eq(notes.id, id), eq(notes.userId, userId)))
      .returning({ id: notes.id });
    if (rows.length === 0) {
      throw new NotFoundException('Note not found');
    }
  }
}
