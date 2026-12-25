import {
  Controller,
  Get,
  NotFoundException,
  Param,
  Put,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { AuthenticationGuard, Public } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Storage, receiveSignedUpload, serveFile, serveSignedUrl } from '@nestjs/storage';
import type { Request, Response } from 'express';
import { PUBLIC_FLAT_KEY_RE, TENANT_FILE_FILENAME_RE, UUID_RE } from './constants.js';
import { FilesService } from './files.service.js';

/**
 * Unauthenticated file reads:
 * - `GET /files/content`: app-served signed URLs for private LocalDisk files (signature checked by
 *   `serveSignedUrl`; OSS uses native presigned URLs and answers 404 here).
 * - `GET /files/tenants/:tenantId/public/:filename`: public tenant files, verified against the DB
 *   (active + public) so guessed private keys can never be served.
 * - `GET /files/:key`: legacy flat avatar keys uploaded by `POST /users/me/avatar`.
 */
@ApiTags('files')
@UseGuards(AuthenticationGuard, AuthorizationGuard)
@Controller('files')
export class FilesPublicController {
  constructor(
    private readonly storage: Storage,
    private readonly filesService: FilesService,
  ) {}

  @Public()
  @Can.Anyone()
  @Get('content')
  @ApiOperation({ summary: 'Serve a private file through an app-signed URL (LocalDisk)' })
  serveSigned(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return serveSignedUrl(this.storage.disk(), { req, res });
  }

  @Public()
  @Can.Anyone()
  @Put('content')
  @ApiOperation({ summary: 'Receive a direct upload through an app-signed PUT URL (LocalDisk)' })
  receiveSigned(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return receiveSignedUpload(this.storage.disk(), { req, res });
  }

  @Public()
  @Can.Anyone()
  @Get('tenants/:tenantId/:visibility/:filename')
  @ApiOperation({ summary: 'Serve an active public tenant file' })
  async servePublicFile(
    @Param('tenantId') tenantId: string,
    @Param('visibility') visibility: string,
    @Param('filename') filename: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (visibility !== 'public' || !UUID_RE.test(tenantId) || !TENANT_FILE_FILENAME_RE.test(filename)) {
      throw new NotFoundException();
    }
    const key = `tenants/${tenantId}/public/${filename}`;
    const file = await this.filesService.findActivePublicByKey(key);
    if (!file) throw new NotFoundException();
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return serveFile(this.storage.disk(), key, {
      req,
      res,
      disposition: 'inline',
      cacheControl: 'public, max-age=31536000, immutable',
    });
  }

  @Public()
  @Can.Anyone()
  @Get(':key')
  @ApiOperation({ summary: 'Serve a legacy flat key (user avatar) publicly' })
  async serveFlat(@Param('key') key: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (!PUBLIC_FLAT_KEY_RE.test(key) || !(await this.filesService.isActiveAvatarKey(key))) {
      throw new NotFoundException();
    }
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return serveFile(this.storage.disk(), key, {
      req,
      res,
      disposition: 'inline',
      cacheControl: 'public, max-age=31536000, immutable',
    });
  }
}