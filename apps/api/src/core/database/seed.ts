import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { PasswordHasher } from '@nestjs/authentication';
import * as schema from './schema/index.js';

loadEnv({
  path: [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')],
  quiet: true,
});

const SEED_USER_EMAIL = process.env.SEED_USER_EMAIL?.trim().toLowerCase() || 'dev@example.com';
const SEED_USER_PASSWORD = process.env.SEED_USER_PASSWORD || 'password123';
const SEED_USER_NAME = process.env.SEED_USER_NAME?.trim() || 'Dev User';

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
    const existing = await db.query.users.findFirst({ where: eq(schema.users.email, SEED_USER_EMAIL) });
    let userId = existing?.id;

    if (!existing) {
      const passwordHash = await hasher.hash(SEED_USER_PASSWORD);
      const [created] = await db
        .insert(schema.users)
        .values({
          email: SEED_USER_EMAIL,
          passwordHash,
          displayName: SEED_USER_NAME,
          emailVerified: true,
          roles: ['user'],
        })
        .returning({ id: schema.users.id });
      userId = created!.id;
      console.log(`[seed] created user ${SEED_USER_EMAIL} (${userId})`);
    } else {
      console.log(`[seed] user exists ${SEED_USER_EMAIL} (${existing.id})`);
    }

    const noteCount = await db.query.notes.findMany({
      where: eq(schema.notes.userId, userId!),
      columns: { id: true },
      limit: 1,
    });
    if (noteCount.length === 0) {
      await db.insert(schema.notes).values([
        {
          userId: userId!,
          title: 'Welcome to nest-svelte-starter',
          content: 'This is a seeded note. You can edit or delete it.',
        },
        {
          userId: userId!,
          title: 'Outbox demo',
          content: 'Creating notes through the API also writes an outbox event in the same transaction.',
        },
      ]);
      console.log('[seed] created sample notes');
    } else {
      console.log('[seed] sample notes already exist');
    }

    console.log(`[seed] done (login: ${SEED_USER_EMAIL} / ${SEED_USER_PASSWORD})`);
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
