import { Module } from '@nestjs/common';
import { SyncController } from './sync.controller.js';
import { SyncRecorder } from './sync.recorder.js';
import { SyncRegistry } from './sync.registry.js';
import { SyncRepository } from './sync.repository.js';
import { SyncService } from './sync.service.js';

@Module({
  controllers: [SyncController],
  providers: [SyncRegistry, SyncRepository, SyncRecorder, SyncService],
  exports: [SyncRegistry, SyncRecorder],
})
export class SyncModule {}
