import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Mailer, type MailSendOptions } from '@nestjs/mail';
import { ThrottlerStorageService, getStorageToken } from '@nestjs/throttler';
import request from 'supertest';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { resolve } from 'node:path';
import { rmSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/modules/auth/auth.service.js';
import { AppPasswordResetHandler } from '../src/modules/auth/handlers/password-reset.handler.js';
import { configureApp } from '../src/bootstrap.js';

const WEB_ORIGIN = 'http://localhost:5180';
const PASSWORD = 'correct horse battery';

const TABLES = [
  'users',
  'notes',
  'sessions',
  'refresh_tokens',
  'mfa_authenticators',
  'mfa_recovery_codes',
  'mfa_failures',
  'magic_links',
  'oidc_logins',
  'email_tokens',
];

const tokenFrom = (text: string | undefined): string => {
  const match = text?.match(/[?&]token=([A-Za-z0-9_-]+)/);
  if (!match) {
    throw new Error(`No token in mail: ${text}`);
  }
  return match[1];
};

describe('API (e2e)', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let sent: MailSendOptions[];

  /**
   * Cookie jar kept by hand: the session cookie is `Secure` (the `__Host-` prefix
   * requires it), and supertest's jar would not resend it over plain http.
   */
  let cookieJar = '';

  const rememberCookies = (res: request.Response): request.Response => {
    const setCookies = (res.headers['set-cookie'] ?? []) as unknown as string[];
    for (const raw of setCookies) {
      const pair = raw.split(';')[0];
      const name = pair.slice(0, pair.indexOf('='));
      const jar = Object.fromEntries(
        cookieJar
          .split('; ')
          .filter(Boolean)
          .map((entry) => [entry.slice(0, entry.indexOf('=')), entry.slice(entry.indexOf('=') + 1)]),
      );
      jar[name] = pair.slice(name.length + 1);
      cookieJar = Object.entries(jar)
        .map(([key, value]) => `${key}=${value}`)
        .join('; ');
    }
    return res;
  };

  /** Sends a request as the current browser (Origin + cookie jar). */
  const asUser = async (method: 'get' | 'post' | 'patch' | 'delete', path: string, body?: object) => {
    let pending = request(app.getHttpServer())[method](path).set('Origin', WEB_ORIGIN);
    if (cookieJar) {
      pending = pending.set('Cookie', cookieJar);
    }
    if (body !== undefined) {
      pending = pending.send(body);
    }
    return rememberCookies(await pending);
  };

  /** Sends a request without cookies, as another browser or a curl client. */
  const anonymous = async (method: 'get' | 'post' | 'patch' | 'delete', path: string, body?: object) => {
    let pending = request(app.getHttpServer())[method](path).set('Origin', WEB_ORIGIN);
    if (body !== undefined) {
      pending = pending.send(body);
    }
    return pending;
  };

  /** Registers a user in the shared jar and returns the sign-up response. */
  const signUp = async (email = 'ada@example.com') => {
    const res = await asUser('post', '/api/v1/auth/sign-up', {
      email,
      password: PASSWORD,
      displayName: 'Ada',
    });
    expect(res.status).toBe(201);
    return res;
  };

  beforeAll(async () => {
    sent = [];

    // Migrations first: the outbox store refuses to start on an unmigrated schema.
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    const db = drizzle(pool);
    await migrate(db, { migrationsFolder: resolve(import.meta.dirname, '../drizzle') });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    const mailer = app.get(Mailer);
    const capture = async (message: MailSendOptions) => {
      sent.push(message);
      return { messageId: `test-${sent.length}`, accepted: [String(message.to)], rejected: [] } as never;
    };
    vi.spyOn(mailer, 'send').mockImplementation(capture as never);
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    if (process.env.STORAGE_LOCAL_DIR) {
      rmSync(process.env.STORAGE_LOCAL_DIR, { recursive: true, force: true });
    }
  });

  beforeEach(async () => {
    cookieJar = '';
    sent.length = 0;
    const throttler = app.get<ThrottlerStorageService>(getStorageToken());
    throttler.storage.clear();
    (throttler as unknown as { hitExpirations: Map<string, unknown> }).hitExpirations.clear();
    await pool.query(`TRUNCATE TABLE ${TABLES.join(', ')} RESTART IDENTITY CASCADE`);
    await pool.query(
      'TRUNCATE TABLE nest_outbox.messages, nest_outbox.dead_letters, nest_outbox.inbox RESTART IDENTITY',
    );
  });

  describe('web origins', () => {
    it('accepts every configured origin for CORS and CSRF, and nothing else', async () => {
      const second = 'https://admin.mypandora.test';
      const preflight = await request(app.getHttpServer())
        .options('/api/v1/auth/me')
        .set('Origin', second)
        .set('Access-Control-Request-Method', 'GET');
      expect(preflight.headers['access-control-allow-origin']).toBe(second);
      expect(preflight.headers['access-control-allow-credentials']).toBe('true');

      const trusted = await request(app.getHttpServer())
        .post('/api/v1/auth/sign-in')
        .set('Origin', second)
        .send({ email: 'nobody@example.com', password: PASSWORD });
      expect(trusted.status).toBe(401);

      const untrusted = await request(app.getHttpServer())
        .post('/api/v1/auth/sign-in')
        .set('Origin', 'https://evil.example')
        .send({ email: 'nobody@example.com', password: PASSWORD });
      expect(untrusted.status).toBe(403);
    });
  });

  describe('health', () => {
    it('is public and reports database connectivity', async () => {
      const res = await anonymous('get', '/api/v1/health');
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ status: 'ok', database: 'up' });
    });
  });

  describe('auth', () => {
    it('rejects unauthenticated access to protected routes', async () => {
      expect((await anonymous('get', '/api/v1/auth/me')).status).toBe(401);
      expect((await anonymous('get', '/api/v1/notes')).status).toBe(401);
    });

    it('signs up with a session cookie, verifies email once, and signs out', async () => {
      const signUpRes = await asUser('post', '/api/v1/auth/sign-up', {
        email: '  Ada@Example.com  ',
        password: PASSWORD,
        displayName: 'Ada',
      });
      expect(signUpRes.status).toBe(201);
      expect(signUpRes.body).toMatchObject({ email: 'ada@example.com', emailVerified: false });
      expect(signUpRes.body).not.toHaveProperty('passwordHash');
      expect(cookieJar).toContain('__Host-sid=');

      const me = await asUser('get', '/api/v1/auth/me');
      expect(me.status).toBe(200);
      expect(me.body.email).toBe('ada@example.com');

      expect(sent).toHaveLength(1);
      expect(sent[0].subject).toContain('Verify');
      const token = tokenFrom(sent[0].text);

      expect((await asUser('post', '/api/v1/auth/email/verify', { token })).status).toBe(200);
      const verified = await asUser('get', '/api/v1/auth/me');
      expect(verified.body.emailVerified).toBe(true);

      // Single use.
      expect((await asUser('post', '/api/v1/auth/email/verify', { token })).status).toBe(400);

      const listed = await asUser('get', '/api/v1/auth/sessions');
      expect(listed.status).toBe(200);
      expect(listed.body).toHaveLength(1);

      expect((await asUser('post', '/api/v1/auth/sign-out', {})).status).toBe(200);
      expect((await asUser('get', '/api/v1/auth/me')).status).toBe(401);
    });

    it('rejects duplicate emails and weak passwords', async () => {
      await signUp();
      cookieJar = '';

      const duplicate = await anonymous('post', '/api/v1/auth/sign-up', {
        email: 'ada@example.com',
        password: PASSWORD,
      });
      expect(duplicate.status).toBe(409);

      const weak = await anonymous('post', '/api/v1/auth/sign-up', {
        email: 'grace@example.com',
        password: 'short',
      });
      expect(weak.status).toBe(422);
      expect(weak.body.errors).toHaveProperty('password');
    });

    it('signs in, rejects bad credentials, and refuses cross-origin posts (CSRF)', async () => {
      await signUp();
      expect((await asUser('post', '/api/v1/auth/sign-out', {})).status).toBe(200);

      expect(
        (
          await anonymous('post', '/api/v1/auth/sign-in', {
            email: 'ada@example.com',
            password: 'wrong password',
          })
        ).status,
      ).toBe(401);

      expect(
        (await anonymous('post', '/api/v1/auth/sign-in', { email: 'ada@example.com', password: PASSWORD }))
          .status,
      ).toBe(200);

      const evil = await request(app.getHttpServer())
        .post('/api/v1/auth/sign-in')
        .set('Origin', 'https://evil.example')
        .send({ email: 'ada@example.com', password: PASSWORD });
      expect(evil.status).toBe(403);
    });

    it('stops a disabled account from signing in or using existing sessions and tokens', async () => {
      await signUp();
      const issued = await anonymous('post', '/api/v1/auth/token', {
        email: 'ada@example.com',
        password: PASSWORD,
      });
      expect(issued.status).toBe(200);
      const accessToken = issued.body.accessToken as string;

      await pool.query("UPDATE users SET disabled_at = now() WHERE email = 'ada@example.com'");

      expect((await asUser('get', '/api/v1/auth/me')).status).toBe(401);
      const bearer = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${accessToken}`);
      expect(bearer.status).toBe(401);
      expect(
        (await anonymous('post', '/api/v1/auth/sign-in', { email: 'ada@example.com', password: PASSWORD }))
          .status,
      ).toBe(401);
    });

    it('resets the password with an emailed token and signs the user in', async () => {
      await signUp();
      const verificationMails = sent.length;
      cookieJar = '';

      const forgot = await anonymous('post', '/api/v1/auth/password/forgot', { email: 'ada@example.com' });
      expect(forgot.status).toBe(202);
      await vi.waitFor(() => expect(sent).toHaveLength(verificationMails + 1));
      const token = tokenFrom(sent.at(-1)?.text);

      // Unknown emails get the same answer and send nothing.
      const unknown = await anonymous('post', '/api/v1/auth/password/forgot', {
        email: 'nobody@example.com',
      });
      expect(unknown.status).toBe(202);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(sent).toHaveLength(verificationMails + 1);

      const newPassword = 'a brand new passphrase';
      const reset = await asUser('post', '/api/v1/auth/password/reset', { token, password: newPassword });
      expect(reset.status).toBe(200);
      expect(reset.body.email).toBe('ada@example.com');

      // The reset signed the browser in.
      expect((await asUser('get', '/api/v1/auth/me')).status).toBe(200);

      // The token is single use and the old password is gone.
      expect(
        (await anonymous('post', '/api/v1/auth/password/reset', { token, password: 'another passphrase' }))
          .status,
      ).toBe(400);
      cookieJar = '';
      expect(
        (await anonymous('post', '/api/v1/auth/sign-in', { email: 'ada@example.com', password: PASSWORD }))
          .status,
      ).toBe(401);
      expect(
        (await anonymous('post', '/api/v1/auth/sign-in', { email: 'ada@example.com', password: newPassword }))
          .status,
      ).toBe(200);
    });

    it('keeps disabled accounts out of password reset and magic-link sign-in', async () => {
      await signUp();
      cookieJar = '';
      await anonymous('post', '/api/v1/auth/password/forgot', { email: 'ada@example.com' });
      await vi.waitFor(() => expect(sent.length).toBeGreaterThan(1));
      const resetToken = tokenFrom(sent.at(-1)?.text);

      const sessionCount = async () =>
        (
          await pool.query(
            "SELECT count(*)::int AS n FROM sessions WHERE user_id = (SELECT id::text FROM users WHERE email = 'ada@example.com')",
          )
        ).rows[0].n as number;
      const before = await sessionCount();

      await pool.query("UPDATE users SET disabled_at = now() WHERE email = 'ada@example.com'");
      const reset = await anonymous('post', '/api/v1/auth/password/reset', {
        token: resetToken,
        password: 'a brand new passphrase',
      });
      expect(reset.status).toBe(400);
      expect(await sessionCount()).toBe(before);

      await pool.query("UPDATE users SET disabled_at = NULL WHERE email = 'ada@example.com'");
      // The refused reset changed nothing: the old password still works.
      const signedIn = await anonymous('post', '/api/v1/auth/sign-in', {
        email: 'ada@example.com',
        password: PASSWORD,
      });
      expect(signedIn.status).toBe(200);
    });

    it('keeps a reset that loses the race against a disable from signing in', async () => {
      await signUp();
      cookieJar = '';
      await anonymous('post', '/api/v1/auth/password/forgot', { email: 'ada@example.com' });
      await vi.waitFor(() => expect(sent.length).toBeGreaterThan(1));
      const token = tokenFrom(sent.at(-1)?.text);

      // The account is disabled after the handler found it, before the reset completes.
      const handler = app.get(AppPasswordResetHandler);
      const found = await handler.findUser('ada@example.com');
      await pool.query("UPDATE users SET disabled_at = now() WHERE email = 'ada@example.com'");
      vi.spyOn(handler, 'findUser').mockResolvedValueOnce(found);

      const newPassword = 'a raced passphrase';
      expect(
        (await anonymous('post', '/api/v1/auth/password/reset', { token, password: newPassword })).status,
      ).toBe(400);

      await pool.query("UPDATE users SET disabled_at = NULL WHERE email = 'ada@example.com'");
      const signedIn = await anonymous('post', '/api/v1/auth/sign-in', {
        email: 'ada@example.com',
        password: newPassword,
      });
      expect(signedIn.status).toBe(200);
      const sessions = await request(app.getHttpServer())
        .get('/api/v1/auth/sessions')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', signedIn.headers['set-cookie'][0].split(';')[0]);
      expect(sessions.body).toHaveLength(1);
    });

    it('refuses a magic link for an account disabled after the link was sent', async () => {
      await asUser('post', '/api/v1/auth/magic-link', { email: 'grace@example.com' });
      await vi.waitFor(() => expect(sent).toHaveLength(1));
      const first = tokenFrom(sent[0].text);
      expect((await asUser('post', '/api/v1/auth/magic-link/consume', { token: first })).status).toBe(200);
      cookieJar = '';

      await asUser('post', '/api/v1/auth/magic-link', { email: 'grace@example.com' });
      await vi.waitFor(() => expect(sent).toHaveLength(2));
      const second = tokenFrom(sent[1].text);
      await pool.query("UPDATE users SET disabled_at = now() WHERE email = 'grace@example.com'");

      expect((await asUser('post', '/api/v1/auth/magic-link/consume', { token: second })).status).toBe(400);
      expect((await asUser('get', '/api/v1/auth/me')).status).toBe(401);
    });

    it('signs in (and signs up) with a browser-bound magic link', async () => {
      expect((await asUser('post', '/api/v1/auth/magic-link', { email: 'grace@example.com' })).status).toBe(
        202,
      );
      await vi.waitFor(() => expect(sent).toHaveLength(1));
      const token = tokenFrom(sent[0].text);

      // Another browser cannot use the link.
      expect((await anonymous('post', '/api/v1/auth/magic-link/consume', { token })).status).toBe(401);

      const consumed = await asUser('post', '/api/v1/auth/magic-link/consume', { token });
      expect(consumed.status).toBe(200);
      expect(consumed.body).toMatchObject({ email: 'grace@example.com', emailVerified: true });

      const me = await asUser('get', '/api/v1/auth/me');
      expect(me.status).toBe(200);
      expect(me.body.email).toBe('grace@example.com');
    });

    it('issues bearer tokens, rotates refresh tokens and revokes the family on reuse', async () => {
      await signUp();
      cookieJar = '';
      const issued = await anonymous('post', '/api/v1/auth/token', {
        email: 'ada@example.com',
        password: PASSWORD,
      });
      expect(issued.status).toBe(200);
      expect(issued.body.accessToken).toEqual(expect.any(String));
      expect(issued.body.expiresIn).toBeGreaterThan(0);

      const bearer = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${issued.body.accessToken}`);
      expect(bearer.status).toBe(200);

      const rotated = await anonymous('post', '/api/v1/auth/token/refresh', {
        refreshToken: issued.body.refreshToken,
      });
      expect(rotated.status).toBe(200);
      expect(rotated.body.refreshToken).not.toBe(issued.body.refreshToken);

      // Reusing the old token fails and revokes the new one too.
      expect(
        (await anonymous('post', '/api/v1/auth/token/refresh', { refreshToken: issued.body.refreshToken }))
          .status,
      ).toBe(401);
      expect(
        (await anonymous('post', '/api/v1/auth/token/refresh', { refreshToken: rotated.body.refreshToken }))
          .status,
      ).toBe(401);
    });
  });

  describe('notes + outbox', () => {
    it('lets a user CRUD their own notes, paginate/search, and emit an outbox event', async () => {
      await signUp('ada@example.com');
      const adaJar = cookieJar;
      cookieJar = '';
      await signUp('grace@example.com');
      const graceJar = cookieJar;

      cookieJar = adaJar;
      const created = await asUser('post', '/api/v1/notes', { title: 'First note', content: 'hello outbox' });
      expect(created.status).toBe(201);
      const noteId = created.body.id;

      // The transactional outbox message is relayed and recorded in the handler's inbox.
      await vi.waitFor(async () => {
        const { rows } = await pool.query(
          "SELECT count(*)::int AS count FROM nest_outbox.inbox WHERE consumer = 'notes-audit-log'",
        );
        expect(rows[0].count).toBe(1);
      });

      const pending = await pool.query(
        'SELECT count(*)::int AS count FROM nest_outbox.messages WHERE topic = $1',
        ['note.created'],
      );
      expect(pending.rows[0].count).toBe(0);

      const list = await asUser('get', '/api/v1/notes?page=1&limit=10&search=OUTBOX');
      expect(list.status).toBe(200);
      expect(list.body).toMatchObject({ total: 1, page: 1, limit: 10, hasNextPage: false });
      expect(list.body.data[0].id).toBe(noteId);

      const updated = await asUser('patch', `/api/v1/notes/${noteId}`, { title: 'Updated note' });
      expect(updated.status).toBe(200);
      expect(updated.body.title).toBe('Updated note');

      // Another user cannot read, update or delete it.
      cookieJar = graceJar;
      expect((await asUser('get', `/api/v1/notes/${noteId}`)).status).toBe(404);
      expect((await asUser('patch', `/api/v1/notes/${noteId}`, { title: 'Stolen' })).status).toBe(404);
      expect((await asUser('delete', `/api/v1/notes/${noteId}`)).status).toBe(404);

      cookieJar = adaJar;
      expect((await asUser('delete', `/api/v1/notes/${noteId}`)).status).toBe(204);
      expect((await asUser('get', `/api/v1/notes/${noteId}`)).status).toBe(404);
    });

    it('returns a stable 422 validation envelope', async () => {
      await signUp();
      const res = await asUser('post', '/api/v1/notes', { title: '' });
      expect(res.status).toBe(422);
      expect(res.body.errors).toEqual({ title: 'title must be longer than or equal to 1 characters' });
    });
  });

  describe('admin', () => {
    /** Creates an admin and a plain user; leaves `cookieJar` on the admin session. */
    const setupUsers = async () => {
      const ada = await signUp('ada@example.com');
      await pool.query("UPDATE users SET roles = '{user,admin}' WHERE id = $1", [ada.body.id]);
      const adminJar = cookieJar;
      cookieJar = '';
      const grace = await signUp('grace@example.com');
      const userJar = cookieJar;
      cookieJar = adminJar;
      return { adminId: ada.body.id as string, userId: grace.body.id as string, adminJar, userJar };
    };

    const outboxTopics = async () => {
      const { rows } = await pool.query<{ topic: string }>('SELECT topic FROM nest_outbox.messages');
      return rows.map((row) => row.topic);
    };

    it('answers 401 to guests and 403 to plain users', async () => {
      const { userJar } = await setupUsers();
      expect((await anonymous('get', '/api/v1/admin/users')).status).toBe(401);

      cookieJar = userJar;
      expect((await asUser('get', '/api/v1/admin/users')).status).toBe(403);
      expect(
        (
          await asUser('patch', `/api/v1/admin/users/${'0'.repeat(8)}-0000-4000-8000-000000000000/status`, {
            disabled: true,
          })
        ).status,
      ).toBe(403);
    });

    it('lists, searches and pages users without leaking password hashes', async () => {
      await setupUsers();
      const res = await asUser('get', '/api/v1/admin/users?search=grace&limit=1');
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ total: 1, page: 1, limit: 1, hasNextPage: false });
      expect(res.body.data[0]).toMatchObject({
        email: 'grace@example.com',
        roles: ['user'],
        disabledAt: null,
      });
      expect(res.body.data[0]).not.toHaveProperty('passwordHash');
    });

    it('changes roles in one transaction with an outbox message', async () => {
      const { userId } = await setupUsers();
      const res = await asUser('patch', `/api/v1/admin/users/${userId}/roles`, { roles: ['user', 'admin'] });
      expect(res.status).toBe(200);
      expect(res.body.roles).toEqual(['user', 'admin']);
      expect(await outboxTopics()).toContain('user.role_changed');
    });

    it('refuses to demote yourself and validates the role list', async () => {
      const { adminId } = await setupUsers();
      const self = await asUser('patch', `/api/v1/admin/users/${adminId}/roles`, { roles: ['user'] });
      expect(self.status).toBe(400);
      expect(self.body.message).toBe('Cannot demote or disable yourself');

      const invalid = await asUser('patch', `/api/v1/admin/users/${adminId}/roles`, {
        roles: ['admin', 'admin'],
      });
      expect(invalid.status).toBe(422);
    });

    it('disables a user, revokes their sessions, and re-enables them', async () => {
      const { userId, userJar, adminJar } = await setupUsers();
      const disabled = await asUser('patch', `/api/v1/admin/users/${userId}/status`, { disabled: true });
      expect(disabled.status).toBe(200);
      expect(disabled.body.disabledAt).not.toBeNull();

      cookieJar = userJar;
      expect((await asUser('get', '/api/v1/auth/me')).status).toBe(401);
      expect(
        (await anonymous('post', '/api/v1/auth/sign-in', { email: 'grace@example.com', password: PASSWORD }))
          .status,
      ).toBe(401);

      cookieJar = adminJar;
      const enabled = await asUser('patch', `/api/v1/admin/users/${userId}/status`, { disabled: false });
      expect(enabled.status).toBe(200);
      expect(enabled.body.disabledAt).toBeNull();
      expect(await outboxTopics()).toEqual(expect.arrayContaining(['user.status_changed']));
    });

    it('refuses to disable yourself', async () => {
      const { adminId } = await setupUsers();
      const res = await asUser('patch', `/api/v1/admin/users/${adminId}/status`, { disabled: true });
      expect(res.status).toBe(400);
      expect(res.body.message).toBe('Cannot demote or disable yourself');
    });

    it('never leaves the admin pool empty, even when two admins act at once', async () => {
      const { adminId, userId, adminJar, userJar } = await setupUsers();
      await pool.query("UPDATE users SET roles = '{user,admin}' WHERE id = $1", [userId]);
      const send = (jar: string, target: string) =>
        request(app.getHttpServer())
          .patch(`/api/v1/admin/users/${target}/status`)
          .set('Origin', WEB_ORIGIN)
          .set('Cookie', jar)
          .send({ disabled: true });
      const [first, second] = await Promise.all([send(adminJar, userId), send(userJar, adminId)]);
      expect([first.status, second.status].sort()).toEqual([200, 400]);
      const active = await pool.query(
        "SELECT count(*)::int AS n FROM users WHERE roles @> '{admin}' AND disabled_at IS NULL",
      );
      expect(active.rows[0].n).toBe(1);
    });

    it('reports a disable as done even when revoking its sessions fails', async () => {
      const { userId, userJar, adminJar } = await setupUsers();
      const auth = app.get(AuthService);
      vi.spyOn(auth, 'signOutEverywhere').mockRejectedValueOnce(new Error('revocation store down'));

      cookieJar = adminJar;
      const res = await asUser('patch', `/api/v1/admin/users/${userId}/status`, { disabled: true });
      expect(res.status).toBe(200);
      expect(res.body.disabledAt).not.toBeNull();

      cookieJar = userJar;
      expect((await asUser('get', '/api/v1/auth/me')).status).toBe(401);
    });

    it('matches search text literally, not as LIKE wildcards', async () => {
      await setupUsers();
      expect((await asUser('get', '/api/v1/admin/users?search=%25')).body.total).toBe(0);
      expect((await asUser('get', '/api/v1/admin/users?search=_')).body.total).toBe(0);
      expect((await asUser('get', '/api/v1/admin/users?search=ada@example.com')).body.total).toBe(1);
    });

    it('answers 404 for unknown users', async () => {
      await setupUsers();
      const res = await asUser('patch', '/api/v1/admin/users/00000000-0000-4000-8000-000000000000/roles', {
        roles: ['user'],
      });
      expect(res.status).toBe(404);
    });
  });

  describe('files', () => {
    const PNG = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    const FILES_MAX_SIZE = 5 * 1024 * 1024;

    const uploadFile = (body: Buffer, filename = 'avatar.png', contentType = 'image/png') => {
      let pending = request(app.getHttpServer())
        .post('/api/v1/files')
        .set('Origin', WEB_ORIGIN);
      if (cookieJar) pending = pending.set('Cookie', cookieJar);
      return pending.attach('file', body, { filename, contentType });
    };

    it('requires sign-in to upload', async () => {
      const res = await uploadFile(PNG);
      expect(res.status).toBe(401);
    });

    it('uploads a real PNG with a UUID key and serves it inline across origins', async () => {
      await signUp();
      const uploaded = await uploadFile(PNG);
      expect(uploaded.status).toBe(201);
      expect(uploaded.body.key).toMatch(/^[0-9a-f-]+\.png$/);
      expect(uploaded.body.contentType).toBe('image/png');
      expect(uploaded.body.size).toBe(PNG.length);
      expect(uploaded.body.url).toBe(`http://localhost:4100/api/v1/files/${uploaded.body.key}`);

      const served = await request(app.getHttpServer()).get(new URL(uploaded.body.url).pathname);
      expect(served.status).toBe(200);
      expect(served.headers['content-type']).toBe('image/png');
      expect(served.headers['x-content-type-options']).toBe('nosniff');
      expect(served.headers['cross-origin-resource-policy']).toBe('cross-origin');
      expect(served.headers['cache-control']).toContain('immutable');
      expect(served.body).toEqual(PNG);
    });

    it('rejects a file whose bytes do not match its declared image type', async () => {
      await signUp();
      const res = await uploadFile(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'fake.png');
      expect(res.status).toBe(415);
    });

    it('rejects files over the size limit before writing them', async () => {
      await signUp();
      const res = await uploadFile(Buffer.concat([PNG, Buffer.alloc(FILES_MAX_SIZE + 1)]));
      expect(res.status).toBe(413);
    });

    it('answers 404 for an unknown key', async () => {
      const res = await request(app.getHttpServer()).get('/api/v1/files/does-not-exist.png');
      expect(res.status).toBe(404);
    });
  });

  describe('avatar', () => {
    const PNG = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    const AVATAR_MAX_SIZE = 2 * 1024 * 1024;

    const uploadAvatar = (body: Buffer = PNG, filename = 'avatar.png', contentType = 'image/png') => {
      let pending = request(app.getHttpServer())
        .post('/api/v1/users/me/avatar')
        .set('Origin', WEB_ORIGIN);
      if (cookieJar) pending = pending.set('Cookie', cookieJar);
      return pending.attach('file', body, { filename, contentType });
    };

    it('sets avatarKey/avatarUrl across /auth/me and the admin user list', async () => {
      await signUp();
      const uploaded = await uploadAvatar();
      expect(uploaded.status).toBe(200);
      expect(uploaded.body.avatarKey).toMatch(/^[0-9a-f-]+\.png$/);
      expect(uploaded.body.avatarUrl).toBe(
        `http://localhost:4100/api/v1/files/${uploaded.body.avatarKey}`,
      );

      const me = await asUser('get', '/api/v1/auth/me');
      expect(me.body.avatarKey).toBe(uploaded.body.avatarKey);
      expect(me.body.avatarUrl).toBe(uploaded.body.avatarUrl);

      await pool.query("UPDATE users SET roles = '{user,admin}' WHERE id = $1", [me.body.id]);
      const list = await asUser('get', '/api/v1/admin/users');
      expect(list.body.data[0].avatarKey).toBe(uploaded.body.avatarKey);
      expect(list.body.data[0].avatarUrl).toBe(uploaded.body.avatarUrl);
    });

    it('deletes the previous avatar file when replacing it', async () => {
      await signUp();
      const first = await uploadAvatar();
      expect(first.status).toBe(200);
      const second = await uploadAvatar();
      expect(second.status).toBe(200);
      expect(second.body.avatarKey).not.toBe(first.body.avatarKey);

      const oldFile = await request(app.getHttpServer()).get(`/api/v1/files/${first.body.avatarKey}`);
      expect(oldFile.status).toBe(404);
      const newFile = await request(app.getHttpServer()).get(`/api/v1/files/${second.body.avatarKey}`);
      expect(newFile.status).toBe(200);
    });

    it('clears the avatar and deletes the file on removal', async () => {
      await signUp();
      const uploaded = await uploadAvatar();
      expect(uploaded.status).toBe(200);

      const removed = await asUser('delete', '/api/v1/users/me/avatar');
      expect(removed.status).toBe(200);
      expect(removed.body.avatarKey).toBeNull();
      expect(removed.body.avatarUrl).toBeNull();
      expect((await asUser('get', '/api/v1/auth/me')).body.avatarKey).toBeNull();
      expect(
        (await request(app.getHttpServer()).get(`/api/v1/files/${uploaded.body.avatarKey}`)).status,
      ).toBe(404);
    });

    it('rejects a non-image file without changing the avatar', async () => {
      await signUp();
      const current = await uploadAvatar();
      const currentKey = current.body.avatarKey;

      const bad = await uploadAvatar(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'bad.png');
      expect(bad.status).toBe(415);
      const me = await asUser('get', '/api/v1/auth/me');
      expect(me.body.avatarKey).toBe(currentKey);
    });

    it('rejects avatars over the size limit', async () => {
      await signUp();
      const res = await uploadAvatar(Buffer.concat([PNG, Buffer.alloc(AVATAR_MAX_SIZE + 1)]));
      expect(res.status).toBe(413);
    });

    it('requires sign-in to change the avatar', async () => {
      const res = await uploadAvatar();
      expect(res.status).toBe(401);
    });
  });
});
