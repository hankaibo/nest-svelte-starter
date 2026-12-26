import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertE2eDatabaseUrl } from './helpers/e2e-db-guard.js';

// Environment for the e2e run. Loaded before any app module so ConfigModule picks it up.
// Override TEST_DATABASE_URL to point at another test database (must end in `_test`).
const e2eDatabaseUrl =
  process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/nest_svelte_starter_test';
assertE2eDatabaseUrl(e2eDatabaseUrl);
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = e2eDatabaseUrl;
process.env.APP_NAME = 'nest-svelte-starter-test';
process.env.API_PORT = '0';
process.env.API_PREFIX = 'api';
process.env.APP_LOG_LEVEL = 'silent';
process.env.WEB_ORIGINS = 'http://localhost:5173, https://admin.mypandora.test/';
process.env.DATABASE_LOGGING = 'false';
// Keep the hourly cron timer scheduled (suites finish in seconds and close before it fires),
// while allowing direct OutboxMaintenanceService.cleanup() tests to run.
process.env.OUTBOX_CLEANUP_ENABLED = 'true';
process.env.AUTH_JWT_SECRET = 'e2e-tenant-secret-that-is-longer-than-32-bytes!!';
process.env.AUTH_JWT_ISSUER = 'nest-svelte-starter';
process.env.AUTH_JWT_AUDIENCE = 'ios';
process.env.AUTH_ACCESS_TOKEN_TTL = '30m';
process.env.AUTH_REFRESH_TOKEN_TTL = '90d';
process.env.AUTH_REFRESH_TOKEN_ABSOLUTE_TTL = '90d';
process.env.ADMIN_JWT_SECRET = 'e2e-admin-secret-that-is-longer-than-32-bytes!!!';
process.env.ADMIN_JWT_TTL = '2h';
process.env.APPLE_CLIENT_IDS = 'cn.mypandora.danna.test';
process.env.APPLE_IAP_ENABLED = 'true';
process.env.APPLE_BUNDLE_ID = 'cn.mypandora.danna.test';
process.env.APPLE_PRODUCT_PLAN_MAP = JSON.stringify({
  'cn.mypandora.danna.pro.monthly': 'pro',
  'cn.mypandora.danna.pro.yearly': 'pro',
  'cn.mypandora.danna.max.yearly': 'max',
});
process.env.BILLING_RECONCILIATION_ENABLED = 'false';
process.env.STORAGE_LOCAL_DIR = mkdtempSync(join(tmpdir(), 'starter-uploads-'));
process.env.STORAGE_PUBLIC_BASE_URL = 'http://localhost:3000/api/v1/files';
process.env.FILE_SIGNING_SECRET = 'e2e-file-signing-secret-that-is-longer-than-32-bytes';
// 32 bytes of 0x07, base64: deterministic AES key for e2e API-key encryption tests.
process.env.AI_KEY_ENCRYPTION_SECRET = Buffer.alloc(32, 7).toString('base64');
