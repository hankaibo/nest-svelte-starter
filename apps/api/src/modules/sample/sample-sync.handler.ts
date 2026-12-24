import {
  ConflictException,
  Injectable,
  UnprocessableEntityException,
  type OnModuleInit,
} from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { createSampleItemSchema } from '@starter/contracts';
import type { DbExecutor } from '@core/database/database.js';
import { sampleItems, type SampleItemRow } from '@core/database/schema/index.js';
import { SyncRegistry } from '@modules/sync/sync.registry.js';
import type { SyncApplyContext, SyncResourceHandler } from '@modules/sync/sync.types.js';
import { toSampleItem } from './sample.service.js';

const syncSamplePayloadSchema = createSampleItemSchema.extend({
  /** Optional client capture time preserved when a record is first created offline. */
  createdAt: z.string().datetime().optional(),
});

const invalidPayload = (error: z.ZodError): UnprocessableEntityException => {
  const errors: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? issue.path.join('.') : 'payload';
    if (!errors[key]) errors[key] = issue.message;
  }
  return new UnprocessableEntityException({
    statusCode: 422,
    message: 'Validation failed',
    errors,
  });
};

const toPayload = (row: SampleItemRow) => toSampleItem(row);

/** Demonstrates how an app module exposes a business table as a sync resource. */
@Injectable()
export class SampleSyncHandler implements OnModuleInit {
  constructor(private readonly registry: SyncRegistry) {}

  onModuleInit(): void {
    const handler: SyncResourceHandler = {
      resource: 'sample_item',
      apply: (conn, context) => this.apply(conn, context),
      read: (conn, tenantId, recordId) => this.read(conn, tenantId, recordId),
    };
    this.registry.register(handler);
  }

  private async apply(conn: DbExecutor, context: SyncApplyContext) {
    const existing = await this.findExisting(conn, context.recordId);
    if (existing && existing.tenantId !== context.tenantId) {
      // Client-generated UUIDs should never collide across tenants; refuse rather than overwrite.
      throw new ConflictException('Record belongs to another tenant');
    }

    if (context.operation === 'delete') {
      await conn
        .delete(sampleItems)
        .where(and(eq(sampleItems.id, context.recordId), eq(sampleItems.tenantId, context.tenantId)));
      return { payload: null };
    }

    const parsed = syncSamplePayloadSchema.safeParse(context.payload);
    if (!parsed.success) throw invalidPayload(parsed.error);
    const now = new Date();
    if (existing) {
      const [row] = await conn
        .update(sampleItems)
        .set({ title: parsed.data.title, content: parsed.data.content ?? null, updatedAt: now })
        .where(and(eq(sampleItems.id, context.recordId), eq(sampleItems.tenantId, context.tenantId)))
        .returning();
      if (!row) throw new Error('Failed to update sample item');
      return { payload: toPayload(row) };
    }

    const [row] = await conn
      .insert(sampleItems)
      .values({
        id: context.recordId,
        tenantId: context.tenantId,
        createdBy: context.userId,
        title: parsed.data.title,
        content: parsed.data.content ?? null,
        createdAt: parsed.data.createdAt ? new Date(parsed.data.createdAt) : now,
        updatedAt: now,
      })
      .returning();
    if (!row) throw new Error('Failed to create sample item');
    return { payload: toPayload(row) };
  }

  private async read(conn: DbExecutor, tenantId: string, recordId: string): Promise<unknown> {
    const [row] = await conn
      .select()
      .from(sampleItems)
      .where(and(eq(sampleItems.id, recordId), eq(sampleItems.tenantId, tenantId)))
      .limit(1);
    return row ? toPayload(row) : null;
  }

  private async findExisting(
    conn: DbExecutor,
    recordId: string,
  ): Promise<{ tenantId: string } | null> {
    const [row] = await conn
      .select({ tenantId: sampleItems.tenantId })
      .from(sampleItems)
      .where(eq(sampleItems.id, recordId))
      .limit(1);
    return row ?? null;
  }
}
