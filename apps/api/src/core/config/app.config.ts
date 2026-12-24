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
  }, z.number().int().min(0).max(65535));

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  APP_NAME: z.string().trim().min(1).default('nest-svelte-starter'),
  API_PORT: portFromEnv(4100).optional(),
  PORT: portFromEnv(4100).optional(),
  API_PREFIX: z.string().trim().min(1).default('api'),
  APP_LOG_LEVEL: z.string().trim().optional(),
  WEB_ORIGINS: z.string().trim().optional(),
  TRUST_PROXY: booleanFromEnv,
  DATABASE_URL: z.string().trim().min(1, 'DATABASE_URL is required'),
  DATABASE_MAX_CONNECTIONS: portFromEnv(10),
  DATABASE_LOGGING: booleanFromEnv,
  AUTH_JWT_SECRET: z
    .string()
    .min(32, 'AUTH_JWT_SECRET must be at least 32 bytes')
    .refine((value) => Buffer.byteLength(value, 'utf8') >= 32, 'AUTH_JWT_SECRET must be at least 32 bytes'),
  AUTH_JWT_ISSUER: z.string().trim().min(1).default('nest-svelte-starter'),
  AUTH_JWT_AUDIENCE: z.string().trim().min(1).default('web'),
  AUTH_ACCESS_TOKEN_TTL: z.string().trim().min(1).default('15m'),
  AUTH_REFRESH_TOKEN_TTL: z.string().trim().min(1).default('30d'),
  AUTH_REFRESH_TOKEN_ABSOLUTE_TTL: z.string().trim().min(1).default('90d'),
  AUTH_SESSION_ABSOLUTE_TTL: z.string().trim().min(1).default('14d'),
  AUTH_SESSION_IDLE_TTL: z.string().trim().min(1).default('7d'),
  AUTH_EMAIL_VERIFY_URL: z.string().trim().optional(),
  AUTH_PASSWORD_RESET_URL: z.string().trim().optional(),
  AUTH_MAGIC_LINK_URL: z.string().trim().optional(),
  MAIL_FROM: z.string().trim().min(1).default('Nest Svelte Starter <no-reply@starter.local>'),
  MAIL_SMTP_URL: z.string().trim().optional(),
  STORAGE_DRIVER: z.enum(['local', 'oss']).default('local'),
  STORAGE_LOCAL_DIR: z.string().trim().min(1).default('uploads'),
  STORAGE_PUBLIC_BASE_URL: z.string().trim().optional(),
  OSS_REGION: z.string().trim().optional(),
  OSS_BUCKET: z.string().trim().optional(),
  OSS_ACCESS_KEY_ID: z.string().trim().optional(),
  OSS_ACCESS_KEY_SECRET: z.string().trim().optional(),
  OSS_ENDPOINT: z.string().trim().optional(),
  OSS_CDN_BASE_URL: z.string().trim().optional(),
  OUTBOX_CLEANUP_ENABLED: booleanFromEnv,
  OUTBOX_INBOX_RETENTION_DAYS: portFromEnv(14),
  OUTBOX_DEAD_LETTER_RETENTION_DAYS: portFromEnv(30),
  WEB_PORT: portFromEnv(5180).optional(),
});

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
  if (value.NODE_ENV === 'production' && PLACEHOLDER_SECRET_PATTERN.test(value.AUTH_JWT_SECRET)) {
    throw new Error('AUTH_JWT_SECRET still looks like a placeholder; set a real random secret in production');
  }
  if (value.NODE_ENV === 'production' && !value.MAIL_SMTP_URL?.trim()) {
    throw new Error('MAIL_SMTP_URL is required in production');
  }
  if (value.NODE_ENV === 'production' && !value.WEB_ORIGINS?.trim()) {
    throw new Error('WEB_ORIGINS is required in production');
  }
  if (value.NODE_ENV === 'production' && value.STORAGE_DRIVER === 'local' && !value.STORAGE_PUBLIC_BASE_URL?.trim()) {
    throw new Error('STORAGE_PUBLIC_BASE_URL is required in production when STORAGE_DRIVER=local');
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
  return value;
}

function parseOrigins(value: string | undefined, fallback: string): string[] {
  const entries = (value ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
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
  const port = env.API_PORT ?? env.PORT ?? 4100;
  const webPort = env.WEB_PORT ?? 5180;
  const webOrigins = parseOrigins(env.WEB_ORIGINS, `http://localhost:${webPort}`);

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
      sessionAbsoluteTtl: env.AUTH_SESSION_ABSOLUTE_TTL,
      sessionIdleTtl: env.AUTH_SESSION_IDLE_TTL,
      emailVerifyUrl: env.AUTH_EMAIL_VERIFY_URL ?? `${webOrigins[0]}/verify-email`,
      passwordResetUrl: env.AUTH_PASSWORD_RESET_URL ?? `${webOrigins[0]}/reset-password`,
      magicLinkUrl: env.AUTH_MAGIC_LINK_URL ?? `${webOrigins[0]}/magic-link`,
    },
    mail: {
      from: env.MAIL_FROM,
      smtpUrl: env.MAIL_SMTP_URL?.trim() || null,
    },
    storage: {
      driver: env.STORAGE_DRIVER,
      localDir: env.STORAGE_LOCAL_DIR,
      publicBaseUrl:
        env.STORAGE_PUBLIC_BASE_URL?.replace(/\/$/, '') ||
        `http://localhost:${port}/${env.API_PREFIX}/v1/files`,
      oss: {
        region: env.OSS_REGION ?? null,
        bucket: env.OSS_BUCKET ?? null,
        accessKeyId: env.OSS_ACCESS_KEY_ID ?? null,
        accessKeySecret: env.OSS_ACCESS_KEY_SECRET ?? null,
        endpoint: env.OSS_ENDPOINT ?? null,
        cdnBaseUrl: env.OSS_CDN_BASE_URL?.replace(/\/$/, '') ?? null,
      },
    },
    outbox: {
      cleanupEnabled: env.OUTBOX_CLEANUP_ENABLED ?? env.NODE_ENV !== 'test',
      inboxRetentionDays: env.OUTBOX_INBOX_RETENTION_DAYS ?? 14,
      deadLetterRetentionDays: env.OUTBOX_DEAD_LETTER_RETENTION_DAYS ?? 30,
    },
  } as const;
}

export type ResolvedAppConfig = ReturnType<typeof loadAppConfig>;
