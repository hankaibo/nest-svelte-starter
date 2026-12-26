import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { TokenService } from '@nestjs/authentication';
import { Test } from '@nestjs/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/bootstrap.js';
import { OutboxMaintenanceService } from '../src/core/outbox/outbox-maintenance.service.js';
import { AppleIdTokenVerifier } from '../src/modules/tenant-auth/apple-id-token.verifier.js';

const TABLES = [
  'public.audit_events',
  'public.sample_items',
  'public.memberships',
  'public.user_identities',
  'public.users',
  'public.tenants',
  'public.platform_admins',
  'public.refresh_tokens',
  'nest_outbox.messages',
  'nest_outbox.inbox',
  'nest_outbox.dead_letters',
];

const DAY_MS = 24 * 60 * 60 * 1000;

describe('HTTP guardrails and outbox maintenance (e2e)', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let tokenService: TokenService;

  const http = () => request(app.getHttpServer());
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  /** Issues a token directly so this suite does not spend the 10/min SIWA HTTP budget. */
  const issueAccessToken = async (sub: string): Promise<string> => {
    const inserted = await pool.query('INSERT INTO users (display_name) VALUES ($1) RETURNING id', [sub]);
    const userId = inserted.rows[0].id as string;
    await pool.query(
      "INSERT INTO user_identities (user_id, provider, provider_subject, email) VALUES ($1, 'apple', $2, $3)",
      [userId, sub, `${sub}@example.com`],
    );
    const pair = await tokenService.issue(userId, { method: 'apple' });
    return pair.accessToken as string;
  };

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    await migrate(drizzle(pool), { migrationsFolder: resolve(process.cwd(), 'drizzle') });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AppleIdTokenVerifier)
      .useValue({
        verify: vi.fn(async (token: string) => ({ sub: token, email: `${token}@example.com` })),
      })
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    tokenService = app.get(TokenService);
  });

  beforeEach(async () => {
    await pool.query(`TRUNCATE ${TABLES.join(', ')} CASCADE`);
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('serves GET /api/v1/health publicly with a live database status', async () => {
    const res = await http().get('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', database: 'up' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('rejects cross-origin unsafe requests via CSRF before body validation or DB writes', async () => {
    const token = await issueAccessToken('csrf-user');

    const crossOrigin = await http()
      .post('/api/v1/tenants')
      .set(auth(token))
      .set('Origin', 'https://evil.example.com')
      .send({}); // intentionally invalid body: CSRF must fire before the schema pipe
    expect(crossOrigin.status).toBe(403);
    expect(crossOrigin.body.statusCode).toBe(403);
    expect(crossOrigin.body.message).toContain('Cross-origin request');

    const fetchSiteCross = await http()
      .post('/api/v1/tenants')
      .set(auth(token))
      .set('Origin', 'https://evil.example.com')
      .set('Sec-Fetch-Site', 'cross-site')
      .send({ name: 'Blocked Tenant' });
    expect(fetchSiteCross.status).toBe(403);
    expect(fetchSiteCross.body.message).toBe('Cross-origin request detected from Sec-Fetch-Site header');

    const tenantCount = await pool.query('SELECT count(*)::int AS count FROM tenants');
    expect(tenantCount.rows[0].count).toBe(0);
  });

  it('allows trusted origins, non-browser Bearer clients and safe methods under CSRF', async () => {
    const token = await issueAccessToken('csrf-allowed-user');

    const trustedOrigin = await http()
      .post('/api/v1/tenants')
      .set(auth(token))
      .set('Origin', 'http://localhost:5173')
      .set('Sec-Fetch-Site', 'cross-site') // explicit trustedOrigin exemption still wins
      .send({ name: 'Trusted Origin Tenant' });
    expect(trustedOrigin.status).toBe(201);

    const nativeClient = await http()
      .post('/api/v1/tenants')
      .set(auth(token))
      .send({ name: 'Native iOS Tenant' });
    expect(nativeClient.status).toBe(201);

    const crossSiteGet = await http()
      .get('/api/v1/health')
      .set('Origin', 'https://evil.example.com')
      .set('Sec-Fetch-Site', 'cross-site');
    expect(crossSiteGet.status).toBe(200);
  });

  it('enforces the 10/min throttle on Apple sign-in and formats 429 via HttpExceptionFilter', async () => {
    for (let i = 1; i <= 10; i += 1) {
      const res = await http()
        .post('/api/v1/tenant/auth/apple')
        .send({ identityToken: `throttle-sub-${i}` });
      expect(res.status).toBe(200);
    }

    const limited = await http().post('/api/v1/tenant/auth/apple').send({ identityToken: 'throttle-sub-11' });

    expect(limited.status).toBe(429);
    expect(limited.body).toMatchObject({
      statusCode: 429,
      message: 'Too many requests, please try again later',
    });
    expect(limited.headers['x-content-type-options']).toBe('nosniff');
  });

  it('prunes only expired outbox inbox and dead-letter rows during maintenance', async () => {
    // OutboxMaintenanceService requires app.outbox.cleanupEnabled (enabled in test/setup-env.ts).
    const now = Date.now();
    await pool.query(
      'INSERT INTO nest_outbox.inbox (consumer, message_id, processed_at) VALUES ($1, $2, $3), ($1, $4, $5)',
      ['files-object-cleanup', 'inbox-expired', now - 15 * DAY_MS, 'inbox-recent', now - 13 * DAY_MS],
    );
    await pool.query(
      `INSERT INTO nest_outbox.dead_letters
        (id, seq, topic, payload, headers, created_at, attempts, history, reason, failed_at)
       VALUES
        ('dead-expired', 9001, 'test.topic', '{}'::jsonb, '{}'::jsonb, $1, 5, '[]'::jsonb, 'max_attempts', $2),
        ('dead-recent', 9002, 'test.topic', '{}'::jsonb, '{}'::jsonb, $3, 5, '[]'::jsonb, 'max_attempts', $4)`,
      [now - 31 * DAY_MS, now - 31 * DAY_MS, now - 29 * DAY_MS, now - 29 * DAY_MS],
    );

    const maintenance = app.get(OutboxMaintenanceService);
    await maintenance.cleanup();

    const inbox = await pool.query('SELECT message_id FROM nest_outbox.inbox ORDER BY message_id');
    expect(inbox.rows.map((row) => row.message_id)).toEqual(['inbox-recent']);

    const deadLetters = await pool.query('SELECT id FROM nest_outbox.dead_letters ORDER BY id');
    expect(deadLetters.rows.map((row) => row.id)).toEqual(['dead-recent']);

    await expect(maintenance.cleanup()).resolves.toBeUndefined();
  });
});
