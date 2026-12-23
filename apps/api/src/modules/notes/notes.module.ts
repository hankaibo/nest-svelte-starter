import { Module } from '@nestjs/common';
import { NoteEventsHandler } from './note-events.handler.js';
import { NotesController } from './notes.controller.js';
import { NotesService } from './notes.service.js';

@Module({
  controllers: [NotesController],
  providers: [NotesService, NoteEventsHandler],
})
export class NotesModule {}
