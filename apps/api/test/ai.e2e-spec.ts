import { resolve } from 'node:path';
import { HttpException, type INestApplication } from '@nestjs/common';
import { PasswordHasher, TokenService } from '@nestjs/authentication';
import { Test } from '@nestjs/testing';
import {
  FakeModel,
  overrideModels,
  providerError,
  type FakeAnswer,
  type FakeModelCall,
} from '@nestjs/ai/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/bootstrap.js';
import { AiGatewayService } from '../src/modules/ai/ai-gateway.service.js';
import { AiKeyCipher } from '../src/modules/ai/ai-key-cipher.js';
import { AiMeterService } from '../src/modules/ai/ai-meter.service.js';
import { AiProviderModelFactory } from '../src/modules/ai/ai-model.factory.js';
import { aiPeriodOf } from '../src/modules/entitlements/entitlement-quota.js';
import { AppleIdTokenVerifier } from '../src/modules/tenant-auth/apple-id-token.verifier.js';

const TABLES = [
  'public.audit_events',
  'public.ai_usage_events',
  'public.ai_features',
  'public.ai_providers',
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
const ADMIN_EMAIL = 'admin@example.com';
const ADMIN_PASSWORD = 'correct horse battery';
const PROVIDER_API_KEY = 'sk-baseline-provider-1234';
// Matches process.env.AI_KEY_ENCRYPTION_SECRET in test/setup-env.ts.
const ENCRYPTION_KEY = Buffer.alloc(32, 7);

const summarySchema = z.object({
  total: z.number(),
  items: z.array(z.string()),
});

interface SignedIn {
  userId: string;
  accessToken: string;
}

const expectHttpError = async (promise: Promise<unknown>) => {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(HttpException);
  const exception = error as HttpException;
  return { status: exception.getStatus(), body: exception.getResponse() as Record<string, unknown> };
};

describe('AI gateway, provider admin and usage metering (e2e)', () => {
  let app: INestApplication;
  let pool: pg.Pool;
  let tokenService: TokenService;
  let adminToken: string;
  let baselineProviderId: string;
  let gateway: AiGatewayService;
  let fake: FakeModel;
  let fakeResponder: FakeAnswer;
  const cipher = new AiKeyCipher(ENCRYPTION_KEY);

  const http = () => request(app.getHttpServer());
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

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

  const setQuotaOverrides = async (tenantId: string, overrides: Array<{ key: string; value: number }>) => {
    const res = await http()
      .put(`/api/v1/admin/tenants/${tenantId}/quota-overrides`)
      .set(bearer(adminToken))
      .send({ overrides });
    expect(res.status).toBe(200);
  };

  const seedBaselineProvider = async (): Promise<void> => {
    const encrypted = cipher.encrypt(PROVIDER_API_KEY);
    const provider = await pool.query(
      `INSERT INTO ai_providers (name, kind, base_url, api_key_ciphertext, api_key_last4, enabled)
       VALUES ('Fake Provider', 'openai-compatible', 'https://api.example.com/v1', $1, $2, true)
       RETURNING id`,
      [encrypted.ciphertext, encrypted.last4],
    );
    baselineProviderId = provider.rows[0].id as string;
    await pool.query(
      `INSERT INTO ai_features (code, provider_id, model, max_output_tokens, timeout_ms, enabled) VALUES
        ('receipt_parse', $1, 'receipt-model', 500, 5000, true),
        ('medical_episode_group', $1, 'medical-model', 500, 5000, true),
        ('default', $1, 'default-model', 500, 5000, true)`,
      [baselineProviderId],
    );
  };

  const eventsOf = async (tenantId: string) => {
    const res = await pool.query(
      `SELECT feature, provider, model, status, input_tokens, output_tokens, total_tokens, latency_ms,
              request_id, error_code
       FROM ai_usage_events WHERE tenant_id = $1 ORDER BY created_at, id`,
      [tenantId],
    );
    return res.rows as Array<{
      feature: string;
      provider: string | null;
      model: string | null;
      status: string;
      input_tokens: number;
      output_tokens: number;
      total_tokens: number;
      latency_ms: number | null;
      request_id: string | null;
      error_code: string | null;
    }>;
  };

  const countersOf = async (tenantId: string) => {
    const res = await pool.query(
      `SELECT feature, calls, input_tokens, output_tokens, total_tokens
       FROM ai_usage_counters WHERE tenant_id = $1 ORDER BY feature`,
      [tenantId],
    );
    // bigint columns come back as strings from the raw pg driver.
    return res.rows.map((row) => ({
      feature: row.feature as string,
      calls: Number(row.calls),
      input_tokens: Number(row.input_tokens),
      output_tokens: Number(row.output_tokens),
      total_tokens: Number(row.total_tokens),
    }));
  };

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    await migrate(drizzle(pool), { migrationsFolder: resolve(process.cwd(), 'drizzle') });
    await pool.query(`TRUNCATE ${TABLES.join(', ')} CASCADE`);
    // The model registry is built once at startup, so baseline providers/features must exist first.
    await seedBaselineProvider();

    fake = new FakeModel((call: FakeModelCall) => {
      const answer = typeof fakeResponder === 'function' ? fakeResponder(call) : fakeResponder;
      return answer;
    }, { provider: 'fake', modelId: 'fake-model' });

    const builder = Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AppleIdTokenVerifier)
      .useValue({
        verify: vi.fn(async (token: string) => ({ sub: token, email: `${token}@example.com` })),
      })
      .overrideProvider(AiProviderModelFactory)
      .useValue({ create: vi.fn(() => fake) });
    overrideModels(builder, {
      default: fake,
      receipt_parse: fake,
      medical_episode_group: fake,
    });

    const moduleRef = await builder.compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    tokenService = app.get(TokenService);
    gateway = app.get(AiGatewayService);
  });

  beforeEach(async () => {
    await pool.query(`TRUNCATE ${TABLES.join(', ')} CASCADE`);
    await seedBaselineProvider();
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
    fakeResponder = 'OK';
    fake.calls.length = 0;
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('manages providers with encrypted write-only keys, features and a provider test', async () => {
    const owner = await signIn('apple-sub-ai-admin');
    expect((await http().get('/api/v1/admin/ai-providers')).status).toBe(401);
    expect((await http().get('/api/v1/admin/ai-providers').set(bearer(owner.accessToken))).status).toBe(401);

    const listed = await http().get('/api/v1/admin/ai-providers').set(bearer(adminToken));
    expect(listed.status).toBe(200);
    expect(listed.body).toHaveLength(1);
    expect(listed.body[0]).toMatchObject({
      id: baselineProviderId,
      name: 'Fake Provider',
      kind: 'openai-compatible',
      baseUrl: 'https://api.example.com/v1',
      apiKeyLast4: '1234',
      enabled: true,
    });
    expect(listed.body[0]).not.toHaveProperty('apiKey');
    expect(listed.body[0]).not.toHaveProperty('apiKeyCiphertext');
    expect(JSON.stringify(listed.body)).not.toContain(PROVIDER_API_KEY);

    const created = await http().post('/api/v1/admin/ai-providers').set(bearer(adminToken)).send({
      name: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-new-provider-secret-5678',
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      name: 'DeepSeek',
      kind: 'openai-compatible',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKeyLast4: '5678',
      enabled: true,
    });
    expect(JSON.stringify(created.body)).not.toContain('sk-new-provider-secret-5678');
    const createdRow = await pool.query('SELECT api_key_ciphertext FROM ai_providers WHERE id = $1', [
      created.body.id,
    ]);
    expect(createdRow.rows[0].api_key_ciphertext).toMatch(/^v1\./);
    expect(createdRow.rows[0].api_key_ciphertext).not.toContain('sk-new-provider-secret-5678');
    expect(cipher.decrypt(createdRow.rows[0].api_key_ciphertext)).toBe('sk-new-provider-secret-5678');

    // Validation on create/update.
    expect(
      (
        await http().post('/api/v1/admin/ai-providers').set(bearer(adminToken)).send({
          name: 'Bad URL',
          baseUrl: 'ftp://api.example.com',
          apiKey: 'sk-12345678',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await http().post('/api/v1/admin/ai-providers').set(bearer(adminToken)).send({
          name: 'Short key',
          baseUrl: 'https://api.example.com/v1',
          apiKey: 'short',
        })
      ).status,
    ).toBe(400);
    expect(
      (await http().patch(`/api/v1/admin/ai-providers/${created.body.id}`).set(bearer(adminToken)).send({}))
        .status,
    ).toBe(400);
    expect(
      (
        await http()
          .patch('/api/v1/admin/ai-providers/00000000-0000-4000-8000-000000000000')
          .set(bearer(adminToken))
          .send({ enabled: false })
      ).status,
    ).toBe(404);

    // Rotating the key replaces the ciphertext and only exposes the new last4.
    const rotated = await http()
      .patch(`/api/v1/admin/ai-providers/${created.body.id}`)
      .set(bearer(adminToken))
      .send({ name: 'DeepSeek Main', apiKey: 'sk-rotated-provider-2468' });
    expect(rotated.status).toBe(200);
    expect(rotated.body).toMatchObject({ name: 'DeepSeek Main', apiKeyLast4: '2468' });
    expect(JSON.stringify(rotated.body)).not.toContain('sk-rotated-provider-2468');
    const rotatedRow = await pool.query('SELECT api_key_ciphertext FROM ai_providers WHERE id = $1', [
      created.body.id,
    ]);
    expect(rotatedRow.rows[0].api_key_ciphertext).not.toBe(createdRow.rows[0].api_key_ciphertext);
    expect(cipher.decrypt(rotatedRow.rows[0].api_key_ciphertext)).toBe('sk-rotated-provider-2468');

    // Features: upsert, update, validation, listing.
    const feature = await http()
      .put('/api/v1/admin/ai-features/shopping_list_parse')
      .set(bearer(adminToken))
      .send({
        providerId: created.body.id,
        model: 'deepseek-chat',
        maxOutputTokens: 2048,
        timeoutMs: 20000,
      });
    expect(feature.status).toBe(200);
    expect(feature.body).toMatchObject({
      code: 'shopping_list_parse',
      providerId: created.body.id,
      model: 'deepseek-chat',
      maxOutputTokens: 2048,
      timeoutMs: 20000,
      enabled: true,
    });
    const updatedFeature = await http()
      .put('/api/v1/admin/ai-features/shopping_list_parse')
      .set(bearer(adminToken))
      .send({ providerId: created.body.id, model: 'deepseek-reasoner', maxOutputTokens: null, enabled: false });
    expect(updatedFeature.status).toBe(200);
    expect(updatedFeature.body).toMatchObject({
      code: 'shopping_list_parse',
      model: 'deepseek-reasoner',
      maxOutputTokens: null,
      timeoutMs: 30000,
      enabled: false,
      createdAt: feature.body.createdAt,
    });
    expect(
      (
        await http().put('/api/v1/admin/ai-features/Bad Code').set(bearer(adminToken)).send({
          providerId: created.body.id,
          model: 'deepseek-chat',
        })
      ).status,
    ).toBe(422);
    const unknownProvider = await http()
      .put('/api/v1/admin/ai-features/unknown_provider_feature')
      .set(bearer(adminToken))
      .send({ providerId: '00000000-0000-4000-8000-000000000000', model: 'deepseek-chat' });
    expect(unknownProvider.status).toBe(422);
    expect(unknownProvider.body).toMatchObject({
      statusCode: 422,
      message: 'Validation failed',
      errors: { providerId: 'Unknown provider' },
    });

    const features = await http().get('/api/v1/admin/ai-features').set(bearer(adminToken));
    expect(features.status).toBe(200);
    expect(features.body.map((item: { code: string }) => item.code)).toEqual([
      'default',
      'medical_episode_group',
      'receipt_parse',
      'shopping_list_parse',
    ]);

    // Provider test uses the feature's model by default and accepts an explicit model.
    const tested = await http()
      .post(`/api/v1/admin/ai-providers/${created.body.id}/test`)
      .set(bearer(adminToken))
      .send({});
    expect(tested.status).toBe(200);
    expect(tested.body).toMatchObject({
      ok: true,
      provider: 'openai-compatible',
      model: 'deepseek-reasoner',
      usage: { inputTokens: 10, outputTokens: 10, totalTokens: 20 },
    });
    expect(fake.lastCall?.lastUserMessage).toContain('OK');
    const explicitModel = await http()
      .post(`/api/v1/admin/ai-providers/${created.body.id}/test`)
      .set(bearer(adminToken))
      .send({ model: 'deepseek-chat' });
    expect(explicitModel.status).toBe(200);
    expect(explicitModel.body.model).toBe('deepseek-chat');

    // A failing provider test returns a sanitized 502 without echoing the key or provider message.
    fakeResponder = () =>
      providerError(400, { message: `invalid key sk-rotated-provider-2468 for request` });
    const failed = await http()
      .post(`/api/v1/admin/ai-providers/${created.body.id}/test`)
      .set(bearer(adminToken))
      .send({});
    expect(failed.status).toBe(502);
    expect(failed.body).toMatchObject({
      statusCode: 502,
      message: 'AI provider test failed',
      code: 'AI_PROVIDER_TEST_FAILED',
    });
    expect(JSON.stringify(failed.body)).not.toContain('sk-rotated-provider-2468');

    // A provider with no features needs an explicit model.
    const emptyProvider = await http()
      .post('/api/v1/admin/ai-providers')
      .set(bearer(adminToken))
      .send({ name: 'Empty', baseUrl: 'https://empty.example.com/v1', apiKey: 'sk-empty-provider-0000' });
    expect(emptyProvider.status).toBe(201);
    const noModel = await http()
      .post(`/api/v1/admin/ai-providers/${emptyProvider.body.id}/test`)
      .set(bearer(adminToken))
      .send({});
    expect(noModel.status).toBe(422);
    expect(noModel.body).toMatchObject({ errors: { model: 'No model configured for this provider' } });
  });

  it('runs structured and text calls, recording events and monthly counters (feature + tenant total)', async () => {
    const owner = await signIn('apple-sub-ai-usage');
    const tenantId = await createTenant(owner.accessToken, 'Danna AI');
    fakeResponder = () => ({
      object: { total: 12, items: ['shirt', 'pants'] },
      usage: { inputTokens: 120, outputTokens: 30 },
    });

    const result = await gateway.run({
      tenantId,
      userId: owner.userId,
      feature: 'receipt_parse',
      schema: summarySchema,
      prompt: 'Parse this shopping list',
      requestId: 'req-1',
    });
    expect(result.object).toEqual({ total: 12, items: ['shirt', 'pants'] });
    expect(result).toMatchObject({
      feature: 'receipt_parse',
      provider: 'openai-compatible',
      model: 'receipt-model',
      usage: { inputTokens: 120, outputTokens: 30, totalTokens: 150 },
    });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(fake.lastCall?.lastUserMessage).toBe('Parse this shopping list');

    let events = await eventsOf(tenantId);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      feature: 'receipt_parse',
      provider: 'openai-compatible',
      model: 'receipt-model',
      status: 'ok',
      input_tokens: 120,
      output_tokens: 30,
      total_tokens: 150,
      request_id: 'req-1',
      error_code: null,
    });
    expect(events[0]!.latency_ms).toBeGreaterThanOrEqual(0);
    expect(await countersOf(tenantId)).toEqual([
      expect.objectContaining({ feature: '*', calls: 1, input_tokens: 120, output_tokens: 30, total_tokens: 150 }),
      expect.objectContaining({
        feature: 'receipt_parse',
        calls: 1,
        input_tokens: 120,
        output_tokens: 30,
        total_tokens: 150,
      }),
    ]);

    const usage = await http().get(`/api/v1/tenants/${tenantId}/usage`).set(bearer(owner.accessToken));
    expect(usage.status).toBe(200);
    expect(usage.body.ai).toMatchObject({
      month: aiPeriodOf(new Date()),
      tokens: 150,
      calls: 1,
      limitTokens: 50_000,
      limitCalls: 200,
    });
    expect(usage.body.storage.usedBytes).toBe(0);

    // A text call for another feature uses FakeModel defaults (10 input + 10 output tokens).
    fakeResponder = 'Grouped visits';
    const textResult = await gateway.run({
      tenantId,
      userId: owner.userId,
      feature: 'medical_episode_group',
      prompt: 'Group these visits',
    });
    expect(textResult).toMatchObject({
      text: 'Grouped visits',
      feature: 'medical_episode_group',
      model: 'medical-model',
      usage: { inputTokens: 10, outputTokens: 10, totalTokens: 20 },
    });

    events = await eventsOf(tenantId);
    expect(events.map((event) => [event.feature, event.status, event.total_tokens])).toEqual([
      ['receipt_parse', 'ok', 150],
      ['medical_episode_group', 'ok', 20],
    ]);
    expect(await countersOf(tenantId)).toEqual([
      expect.objectContaining({ feature: '*', calls: 2, input_tokens: 130, output_tokens: 40, total_tokens: 170 }),
      expect.objectContaining({
        feature: 'medical_episode_group',
        calls: 1,
        input_tokens: 10,
        output_tokens: 10,
        total_tokens: 20,
      }),
      expect.objectContaining({
        feature: 'receipt_parse',
        calls: 1,
        input_tokens: 120,
        output_tokens: 30,
        total_tokens: 150,
      }),
    ]);
  });

  it('records model errors and invalid outputs, blocks exhausted quotas with 403 and skips the provider', async () => {
    const owner = await signIn('apple-sub-ai-errors');
    const tenantId = await createTenant(owner.accessToken, 'Danna AI Errors');

    // Provider failure → sanitized 503 + error event (counts as one call, zero tokens).
    fakeResponder = () => providerError(400, { message: `bad key ${PROVIDER_API_KEY}` });
    const modelError = await expectHttpError(
      gateway.run({ tenantId, userId: owner.userId, feature: 'receipt_parse', prompt: 'fail' }),
    );
    expect(modelError.status).toBe(503);
    expect(modelError.body).toEqual({
      statusCode: 503,
      message: 'AI model unavailable',
      code: 'AI_MODEL_UNAVAILABLE',
    });
    expect(JSON.stringify(modelError.body)).not.toContain(PROVIDER_API_KEY);
    expect(JSON.stringify(modelError.body)).not.toContain('bad key');

    // Structured output that does not match the schema → 422 + error event.
    fakeResponder = { text: 'this is not json' };
    const outputError = await expectHttpError(
      gateway.run({
        tenantId,
        userId: owner.userId,
        feature: 'receipt_parse',
        schema: summarySchema,
        prompt: 'give me an object',
      }),
    );
    expect(outputError.status).toBe(422);
    expect(outputError.body).toEqual({
      statusCode: 422,
      message: 'AI output is invalid',
      code: 'AI_OUTPUT_INVALID',
    });

    let events = await eventsOf(tenantId);
    // The invalid-output call still reached the provider, so its tokens are billed to the ledger.
    expect(events.map((event) => [event.status, event.error_code, event.total_tokens])).toEqual([
      ['error', 'ai_model_error', 0],
      ['error', 'ai_output_invalid', 20],
    ]);
    expect(await countersOf(tenantId)).toEqual([
      expect.objectContaining({ feature: '*', calls: 2, input_tokens: 10, output_tokens: 10, total_tokens: 20 }),
      expect.objectContaining({
        feature: 'receipt_parse',
        calls: 2,
        input_tokens: 10,
        output_tokens: 10,
        total_tokens: 20,
      }),
    ]);

    // Token quota exhausted (0 allowed): 403 QUOTA_EXCEEDED aiTokens, provider not called, counters untouched.
    await setQuotaOverrides(tenantId, [{ key: 'aiMonthlyTokens', value: 0 }]);
    const callsBeforeDenied = fake.calls.length;
    const tokensDenied = await expectHttpError(
      gateway.run({ tenantId, userId: owner.userId, feature: 'receipt_parse', prompt: 'blocked' }),
    );
    expect(tokensDenied.status).toBe(403);
    expect(tokensDenied.body).toEqual({
      statusCode: 403,
      message: 'Quota exceeded for aiTokens',
      code: 'QUOTA_EXCEEDED',
      resource: 'aiTokens',
    });
    expect(fake.calls.length).toBe(callsBeforeDenied);

    // Call quota exhausted: 403 aiCalls.
    await setQuotaOverrides(tenantId, [
      { key: 'aiMonthlyTokens', value: 100_000 },
      { key: 'aiMonthlyCalls', value: 2 },
    ]);
    const callsDenied = await expectHttpError(
      gateway.run({ tenantId, userId: owner.userId, feature: 'receipt_parse', prompt: 'blocked' }),
    );
    expect(callsDenied.status).toBe(403);
    expect(callsDenied.body).toMatchObject({ code: 'QUOTA_EXCEEDED', resource: 'aiCalls' });
    expect(fake.calls.length).toBe(callsBeforeDenied);

    events = await eventsOf(tenantId);
    expect(events).toHaveLength(4);
    expect(events.slice(2).map((event) => [event.status, event.error_code, event.total_tokens])).toEqual([
      ['quota_denied', 'quota_exceeded', 0],
      ['quota_denied', 'quota_exceeded', 0],
    ]);
    expect(await countersOf(tenantId)).toEqual([
      expect.objectContaining({ feature: '*', calls: 2, input_tokens: 10, output_tokens: 10, total_tokens: 20 }),
      expect.objectContaining({ feature: 'receipt_parse', calls: 2, total_tokens: 20 }),
    ]);

    // Restoring headroom lets the next call through.
    await setQuotaOverrides(tenantId, []);
    fakeResponder = 'recovered';
    const recovered = await gateway.run({ tenantId, userId: owner.userId, feature: 'receipt_parse', prompt: 'ok' });
    expect(recovered.text).toBe('recovered');
    expect(await countersOf(tenantId)).toEqual([
      expect.objectContaining({ feature: '*', calls: 3, input_tokens: 20, output_tokens: 20, total_tokens: 40 }),
      expect.objectContaining({
        feature: 'receipt_parse',
        calls: 3,
        input_tokens: 20,
        output_tokens: 20,
        total_tokens: 40,
      }),
    ]);

    // Disabled feature/provider and unknown feature are unavailable without touching the provider or ledger.
    const callsBeforeUnavailable = fake.calls.length;
    await pool.query("UPDATE ai_features SET enabled = false WHERE code = 'receipt_parse'");
    const disabledFeature = await expectHttpError(
      gateway.run({ tenantId, feature: 'receipt_parse', prompt: 'blocked' }),
    );
    expect(disabledFeature.status).toBe(503);
    expect(disabledFeature.body).toMatchObject({ code: 'AI_UNAVAILABLE' });
    await pool.query("UPDATE ai_features SET enabled = true WHERE code = 'receipt_parse'");
    await pool.query('UPDATE ai_providers SET enabled = false');
    const disabledProvider = await expectHttpError(
      gateway.run({ tenantId, feature: 'receipt_parse', prompt: 'blocked' }),
    );
    expect(disabledProvider.status).toBe(503);
    expect(disabledProvider.body).toMatchObject({ code: 'AI_UNAVAILABLE' });
    await pool.query('UPDATE ai_providers SET enabled = true');
    const unknownFeature = await expectHttpError(gateway.run({ tenantId, feature: 'nope', prompt: 'blocked' }));
    expect(unknownFeature.status).toBe(503);
    expect(unknownFeature.body).toMatchObject({ code: 'AI_UNAVAILABLE' });
    expect(fake.calls.length).toBe(callsBeforeUnavailable);
    expect(await eventsOf(tenantId)).toHaveLength(5);

    // A feature added after startup is in the DB but not in the model registry: error event + 503 until restart.
    const added = await http()
      .put('/api/v1/admin/ai-features/later_feature')
      .set(bearer(adminToken))
      .send({ providerId: baselineProviderId, model: 'later-model' });
    expect(added.status).toBe(200);
    const notLoaded = await expectHttpError(
      gateway.run({ tenantId, feature: 'later_feature', prompt: 'needs restart' }),
    );
    expect(notLoaded.status).toBe(503);
    expect(notLoaded.body).toMatchObject({ code: 'AI_UNAVAILABLE' });
    const afterNotLoaded = await eventsOf(tenantId);
    expect(afterNotLoaded).toHaveLength(6);
    expect(afterNotLoaded[5]).toMatchObject({ feature: 'later_feature', status: 'error', error_code: 'ai_configuration' });
  });

  it('enforces monthly call quota atomically when requests arrive concurrently', async () => {
    const owner = await signIn('apple-sub-ai-quota-race');
    const tenantId = await createTenant(owner.accessToken, 'Danna AI Quota Race');
    await setQuotaOverrides(tenantId, [{ key: 'aiMonthlyCalls', value: 3 }]);
    fakeResponder = () => ({
      text: 'limited',
      usage: { inputTokens: 5, outputTokens: 3 },
      delay: 10,
    });

    const settled = await Promise.allSettled(
      Array.from({ length: 8 }, (_, index) =>
        gateway.run({
          tenantId,
          userId: owner.userId,
          feature: 'receipt_parse',
          prompt: `race ${index}`,
          requestId: `race-${index}`,
        }),
      ),
    );
    const fulfilled = settled.filter((item) => item.status === 'fulfilled');
    const rejected = settled.filter(
      (item): item is PromiseRejectedResult => item.status === 'rejected',
    );
    expect(fulfilled).toHaveLength(3);
    expect(rejected).toHaveLength(5);
    for (const item of rejected) {
      expect(item.reason).toBeInstanceOf(HttpException);
      const exception = item.reason as HttpException;
      expect(exception.getStatus()).toBe(403);
      expect(exception.getResponse()).toMatchObject({
        code: 'QUOTA_EXCEEDED',
        resource: 'aiCalls',
      });
    }
    expect(fake.calls).toHaveLength(3);
    expect(await countersOf(tenantId)).toEqual([
      expect.objectContaining({ feature: '*', calls: 3, input_tokens: 15, output_tokens: 9, total_tokens: 24 }),
      expect.objectContaining({ feature: 'receipt_parse', calls: 3, input_tokens: 15, output_tokens: 9, total_tokens: 24 }),
    ]);
    const events = await eventsOf(tenantId);
    expect(events.filter((event) => event.status === 'ok')).toHaveLength(3);
    expect(events.filter((event) => event.status === 'quota_denied')).toHaveLength(5);
  });

  it('reserves estimated input tokens and releases stale pending reservations', async () => {
    const owner = await signIn('apple-sub-ai-reserve');
    const tenantId = await createTenant(owner.accessToken, 'Reserve AI');
    await setQuotaOverrides(tenantId, [
      { key: 'aiMonthlyTokens', value: 2000 },
      { key: 'aiMonthlyCalls', value: 10 },
    ]);
    fake.calls.length = 0;

    // 8,000 ASCII bytes estimate ~4,000 input tokens + 500 output budget > 2,000 quota, even
    // though maxOutputTokens alone (500) would have fit.
    const error = await expectHttpError(
      gateway.run({
        tenantId,
        userId: owner.userId,
        feature: 'receipt_parse',
        prompt: 'x'.repeat(8000),
      }),
    );
    expect(error.status).toBe(403);
    expect(error.body).toMatchObject({ code: 'QUOTA_EXCEEDED', resource: 'aiTokens' });
    expect(fake.calls).toHaveLength(0);
    const denied = await eventsOf(tenantId);
    expect(denied.at(-1)).toMatchObject({ status: 'quota_denied', total_tokens: 0 });

    // A reservation whose reconcile never happened is visible as a pending event and is released
    // by the stale reservation sweep with matched counters.
    const meter = app.get(AiMeterService);
    const reserved = await meter.reserveCall({
      tenantId,
      userId: owner.userId,
      feature: 'receipt_parse',
      provider: 'Fake Provider',
      model: 'receipt-model',
      requestId: 'req-stale',
      maxTokens: 10_000,
      maxCalls: 10,
      reservedTokens: 300,
    });
    expect(reserved.reservationId).toEqual(expect.any(String));
    expect((await eventsOf(tenantId)).find((event) => event.request_id === 'req-stale')).toMatchObject({
      status: 'pending',
      total_tokens: 0,
    });
    let counters = await countersOf(tenantId);
    expect(counters.find((row) => row.feature === '*')).toMatchObject({ calls: 1, total_tokens: 300 });

    const released = await meter.finalizeStaleReservations(new Date(Date.now() + 60_000));
    expect(released).toBe(1);
    counters = await countersOf(tenantId);
    expect(counters.find((row) => row.feature === '*')).toMatchObject({
      calls: 1,
      input_tokens: 0,
      output_tokens: 0,
      total_tokens: 0,
    });
    expect(counters.find((row) => row.feature === 'receipt_parse')).toMatchObject({ calls: 1, total_tokens: 0 });
    const settled = (await eventsOf(tenantId)).find((event) => event.request_id === 'req-stale');
    expect(settled).toMatchObject({ status: 'error', error_code: 'reconcile_timeout', total_tokens: 0 });
  });

  it('records concurrent calls without losing counter increments', async () => {
    const owner = await signIn('apple-sub-ai-concurrent');
    const tenantId = await createTenant(owner.accessToken, 'Danna AI Concurrency');
    fakeResponder = () => ({
      text: 'concurrent',
      usage: { inputTokens: 5, outputTokens: 3 },
      delay: 5,
    });

    const results = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        gateway.run({
          tenantId,
          userId: owner.userId,
          feature: 'receipt_parse',
          prompt: `call ${index}`,
          requestId: `req-${index}`,
        }),
      ),
    );
    expect(results.every((result) => result.text === 'concurrent')).toBe(true);
    expect(fake.calls).toHaveLength(6);

    expect(await countersOf(tenantId)).toEqual([
      expect.objectContaining({ feature: '*', calls: 6, input_tokens: 30, output_tokens: 18, total_tokens: 48 }),
      expect.objectContaining({
        feature: 'receipt_parse',
        calls: 6,
        input_tokens: 30,
        output_tokens: 18,
        total_tokens: 48,
      }),
    ]);
    const events = await eventsOf(tenantId);
    expect(events).toHaveLength(6);
    expect(events.every((event) => event.status === 'ok' && event.total_tokens === 8)).toBe(true);
  });
});