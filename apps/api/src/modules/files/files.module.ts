import { Module } from '@nestjs/common';
import { AccountPolicy } from '@modules/auth/policies/account.policy.js';
import { FilesController } from './files.controller.js';
import { FilesService } from './files.service.js';

@Module({
  controllers: [FilesController],
  providers: [FilesService, AccountPolicy],
  exports: [FilesService],
})
export class FilesModule {}
