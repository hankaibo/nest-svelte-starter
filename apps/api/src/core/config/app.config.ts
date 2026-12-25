import { createHash, createPrivateKey, X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { z } from 'zod';

const PLACEHOLDER_SECRET_PATTERN = /change-me|replace|example|secret/i;

const booleanFromEnv = z.preprocess((value) => {
  if (value === undefined || value === '' || value === null) return undefined;
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return value;
}, z.boolean().optional());

const portFromEnv = (fallback: number) =>
  z.preprocess((value) => {
    if (value === undefined || value === '' || value === null) return fallback;
    if (typeof value === 'number') return value;
    if (typeof value === 'string') return Number.parseInt(value, 10);
    return value;
  }, z.number().int().min(0).max(65535)); // 0 lets tests bind an ephemeral port

/** Positive integer env parser for non-port settings (pool size, retention days). */
const positiveIntFromEnv = (fallback: number, max = 100_000) =>
  z.preprocess((value) => {
    if (value === undefined || value === '' || value === null) return fallback;
    if (typeof value === 'number') return value;
    if (typeof value === 'string') return Number.parseInt(value, 10);
    return value;
  }, z.number().int().min(1).max(max));

const secretSchema = (name: string) =>
  z
    .string()
    .min(32, `${name} must be at least 32 bytes`)
    .refine((value) => Buffer.byteLength(value, 'utf8') >= 32, `${name} must be at least 32 bytes`);

/** Accepts base64 of exactly 32 random bytes (`openssl rand -base64 32`). */
const parseAiKeyEncryptionSecret = (secret: string): Buffer => {
  const trimmed = secret.trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
    throw new Error('must be base64 of 32 random bytes');
  }
  const key = Buffer.from(trimmed, 'base64');
  if (key.length !== 32) {
    throw new Error('must decode to exactly 32 bytes');
  }
  return key;
};

const stringList = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  APP_NAME: z.string().trim().min(1).default('nest-svelte-starter'),
  API_PORT: portFromEnv(3000).optional(),
  PORT: portFromEnv(3000).optional(),
  API_PREFIX: z.string().trim().min(1).default('api'),
  APP_LOG_LEVEL: z.string().trim().optional(),
  WEB_ORIGINS: z.string().trim().optional(),
  TRUST_PROXY: booleanFromEnv,
  DATABASE_URL: z.string().trim().min(1, 'DATABASE_URL is required'),
  DATABASE_MAX_CONNECTIONS: positiveIntFromEnv(10, 1000),
  DATABASE_LOGGING: booleanFromEnv,
  AUTH_JWT_SECRET: secretSchema('AUTH_JWT_SECRET'),
  AUTH_JWT_ISSUER: z.string().trim().min(1).default('nest-svelte-starter'),
  AUTH_JWT_AUDIENCE: z.string().trim().min(1).default('ios'),
  AUTH_ACCESS_TOKEN_TTL: z.string().trim().min(1).default('30m'),
  AUTH_REFRESH_TOKEN_TTL: z.string().trim().min(1).default('90d'),
  AUTH_REFRESH_TOKEN_ABSOLUTE_TTL: z.string().trim().min(1).default('90d'),
  ADMIN_JWT_SECRET: secretSchema('ADMIN_JWT_SECRET'),
  ADMIN_JWT_TTL: z.string().trim().min(1).default('2h'),
  APPLE_CLIENT_IDS: z.string().trim().optional(),
  APPLE_TEAM_ID: z.string().trim().optional(),
  APPLE_KEY_ID: z.string().trim().optional(),
  APPLE_IAP_ENABLED: booleanFromEnv,
  APPLE_BUNDLE_ID: z.string().trim().min(1).optional(),
  APPLE_APP_APPLE_ID: z.string().trim().optional(),
  APPLE_ENVIRONMENT: z.enum(['production', 'sandbox']).optional(),
  APPLE_ROOT_CA_PEM: z.string().optional(),
  APPLE_ROOT_CA_PATH: z.string().trim().min(1).optional(),
  APPLE_PRODUCT_PLAN_MAP: z.string().trim().optional(),
  APPLE_ASC_ISSUER_ID: z.string().trim().min(1).optional(),
  APPLE_ASC_KEY_ID: z.string().trim().min(1).optional(),
  APPLE_ASC_PRIVATE_KEY: z.string().optional(),
  APPLE_ASC_PRIVATE_KEY_PATH: z.string().trim().min(1).optional(),
  BILLING_RECONCILIATION_ENABLED: booleanFromEnv,
  /** PKCS#8 PEM private key (Sign in with Apple key); literal `\n` escapes are accepted. */
  APPLE_PRIVATE_KEY: z.string().optional(),
  STORAGE_DRIVER: z.enum(['local', 'oss']).default('local'),
  STORAGE_LOCAL_DIR: z.string().trim().min(1).default('uploads'),
  STORAGE_PUBLIC_BASE_URL: z.string().trim().optional(),
  STORAGE_SIGNED_URL_BASE_URL: z.string().trim().optional(),
  FILE_SIGNING_SECRET: z.string().optional(),
  FILE_SIGNING_SECRET_PREVIOUS: z.string().optional(),
  AI_KEY_ENCRYPTION_SECRET: z.string().optional(),
  OSS_REGION: z.string().trim().optional(),
  OSS_BUCKET: z.string().trim().optional(),
  OSS_ACCESS_KEY_ID: z.string().trim().optional(),
  OSS_ACCESS_KEY_SECRET: z.string().trim().optional(),
  OSS_ENDPOINT: z.string().trim().optional(),
  OSS_CDN_BASE_URL: z.string().trim().optional(),
  OUTBOX_CLEANUP_ENABLED: booleanFromEnv,
  OUTBOX_INBOX_RETENTION_DAYS: positiveIntFromEnv(14, 3650),
  OUTBOX_DEAD_LETTER_RETENTION_DAYS: positiveIntFromEnv(30, 3650),
  WEB_PORT: portFromEnv(5173).optional(),
});

