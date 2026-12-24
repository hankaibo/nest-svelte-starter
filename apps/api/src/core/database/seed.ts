import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import { and, eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { PasswordHasher } from '@nestjs/authentication';
import { DEFAULT_PLANS } from '@starter/contracts';
import * as schema from './schema/index.js';

loadEnv({
  path: [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')],
  quiet: true,
});

const SEED_ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase() || 'admin@example.com';
const SEED_ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD || 'password123';
const SEED_ADMIN_NAME = process.env.SEED_ADMIN_NAME?.trim() || 'Platform Admin';
const SEED_TENANT_NAME = process.env.SEED_TENANT_NAME?.trim() || 'Demo Tenant';
const SEED_TENANT_SLUG = process.env.SEED_TENANT_SLUG?.trim() || 'demo';
const SEED_APPLE_SUBJECT = process.env.SEED_APPLE_SUBJECT?.trim() || 'dev-apple-subject';

async function main() {
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  const allowSeed = process.env.ALLOW_SEED === 'true';
  if (nodeEnv === 'production' && !allowSeed) {
    throw new Error('Refusing to seed in production. Set ALLOW_SEED=true to override.');
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required to run seed');

  const pool = new pg.Pool({ connectionString, max: 1 });
  const db = drizzle(pool, { schema, casing: 'snake_case' });
  const hasher = new PasswordHasher();

  try {
    const existingAdmin = await db.query.platformAdmins.findFirst({
      where: eq(schema.platformAdmins.email, SEED_ADMIN_EMAIL),
    });
    if (!existingAdmin) {
      await db.insert(schema.platformAdmins).values({
        email: SEED_ADMIN_EMAIL,
        passwordHash: await hasher.hash(SEED_ADMIN_PASSWORD),
        displayName: SEED_ADMIN_NAME,
      });
      console.log(`[seed] created platform admin ${SEED_ADMIN_EMAIL}`);
    } else {
      console.log(`[seed] platform admin exists ${SEED_ADMIN_EMAIL}`);
    }

    // Built-in plans are code-defined; syncing on seed/startup keeps limits in step with PLAN_LIMITS.
    await db
      .insert(schema.plans)
      .values(DEFAULT_PLANS.map((plan) => ({ code: plan.code, name: plan.name, limits: plan.limits })))
      .onConflictDoUpdate({
        target: schema.plans.code,
        set: {
          name: sql.raw('excluded.name'),
          limits: sql.raw('excluded.limits'),
          active: true,
          updatedAt: new Date(),
        },
      });
    console.log(`[seed] plans ready (${DEFAULT_PLANS.map((plan) => plan.code).join(', ')})`);

    let tenant = await db.query.tenants.findFirst({
      where: eq(schema.tenants.slug, SEED_TENANT_SLUG),
    });
    if (!tenant) {
      [tenant] = await db
        .insert(schema.tenants)
        .values({ name: SEED_TENANT_NAME, slug: SEED_TENANT_SLUG })
        .returning();
      console.log(`[seed] created tenant ${SEED_TENANT_SLUG} (${tenant!.id})`);
    }

    let identity = await db.query.userIdentities.findFirst({
      where: and(
        eq(schema.userIdentities.provider, 'apple'),
        eq(schema.userIdentities.providerSubject, SEED_APPLE_SUBJECT),
      ),
    });
    if (!identity) {
      const [user] = await db
        .insert(schema.users)
        .values({ displayName: 'Dev User' })
        .returning();
      [identity] = await db
        .insert(schema.userIdentities)
        .values({
          userId: user!.id,
          provider: 'apple',
          providerSubject: SEED_APPLE_SUBJECT,
        })
        .returning();
      await db.insert(schema.memberships).values({
        tenantId: tenant!.id,
        userId: user!.id,
        role: 'owner',
      });
      console.log(`[seed] created demo Apple identity ${SEED_APPLE_SUBJECT}`);
    }

    const sampleCount = await db.query.sampleItems.findMany({
      where: eq(schema.sampleItems.tenantId, tenant!.id),
      columns: { id: true },
      limit: 1,
    });
    if (sampleCount.length === 0) {
      await db.insert(schema.sampleItems).values([
        {
          tenantId: tenant!.id,
          createdBy: identity.userId,
          title: 'Welcome to the iOS SaaS scaffold',
          content: 'This is a tenant-owned sample item.',
        },
        {
          tenantId: tenant!.id,
          createdBy: identity.userId,
          title: 'Outbox demo',
          content: 'Creating sample items through the API writes an outbox event in the same transaction.',
        },
      ]);
      console.log('[seed] created sample items');
    } else {
      console.log('[seed] sample items already exist');
    }

    console.log(
      `[seed] done (admin login: ${SEED_ADMIN_EMAIL} / ${SEED_ADMIN_PASSWORD}; Apple subject: ${SEED_APPLE_SUBJECT})`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
