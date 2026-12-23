import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import { getTableName, is, Table } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import * as schema from './schema/index.js';

loadEnv({
  path: [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')],
  quiet: true,
});

const OUTBOX_TABLES = ['nest_outbox.messages', 'nest_outbox.inbox', 'nest_outbox.dead_letters'];

export function assertResetAllowed(env: NodeJS.ProcessEnv, argv: string[]): void {
  const confirmed = argv.includes('--yes') || env.CONFIRM_DB_RESET === 'yes';
  if (!confirmed) {
    throw new Error('Refusing to reset: pass --yes (or CONFIRM_DB_RESET=yes) to confirm');
  }
  if (env.NODE_ENV === 'production' && env.ALLOW_DB_RESET !== 'true') {
    throw new Error('Refusing to reset in production. Set ALLOW_DB_RESET=true to override.');
  }
}

/** One statement covering all public schema tables and outbox data tables; migration history is kept. */
export function buildResetStatements(schema: Record<string, unknown>): string[] {
  const appTables = Object.values(schema)
    .filter((value): value is Table => is(value, Table))
    .map((table) => `public.${getTableName(table)}`);
  return [`TRUNCATE ${[...new Set([...appTables, ...OUTBOX_TABLES])].join(', ')} RESTART IDENTITY CASCADE`];
}

export function targetDatabaseName(url: string): string {
  const name = new URL(url).pathname.replace(/^\//, '');
  if (!name) {
    throw new Error('DATABASE_URL has no database name');
  }
  return name;
}

/** Migrate first so a fresh or partially-migrated database can be reset without failing on missing tables. */
export async function runReset(
  execute: (statement: string) => Promise<unknown>,
  applyMigrations: () => Promise<unknown>,
  statements: string[],
): Promise<void> {
  await applyMigrations();
  for (const statement of statements) {
    await execute(statement);
  }
}

async function main() {
  assertResetAllowed(process.env, process.argv.slice(2));

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required to run db:reset');

  console.log(`[reset] truncating data in database ${targetDatabaseName(connectionString)}`);
  const pool = new pg.Pool({ connectionString, max: 1 });
  try {
    await runReset(
      (statement) => pool.query(statement),
      () =>
        migrate(drizzle(pool, { schema, casing: 'snake_case' }), {
          migrationsFolder: resolve(import.meta.dirname, '../../../drizzle'),
        }),
      buildResetStatements(schema),
    );
    console.log('[reset] done (migrations applied; seed with `pnpm db:seed` if desired)');
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
