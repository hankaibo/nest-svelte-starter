import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DRIZZLE } from '@core/database/database.module.js';
import type { DrizzleDb } from '@core/database/database.js';
import { platformAdmins, type PlatformAdminRow } from '@core/database/schema/index.js';

@Injectable()
export class PlatformAdminRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDb) {}

  async findByEmail(email: string): Promise<PlatformAdminRow | null> {
    const [row] = await this.db
      .select()
      .from(platformAdmins)
      .where(eq(platformAdmins.email, email.toLowerCase()))
      .limit(1);
    return row ?? null;
  }

  async findById(id: string): Promise<PlatformAdminRow | null> {
    const [row] = await this.db.select().from(platformAdmins).where(eq(platformAdmins.id, id)).limit(1);
    return row ?? null;
  }

  async list(): Promise<PlatformAdminRow[]> {
    return this.db.select().from(platformAdmins);
  }
}
