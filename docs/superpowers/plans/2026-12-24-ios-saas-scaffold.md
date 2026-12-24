# iOS-First Online SaaS Scaffold Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn `nest-svelte-starter` into a reusable iOS-first, online SaaS scaffold with two isolated auth domains (platform admin / tenant users), Sign in with Apple tenant auth, tenant-scoped data access, and a developer-only admin web console.

**Architecture:** Keep the existing NestJS 12 + Drizzle/Postgres + Zod-contracts monorepo. Platform admins use an isolated JWT domain (`ADMIN_JWT_SECRET`, `/api/v1/admin/auth/*`, no `@nestjs/authentication` module/guard). Tenant users use `@nestjs/authentication` only for access/refresh token issuance/rotation and Apple identity-token verification; iOS clients use `Authorization: Bearer` tokens (no cookies). Every business row is tenant-owned (`tenant_id`) and repositories enforce tenant filters.

**Tech Stack:** NestJS 12 (ESM), Drizzle ORM + node-postgres, PostgreSQL, Zod contracts, `@nestjs/authentication` (including its standalone `JwtSigner`/`JwtVerifier`/`JwksClient`/`TokenService`/`PasswordHasher`)/`@nestjs/authorization`/`@nestjs/outbox`/`@nestjs/storage`, Vitest, SvelteKit 3/Svelte 5 (admin console only).

---

## Confirmed Product Decisions (do not re-litigate)

- iOS clients only for now; online-first (server is source of truth). No Danna-style local-first sync protocol.
- Tenant sign-in: **Sign in with Apple only**.
- Platform admin auth: **independent JWT**, separate secret/guard/routes/table.
- Tenant ownership: **single-tenant v1** (one user has one active membership), but keep a `memberships` table for future expansion.
- DB may be dropped/rebuilt; migrations may be reset.
- `notes` is disposable sample code; replace with a tenant-scoped sample module.
- Web is a developer-only admin console; remove end-user registration/login/profile/notes flows.

## File Structure (target)

### Create
- `apps/api/src/core/database/schema/platform-admins.ts` - `platform_admins` table.
- `apps/api/src/core/database/schema/tenants.ts` - `tenants` + `memberships` tables.
- `apps/api/src/core/database/schema/users.ts` (rewrite) - tenant users + `user_identities`.
- `apps/api/src/core/database/schema/sample-items.ts` - tenant-scoped sample resource (replaces notes).
- `apps/api/src/modules/platform-admin/**` - admin auth + admin JWT service/guard + admin management.
- `apps/api/src/modules/tenant-auth/**` - Apple sign-in, token refresh/revoke, `/tenant/auth/*` endpoints.
- `apps/api/src/modules/tenants/**` - tenant/membership repositories and context helpers.
- `apps/api/src/modules/sample/**` - tenant-scoped CRUD sample.
- `packages/contracts/src/admin-auth.ts`, `tenant-auth.ts`, `tenants.ts`, `sample.ts` - split contracts.
- `apps/web/src/routes/(admin-auth)/login/+page.svelte` - admin-only login.
- `apps/web/src/lib/api/admin-auth.ts` - admin bearer-token client.

### Modify
- `apps/api/src/core/config/app.config.ts` - add `ADMIN_JWT_SECRET`, `ADMIN_JWT_TTL`, `APPLE_CLIENT_IDS`; remove web-cookie/magic-link/email password settings not needed.
- `apps/api/src/app.module.ts` - mount new modules; keep `AuthenticationModule` for tenant token domain only.
- `apps/api/src/bootstrap.ts` - keep CORS + CSRF for the admin Web origin; native iOS requests carry no browser headers and pass CSRF protection; remove cookie-auth from Swagger.
- `apps/api/src/core/database/schema/index.ts` and `apps/api/drizzle/*` - reset schema/migrations.
- `apps/api/src/core/database/seed.ts` / `reset.ts` - seed platform admin + demo tenant.
- `packages/contracts/src/index.ts` and web API types/clients - follow new contract names.
- `apps/web/src/routes/*` - admin console only.

