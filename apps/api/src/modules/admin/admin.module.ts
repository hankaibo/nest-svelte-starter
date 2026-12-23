import { Module } from '@nestjs/common';
import { AuthModule } from '@modules/auth/auth.module.js';
import { UsersModule } from '@modules/users/users.module.js';
import { AdminController } from './admin.controller.js';
import { AdminService } from './admin.service.js';
import { AdminPolicy } from './policies/admin.policy.js';

@Module({
  imports: [UsersModule, AuthModule],
  controllers: [AdminController],
  providers: [AdminService, AdminPolicy],
})
export class AdminModule {}
