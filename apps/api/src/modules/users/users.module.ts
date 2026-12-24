import { Module } from '@nestjs/common';
import { FilesModule } from '@modules/files/files.module.js';
import { TenantsModule } from '@modules/tenants/tenants.module.js';
import { UsersController } from './users.controller.js';
import { UsersRepository } from './users.repository.js';

@Module({
  imports: [FilesModule, TenantsModule],
  controllers: [UsersController],
  providers: [UsersRepository],
  exports: [UsersRepository],
})
export class UsersModule {}