### Delete / Replace
- `apps/api/src/modules/auth/**` (old mixed web-user auth), `modules/notes/**`, old admin users endpoints based on `users.role`.
- `apps/web/src/routes/(auth)/*` end-user pages, notes UI, account/profile pages tied to old auth.
- Old contracts: `auth.ts` (replaced), `notes.ts`, admin user-role DTOs (replaced).

## Global Rules (apply to every task)

- ESM imports use `.js` extensions in API TS source.
- Validate input with Zod + `zBody` (`422` with `{ statusCode, message: 'Validation failed', errors }`).
- No `success` response wrapper; return data directly; real HTTP statuses.
- Tenant data access must include `tenantId` in repository queries; do not trust tenant id from body for normal user routes.
- Use `resolve()` with typed route ids in SvelteKit navigation.
- Keep changes small; run task-scoped tests before commit.

---

## Key Technical Decisions (locked)

1. **Two auth domains, no global auth guards.**
   - `AuthenticationModule.forRootAsync({ ..., globalGuard: false })` configures **only the tenant domain** (`accessToken` with `AUTH_JWT_SECRET`, `refreshToken`, no `session`/`password`/mfa/magic-link/emailVerification/passwordReset/oidc).
   - `AuthorizationModule.forRoot({ globalGuard: false })`.
   - Tenant controllers explicitly use `@UseGuards(AuthenticationGuard, AuthorizationGuard)` + `@Can(TenantPolicy, ...)`; public tenant routes use `@Public()` + `@Can.Anyone()`.
   - Admin controllers use `@UseGuards(AdminAuthGuard)` only; they never run tenant guards.
   - Public `GET /api/v1/files/:key` and `GET /api/v1/health` carry no guards.
2. **No new JWT dependency.** `@nestjs/authentication` exports standalone `JwtSigner`, `JwtVerifier`, `JwksClient`, `TokenService`, `PasswordHasher`.
   - Admin auth uses `JwtSigner`/`JwtVerifier` with `ADMIN_JWT_SECRET`, `issuer: 'saas-admin'`, `audience: 'admin-api'`, and `scope: 'admin'` claim — never registered with `AuthenticationRegistry`.
   - Apple sign-in uses `JwtVerifier` with Apple JWKS (`https://appleid.apple.com/auth/keys`), `issuer: 'https://appleid.apple.com'`, `audience: APPLE_CLIENT_IDS` (comma-separated, allowing iOS bundle id and web service id).
   - Admin password hashing uses `PasswordHasher` as a standalone utility (scrypt); no auth stores/session infrastructure.
3. **Tenant context in access token claims.** `TokenService.issue(userId, { claims: { tenantId, role } })` embeds `tenantId` and `role`; `JwtClaims` is augmented via `declare module '@nestjs/authentication'`. `JwtBearerProvider.validate()` loads the active `AuthUser` + active membership and returns `{ ...user, tenantId, role }`. `tenantId` is never taken from request body/headers for normal user routes.
4. **Single-tenant v1 enforced in DB and code.** `memberships` has a partial unique index `WHERE status = 'active'` on `user_id`; Apple sign-in looks up `user_identities(provider='apple', provider_subject=sub)`, then creates user + tenant + owner membership in one transaction on first sign-in.
5. **Auth tables trimmed.** Keep only `refresh_tokens` (plus `nest_outbox` tables). Implement `DrizzleAuthenticationStore implements RefreshTokenStore` registering only `refreshTokens`. Delete `sessions`, `mfa_*`, `magic_links`, `oidc_logins`, `email_tokens`.
6. **Fresh migration baseline.** Delete `apps/api/drizzle/*`, regenerate `0000_init.sql` from the new schema, and append `nest_outbox` SQL from `PostgresOutboxStore.migrationSql()` (same version as before). `db:reset` keeps migration history; local dev DB can be dropped/recreated.
7. **iOS Bearer first.** `POST /api/v1/tenant/auth/apple`, `POST /api/v1/tenant/auth/token/refresh`, `POST /api/v1/tenant/auth/token/revoke`, `GET /api/v1/tenant/auth/me`, `PATCH /api/v1/tenant/auth/me` use `Authorization: Bearer`. Keep `enableCsrfProtection({ trustedOrigins: webOrigins })` and CORS `origin: webOrigins`: Nest's `CrossOriginProtection` allows requests with no browser headers (native iOS clients) and trusted admin Web origins, while still blocking cross-site browser mutations. No cookies are used anywhere.

