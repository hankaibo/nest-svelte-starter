import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { paginate } from '@shared/pagination.js';
import { zBody } from '@shared/zod-validation.pipe.js';
import { AccountPolicy } from '@modules/auth/policies/account.policy.js';
import { createNoteSchema, type CreateNoteDto } from './dto/create-note.dto.js';
import { queryNotesSchema, type QueryNotesDto } from './dto/query-notes.dto.js';
import { updateNoteSchema, type UpdateNoteDto } from './dto/update-note.dto.js';
import { NotesService } from './notes.service.js';

@Can(AccountPolicy, 'signedIn')
@ApiTags('notes')
@ApiCookieAuth()
@Controller('notes')
export class NotesController {
  constructor(private readonly notesService: NotesService) {}

  @Post()
  @ApiOperation({ summary: 'Create a note (emits note.created through the transactional outbox)' })
  create(@CurrentUser('id') userId: string, @Body(zBody(createNoteSchema)) dto: CreateNoteDto) {
    return this.notesService.create(userId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List your notes (paginated, optional search)' })
  async findAll(@CurrentUser('id') userId: string, @Query(zBody(queryNotesSchema)) query: QueryNotesDto) {
    const [rows, total] = await this.notesService.findAll(userId, query);
    return paginate(rows, total, query.page, query.limit);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one of your notes' })
  findOne(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.notesService.findOne(userId, id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update one of your notes' })
  update(
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zBody(updateNoteSchema)) dto: UpdateNoteDto,
  ) {
    return this.notesService.update(userId, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete one of your notes' })
  remove(@CurrentUser('id') userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.notesService.remove(userId, id);
  }
}
