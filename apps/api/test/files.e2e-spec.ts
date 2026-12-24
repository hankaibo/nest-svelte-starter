import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/bootstrap.js';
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

// Minimal PNG signature + IHDR chunk (valid magic bytes for the byte-signature whitelist).
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex');

describe('files and avatar (e2e)', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let accessToken: string;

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
  });

  beforeEach(async () => {
    await pool.query(`TRUNCATE ${TABLES.join(', ')} CASCADE`);
    const signIn = await request(app.getHttpServer())
      .post('/api/v1/tenant/auth/apple')
      .send({ identityToken: 'apple-sub-files' });
    expect(signIn.status).toBe(200);
    accessToken = signIn.body.accessToken;
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('requires authentication to upload and serves uploaded files publicly with CORP', async () => {
    const anonymous = await request(app.getHttpServer())
      .post('/api/v1/files')
      .attach('file', PNG, { filename: 'test.png', contentType: 'image/png' });
    expect(anonymous.status).toBe(401);

    const uploaded = await request(app.getHttpServer())
      .post('/api/v1/files')
      .set('Authorization', `Bearer ${accessToken}`)
      .attach('file', PNG, { filename: 'test.png', contentType: 'image/png' });
    expect(uploaded.status).toBe(201);
    expect(uploaded.body).toMatchObject({
      key: expect.stringMatching(/^[0-9a-f-]{36}\.png$/),
      contentType: 'image/png',
      size: PNG.length,
      url: expect.stringContaining(uploaded.body.key),
    });

    const served = await request(app.getHttpServer()).get(`/api/v1/files/${uploaded.body.key}`);
    expect(served.status).toBe(200);
    expect(served.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(Buffer.compare(served.body, PNG)).toBe(0);
  });

  it('rejects SVG and spoofed content types', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    const rejected = await request(app.getHttpServer())
      .post('/api/v1/files')
      .set('Authorization', `Bearer ${accessToken}`)
      .attach('file', svg, { filename: 'bad.svg', contentType: 'image/svg+xml' });
    expect(rejected.status).toBe(415);

    const spoofed = await request(app.getHttpServer())
      .post('/api/v1/files')
      .set('Authorization', `Bearer ${accessToken}`)
      .attach('file', Buffer.from('not a png'), { filename: 'spoof.png', contentType: 'image/png' });
    expect(spoofed.status).toBe(415);

    const gif = Buffer.concat([Buffer.from('GIF89a', 'ascii'), Buffer.alloc(20, 0x00)]);
    const gifUpload = await request(app.getHttpServer())
      .post('/api/v1/files')
      .set('Authorization', `Bearer ${accessToken}`)
      .attach('file', gif, { filename: 'real.gif', contentType: 'image/gif' });
    expect(gifUpload.status).toBe(415);

    const pdf = Buffer.concat([Buffer.from('%PDF-1.4', 'ascii'), Buffer.alloc(20, 0x00)]);
    const pdfUpload = await request(app.getHttpServer())
      .post('/api/v1/files')
      .set('Authorization', `Bearer ${accessToken}`)
      .attach('file', pdf, { filename: 'real.pdf', contentType: 'application/pdf' });
    expect(pdfUpload.status).toBe(415);
  });

  it('uploads, reads and removes the tenant user avatar', async () => {
    const uploaded = await request(app.getHttpServer())
      .post('/api/v1/users/me/avatar')
      .set('Authorization', `Bearer ${accessToken}`)
      .attach('file', PNG, { filename: 'avatar.png', contentType: 'image/png' });
    expect(uploaded.status).toBe(200);
    expect(uploaded.body.avatarKey).toMatch(/^[0-9a-f-]{36}\.png$/);
    expect(uploaded.body.avatarUrl).toContain(uploaded.body.avatarKey);

    const me = await request(app.getHttpServer())
      .get('/api/v1/tenant/auth/me')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(me.status).toBe(200);
    expect(me.body.avatarKey).toBe(uploaded.body.avatarKey);

    const removed = await request(app.getHttpServer())
      .delete('/api/v1/users/me/avatar')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(removed.status).toBe(200);
    expect(removed.body.avatarKey).toBeNull();
    expect(removed.body.avatarUrl).toBeNull();

    const gone = await request(app.getHttpServer()).get(`/api/v1/files/${uploaded.body.avatarKey}`);
    expect(gone.status).toBe(404);
  });
});