---

## Task 1: Reset schema, contracts, and migration baseline

**Files:**
- Rewrite `apps/api/src/core/database/schema/{index,users,tenants,platform-admins,auth,sample-items}.ts`; delete `notes.ts`.
- Rewrite `packages/contracts/src/{index,common,admin-auth,tenant-auth,tenants,sample}.ts`; delete `auth.ts`, `notes.ts`, `admin.ts` (or replace with `admin-users.ts`).
- Delete `apps/api/drizzle/*` and regenerate `0000_init.sql` + `meta/*`.

**Steps:**
1. Write failing schema/contract unit tests (shape checks for `platformAdmins`, `tenants`, `memberships`, `users`, `userIdentities`, `sampleItems`, `refreshTokens`; Zod schemas for Apple sign-in, admin sign-in, tenant auth, sample item).
2. Implement Drizzle tables with `casing: 'snake_case'`:
   - `platform_admins`: `id uuid pk`, `email varchar(254) unique not null`, `password_hash text not null`, `display_name varchar(80)`, `disabled_at timestamptz`, `created_at/updated_at`.
   - `tenants`: `id uuid pk`, `name varchar(120) not null`, `slug varchar(80) unique not null`, `status varchar(20) not null default 'active'`, `plan varchar(40) not null default 'free'`, `created_at/updated_at`.
   - `users`: `id uuid pk`, `display_name varchar(80)`, `avatar_key varchar(255)`, `disabled_at timestamptz`, `created_at/updated_at`.
   - `user_identities`: `id uuid pk`, `user_id uuid not null references users(id) on delete cascade`, `provider varchar(32) not null`, `provider_subject text not null`, `email varchar(254)`, `created_at`; `uniqueIndex('user_identities_provider_subject_idx')` on `(provider, provider_subject)`.
   - `memberships`: `id uuid pk`, `tenant_id uuid not null references tenants(id) on delete cascade`, `user_id uuid not null references users(id) on delete cascade`, `role varchar(20) not null default 'owner'`, `status varchar(20) not null default 'active'`, `created_at/updated_at`; `uniqueIndex('memberships_tenant_user_idx')` on `(tenant_id, user_id)`; `uniqueIndex('memberships_one_active_per_user_idx').on(table.userId).where(sql\`status = 'active'\`)`.
   - `sample_items`: `id uuid pk`, `tenant_id uuid not null references tenants(id) on delete cascade`, `created_by uuid references users(id) on delete set null`, `title varchar(200) not null`, `content text`, `created_at/updated_at`; `index('sample_items_tenant_updated_idx')` on `(tenant_id, updated_at)`.
   - `refresh_tokens` (keep current definition from `schema/auth.ts`).
