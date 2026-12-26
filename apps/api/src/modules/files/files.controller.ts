import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AuthenticationGuard } from '@nestjs/authentication';
import { z } from 'zod';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  createFileSchema,
  createFileUploadIntentSchema,
  fileQuerySchema,
  type CreateFileInput,
  type CreateFileUploadIntentInput,
  type FileList,
  type FileQuery,
  type FileRecord,
  type FileUploadIntent,
  type FileUrl,
} from '@starter/contracts';
import { CurrentMembership, type Membership } from '@modules/tenants/membership.js';
import { TenantGuard } from '@modules/tenants/tenant.guard.js';
import { TenantPolicy } from '@modules/tenants/tenant-policy.js';
import { FILES_MAX_UPLOAD_BYTES } from './constants.js';
import { FilesService, type MemoryUpload } from './files.service.js';

/**
 * Swagger 12 prefers a reflected `@Body({ schema })` Standard Schema over an explicit
 * `@ApiBody`. Multipart `file` arrives on `req.file` (handled by `FileInterceptor`), so
 * it is optional at body-parse time and marked binary/required only for OpenAPI.
 */
const uploadFileBodySchema = createFileSchema
  .extend({
    file: z.unknown().optional().meta({ type: 'string', format: 'binary' }),
  })
  .meta({ required: ['file', 'purpose'] });

@ApiTags('files')
@ApiBearerAuth()
@UseGuards(AuthenticationGuard, TenantGuard, AuthorizationGuard)
@Can(TenantPolicy, 'signedIn')
@Controller('tenants/:tenantId/files')
export class FilesController {
  constructor(private readonly filesService: FilesService) {}

  @Post()
  @ApiOperation({
    summary: 'Upload a tenant file (multipart: file, purpose, visibility) within the storage quota',
  })
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: FILES_MAX_UPLOAD_BYTES, files: 1 },
    }),
  )
  upload(
    @CurrentMembership() membership: Membership,
    @Body({ schema: uploadFileBodySchema }) body: CreateFileInput,
    @UploadedFile() file: MemoryUpload | undefined,
  ): Promise<FileRecord> {
    return this.filesService.upload(membership, body, file);
  }

  @Post('upload-intents')
  @ApiOperation({
    summary: 'Reserve storage quota and get a time-limited signed PUT URL for direct upload',
  })
  createUploadIntent(
    @CurrentMembership() membership: Membership,
    @Body({ schema: createFileUploadIntentSchema }) body: CreateFileUploadIntentInput,
  ): Promise<FileUploadIntent> {
    return this.filesService.createUploadIntent(membership, body);
  }

  @Post('upload-intents/:intentId/complete')
  @ApiOperation({
    summary: 'Verify the directly uploaded object and book it as a tenant file (idempotent)',
  })
  completeUploadIntent(
    @CurrentMembership() membership: Membership,
    @Param('intentId', ParseUUIDPipe) intentId: string,
  ): Promise<FileRecord> {
    return this.filesService.completeUploadIntent(membership, intentId);
  }

  @Get()
  @ApiOperation({ summary: 'List active files of the tenant (optional purpose, keyset cursor)' })
  list(
    @CurrentMembership() membership: Membership,
    @Query({ schema: fileQuerySchema }) query: FileQuery,
  ): Promise<FileList> {
    return this.filesService.list(membership, query);
  }

  @Get(':id/url')
  @ApiOperation({ summary: 'Get a download URL: public CDN URL or a 10-minute signed URL for private files' })
  url(@CurrentMembership() membership: Membership, @Param('id', ParseUUIDPipe) id: string): Promise<FileUrl> {
    return this.filesService.getUrl(membership, id);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Soft-delete a file (uploader or admin+) and release its storage quota' })
  remove(@CurrentMembership() membership: Membership, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.filesService.remove(membership, id);
  }
}
