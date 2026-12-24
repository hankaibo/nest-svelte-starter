import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  LocalDisk,
  S3Disk,
  StorageModule as NestStorageModule,
  type StorageModuleOptions,
} from '@nestjs/storage';
import { resolve } from 'node:path';
import type { AppConfig } from '@core/config/app-config.type.js';

@Global()
@Module({
  imports: [
    NestStorageModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<{ app: AppConfig }, true>): StorageModuleOptions => {
        const storage = config.get('app.storage', { infer: true });

        if (storage.driver === 'oss') {
          return {
            default: 'oss',
            disks: {
              oss: new S3Disk({
                bucket: storage.oss.bucket!,
                region: storage.oss.region!,
                endpoint: storage.oss.endpoint ?? `https://oss-${storage.oss.region}.aliyuncs.com`,
                credentials: {
                  accessKeyId: storage.oss.accessKeyId!,
                  secretAccessKey: storage.oss.accessKeySecret!,
                },
                publicUrl: storage.oss.cdnBaseUrl ?? undefined,
              }),
            },
          };
        }

        return {
          default: 'local',
          disks: {
            local: new LocalDisk({
              root: resolve(process.cwd(), storage.localDir),
              publicUrl: storage.publicBaseUrl ?? undefined,
              // LocalDisk cannot presign natively: signedUrl() points at GET /api/v1/files/content.
              signedUrls: {
                baseUrl: storage.signedUrlBaseUrl,
                keys: storage.signingKeys,
              },
            }),
          },
        };
      },
    }),
  ],
  exports: [NestStorageModule],
})
export class StorageModule {}