3. Replace contracts:
   - `common.ts`: `uuidSchema`, `paginatedSchema`, `displayNameSchema`; keep `paginated` helper.
   - `tenant-auth.ts`: `appleSignInSchema` (`identityToken: z.string().min(1)`, `displayName?`), `refreshTokenSchema`, `tenantAuthUserSchema` (`id, displayName, avatarKey, avatarUrl, tenantId, role, createdAt`), `tokenPairSchema` (`accessToken, refreshToken`).
   - `admin-auth.ts`: `adminSignInSchema` (`email, password`), `adminUserSchema` (`id, email, displayName, disabledAt, createdAt`).
   - `tenants.ts`: `tenantSchema`, `tenantMemberSchema`.
   - `sample.ts`: `createSampleItemSchema`, `updateSampleItemSchema`, `querySampleItemsSchema`, `sampleItemSchema` (with `tenantId`, `createdBy`).
   - Keep `uploadedFileSchema` in `storage.ts` unchanged.
4. Delete `apps/api/drizzle/*`, run `DATABASE_URL=... pnpm db:generate`, inspect generated `0000_init.sql`, append the `nest_outbox` schema/tables/indexes/migration insert from the previous `0000_init.sql` (lines 108-160) and verify `PostgresOutboxStore.migrationSql()` matches version 1.
5. Run `pnpm check && pnpm lint && pnpm test`; commit: `refactor: reset schema and contracts for iOS SaaS scaffold`.

---

## Task 2: Config, bootstrap, and module wiring

**Files:** `apps/api/src/core/config/{app.config.ts,app-config.type.ts,configuration.ts}`, `apps/api/src/bootstrap.ts`, `apps/api/src/app.module.ts`, `.env.example`, `apps/api/test/setup-env.ts`.

**Steps:**
1. Write config unit tests (fail-fast: `ADMIN_JWT_SECRET` >= 32 bytes and distinct from `AUTH_JWT_SECRET`; `APPLE_CLIENT_IDS` required in production; `AUTH_JWT_AUDIENCE` defaults to `ios`; production rejects placeholder `ADMIN_JWT_SECRET`).
2. Update `app.config.ts`:
   - Keep `AUTH_JWT_SECRET`, `AUTH_JWT_ISSUER` (default `'nest-svelte-starter'`), `AUTH_JWT_AUDIENCE` (default `'ios'`), `AUTH_ACCESS_TOKEN_TTL` (`'30m'`), `AUTH_REFRESH_TOKEN_TTL` (`'90d'`), `AUTH_REFRESH_TOKEN_ABSOLUTE_TTL` (`'90d'`).
   - Add `ADMIN_JWT_SECRET` (min 32 bytes; production cannot equal placeholder or `AUTH_JWT_SECRET`), `ADMIN_JWT_TTL` (default `'2h'`), `APPLE_CLIENT_IDS` (comma-separated; required when `NODE_ENV=production`).
   - Remove `AUTH_EMAIL_VERIFY_URL`, `AUTH_PASSWORD_RESET_URL`, `AUTH_MAGIC_LINK_URL`, `AUTH_SESSION_*`, `MAIL_*` if no longer used (keep `MAIL_*` only if admin invites/alerts need it; currently unused → remove `MailModule` from `app.module.ts` and `@nestjs/mail` from package.json unless needed later).
3. Update `configuration.ts` / `app-config.type.ts` to match.
4. `bootstrap.ts`: keep helmet, `enableCsrfProtection({ trustedOrigins: webOrigins })`, CORS `origin: webOrigins` (native iOS sends no Origin, so it passes CSRF as a non-browser client), prefix `/api`, version v1, exception filter. Update Swagger description to `iOS Bearer + isolated admin JWT, outbox, storage`; remove `.addCookieAuth('__Host-sid')`.
5. `app.module.ts`:
   - `AuthenticationModule.forRootAsync({ inject: [ConfigService], globalGuard: false, useFactory: ... })` with `accessToken` + `refreshToken` only; `AuthorizationModule.forRoot({ globalGuard: false })`.
   - Remove `MailModule`, `UsersModule` (old), `AuthModule` (old), `AdminModule` (old), `NotesModule`; add `PlatformAdminModule`, `TenantAuthModule`, `TenantsModule`, `SampleModule`, `AdminManagementModule`, keep `FilesModule`, `HealthModule`, `DatabaseModule`, `StorageModule`, `OutboxModule`, `ScheduleModule`, `ThrottlerModule`.
