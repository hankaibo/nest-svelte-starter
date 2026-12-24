import {
  BadRequestException,
  Controller,
  Delete,
  HttpCode,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { FileInterceptor } from '@nestjs/platform-express';
import { uploadToDisk, type StoredUpload } from '@nestjs/storage';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AccountPolicy } from '@modules/auth/policies/account.policy.js';
import { AVATAR_ALLOWED_CONTENT_TYPES, AVATAR_MAX_SIZE } from '@modules/files/constants.js';
import { FilesService } from '@modules/files/files.service.js';
import type { AuthUser } from './user.types.js';
import { UsersRepository } from './users.repository.js';

@ApiTags('users')
@ApiCookieAuth()
@Can(AccountPolicy, 'signedIn')
@Controller('users')
export class UsersController {
  constructor(
    private readonly users: UsersRepository,
    private readonly filesService: FilesService,
  ) {}

  @Post('me/avatar')
  @HttpCode(200)
  @ApiOperation({ summary: 'Upload or replace the current user avatar' })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: uploadToDisk({ contentTypes: AVATAR_ALLOWED_CONTENT_TYPES }),
      limits: { fileSize: AVATAR_MAX_SIZE },
    }),
  )
  async uploadAvatar(
    @CurrentUser('id') userId: string,
    @UploadedFile() file: StoredUpload | undefined,
  ): Promise<AuthUser> {
    if (!file) {
      throw new BadRequestException('file is required');
    }
    const current = await this.users.findById(userId);
    let updated: AuthUser | null;
    try {
      updated = await this.users.updateAvatarKey(userId, file.key);
    } catch (error) {
      await this.filesService.removeKey(file.key);
      throw error;
    }
    if (!updated) {
      await this.filesService.removeKey(file.key);
      throw new BadRequestException('Account no longer exists');
    }
    if (current?.avatarKey && current.avatarKey !== file.key) {
      await this.filesService.removeKey(current.avatarKey);
    }
    return updated;
  }

  @Delete('me/avatar')
  @ApiOperation({ summary: 'Remove the current user avatar' })
  async removeAvatar(@CurrentUser('id') userId: string): Promise<AuthUser> {
    const current = await this.users.findById(userId);
    const updated = await this.users.updateAvatarKey(userId, null);
    if (!updated) {
      throw new BadRequestException('Account no longer exists');
    }
    if (current?.avatarKey) {
      await this.filesService.removeKey(current.avatarKey);
    }
    return updated;
  }
}
