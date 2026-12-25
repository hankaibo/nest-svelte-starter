import { type INestApplication } from '@nestjs/common';
import { DiscoveryModule, DiscoveryService, MetadataScanner } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolve } from 'node:path';

import { AppModule } from '../src/app.module.js';
import { scanControllerRoutes, type ScannedRoute } from './helpers/controller-routes.js';

const ADMIN_ANY = ['AdminAuthGuard'];
const ADMIN_SUPERADMIN = ['AdminAuthGuard', 'AdminSuperAdminGuard'];
const TENANT_SCOPED = ['AuthenticationGuard', 'TenantGuard', 'AuthorizationGuard'];
const SIGNED_IN = ['AuthenticationGuard', 'AuthorizationGuard'];

/**
 * Routes that are intentionally reachable without authentication.
 * Adding a new entry here is a security review checkpoint: every public route
 * must be considered explicitly instead of silently slipping through the
 * `globalGuard: false` setup.
 */
const INTENTIONALLY_PUBLIC_ROUTES = [
  'GET /health',
  // Admin sign-in is protected by AdminAuthService itself; AdminAuthGuard cannot guard it.
  'POST /admin/auth/sign-in',
  'POST /tenant/auth/apple',
  'POST /tenant/auth/token/refresh',
  'POST /tenant/auth/token/revoke',
  'POST /billing/apple/notifications',
  'GET /files/content',
  'PUT /files/content',
  'GET /files/tenants/:tenantId/:visibility/:filename',
  'GET /files/:key',
].sort();

const expectedAuthGuards = (route: ScannedRoute): string[] => {
  if (route.path === '/admin/auth/sign-in') return [];
  if (route.path === '/admin' || route.path.startsWith('/admin/')) {
    return route.path === '/admin/admins' || route.path.startsWith('/admin/admins/')
      ? ADMIN_SUPERADMIN
      : ADMIN_ANY;
  }
  if (/^\/tenants\/:tenantId(?:\/|$)/.test(route.path)) return TENANT_SCOPED;
  return SIGNED_IN;
};

describe('route guard coverage (e2e)', () => {
  let pool: pg.Pool;
  let app: INestApplication;

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    await migrate(drizzle(pool), { migrationsFolder: resolve(process.cwd(), 'drizzle') });

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule, DiscoveryModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
  });

  it('protects every non-public controller method with the expected authentication and authorization guards', () => {
    const discovery = app.get(DiscoveryService);
    const scanner = app.get(MetadataScanner);
    const routes = scanControllerRoutes(discovery.getControllers(), scanner);

    expect(routes.length).toBeGreaterThan(50);

    const publicRoutes = routes
      .filter((route) => route.open || route.path === '/admin/auth/sign-in')
      .map((route) => `${route.method} ${route.path}`)
      .sort();
    expect(publicRoutes).toEqual(INTENTIONALLY_PUBLIC_ROUTES);

    const violations: string[] = [];
    for (const route of routes) {
      if (route.open || route.path === '/admin/auth/sign-in') continue;
      const expected = expectedAuthGuards(route);
      const missing = expected.filter((guard) => !route.guards.includes(guard));
      if (missing.length > 0) {
        violations.push(
          `${route.method} ${route.path} (${route.controller}): missing ${missing.join(', ')}; ` +
            `actual [${route.guards.join(', ') || 'none'}]`,
        );
      }
    }

    expect(violations).toEqual([]);
  });

  it('keeps the admin sign-in route unguarded and health public', () => {
    const discovery = app.get(DiscoveryService);
    const scanner = app.get(MetadataScanner);
    const routes = scanControllerRoutes(discovery.getControllers(), scanner);

    const signIn = routes.find((route) => route.method === 'POST' && route.path === '/admin/auth/sign-in');
    expect(signIn).toBeDefined();
    expect(signIn?.guards).toEqual([]);

    const health = routes.find((route) => route.method === 'GET' && route.path === '/health');
    expect(health).toBeDefined();
    expect(health?.open).toBe(true);
  });
});