6. Update `test/setup-env.ts` with `ADMIN_JWT_SECRET` (distinct test value) and `APPLE_CLIENT_IDS=cn.mypandora.danna.test`.
7. Run `pnpm check && pnpm lint && pnpm test`; commit: `refactor(api): wire two-domain config and module graph`.

---

## Task 3: Platform admin auth domain (independent JWT)

**Files (create):** `apps/api/src/modules/platform-admin/{platform-admin.module.ts,platform-admin.repository.ts,admin-jwt.service.ts,admin-auth.guard.ts,admin-auth.controller.ts,admin-auth.service.ts,admin-current-user.decorator.ts,dto/admin-sign-in.dto.ts}`.

**Steps:**
1. Write red unit tests first:
   - `admin-jwt.service.spec.ts`: signs with `ADMIN_JWT_SECRET`, verifies `scope:'admin'`, rejects tokens signed with `AUTH_JWT_SECRET`, rejects expired/wrong issuer/audience, rejects missing `scope`.
   - `admin-auth.guard.spec.ts`: no header → 401; valid admin Bearer → attaches `AdminIdentity`; tenant token → 401; disabled admin in DB → 401.
   - `admin-auth.service.spec.ts`: valid credentials → `tokenPair`; wrong password → 401; disabled admin → 401.
2. Implement `AdminJwtService`:
   - `new JwtSigner({ key: adminSecret, issuer: 'saas-admin', audience: 'admin-api', ttl: adminTtl })` and matching `JwtVerifier`.
   - `sign(adminId: string, email: string): Promise<{ accessToken: string }>` with `claims: { scope: 'admin' }`; `verify(token): Promise<AdminIdentity>` requiring `scope === 'admin'`.
3. Implement `AdminAuthGuard` (`CanActivate`): extract `Bearer`, `adminJwtService.verify`, load non-disabled admin from `PlatformAdminRepository`, attach to `request.admin`, throw `UnauthorizedException` otherwise.
4. Implement `AdminAuthController` under `@Controller('admin/auth')`: `GET /admin/auth/me` uses `@UseGuards(AdminAuthGuard)`; `POST /admin/auth/sign-in` omits guards (no global auth guard exists now), `@HttpCode(200)`, `@Throttle`, `@Body(zBody(adminSignInSchema))`.
5. Keep v1 simple: all platform admins are equal, no role column or role guard needed.
6. Run `pnpm check && pnpm lint && pnpm test`; commit: `feat(admin): add isolated platform-admin JWT auth`.

---

## Task 4: Tenant auth domain (Sign in with Apple + Bearer token rotation)

**Files (create):** `apps/api/src/modules/tenant-auth/{tenant-auth.module.ts,tenant-auth.controller.ts,tenant-auth.service.ts,apple-id-token.verifier.ts,drizzle-refresh-token.store.ts,tenant-jwt.provider.ts,tenant-auth.types.ts,dto/apple-sign-in.dto.ts}`; rewrite `apps/api/src/modules/users/**` as tenant user repository (avatar + profile only).

**Steps:**
1. Write red unit tests:
   - `apple-id-token.verifier.spec.ts`: valid RS256 JWKS token → `{ sub, email }`; wrong issuer/audience/expired → `UnauthorizedException`. Use a local RSA keypair + stubbed `JwksClient` fetch in tests; do not hit Apple network.
   - `tenant-auth.service.spec.ts`: first sign-in creates user + tenant + owner membership + identity in one transaction; repeat sign-in returns same user/tenant; disabled user rejected; refresh token rotation and reuse rejection via `TokenService`.
   - `tenant-jwt.provider.spec.ts`: `validate(claims)` returns `AuthUser` with `tenantId` and `role` from claims + active membership; disabled/missing membership → `null`.
