import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { SYNC_RESOURCE_PATTERN } from '@starter/contracts';
import type { SyncResourceHandler } from './sync.types.js';

@Injectable()
export class SyncRegistry {
  private readonly handlers = new Map<string, SyncResourceHandler>();

  register(handler: SyncResourceHandler): void {
    if (!SYNC_RESOURCE_PATTERN.test(handler.resource)) {
      throw new Error(`Invalid sync resource name: ${handler.resource}`);
    }
    if (this.handlers.has(handler.resource)) {
      throw new Error(`Duplicate sync resource handler: ${handler.resource}`);
    }
    this.handlers.set(handler.resource, handler);
  }

  has(resource: string): boolean {
    return this.handlers.has(resource);
  }

  /** Unknown resources are client errors (422), not runtime failures. */
  require(resource: string): SyncResourceHandler {
    const handler = this.handlers.get(resource);
    if (!handler) {
      throw new UnprocessableEntityException({
        statusCode: 422,
        message: 'Validation failed',
        errors: { resource: `Unknown sync resource: ${resource}` },
      });
    }
    return handler;
  }
}
