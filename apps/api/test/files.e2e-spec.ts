import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { Storage } from '@nestjs/storage';
import { Test } from '@nestjs/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/bootstrap.js';
import { FilesMaintenanceService } from '../src/modules/files/files-maintenance.service.js';
import { FILES_MAX_UPLOAD_BYTES } from '../src/modules/files/constants.js';
import { AppleIdTokenVerifier } from '../src/modules/tenant-auth/apple-id-token.verifier.js';

const TABLES = [
  'public.audit_events',
  'public.sample_items',
  'public.files',
  'public.file_upload_intents',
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
const ADMIN_EMAIL = 'admin@example.com';
const ADMIN_PASSWORD = 'correct horse battery';

// Minimal PNG signature + IHDR chunk (valid magic bytes for the byte-signature whitelist).
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex');
// ISO-BMFF ftyp box with major brand "heic".
const HEIC = Buffer.concat([
  Buffer.from([0x00, 0x00, 0x00, 0x18]),
  Buffer.from('ftypheic', 'ascii'),
  Buffer.alloc(12, 0x00),
]);

interface SignedIn {
  userId: string;
  accessToken: string;
}

interface UploadOptions {
  purpose?: string;
  visibility?: 'private' | 'public';
  filename?: string;
  contentType?: string;
}

describe('tenant files v2, signed URLs and avatar (e2e)', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let tokenService: TokenService;
  let adminToken: string;
  let storage: Storage;

  const http = () => request(app.getHttpServer());
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

  /** Creates a user + apple identity and mints tokens directly (SIWA is rate limited to 10/min). */
  const signIn = async (sub: string): Promise<SignedIn> => {
    const inserted = await pool.query('INSERT INTO users (display_name) VALUES ($1) RETURNING id', [sub]);
    const userId = inserted.rows[0].id as string;
    await pool.query(
      "INSERT INTO user_identities (user_id, provider, provider_subject, email) VALUES ($1, 'apple', $2, $3)",
      [userId, sub, `${sub}@example.com`],
    );
    const pair = await tokenService.issue(userId, { method: 'apple' });
    return { userId, accessToken: pair.accessToken };
  };

  const createTenant = async (accessToken: string, name: string): Promise<string> => {
    const res = await http().post('/api/v1/tenants').set(bearer(accessToken)).send({ name });
    expect(res.status).toBe(201);
    return res.body.id as string;
  };

  const addMember = async (tenantId: string, userId: string, role: 'owner' | 'admin' | 'member'): Promise<void> => {
    await pool.query('INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1, $2, $3)', [
      tenantId,
      userId,
      role,
    ]);
  };

  const uploadFile = (
    token: string,
    tenantId: string,
    buffer: Buffer,
    options: UploadOptions = {},
    sendPurpose = true,
  ) => {
    let pending = http().post(`/api/v1/tenants/${tenantId}/files`).set(bearer(token));
    if (sendPurpose) pending = pending.field('purpose', options.purpose ?? 'clothing');
    if (options.visibility) pending = pending.field('visibility', options.visibility);
    return pending.attach('file', buffer, {
      filename: options.filename ?? 'upload.png',
      contentType: options.contentType ?? 'image/png',
    });
  };

  const fetchUrl = (url: string) => {
    const parsed = new URL(url);
    return http().get(parsed.pathname + parsed.search);
  };

  const storageUsage = async (token: string, tenantId: string): Promise<{ usedBytes: number; limitBytes: number }> => {
    const res = await http().get(`/api/v1/tenants/${tenantId}/usage`).set(bearer(token));
    expect(res.status).toBe(200);
    return res.body.storage as { usedBytes: number; limitBytes: number };
  };

  const disk = () => storage.disk();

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
    storage = app.get(Storage);
  });

  beforeEach(async () => {
    await pool.query(`TRUNCATE ${TABLES.join(', ')} CASCADE`);
    const passwordHash = await new PasswordHasher().hash(ADMIN_PASSWORD);
    await pool.query('INSERT INTO platform_admins (email, password_hash, display_name) VALUES ($1, $2, $3)', [
      ADMIN_EMAIL,
      passwordHash,
      'Admin',
    ]);
    const signInRes = await http()
      .post('/api/v1/admin/auth/sign-in')
      .send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(signInRes.status).toBe(200);
    adminToken = signInRes.body.accessToken;
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('uploads private files, signs their URLs, enforces visibility rules and byte whitelist', async () => {
    const owner = await signIn('apple-sub-files-owner');
    const member = await signIn('apple-sub-files-member');
    const tenantId = await createTenant(owner.accessToken, 'Danna Files');
    await addMember(tenantId, member.userId, 'member');

    const anonymous = await request(app.getHttpServer())
      .post(`/api/v1/tenants/${tenantId}/files`)
      .field('purpose', 'clothing')
      .attach('file', PNG, { filename: 'test.png', contentType: 'image/png' });
    expect(anonymous.status).toBe(401);
    expect((await uploadFile('not-a-token', tenantId, PNG)).status).toBe(401);

    // Private upload: metadata only, no public URL, no storage key leaked.
    const uploaded = await uploadFile(owner.accessToken, tenantId, PNG);
    expect(uploaded.status).toBe(201);
    expect(uploaded.body).toMatchObject({
      tenantId,
      uploadedBy: owner.userId,
      purpose: 'clothing',
      visibility: 'private',
      status: 'active',
      contentType: 'image/png',
      sizeBytes: PNG.length,
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      deletedAt: null,
    });
    expect(uploaded.body).not.toHaveProperty('key');
    expect(uploaded.body).not.toHaveProperty('url');

    const signed = await http()
      .get(`/api/v1/tenants/${tenantId}/files/${uploaded.body.id}/url`)
      .set(bearer(member.accessToken));
    expect(signed.status).toBe(200);
    expect(signed.body.visibility).toBe('private');
    expect(signed.body.expiresAt).toEqual(expect.any(String));
    const signedUrl = new URL(signed.body.url);
    expect(signedUrl.pathname).toBe('/api/v1/files/content');
    const key = signedUrl.searchParams.get('key');
    expect(key).toMatch(new RegExp(`^tenants/${tenantId}/private/[0-9a-f-]{36}\\.png$`));

    const served = await fetchUrl(signed.body.url);
    expect(served.status).toBe(200);
    expect(served.headers['content-type']).toContain('image/png');
    expect(Buffer.compare(served.body, PNG)).toBe(0);
    expect(await disk().exists(key!)).toBe(true);

    // Unsigned, tampered and expired URLs are rejected.
    expect((await http().get(`/api/v1/files/content?key=${encodeURIComponent(key!)}`)).status).toBe(403);
    const tampered = new URL(signed.body.url);
    tampered.searchParams.set('signature', 'A'.repeat(43));
    expect((await fetchUrl(tampered.toString())).status).toBe(403);
    const shortLived = await disk().signedUrl(key!, { expiresIn: '1s', disposition: 'inline' });
    await new Promise((resolveSleep) => setTimeout(resolveSleep, 1100));
    expect((await fetchUrl(shortLived)).status).toBe(403);

    // Private files are never reachable through the public tenant route or the legacy flat route.
    const filename = key!.split('/').pop()!;
    expect((await http().get(`/api/v1/files/tenants/${tenantId}/private/${filename}`)).status).toBe(404);
    expect((await http().get(`/api/v1/files/tenants/${tenantId}/public/${filename}`)).status).toBe(404);
    expect((await http().get(`/api/v1/files/${encodeURIComponent(key!)}`)).status).toBe(404);

    // Members may upload private files but not public ones.
    const memberPrivate = await uploadFile(member.accessToken, tenantId, PNG, {
      purpose: 'medical_visit',
      visibility: 'private',
    });
    expect(memberPrivate.status).toBe(201);
    expect((await uploadFile(member.accessToken, tenantId, PNG, { visibility: 'public' })).status).toBe(403);

    // Public upload (admin+) returns a public URL that is served without signing, until deleted.
    const publicUpload = await uploadFile(owner.accessToken, tenantId, PNG, {
      purpose: 'clothing',
      visibility: 'public',
    });
    expect(publicUpload.status).toBe(201);
    expect(publicUpload.body.visibility).toBe('public');
    const publicUrlRes = await http()
      .get(`/api/v1/tenants/${tenantId}/files/${publicUpload.body.id}/url`)
      .set(bearer(owner.accessToken));
    expect(publicUrlRes.status).toBe(200);
    expect(publicUrlRes.body).toMatchObject({
      visibility: 'public',
      expiresAt: null,
      url: expect.stringMatching(
        new RegExp(`^http://localhost:3000/api/v1/files/tenants/${tenantId}/public/[0-9a-f-]{36}\\.png$`),
      ),
    });
    const publicServed = await fetchUrl(publicUrlRes.body.url);
    expect(publicServed.status).toBe(200);
    expect(publicServed.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(Buffer.compare(publicServed.body, PNG)).toBe(0);

    const publicDelete = await http()
      .delete(`/api/v1/tenants/${tenantId}/files/${publicUpload.body.id}`)
      .set(bearer(owner.accessToken));
    expect(publicDelete.status).toBe(204);
    expect((await fetchUrl(publicUrlRes.body.url)).status).toBe(404);

    // HEIC is accepted; the stored type comes from the bytes, not the declared header.
    const heic = await uploadFile(owner.accessToken, tenantId, HEIC, {
      purpose: 'medical_visit',
      filename: 'photo.heic',
      contentType: 'image/heic',
    });
    expect(heic.status).toBe(201);
    expect(heic.body).toMatchObject({ contentType: 'image/heic', sizeBytes: HEIC.length });
    const heicUrl = await http()
      .get(`/api/v1/tenants/${tenantId}/files/${heic.body.id}/url`)
      .set(bearer(owner.accessToken));
    expect(new URL(heicUrl.body.url).searchParams.get('key')).toMatch(/\.heic$/);

    // Byte-signature whitelist rejects SVG, spoofed PNG, GIF, PDF and AVIF.
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    expect(
      (await uploadFile(owner.accessToken, tenantId, svg, { filename: 'bad.svg', contentType: 'image/svg+xml' })).status,
    ).toBe(415);
    expect(
      (await uploadFile(owner.accessToken, tenantId, Buffer.from('not a png'), { filename: 'spoof.png' })).status,
    ).toBe(415);
    const gif = Buffer.concat([Buffer.from('GIF89a', 'ascii'), Buffer.alloc(20, 0x00)]);
    expect((await uploadFile(owner.accessToken, tenantId, gif, { contentType: 'image/gif' })).status).toBe(415);
    const pdf = Buffer.concat([Buffer.from('%PDF-1.4', 'ascii'), Buffer.alloc(20, 0x00)]);
    expect((await uploadFile(owner.accessToken, tenantId, pdf, { contentType: 'application/pdf' })).status).toBe(415);
    const avif = Buffer.concat([
      Buffer.from([0x00, 0x00, 0x00, 0x18]),
      Buffer.from('ftypavif', 'ascii'),
      Buffer.alloc(12, 0x00),
    ]);
    expect((await uploadFile(owner.accessToken, tenantId, avif, { contentType: 'image/avif' })).status).toBe(415);

    // Input validation: missing/invalid purpose, invalid visibility, missing file, single-file limit.
    expect((await uploadFile(owner.accessToken, tenantId, PNG, {}, false)).status).toBe(400);
    expect(
      (await uploadFile(owner.accessToken, tenantId, PNG, { purpose: 'Not Valid!' })).status,
    ).toBe(400);
    const badVisibility = await http()
      .post(`/api/v1/tenants/${tenantId}/files`)
      .set(bearer(owner.accessToken))
      .field('purpose', 'clothing')
      .field('visibility', 'unlisted')
      .attach('file', PNG, { filename: 'test.png', contentType: 'image/png' });
    expect(badVisibility.status).toBe(400);
    const missingFile = await http()
      .post(`/api/v1/tenants/${tenantId}/files`)
      .set(bearer(owner.accessToken))
      .field('purpose', 'clothing');
    expect(missingFile.status).toBe(400);
    const tooLarge = await uploadFile(owner.accessToken, tenantId, Buffer.alloc(FILES_MAX_UPLOAD_BYTES + 1, 0x89));
    expect(tooLarge.status).toBe(413);

    // Outsiders cannot see the tenant (TenantGuard 404).
    const outsider = await signIn('apple-sub-files-outsider');
    expect((await http().get(`/api/v1/tenants/${tenantId}/files`).set(bearer(outsider.accessToken))).status).toBe(404);
  });

  it('direct-uploads through signed PUT URLs, validates the landed object and completes idempotently', async () => {
    const owner = await signIn('apple-sub-files-direct');
    const member = await signIn('apple-sub-files-direct-member');
    const tenantId = await createTenant(owner.accessToken, 'Direct Files');
    await addMember(tenantId, member.userId, 'member');

    const intent = await http()
      .post(`/api/v1/tenants/${tenantId}/files/upload-intents`)
      .set(bearer(member.accessToken))
      .send({ purpose: 'clothing', visibility: 'private', contentType: 'image/png', sizeBytes: PNG.length });
    expect(intent.status).toBe(201);
    expect(intent.body).toMatchObject({
      id: expect.any(String),
      upload: {
        url: expect.any(String),
        method: 'PUT',
        headers: { 'content-type': 'image/png' },
        expiresAt: expect.any(String),
      },
    });
    const intentId = intent.body.id as string;
    const uploadUrl = new URL(intent.body.upload.url);
    expect(uploadUrl.pathname).toBe('/api/v1/files/content');
    expect(uploadUrl.searchParams.get('method')).toBe('PUT');
    expect(uploadUrl.searchParams.get('type')).toBe('image/png');
    expect(uploadUrl.searchParams.get('length')).toBe(String(PNG.length));
    const key = uploadUrl.searchParams.get('key')!;
    expect(key).toMatch(new RegExp(`^tenants/${tenantId}/private/[0-9a-f-]{36}\\.png$`));

    // Completing before the object lands is a conflict; the intent is still usable.
    expect(
      (
        await http()
          .post(`/api/v1/tenants/${tenantId}/files/upload-intents/${intentId}/complete`)
          .set(bearer(member.accessToken))
      ).status,
    ).toBe(409);

    // The signed URL enforces method, content type and exact length.
    const put = (body: Buffer, headers: Record<string, string> = {}) => {
      const parsed = new URL(intent.body.upload.url);
      const signedHeaders = intent.body.upload.headers as Record<string, string>;
      let pending = http().put(parsed.pathname + parsed.search);
      for (const [name, value] of Object.entries({ ...signedHeaders, ...headers })) {
        pending = pending.set(name, value);
      }
      return pending.send(body);
    };
    expect((await put(PNG, { 'content-type': 'image/webp' })).status).toBe(403);
    expect((await put(Buffer.concat([PNG, Buffer.from([0])]))).status).toBe(403);
    expect(
      (
        await http()
          .post(`/api/v1/tenants/${tenantId}/files/upload-intents/${intentId}/complete`)
          .set(bearer(member.accessToken))
      ).status,
    ).toBe(409);
    expect(await disk().exists(key)).toBe(false);

    const uploaded = await put(PNG);
    expect(uploaded.status).toBe(200);
    expect(await disk().exists(key)).toBe(true);

    const completed = await http()
      .post(`/api/v1/tenants/${tenantId}/files/upload-intents/${intentId}/complete`)
      .set(bearer(member.accessToken));
    expect(completed.status).toBe(201);
    expect(completed.body).toMatchObject({
      tenantId,
      uploadedBy: member.userId,
      purpose: 'clothing',
      visibility: 'private',
      status: 'active',
      contentType: 'image/png',
      sizeBytes: PNG.length,
      sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(completed.body).not.toHaveProperty('key');

    // Retrying complete returns the same file without double-counting quota.
    const retried = await http()
      .post(`/api/v1/tenants/${tenantId}/files/upload-intents/${intentId}/complete`)
      .set(bearer(member.accessToken));
    expect(retried.status).toBe(201);
    expect(retried.body.id).toBe(completed.body.id);
    expect(await storageUsage(member.accessToken, tenantId)).toEqual({
      usedBytes: PNG.length,
      limitBytes: expect.any(Number),
    });

    const signed = await http()
      .get(`/api/v1/tenants/${tenantId}/files/${completed.body.id}/url`)
      .set(bearer(member.accessToken));
    expect(signed.status).toBe(200);
    const served = await fetchUrl(signed.body.url);
    expect(served.status).toBe(200);
    expect(Buffer.compare(served.body, PNG)).toBe(0);

    // Members cannot request public uploads; owners can, and the completed object is public.
    expect(
      (
        await http()
          .post(`/api/v1/tenants/${tenantId}/files/upload-intents`)
          .set(bearer(member.accessToken))
          .send({ purpose: 'clothing', visibility: 'public', contentType: 'image/png', sizeBytes: PNG.length })
      ).status,
    ).toBe(403);
    const publicIntent = await http()
      .post(`/api/v1/tenants/${tenantId}/files/upload-intents`)
      .set(bearer(owner.accessToken))
      .send({ purpose: 'clothing', visibility: 'public', contentType: 'image/png', sizeBytes: PNG.length });
    expect(publicIntent.status).toBe(201);
    const publicUrl = new URL(publicIntent.body.upload.url);
    await http()
      .put(publicUrl.pathname + publicUrl.search)
      .set('content-type', 'image/png')
      .send(PNG);
    const publicDone = await http()
      .post(`/api/v1/tenants/${tenantId}/files/upload-intents/${publicIntent.body.id}/complete`)
      .set(bearer(owner.accessToken));
    expect(publicDone.status).toBe(201);
    expect(publicDone.body.visibility).toBe('public');
    const publicRead = await http()
      .get(`/api/v1/tenants/${tenantId}/files/${publicDone.body.id}/url`)
      .set(bearer(owner.accessToken));
    expect(publicRead.body).toMatchObject({ visibility: 'public', expiresAt: null });
    expect((await fetchUrl(publicRead.body.url)).status).toBe(200);

    // Bytes that don't match the declared image type are rejected and removed.
    const spoof = Buffer.from('not a png');
    const spoofIntent = await http()
      .post(`/api/v1/tenants/${tenantId}/files/upload-intents`)
      .set(bearer(owner.accessToken))
      .send({ purpose: 'clothing', contentType: 'image/png', sizeBytes: spoof.length });
    expect(spoofIntent.status).toBe(201);
    const spoofUrl = new URL(spoofIntent.body.upload.url);
    expect(
      (
        await http()
          .put(spoofUrl.pathname + spoofUrl.search)
          .set('content-type', 'image/png')
          .send(spoof)
      ).status,
    ).toBe(200);
    const spoofComplete = await http()
      .post(`/api/v1/tenants/${tenantId}/files/upload-intents/${spoofIntent.body.id}/complete`)
      .set(bearer(owner.accessToken));
    expect(spoofComplete.status).toBe(415);
    expect(await disk().exists(spoofUrl.searchParams.get('key')!)).toBe(false);

    // The server also re-checks the landed size (a client could bypass the signed URL check).
    const sizeIntent = await http()
      .post(`/api/v1/tenants/${tenantId}/files/upload-intents`)
      .set(bearer(owner.accessToken))
      .send({ purpose: 'clothing', contentType: 'image/png', sizeBytes: PNG.length + 1 });
    expect(sizeIntent.status).toBe(201);
    const sizeKey = new URL(sizeIntent.body.upload.url).searchParams.get('key')!;
    await disk().put(sizeKey, PNG, { contentType: 'image/png' });
    const sizeComplete = await http()
      .post(`/api/v1/tenants/${tenantId}/files/upload-intents/${sizeIntent.body.id}/complete`)
      .set(bearer(owner.accessToken));
    expect(sizeComplete.status).toBe(422);
    expect(await disk().exists(sizeKey)).toBe(false);

    // Validation, cross-tenant access and invalid ids.
    const outsider = await signIn('apple-sub-files-direct-outsider');
    expect(
      (
        await http()
          .post(`/api/v1/tenants/${tenantId}/files/upload-intents`)
          .set(bearer(outsider.accessToken))
          .send({ purpose: 'clothing', contentType: 'image/png', sizeBytes: PNG.length })
      ).status,
    ).toBe(404);
    const badType = await http()
      .post(`/api/v1/tenants/${tenantId}/files/upload-intents`)
      .set(bearer(owner.accessToken))
      .send({ purpose: 'clothing', contentType: 'image/gif', sizeBytes: PNG.length });
    expect(badType.status).toBe(400);
    const badSize = await http()
      .post(`/api/v1/tenants/${tenantId}/files/upload-intents`)
      .set(bearer(owner.accessToken))
      .send({ purpose: 'clothing', contentType: 'image/png', sizeBytes: 0 });
    expect(badSize.status).toBe(400);
    const otherTenant = await createTenant(owner.accessToken, 'Other Direct Files');
    expect(
      (
        await http()
          .post(`/api/v1/tenants/${otherTenant}/files/upload-intents/${intentId}/complete`)
          .set(bearer(owner.accessToken))
      ).status,
    ).toBe(404);
    expect(
      (
        await http()
          .post(`/api/v1/tenants/${tenantId}/files/upload-intents/not-a-uuid/complete`)
          .set(bearer(owner.accessToken))
      ).status,
    ).toBe(400);
  });

  it('reserves quota for upload intents and releases expired intents and their objects', async () => {
    const owner = await signIn('apple-sub-files-intent-quota');
    const tenantId = await createTenant(owner.accessToken, 'Intent Quota Files');
    const override = await http()
      .put(`/api/v1/admin/tenants/${tenantId}/quota-overrides`)
      .set(bearer(adminToken))
      .send({ overrides: [{ key: 'storageBytes', value: 60 }] });
    expect(override.status).toBe(200);

    // A 50-byte PNG keeps the signature valid while filling most of the 60-byte quota.
    const padded = Buffer.concat([PNG, Buffer.alloc(50 - PNG.length)]);
    expect(padded.length).toBe(50);
    const intent = await http()
      .post(`/api/v1/tenants/${tenantId}/files/upload-intents`)
      .set(bearer(owner.accessToken))
      .send({ purpose: 'clothing', contentType: 'image/png', sizeBytes: padded.length });
    expect(intent.status).toBe(201);
    const uploadUrl = new URL(intent.body.upload.url);
    const key = uploadUrl.searchParams.get('key')!;

    // The pending intent reserves its bytes: another intent and a multipart upload are refused.
    const blockedIntent = await http()
      .post(`/api/v1/tenants/${tenantId}/files/upload-intents`)
      .set(bearer(owner.accessToken))
      .send({ purpose: 'clothing', contentType: 'image/png', sizeBytes: 20 });
    expect(blockedIntent.status).toBe(413);
    expect(blockedIntent.body).toMatchObject({ code: 'QUOTA_EXCEEDED', resource: 'storage' });
    expect((await uploadFile(owner.accessToken, tenantId, PNG)).status).toBe(413);

    // Uploading to the signed URL doesn't book usage until complete.
    const putRes = await http()
      .put(uploadUrl.pathname + uploadUrl.search)
      .set('content-type', 'image/png')
      .send(padded);
    expect(putRes.status).toBe(200);
    expect(await disk().exists(key)).toBe(true);
    expect((await storageUsage(owner.accessToken, tenantId)).usedBytes).toBe(0);

    // Expire the intent; maintenance releases the reservation and removes the unused object.
    await pool.query(
      "UPDATE file_upload_intents SET expires_at = now() - interval '1 minute' WHERE id = $1",
      [intent.body.id],
    );
    const maintenance = app.get(FilesMaintenanceService);
    expect(await maintenance.expireUploadIntents()).toBeGreaterThanOrEqual(1);
    const expiredRow = await pool.query('SELECT status FROM file_upload_intents WHERE id = $1', [intent.body.id]);
    expect(expiredRow.rows[0].status).toBe('expired');
    await vi.waitFor(async () => expect(await disk().exists(key)).toBe(false), {
      timeout: 3000,
      interval: 100,
    });

    expect(
      (
        await http()
          .post(`/api/v1/tenants/${tenantId}/files/upload-intents/${intent.body.id}/complete`)
          .set(bearer(owner.accessToken))
      ).status,
    ).toBe(409);
    // After expiry the 29-byte multipart upload fits again; 29 + 50 would exceed 60.
    expect((await uploadFile(owner.accessToken, tenantId, PNG)).status).toBe(201);
    expect((await uploadFile(owner.accessToken, tenantId, PNG)).status).toBe(413);

    // Quota lowered while an intent is pending: complete rejects with 413, cancels it and deletes the object.
    const raised = await http()
      .put(`/api/v1/admin/tenants/${tenantId}/quota-overrides`)
      .set(bearer(adminToken))
      .send({ overrides: [{ key: 'storageBytes', value: 80 }] });
    expect(raised.status).toBe(200);
    const later = await http()
      .post(`/api/v1/tenants/${tenantId}/files/upload-intents`)
      .set(bearer(owner.accessToken))
      .send({ purpose: 'clothing', contentType: 'image/png', sizeBytes: PNG.length });
    expect(later.status).toBe(201);
    const laterUrl = new URL(later.body.upload.url);
    const laterKey = laterUrl.searchParams.get('key')!;
    expect(
      (
        await http()
          .put(laterUrl.pathname + laterUrl.search)
          .set('content-type', 'image/png')
          .send(PNG)
      ).status,
    ).toBe(200);
    const lowered = await http()
      .put(`/api/v1/admin/tenants/${tenantId}/quota-overrides`)
      .set(bearer(adminToken))
      .send({ overrides: [{ key: 'storageBytes', value: 20 }] });
    expect(lowered.status).toBe(200);
    const rejected = await http()
      .post(`/api/v1/tenants/${tenantId}/files/upload-intents/${later.body.id}/complete`)
      .set(bearer(owner.accessToken));
    expect(rejected.status).toBe(413);
    expect(rejected.body).toMatchObject({ code: 'QUOTA_EXCEEDED', resource: 'storage' });
    const cancelled = await pool.query('SELECT status FROM file_upload_intents WHERE id = $1', [later.body.id]);
    expect(cancelled.rows[0].status).toBe('cancelled');
    expect(await disk().exists(laterKey)).toBe(false);
    expect((await storageUsage(owner.accessToken, tenantId)).usedBytes).toBe(PNG.length);
  });

  it('lists active files with purpose filter and keyset pagination, newest first', async () => {
    const owner = await signIn('apple-sub-files-list');
    const tenantId = await createTenant(owner.accessToken, 'List Files');

    const first = await uploadFile(owner.accessToken, tenantId, PNG, { purpose: 'clothing' });
    const second = await uploadFile(owner.accessToken, tenantId, PNG, { purpose: 'medical_visit' });
    const third = await uploadFile(owner.accessToken, tenantId, PNG, { purpose: 'clothing' });
    const fourth = await uploadFile(owner.accessToken, tenantId, PNG, { purpose: 'clothing' });
    for (const res of [first, second, third, fourth]) expect(res.status).toBe(201);

    const expected = await pool.query(
      "SELECT id FROM files WHERE tenant_id = $1 AND status = 'active' ORDER BY created_at DESC, id DESC",
      [tenantId],
    );
    const expectedIds = expected.rows.map((row: { id: string }) => row.id);
    expect(expectedIds).toHaveLength(4);

    const page1 = await http()
      .get(`/api/v1/tenants/${tenantId}/files?limit=2`)
      .set(bearer(owner.accessToken));
    expect(page1.status).toBe(200);
    expect(page1.body.data.map((file: { id: string }) => file.id)).toEqual(expectedIds.slice(0, 2));
    expect(page1.body.data.every((file: { status: string; visibility: string }) => file.status === 'active' && file.visibility === 'private')).toBe(true);
    expect(page1.body.nextCursor).toEqual(expect.any(String));

    const page2 = await http()
      .get(`/api/v1/tenants/${tenantId}/files?limit=2&cursor=${encodeURIComponent(page1.body.nextCursor)}`)
      .set(bearer(owner.accessToken));
    expect(page2.status).toBe(200);
    expect(page2.body.data.map((file: { id: string }) => file.id)).toEqual(expectedIds.slice(2));
    expect(page2.body.nextCursor).toBeNull();

    const clothing = await http()
      .get(`/api/v1/tenants/${tenantId}/files?purpose=clothing&limit=10`)
      .set(bearer(owner.accessToken));
    expect(clothing.status).toBe(200);
    expect(clothing.body.data).toHaveLength(3);
    expect(clothing.body.data.every((file: { purpose: string }) => file.purpose === 'clothing')).toBe(true);
    expect(clothing.body.nextCursor).toBeNull();

    expect(
      (await http().get(`/api/v1/tenants/${tenantId}/files?cursor=garbage`).set(bearer(owner.accessToken))).status,
    ).toBe(400);
    expect(
      (await http().get(`/api/v1/tenants/${tenantId}/files?purpose=UPPER`).set(bearer(owner.accessToken))).status,
    ).toBe(400);
    expect(
      (await http().get(`/api/v1/tenants/${tenantId}/files?limit=0`).set(bearer(owner.accessToken))).status,
    ).toBe(400);
    expect((await http().get(`/api/v1/tenants/${tenantId}/files`)).status).toBe(401);
  });

  it('enforces the storage quota with 413, releases it on delete, checks permissions and reconciles drift', async () => {
    const owner = await signIn('apple-sub-files-quota');
    const member = await signIn('apple-sub-files-quota-member');
    const admin = await signIn('apple-sub-files-quota-admin');
    const tenantId = await createTenant(owner.accessToken, 'Quota Files');
    await addMember(tenantId, member.userId, 'member');
    await addMember(tenantId, admin.userId, 'admin');

    // Free plan override: 100 bytes is enough for three 29-byte PNGs.
    const override = await http()
      .put(`/api/v1/admin/tenants/${tenantId}/quota-overrides`)
      .set(bearer(adminToken))
      .send({ overrides: [{ key: 'storageBytes', value: 100 }] });
    expect(override.status).toBe(200);
    expect(await storageUsage(owner.accessToken, tenantId)).toEqual({ usedBytes: 0, limitBytes: 100 });

    const first = await uploadFile(owner.accessToken, tenantId, PNG, { purpose: 'clothing' });
    const second = await uploadFile(owner.accessToken, tenantId, PNG, { purpose: 'clothing' });
    const third = await uploadFile(owner.accessToken, tenantId, PNG, { purpose: 'clothing' });
    for (const res of [first, second, third]) expect(res.status).toBe(201);
    expect(await storageUsage(owner.accessToken, tenantId)).toEqual({
      usedBytes: PNG.length * 3,
      limitBytes: 100,
    });

    // The fourth upload would exceed 100 bytes: 413 QUOTA_EXCEEDED (P2 contract), nothing persisted.
    const fourth = await uploadFile(owner.accessToken, tenantId, PNG, { purpose: 'clothing' });
    expect(fourth.status).toBe(413);
    expect(fourth.body).toMatchObject({
      statusCode: 413,
      message: 'Quota exceeded for storage',
      code: 'QUOTA_EXCEEDED',
      resource: 'storage',
    });
    const countAfterReject = await pool.query('SELECT count(*)::int AS count FROM files WHERE tenant_id = $1', [
      tenantId,
    ]);
    expect(countAfterReject.rows[0].count).toBe(3);
    expect((await storageUsage(owner.accessToken, tenantId)).usedBytes).toBe(PNG.length * 3);

    // Deleting the first file releases its bytes and cleans the stored object via the outbox.
    const firstUrl = await http()
      .get(`/api/v1/tenants/${tenantId}/files/${first.body.id}/url`)
      .set(bearer(owner.accessToken));
    const firstKey = new URL(firstUrl.body.url).searchParams.get('key')!;

    // Only the uploader or an admin+ may delete: another member gets 403.
    expect(
      (await http().delete(`/api/v1/tenants/${tenantId}/files/${first.body.id}`).set(bearer(member.accessToken)))
        .status,
    ).toBe(403);

    const deleted = await http()
      .delete(`/api/v1/tenants/${tenantId}/files/${first.body.id}`)
      .set(bearer(owner.accessToken));
    expect(deleted.status).toBe(204);
    expect(await storageUsage(owner.accessToken, tenantId)).toEqual({
      usedBytes: PNG.length * 2,
      limitBytes: 100,
    });
    await vi.waitFor(async () => expect(await disk().exists(firstKey)).toBe(false), {
      timeout: 3000,
      interval: 100,
    });
    // The consumer is registered under a stable name, so redeliveries are deduplicated.
    await vi.waitFor(async () => {
      const inboxRows = await pool.query("SELECT count(*)::int AS count FROM nest_outbox.inbox");
      expect(inboxRows.rows[0].count).toBeGreaterThanOrEqual(1);
    });

    // Soft-deleted files are gone from reads and deletes.
    expect(
      (await http().get(`/api/v1/tenants/${tenantId}/files/${first.body.id}/url`).set(bearer(owner.accessToken)))
        .status,
    ).toBe(404);
    expect(
      (await http().delete(`/api/v1/tenants/${tenantId}/files/${first.body.id}`).set(bearer(owner.accessToken)))
        .status,
    ).toBe(404);

    // Released bytes are usable again: 58 + 29 = 87 succeeds, the next one exceeds 100 again.
    const fifth = await uploadFile(owner.accessToken, tenantId, PNG, { purpose: 'clothing' });
    expect(fifth.status).toBe(201);
    expect((await uploadFile(owner.accessToken, tenantId, PNG, { purpose: 'clothing' })).status).toBe(413);
    const active = await pool.query(
      "SELECT id, size_bytes::int AS size FROM files WHERE tenant_id = $1 AND status = 'active' ORDER BY created_at",
      [tenantId],
    );
    expect(active.rows).toHaveLength(3);

    // An admin may delete someone else's upload, which frees room for a member upload.
    const adminDelete = await http()
      .delete(`/api/v1/tenants/${tenantId}/files/${third.body.id}`)
      .set(bearer(admin.accessToken));
    expect(adminDelete.status).toBe(204);
    const memberUpload = await uploadFile(member.accessToken, tenantId, PNG, { purpose: 'clothing' });
    expect(memberUpload.status).toBe(201);
    const memberDelete = await http()
      .delete(`/api/v1/tenants/${tenantId}/files/${memberUpload.body.id}`)
      .set(bearer(member.accessToken));
    expect(memberDelete.status).toBe(204);
    const secondDelete = await http()
      .delete(`/api/v1/tenants/${tenantId}/files/${second.body.id}`)
      .set(bearer(owner.accessToken));
    expect(secondDelete.status).toBe(204);
    expect(await storageUsage(owner.accessToken, tenantId)).toEqual({
      usedBytes: PNG.length,
      limitBytes: 100,
    });

    // Cross-tenant access is a 404, invalid ids are a 400.
    const otherTenant = await createTenant(owner.accessToken, 'Other Files');
    const otherUpload = await uploadFile(owner.accessToken, otherTenant, PNG, { purpose: 'clothing' });
    expect(otherUpload.status).toBe(201);
    expect(
      (await http().get(`/api/v1/tenants/${tenantId}/files/${otherUpload.body.id}/url`).set(bearer(owner.accessToken)))
        .status,
    ).toBe(404);
    expect(
      (await http().delete(`/api/v1/tenants/${tenantId}/files/${otherUpload.body.id}`).set(bearer(owner.accessToken)))
        .status,
    ).toBe(404);
    expect(
      (await http().get(`/api/v1/tenants/${tenantId}/files/00000000-0000-4000-8000-000000000000/url`).set(bearer(owner.accessToken)))
        .status,
    ).toBe(404);
    expect(
      (await http().get(`/api/v1/tenants/${tenantId}/files/not-a-uuid/url`).set(bearer(owner.accessToken))).status,
    ).toBe(400);
    const outsider = await signIn('apple-sub-files-quota-outsider');
    expect(
      (await http().delete(`/api/v1/tenants/${tenantId}/files/${fifth.body.id}`).set(bearer(outsider.accessToken)))
        .status,
    ).toBe(404);

    // Daily reconcile repairs a drifted counter to the sum of active files.
    const beforeReconcile = await pool.query(
      "SELECT COALESCE(SUM(size_bytes), 0)::int AS total FROM files WHERE tenant_id = $1 AND status = 'active'",
      [tenantId],
    );
    const expectedUsed = beforeReconcile.rows[0].total as number;
    expect(expectedUsed).toBe(PNG.length);
    await pool.query('UPDATE tenant_usage SET storage_bytes = 0 WHERE tenant_id = $1', [tenantId]);
    const maintenance = app.get(FilesMaintenanceService);
    expect(await maintenance.reconcileStorageUsage()).toBeGreaterThanOrEqual(1);
    expect((await storageUsage(owner.accessToken, tenantId)).usedBytes).toBe(expectedUsed);
    expect(await maintenance.reconcileStorageUsage()).toBe(0);
  });

  it('uploads, reads and removes the tenant user avatar through the legacy flat route', async () => {
    const owner = await signIn('apple-sub-files-avatar');
    const uploaded = await http()
      .post('/api/v1/users/me/avatar')
      .set(bearer(owner.accessToken))
      .attach('file', PNG, { filename: 'avatar.png', contentType: 'image/png' });
    expect(uploaded.status).toBe(200);
    expect(uploaded.body.avatarKey).toMatch(/^[0-9a-f-]{36}\.png$/);
    expect(uploaded.body.avatarUrl).toContain(uploaded.body.avatarKey);

    const me = await http().get('/api/v1/tenant/auth/me').set(bearer(owner.accessToken));
    expect(me.status).toBe(200);
    expect(me.body.avatarKey).toBe(uploaded.body.avatarKey);

    // A flat key is only served while an active user still references it.
    expect((await http().get('/api/v1/files/00000000-0000-4000-8000-000000000000.png')).status).toBe(404);
    const served = await http().get(`/api/v1/files/${uploaded.body.avatarKey}`);
    expect(served.status).toBe(200);
    expect(served.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(Buffer.compare(served.body, PNG)).toBe(0);

    const removed = await http().delete('/api/v1/users/me/avatar').set(bearer(owner.accessToken));
    expect(removed.status).toBe(200);
    expect(removed.body.avatarKey).toBeNull();
    expect(removed.body.avatarUrl).toBeNull();

    const gone = await http().get(`/api/v1/files/${uploaded.body.avatarKey}`);
    expect(gone.status).toBe(404);
  });
});