2. Implement `AppleIdTokenVerifier` using `JwtVerifier({ jwks: new JwksClient({ jwksUri: 'https://appleid.apple.com/auth/keys' }), issuer: 'https://appleid.apple.com', audience: config.appleClientIds })`; returns `{ sub, email?: string }`.
3. Implement `TenantsRepository` / `UsersRepository` / `UserIdentitiesRepository` or a single `TenantAuthRepository` with an atomic `findOrCreateAppleUser(sub, email, displayName, tx)` returning `{ user, tenant, membership }`; generate unique tenant slug from displayName + short random suffix.
4. `TenantAuthService.appleSignIn(dto)`:
   - verify `identityToken` → `sub, email`
   - `findOrCreateAppleUser` (single transaction)
   - `tokenService.issue(user.id, { claims: { tenantId: tenant.id, role: membership.role }, method: 'apple' })` → `{ accessToken, refreshToken }` (plus `user` DTO).
5. `TenantAuthController` under `@Controller('tenant/auth')` with `@UseGuards(AuthenticationGuard, AuthorizationGuard)`:
   - `POST /tenant/auth/apple` → `@Public() @Can.Anyone()`, `@HttpCode(200)`, `@Throttle`.
   - `POST /tenant/auth/token/refresh` → `@Public() @Can.Anyone()`, body `refreshTokenSchema`, calls `tokenService.refresh`, maps `RefreshTokenError` → 401.
   - `POST /tenant/auth/token/revoke` → `@Public() @Can.Anyone()`, `tokenService.revoke`.
   - `GET /tenant/auth/me` → `@Can(TenantPolicy, 'signedIn')`, `@CurrentUser()` returns `TenantAuthUser`.
   - `PATCH /tenant/auth/me` → `@Can(TenantPolicy, 'signedIn')`, update `displayName`.
6. `DrizzleRefreshTokenStore implements RefreshTokenStore` (move atomic semantics from old `drizzle-authentication.store.ts`, keep `mark used` conditional update) registered via `AuthenticationStorage.registerSource({ refreshTokens: this })`.
7. `TenantJwtProvider extends JwtBearerProvider<AuthUser>` registered with `{ order: 0 }`; `validate(claims)` returns active user + tenant context parsed from claims. Augment `AuthenticationTypes` in `tenant-auth.types.ts` with `user: AuthUser`.
8. Rewrite `UsersController` / `UsersRepository` as tenant user profile + avatar endpoints: `POST /users/me/avatar` and `DELETE /users/me/avatar` guarded by `@UseGuards(AuthenticationGuard, AuthorizationGuard)` + `@Can(TenantPolicy, 'signedIn')`, returning `TenantAuthUser` (avatar URL via `Storage.url()`), keeping best-effort old-avatar cleanup; remove `GET /users` role/admin/status methods. Remove `SessionAuthProvider`, `SessionCookieProvider`, `PasswordHasher` usage from tenant domain.
9. Run `pnpm check && pnpm lint && pnpm test`; commit: `feat(tenant-auth): sign in with apple and bearer token rotation`.

---

## Task 5: Tenant isolation primitive + sample business module

**Files (create):** `apps/api/src/modules/tenants/{tenants.module.ts,tenant-policy.ts,current-tenant.decorator.ts,tenant-context.ts}`, `apps/api/src/modules/sample/{sample.module.ts,sample.controller.ts,sample.service.ts,sample.repository.ts,sample-events.handler.ts}`.

**Steps:**
1. Write red tests:
   - `tenant-policy.spec.ts`: signed-in tenant user passes; `null` fails; `owner/admin/member` ability checks pass for in-tenant roles.
   - `sample.service.spec.ts` + e2e: create/read/update/delete scoped by `tenantId`; tenant B cannot read/update/delete tenant A's item (404); list returns only current tenant's rows; creating item + outbox event in same transaction.
