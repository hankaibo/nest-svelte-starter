import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Environment for the e2e run. Loaded before any app module so ConfigModule picks it up.
// Override TEST_DATABASE_URL to point at another database.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/nest_svelte_starter_test';
process.env.APP_NAME = 'nest-svelte-starter-test';
process.env.API_PORT = '0';
process.env.API_PREFIX = 'api';
process.env.APP_LOG_LEVEL = 'silent';
process.env.WEB_ORIGINS = 'http://localhost:5180, https://admin.mypandora.test/';
process.env.DATABASE_LOGGING = 'false';
process.env.AUTH_JWT_SECRET = 'e2e-test-secret-that-is-longer-than-32-bytes!!';
process.env.AUTH_JWT_ISSUER = 'nest-svelte-starter';
process.env.AUTH_JWT_AUDIENCE = 'web';
process.env.AUTH_EMAIL_VERIFY_URL = 'http://localhost:5180/verify-email';
process.env.AUTH_PASSWORD_RESET_URL = 'http://localhost:5180/reset-password';
process.env.AUTH_MAGIC_LINK_URL = 'http://localhost:5180/magic-link';
process.env.MAIL_FROM = 'Test <no-reply@starter.test>';
process.env.MAIL_SMTP_URL = '';
process.env.STORAGE_LOCAL_DIR = mkdtempSync(join(tmpdir(), 'starter-uploads-'));
process.env.STORAGE_PUBLIC_BASE_URL = 'http://localhost:4100/api/v1/files';
