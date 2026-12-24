import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Post,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AuthenticationGuard, Public } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { FileInterceptor } from '@nestjs/platform-express';
import { Storage, serveFile, uploadToDisk, type StoredUpload } from '@nestjs/storage';
import type { UploadedFile as UploadedFileDto } from '@starter/contracts';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { FILES_ALLOWED_CONTENT_TYPES, FILES_MAX_SIZE } from './constants.js';
import { FilesService } from './files.service.js';
import { TenantPolicy } from '@modules/tenants/tenant-policy.js';

@ApiTags('files')
@UseGuards(AuthenticationGuard, AuthorizationGuard)
@Controller('files')
export class FilesController {
  constructor(
    private readonly storage: Storage,
    private readonly filesService: FilesService,
  ) {}

  @Public()
  @Can.Anyone()
  @Get(':key')
  @ApiOperation({ summary: 'Read a stored file publicly by its key' })
  serve(@Param('key') key: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return serveFile(this.storage.disk(), key, {
      req,
      res,
      disposition: 'inline',
      cacheControl: 'public, max-age=31536000, immutable',
    });
  }

  @Post()
  @Can(TenantPolicy, 'signedIn')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Upload a file to the configured disk' })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: uploadToDisk({ contentTypes: FILES_ALLOWED_CONTENT_TYPES }),
      limits: { fileSize: FILES_MAX_SIZE },
    }),
  )
  upload(@UploadedFile() file: StoredUpload | undefined): UploadedFileDto {
    if (!file) {
      throw new BadRequestException('file is required');
    }
    return {
      key: file.key,
      url: this.filesService.publicUrl(file.key),
      contentType: file.contentType,
      size: file.size,
    };
  }
}