const productPlanMapSchema = z.record(z.string().trim().min(1), z.string().trim().min(1));

/** Parses `APPLE_PRODUCT_PLAN_MAP` JSON: `{ "<productId>": "<planCode>" }`. */
export function parseProductPlanMap(raw: string | undefined): Record<string, string> {
  const trimmed = raw?.trim();
  if (!trimmed) return {};
  let decoded: unknown;
  try {
    decoded = JSON.parse(trimmed);
  } catch {
    throw new Error('APPLE_PRODUCT_PLAN_MAP must be valid JSON');
  }
  const parsed = productPlanMapSchema.safeParse(decoded);
  if (!parsed.success) {
    throw new Error('APPLE_PRODUCT_PLAN_MAP must be an object of non-empty string plan codes');
  }
  return Object.fromEntries(
    Object.entries(parsed.data).map(([productId, plan]) => [productId.trim(), plan.trim()]),
  );
}

function readOptionalFile(path: string | undefined, label: string): string | null {
  if (!path?.trim()) return null;
  try {
    return readFileSync(path.trim(), 'utf8');
  } catch {
    throw new Error(`${label} file could not be read: ${path.trim()}`);
  }
}

/** Accepts a PEM block or base64-encoded DER certificate string. */
function normalizeCertificatePem(raw: string): string {
  const trimmed = raw.replace(/\\n/g, '\n').trim();
  if (trimmed.includes('-----BEGIN CERTIFICATE-----')) return trimmed;
  const der = Buffer.from(trimmed.replace(/\s+/g, ''), 'base64');
  if (der.length === 0) return trimmed;
  const b64 = der.toString('base64');
  const lines = b64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN CERTIFICATE-----\n${lines.join('\n')}\n-----END CERTIFICATE-----\n`;
}

function resolveAppleRootPem(value: z.infer<typeof envSchema>): string | null {
  if (value.APPLE_ROOT_CA_PEM?.trim()) return normalizeCertificatePem(value.APPLE_ROOT_CA_PEM);
  const fromFile = readOptionalFile(value.APPLE_ROOT_CA_PATH, 'APPLE_ROOT_CA_PATH');
  return fromFile ? normalizeCertificatePem(fromFile) : null;
}

function resolveAscPrivateKeyPem(value: z.infer<typeof envSchema>): string | null {
  if (value.APPLE_ASC_PRIVATE_KEY?.trim()) return value.APPLE_ASC_PRIVATE_KEY.replace(/\\n/g, '\n').trim();
  const fromFile = readOptionalFile(value.APPLE_ASC_PRIVATE_KEY_PATH, 'APPLE_ASC_PRIVATE_KEY_PATH');
  return fromFile ? fromFile.trim() : null;
}

function formatIssues(issues: z.ZodIssue[]): string {
  return issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join('.') : 'env';
      return `${path}: ${issue.message}`;
    })
    .join('; ');
}

export function validateEnv(env: NodeJS.ProcessEnv = process.env): z.infer<typeof envSchema> {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid environment: ${formatIssues(parsed.error.issues)}`);
  }

  const value = parsed.data;
  if (value.NODE_ENV === 'production') {
    for (const name of ['AUTH_JWT_SECRET', 'ADMIN_JWT_SECRET'] as const) {
      if (PLACEHOLDER_SECRET_PATTERN.test(value[name])) {
        throw new Error(`${name} still looks like a placeholder; set a real random secret in production`);
      }
    }
  }
  if (value.ADMIN_JWT_SECRET === value.AUTH_JWT_SECRET) {
    throw new Error('ADMIN_JWT_SECRET must be distinct from AUTH_JWT_SECRET');
  }
  if (value.NODE_ENV === 'production' && stringList(value.APPLE_CLIENT_IDS).length === 0) {
    throw new Error('APPLE_CLIENT_IDS is required in production');
  }
  const appleRevocationFields = [value.APPLE_TEAM_ID, value.APPLE_KEY_ID, value.APPLE_PRIVATE_KEY].map(
    (entry) => entry?.trim() ?? '',
  );
  if (appleRevocationFields.some(Boolean) && !appleRevocationFields.every(Boolean)) {
    throw new Error('APPLE_TEAM_ID, APPLE_KEY_ID and APPLE_PRIVATE_KEY must all be set together');
  }
  if (appleRevocationFields.every(Boolean)) {
    if (stringList(value.APPLE_CLIENT_IDS).length === 0) {
      throw new Error('APPLE_CLIENT_IDS is required when Apple token revocation is configured');
    }
    try {
      createPrivateKey(appleRevocationFields[2]!.replace(/\\n/g, '\n'));
    } catch {
      throw new Error('APPLE_PRIVATE_KEY must be a valid PKCS#8 PEM private key');
    }
  }
  if (value.NODE_ENV === 'production' && !value.WEB_ORIGINS?.trim()) {
    throw new Error('WEB_ORIGINS is required in production');
  }
  if (
    value.NODE_ENV === 'production' &&
    value.STORAGE_DRIVER === 'local' &&
    !value.STORAGE_PUBLIC_BASE_URL?.trim()
  ) {
    throw new Error('STORAGE_PUBLIC_BASE_URL is required in production when STORAGE_DRIVER=local');
  }
  for (const name of ['FILE_SIGNING_SECRET', 'FILE_SIGNING_SECRET_PREVIOUS'] as const) {
    const secret = value[name];
    if (secret !== undefined && secret !== '' && Buffer.byteLength(secret, 'utf8') < 32) {
      throw new Error(`${name} must be at least 32 bytes`);
    }
  }
  if (value.AI_KEY_ENCRYPTION_SECRET?.trim()) {
    if (value.NODE_ENV === 'production' && PLACEHOLDER_SECRET_PATTERN.test(value.AI_KEY_ENCRYPTION_SECRET)) {
      throw new Error(
        'AI_KEY_ENCRYPTION_SECRET still looks like a placeholder; set a real random secret in production',
      );
    }
    try {
      parseAiKeyEncryptionSecret(value.AI_KEY_ENCRYPTION_SECRET);
    } catch (error) {
      throw new Error(`AI_KEY_ENCRYPTION_SECRET invalid: ${(error as Error).message}`);
    }
  } else if (value.NODE_ENV === 'production') {
    throw new Error('AI_KEY_ENCRYPTION_SECRET is required in production');
  }
  if (value.STORAGE_DRIVER === 'local' && value.NODE_ENV === 'production') {
    if (!value.FILE_SIGNING_SECRET?.trim()) {
      throw new Error('FILE_SIGNING_SECRET is required in production when STORAGE_DRIVER=local');
    }
    if (PLACEHOLDER_SECRET_PATTERN.test(value.FILE_SIGNING_SECRET)) {
      throw new Error(
        'FILE_SIGNING_SECRET still looks like a placeholder; set a real random secret in production',
      );
    }
  }
  if (value.STORAGE_SIGNED_URL_BASE_URL) {
    let signedBase: URL;
    try {
      signedBase = new URL(value.STORAGE_SIGNED_URL_BASE_URL);
    } catch {
      throw new Error(`STORAGE_SIGNED_URL_BASE_URL is not a valid URL: ${value.STORAGE_SIGNED_URL_BASE_URL}`);
    }
    if (
      (signedBase.protocol !== 'http:' && signedBase.protocol !== 'https:') ||
      signedBase.search ||
      signedBase.hash
    ) {
      throw new Error('STORAGE_SIGNED_URL_BASE_URL must be an http(s) URL without query or hash');
    }
  }
  if (value.STORAGE_DRIVER === 'oss') {
    const missing = [
      'OSS_REGION',
      'OSS_BUCKET',
      'OSS_ACCESS_KEY_ID',
      'OSS_ACCESS_KEY_SECRET',
      'OSS_CDN_BASE_URL',
    ].filter((key) => !value[key as keyof typeof value]);
    if (missing.length > 0) {
      throw new Error(`Missing OSS config: ${missing.join(', ')}`);
    }
  }

  const productPlanMap = parseProductPlanMap(value.APPLE_PRODUCT_PLAN_MAP);
  const appleRootPem = resolveAppleRootPem(value);
  if (appleRootPem) {
    try {
      new X509Certificate(appleRootPem);
    } catch {
      throw new Error('APPLE_ROOT_CA_PEM / APPLE_ROOT_CA_PATH must be a valid X.509 certificate');
    }
  }
  const ascPrivateKeyPem = resolveAscPrivateKeyPem(value);
  const ascFields = [value.APPLE_ASC_ISSUER_ID ?? '', value.APPLE_ASC_KEY_ID ?? '', ascPrivateKeyPem ?? ''];
  if (ascFields.some(Boolean) && !ascFields.every(Boolean)) {
    throw new Error(
      'APPLE_ASC_ISSUER_ID, APPLE_ASC_KEY_ID and APPLE_ASC_PRIVATE_KEY(_PATH) must all be set together',
    );
  }
  if (ascPrivateKeyPem) {
    try {
      createPrivateKey(ascPrivateKeyPem);
    } catch {
      throw new Error('APPLE_ASC_PRIVATE_KEY must be a valid PKCS#8 PEM private key');
    }
  }
  if (value.NODE_ENV === 'production' && (value.APPLE_IAP_ENABLED ?? true)) {
    if (!appleRootPem) {
      throw new Error(
        'APPLE_ROOT_CA_PEM or APPLE_ROOT_CA_PATH is required in production when Apple IAP is enabled',
      );
    }
    if (!value.APPLE_BUNDLE_ID?.trim()) {
      throw new Error('APPLE_BUNDLE_ID is required in production when Apple IAP is enabled');
    }
    if (Object.keys(productPlanMap).length === 0) {
      throw new Error('APPLE_PRODUCT_PLAN_MAP must map at least one Apple productId to a plan in production');
    }
  }
  return value;
}

