import { Module } from '@nestjs/common';
import { AccountPolicy } from '@modules/auth/policies/account.policy.js';
import { FilesModule } from '@modules/files/files.module.js';
import { UsersController } from './users.controller.js';
import { UsersRepository } from './users.repository.js';

@Module({
  imports: [FilesModule],
  controllers: [UsersController],
  providers: [UsersRepository, AccountPolicy],
  exports: [UsersRepository],
})
export class UsersModule {}
