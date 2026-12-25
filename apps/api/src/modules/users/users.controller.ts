import {
  BadRequestException,
  Controller,
  Delete,
  HttpCode,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { AuthenticationGuard, CurrentUser } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { FileInterceptor } from '@nestjs/platform-express';
import { uploadToDisk, type StoredUpload } from '@nestjs/storage';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { SessionUser } from '@modules/tenant-auth/tenant-auth.types.js';
import { TenantPolicy } from '@modules/tenants/tenant-policy.js';
import { AVATAR_ALLOWED_CONTENT_TYPES, AVATAR_MAX_SIZE } from '@modules/files/constants.js';
import { FilesService } from '@modules/files/files.service.js';
import { UsersRepository } from './users.repository.js';

@ApiTags('users')
@ApiBearerAuth()
@UseGuards(AuthenticationGuard, AuthorizationGuard)
@Can(TenantPolicy, 'signedIn')
@Controller('users')
export class UsersController {
  constructor(
    private readonly users: UsersRepository,
    private readonly filesService: FilesService,
  ) {}

  @Post('me/avatar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Upload or replace the current user avatar' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: uploadToDisk({ contentTypes: AVATAR_ALLOWED_CONTENT_TYPES }),
      limits: { fileSize: AVATAR_MAX_SIZE },
    }),
  )
  async uploadAvatar(
    @CurrentUser() user: SessionUser,
    @UploadedFile() file: StoredUpload | undefined,
  ): Promise<SessionUser> {
    if (!file) {
      throw new BadRequestException('file is required');
    }
    let updated: SessionUser | null;
    try {
      updated = await this.users.updateAvatarKey(user.id, file.key);
    } catch (error) {
      await this.filesService.removeKey(file.key);
      throw error;
    }
    if (!updated) {
      await this.filesService.removeKey(file.key);
      throw new BadRequestException('Account no longer exists');
    }
    if (user.avatarKey && user.avatarKey !== file.key) {
      await this.filesService.removeKey(user.avatarKey);
    }
    return updated;
  }

  @Delete('me/avatar')
  @ApiOperation({ summary: 'Remove the current user avatar' })
  async removeAvatar(@CurrentUser() user: SessionUser): Promise<SessionUser> {
    const updated = await this.users.updateAvatarKey(user.id, null);
    if (!updated) {
      throw new BadRequestException('Account no longer exists');
    }
    if (user.avatarKey) {
      await this.filesService.removeKey(user.avatarKey);
    }
    return updated;
  }
}
