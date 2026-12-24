import { integer, pgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import * as schema from './schema/index.js';
import { assertResetAllowed, buildResetStatements, runReset, targetDatabaseName } from './reset.js';

describe('db:reset guards', () => {
  it('allows a confirmed non-production reset', () => {
    expect(() => assertResetAllowed({ NODE_ENV: 'development' }, ['--yes'])).not.toThrow();
    expect(() => assertResetAllowed({ NODE_ENV: 'development', CONFIRM_DB_RESET: 'yes' }, [])).not.toThrow();
  });

  it('requires explicit confirmation', () => {
    expect(() => assertResetAllowed({ NODE_ENV: 'development' }, [])).toThrow(/--yes/);
  });

  it('requires ALLOW_DB_RESET in production even when confirmed', () => {
    expect(() => assertResetAllowed({ NODE_ENV: 'production' }, ['--yes'])).toThrow(/ALLOW_DB_RESET/);
    expect(() =>
      assertResetAllowed({ NODE_ENV: 'production', ALLOW_DB_RESET: 'true' }, ['--yes']),
    ).not.toThrow();
  });
});

describe('db:reset statements', () => {
  it('truncates every schema table plus outbox tables, preserving migrations', () => {
    const probe = pgTable('reset_probe', { id: integer('id') });
    const statements = buildResetStatements({ ...schema, probe });
    expect(statements).toHaveLength(1);
    const sql = statements[0];
    expect(sql).toMatch(/^TRUNCATE /);
    expect(sql).toContain('public.reset_probe');
    for (const name of [
      'public.platform_admins',
      'public.tenants',
      'public.memberships',
      'public.users',
      'public.user_identities',
      'public.sample_items',
      'public.refresh_tokens',
    ]) {
      expect(sql).toContain(name);
    }
    expect(sql).toContain('nest_outbox.messages');
    expect(sql).toContain('nest_outbox.inbox');
    expect(sql).toContain('nest_outbox.dead_letters');
    expect(sql).toContain('RESTART IDENTITY CASCADE');
    expect(sql).not.toContain('migrations');
  });
});

describe('db:reset order', () => {
  it('applies pending migrations before truncating data', async () => {
    const calls: string[] = [];
    await runReset(
      async (statement) => {
        calls.push(statement);
      },
      async () => {
        calls.push('migrate');
      },
      ['TRUNCATE public.users'],
    );
    expect(calls).toEqual(['migrate', 'TRUNCATE public.users']);
  });
});

describe('targetDatabaseName', () => {
  it('extracts the database name from DATABASE_URL', () => {
    expect(targetDatabaseName('postgres://hankaibo@localhost:5432/nest_svelte_starter_dev')).toBe(
      'nest_svelte_starter_dev',
    );
  });
});
