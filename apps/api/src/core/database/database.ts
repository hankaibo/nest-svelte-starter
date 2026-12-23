import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema/index.js';

export type DatabaseSchema = typeof schema;

export function createPool(connectionString: string, max: number) {
  return new pg.Pool({ connectionString, max });
}

export function createDrizzle(pool: pg.Pool) {
  return drizzle(pool, { schema, casing: 'snake_case' });
}

export type DrizzleDb = ReturnType<typeof createDrizzle>;