2. Implement `TenantPolicy` (`@Policy()`) with abilities `signedIn`, `manageMembers` (owner/admin) evaluated against `AuthUser.role`.
3. Implement `TenantContext` helper `requireTenantId(user: AuthUser): string` (throws 403 if absent) and `@CurrentTenant()` param decorator reading `request.user.tenantId`.
4. Implement `SampleRepository` with every query taking `tenantId` as first argument and applying `and(eq(sampleItems.tenantId, tenantId), ...)`; `SampleService` passes `requireTenantId(user)` everywhere; returns 404 on cross-tenant access.
5. `SampleController` under `@Controller('sample-items')` with `@UseGuards(AuthenticationGuard, AuthorizationGuard)` + `@Can(TenantPolicy, 'signedIn')`; CRUD with `zBody` + `paginate`; outbox event `sample.created` in the same transaction as insert; `SampleEventsHandler` with `@OnOutboxMessage({ topic: 'sample.created', consumer: 'sample-audit-log' })` (stable consumer name).
6. Run `pnpm check && pnpm lint && pnpm test`; commit: `feat(sample): tenant-isolated CRUD template with outbox`.

---

## Task 6: Admin management API (platform domain)

**Files (create):** `apps/api/src/modules/admin-management/{admin-management.module.ts,admin-management.controller.ts,admin-management.service.ts,admin-management.repository.ts,dto/*.ts}`.

**Steps:**
1. Write red tests: tenant token cannot hit `/admin/*` (401); admin token can list tenants/users, view detail, disable/enable tenant, disable/enable tenant user (revokes refresh-token families via `TokenService.revokeAll`).
2. Implement endpoints under `@Controller('admin')` + `@UseGuards(AdminAuthGuard)`:
   - `GET /admin/tenants` (paginated, search), `GET /admin/tenants/:id`, `PATCH /admin/tenants/:id/status`.
   - `GET /admin/users` (paginated, search), `GET /admin/users/:id` (with identity + membership), `PATCH /admin/users/:id/status`.
   - `GET /admin/health` (reuse `HealthService` or redirect to `/health`).
   - Placeholder endpoints (return `501 Not Implemented` or omit entirely per Web rule: "导航只列真实存在的页面，未接入的模块显示占位并写明所需端点").
3. Run `pnpm check && pnpm lint && pnpm test`; commit: `feat(admin): tenant and user management endpoints`.

---

## Task 7: Seed, reset, and e2e suite

**Files:** `apps/api/src/core/database/{seed.ts,reset.ts}`, `apps/api/test/{app.e2e-spec.ts,setup-env.ts}` (split into `admin.e2e-spec.ts`, `tenant-auth.e2e-spec.ts`, `sample.e2e-spec.ts`, `files.e2e-spec.ts` if clearer).

**Steps:**
1. Rewrite `seed.ts`: idempotently create platform admin (`SEED_ADMIN_EMAIL`/`SEED_ADMIN_PASSWORD`, scrypt hash via `PasswordHasher`), one demo tenant + owner user with `user_identities` row for local testing, 2 sample items. Do not create tenant passwords (Apple only).
2. Keep `reset.ts` working with new schema (`TRUNCATE ... CASCADE` covers all public tables + outbox data tables).
3. Rewrite e2e suite covering:
   - Admin login (`POST /admin/auth/sign-in`), `/admin/auth/me`, admin management endpoints; tenant token rejected on `/admin/*`.
   - Apple sign-in with stubbed `AppleIdTokenVerifier` override (test-only provider override via `app.overrideProvider(AppleIdTokenVerifier)`) → first sign-in creates tenant/membership, repeat returns same ids; refresh rotation + reuse detection + revoke; `/tenant/auth/me`.
   - Sample CRUD + tenant isolation (two Apple subs → two tenants; cross-tenant read/update/delete → 404).
   - File upload (`POST /files`, public `GET /files/:key`) and avatar endpoints (`POST/DELETE /users/me/avatar`) under tenant Bearer auth.
