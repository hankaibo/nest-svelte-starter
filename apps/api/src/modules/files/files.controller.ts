import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Post,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { FileInterceptor } from '@nestjs/platform-express';
import { serveFile, uploadToDisk, type StoredUpload } from '@nestjs/storage';
import type { UploadedFile as UploadedFileDto } from '@starter/contracts';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Storage } from '@nestjs/storage';
import { AccountPolicy } from '@modules/auth/policies/account.policy.js';
import { FILES_ALLOWED_CONTENT_TYPES, FILES_MAX_SIZE } from './constants.js';
import { FilesService } from './files.service.js';

@ApiTags('files')
@Controller('files')
export class FilesController {
  constructor(
    private readonly storage: Storage,
    private readonly filesService: FilesService,
  ) {}

  @Public()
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

  @Can(AccountPolicy, 'signedIn')
  @Post()
  @ApiCookieAuth()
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
