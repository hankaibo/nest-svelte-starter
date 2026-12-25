import { type INestApplication } from '@nestjs/common';
import { DiscoveryModule, DiscoveryService, MetadataScanner } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolve } from 'node:path';

import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/bootstrap.js';
import { scanControllerRoutes } from './helpers/controller-routes.js';

const API_PREFIX = '/api/v1';

const openApiPath = (routePath: string): string =>
  `${API_PREFIX}${routePath.replace(/:([^/]+)/g, '{$1}')}`;

const operationFor = (document: OpenAPIObject, path: string, method: string): unknown => {
  const pathItem = document.paths[path] as Record<string, unknown> | undefined;
  return pathItem?.[method.toLowerCase()];
};

const requestBodySchema = (document: OpenAPIObject, path: string, method: string, contentType: string) => {
  const operation = operationFor(document, path, method) as
    | { requestBody?: { content?: Record<string, { schema?: unknown }> } }
    | undefined;
  return operation?.requestBody?.content?.[contentType]?.schema as
    | { properties?: Record<string, unknown>; required?: string[] }
    | undefined;
};

describe('OpenAPI contract (e2e)', () => {
  let pool: pg.Pool;
  let app: INestApplication;
  let document: OpenAPIObject;

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    await migrate(drizzle(pool), { migrationsFolder: resolve(process.cwd(), 'drizzle') });

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule, DiscoveryModule],
    }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('Nest Svelte Starter API').setVersion('0.1.0').build(),
    );
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('documents every @Body route with a requestBody schema', () => {
    const discovery = app.get(DiscoveryService);
    const scanner = app.get(MetadataScanner);
    const routes = scanControllerRoutes(discovery.getControllers(), scanner).filter((route) => route.hasBody);

    expect(routes.length).toBeGreaterThan(20);

    const missing: string[] = [];
    for (const route of routes) {
      const operation = operationFor(document, openApiPath(route.path), route.method) as
        | { requestBody?: { content?: Record<string, unknown> } }
        | undefined;
      if (!operation?.requestBody || Object.keys(operation.requestBody.content ?? {}).length === 0) {
        missing.push(`${route.method} ${openApiPath(route.path)} (${route.controller})`);
      }
    }

    expect(missing).toEqual([]);
  });

  it('carries Zod contract constraints for core JSON and multipart request bodies', () => {
    const signIn = requestBodySchema(document, '/api/v1/admin/auth/sign-in', 'POST', 'application/json');
    expect(signIn?.properties).toHaveProperty('email');
    expect(signIn?.properties).toHaveProperty('password');
    expect(signIn?.required).toEqual(expect.arrayContaining(['email', 'password']));

    const appleSignIn = requestBodySchema(document, '/api/v1/tenant/auth/apple', 'POST', 'application/json');
    expect(appleSignIn?.properties).toHaveProperty('identityToken');
    expect(appleSignIn?.required).toContain('identityToken');

    const createTenant = requestBodySchema(document, '/api/v1/tenants', 'POST', 'application/json');
    expect(createTenant?.properties).toHaveProperty('name');
    expect(createTenant?.required).toContain('name');

    const upload = requestBodySchema(
      document,
      '/api/v1/tenants/{tenantId}/files',
      'POST',
      'multipart/form-data',
    );
    expect(upload?.properties).toHaveProperty('file');
    expect(upload?.properties).toHaveProperty('purpose');
    expect(upload?.properties).toHaveProperty('visibility');
    expect(upload?.required).toEqual(expect.arrayContaining(['file', 'purpose']));
    expect((upload?.properties?.file as { format?: string } | undefined)?.format).toBe('binary');

    const avatar = requestBodySchema(document, '/api/v1/users/me/avatar', 'POST', 'multipart/form-data');
    expect(avatar?.properties).toHaveProperty('file');
    expect(avatar?.required).toContain('file');

    const adminStatus = requestBodySchema(
      document,
      '/api/v1/admin/admins/{id}/status',
      'PATCH',
      'application/json',
    );
    expect(adminStatus?.properties).toHaveProperty('disabled');
    expect(adminStatus?.required).toContain('disabled');

    const syncPush = requestBodySchema(
      document,
      '/api/v1/tenants/{tenantId}/sync/push',
      'POST',
      'application/json',
    );
    const changes = syncPush?.properties?.changes as { minItems?: number; maxItems?: number; type?: string } | undefined;
    expect(changes).toMatchObject({ type: 'array', minItems: 1, maxItems: 100 });
  });
});