4. Run `DATABASE_URL=... pnpm db:migrate` on local dev DB and `TEST_DATABASE_URL=... pnpm --filter api test:e2e`; commit: `test: rebuild e2e coverage for two-domain SaaS scaffold`.

---

## Task 8: Web Admin console convergence

**Files:** rewrite `apps/web/src/lib/api/{client.ts,admin-auth.ts,admin.ts,types.ts}`, `apps/web/src/lib/auth.svelte.ts`, `apps/web/src/routes/**`, remove end-user components/pages.

**Steps:**
1. Write red unit tests for `adminAuthApi.signIn` / `me` / `signOut` and bearer token storage (`sessionStorage` + `Authorization: Bearer` header in `client.ts`).
2. `client.ts`: direct data parsing + unified `ApiError` unchanged; add admin access token injection (`getAdminToken()`), 401 clears token; no `credentials: 'include'` needed for tenant/admin APIs.
3. `(admin-auth)/login`: email + password → `POST /admin/auth/sign-in`, store token, goto `/(admin)/dashboard`.
4. `auth.svelte.ts`: admin-only store (`init()` calls `adminAuthApi.me()`, 401 clears token).
5. `(admin)/dashboard`: admin console with real data from `GET /admin/tenants`, `GET /admin/users`, `GET /health`; sections for AI/usage/subscription/etc. show explicit placeholders naming the endpoints they will need; no fabricated numbers.
6. Delete `(auth)/*` end-user routes, `account-panel.svelte`, old admin-users-panel, header links to end-user pages; update `header.svelte`, `+layout.svelte`, `+page.svelte`.
7. Add SvelteKit tests for new components; run `pnpm --filter web check && pnpm --filter web lint && pnpm --filter web test && pnpm --filter web build`; commit: `refactor(web): converge to developer-only admin console`.

---

## Task 9: Docs and final regression

**Files:** `AGENTS.md`, `README.md`, `.env.example`, `apps/api/vitest.config*.ts`.

**Steps:**
1. Update `AGENTS.md` to reflect two auth domains, schema tables, Apple sign-in, globalGuard-off pattern, tenant isolation rule, and Web admin-only scope.
2. Update `README.md` with endpoint table (`/admin/auth/*`, `/admin/*`, `/tenant/auth/*`, `/sample-items`, `/files`) and setup steps (migrate → seed → sign in as admin; iOS Apple config).
3. Update `.env.example` with `ADMIN_JWT_SECRET`, `ADMIN_JWT_TTL`, `APPLE_CLIENT_IDS`, `AUTH_JWT_AUDIENCE=ios`; remove obsolete email/password/magic-link vars.
4. Full regression: `pnpm check && pnpm lint && pnpm test && pnpm build` and `TEST_DATABASE_URL=... pnpm --filter api test:e2e`.
5. Commit: `docs: update scaffold docs for iOS-first SaaS`.

---

## Verification Checklist (before declaring done)

- `pnpm check && pnpm lint && pnpm test && pnpm build` green.
- `TEST_DATABASE_URL=postgres://hankaibo@localhost:5432/nest_svelte_starter_test pnpm --filter api test:e2e` green.
- Proof of auth isolation in e2e: tenant Bearer token → 401 on `/api/v1/admin/*`; admin JWT → 401 on `/api/v1/tenant/auth/me` and `/api/v1/sample-items`.
- Proof of tenant isolation in e2e: tenant A's Bearer token → 404 on tenant B's sample item (GET/PATCH/DELETE) and list contains only A's rows.
- Proof of token rotation in e2e: refresh returns a new pair; reusing the old refresh token revokes the family and subsequent refreshes fail with 401.
- `pnpm db:reset` works on the rebuilt schema.