function parseOrigins(value: string | undefined, fallback: string): string[] {
  const entries = stringList(value);
  if (entries.length === 0) {
    return [parseOrigin(fallback)];
  }
  return [...new Set(entries.map((entry) => parseOrigin(entry)))];
}

function parseOrigin(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`WEB_ORIGINS entry is not a valid URL: ${value}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`WEB_ORIGINS entry must use http(s): ${value}`);
  }
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    throw new Error(
      `WEB_ORIGINS entry must be a bare origin (no path, query, fragment, or credentials): ${value}`,
    );
  }
  return url.origin;
}

export function loadAppConfig() {
  const env = validateEnv();
  const port = env.API_PORT ?? env.PORT ?? 3000;
  const webPort = env.WEB_PORT ?? 5173;
  const webOrigins = parseOrigins(env.WEB_ORIGINS, `http://localhost:${webPort}`);
  const publicBaseUrl =
    env.STORAGE_PUBLIC_BASE_URL?.replace(/\/$/, '') || `http://localhost:${port}/${env.API_PREFIX}/v1/files`;
  // App-served signed URLs (LocalDisk) need stable HMAC keys; dev/test fall back to a
  // derivation of AUTH_JWT_SECRET, production requires an explicit FILE_SIGNING_SECRET.
  const signingKeys = [env.FILE_SIGNING_SECRET, env.FILE_SIGNING_SECRET_PREVIOUS]
    .map((secret) => secret?.trim())
    .filter((secret): secret is string => Boolean(secret));
  if (signingKeys.length === 0) {
    signingKeys.push(createHash('sha256').update(`${env.AUTH_JWT_SECRET}:file-signing`).digest('hex'));
  }
  const signedUrlBaseUrl = env.STORAGE_SIGNED_URL_BASE_URL?.replace(/\/$/, '') || `${publicBaseUrl}/content`;
  const aiEncryptionKey = env.AI_KEY_ENCRYPTION_SECRET?.trim()
    ? parseAiKeyEncryptionSecret(env.AI_KEY_ENCRYPTION_SECRET)
    : createHash('sha256').update(`${env.AUTH_JWT_SECRET}:ai-key-encryption`).digest();
  const ascPrivateKeyPem = resolveAscPrivateKeyPem(env);
  const appleRootPem = resolveAppleRootPem(env);

  return {
    nodeEnv: env.NODE_ENV,
    name: env.APP_NAME,
    port,
    apiPrefix: env.API_PREFIX,
    logLevel: env.APP_LOG_LEVEL ?? (env.NODE_ENV === 'production' ? 'info' : 'debug'),
    webOrigins,
    trustProxy: env.TRUST_PROXY ?? env.NODE_ENV === 'production',
    database: {
      url: env.DATABASE_URL,
      maxConnections: env.DATABASE_MAX_CONNECTIONS ?? 10,
      logging: env.DATABASE_LOGGING ?? false,
    },
    auth: {
      jwtSecret: env.AUTH_JWT_SECRET,
      jwtIssuer: env.AUTH_JWT_ISSUER,
      jwtAudience: env.AUTH_JWT_AUDIENCE,
      accessTokenTtl: env.AUTH_ACCESS_TOKEN_TTL,
      refreshTokenTtl: env.AUTH_REFRESH_TOKEN_TTL,
      refreshTokenAbsoluteTtl: env.AUTH_REFRESH_TOKEN_ABSOLUTE_TTL,
    },
    admin: {
      jwtSecret: env.ADMIN_JWT_SECRET,
      jwtTtl: env.ADMIN_JWT_TTL,
    },
    apple: {
      clientIds: [...new Set(stringList(env.APPLE_CLIENT_IDS))],
      revocation:
        env.APPLE_TEAM_ID?.trim() && env.APPLE_KEY_ID?.trim() && env.APPLE_PRIVATE_KEY?.trim()
          ? {
              teamId: env.APPLE_TEAM_ID.trim(),
              keyId: env.APPLE_KEY_ID.trim(),
              privateKeyPem: env.APPLE_PRIVATE_KEY.trim().replace(/\\n/g, '\n'),
            }
          : null,
    },
    billing: {
      enabled: env.APPLE_IAP_ENABLED ?? true,
      strict: env.NODE_ENV === 'production',
      bundleId: env.APPLE_BUNDLE_ID?.trim() || null,
      appAppleId: env.APPLE_APP_APPLE_ID?.trim() || null,
      expectedEnvironment: env.APPLE_ENVIRONMENT ?? null,
      rootPem: appleRootPem,
      productPlanMap: parseProductPlanMap(env.APPLE_PRODUCT_PLAN_MAP),
      reconciliationEnabled: env.BILLING_RECONCILIATION_ENABLED ?? env.NODE_ENV !== 'test',
      api:
        env.APPLE_ASC_ISSUER_ID && env.APPLE_ASC_KEY_ID && ascPrivateKeyPem
          ? {
              issuerId: env.APPLE_ASC_ISSUER_ID,
              keyId: env.APPLE_ASC_KEY_ID,
              privateKeyPem: ascPrivateKeyPem,
              environment: env.APPLE_ENVIRONMENT ?? 'production',
            }
          : null,
    },
    storage: {
      driver: env.STORAGE_DRIVER,
      localDir: env.STORAGE_LOCAL_DIR,
      publicBaseUrl,
      signedUrlBaseUrl,
      signingKeys,
      oss: {
        region: env.OSS_REGION ?? null,
        bucket: env.OSS_BUCKET ?? null,
        accessKeyId: env.OSS_ACCESS_KEY_ID ?? null,
        accessKeySecret: env.OSS_ACCESS_KEY_SECRET ?? null,
        endpoint: env.OSS_ENDPOINT ?? null,
        cdnBaseUrl: env.OSS_CDN_BASE_URL?.replace(/\/$/, '') ?? null,
      },
    },
    ai: {
      encryptionKeyBase64: aiEncryptionKey.toString('base64'),
    },
    outbox: {
      cleanupEnabled: env.OUTBOX_CLEANUP_ENABLED ?? env.NODE_ENV !== 'test',
      inboxRetentionDays: env.OUTBOX_INBOX_RETENTION_DAYS ?? 14,
      deadLetterRetentionDays: env.OUTBOX_DEAD_LETTER_RETENTION_DAYS ?? 30,
    },
  } as const;
}

export type ResolvedAppConfig = ReturnType<typeof loadAppConfig>;
