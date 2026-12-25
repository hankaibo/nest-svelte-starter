import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadAppConfig, validateEnv } from './app.config.js';

const testRootPem = readFileSync(resolve(process.cwd(), 'test/fixtures/apple-unit-test-root.pem'), 'utf8');

const baseEnv = (): NodeJS.ProcessEnv => ({
  NODE_ENV: 'development',
  DATABASE_URL: 'postgres://user:pass@localhost:5432/db',
  AUTH_JWT_SECRET: 'x'.repeat(48),
  ADMIN_JWT_SECRET: 'a'.repeat(48),
});

const productionEnv = (): NodeJS.ProcessEnv => ({
  ...baseEnv(),
  NODE_ENV: 'production',
  AUTH_JWT_SECRET: 'x'.repeat(48),
  ADMIN_JWT_SECRET: 'a'.repeat(48),
  WEB_ORIGINS: 'https://admin.example.com',
  APPLE_CLIENT_IDS: 'cn.example.app,cn.example.service',
  STORAGE_PUBLIC_BASE_URL: 'https://api.example.com/api/v1/files',
  FILE_SIGNING_SECRET: 's'.repeat(40),
  AI_KEY_ENCRYPTION_SECRET: Buffer.alloc(32, 9).toString('base64'),
  APPLE_ROOT_CA_PEM: testRootPem,
  APPLE_BUNDLE_ID: 'cn.example.app',
  APPLE_PRODUCT_PLAN_MAP: '{"com.example.app.pro.monthly":"pro","com.example.app.pro.yearly":"pro"}',
});

describe('validateEnv', () => {
  it('accepts a minimal valid environment', () => {
    expect(() => validateEnv(baseEnv())).not.toThrow();
  });

  it('requires DATABASE_URL and a 32+ byte AUTH_JWT_SECRET', () => {
    expect(() => validateEnv({ ...baseEnv(), DATABASE_URL: '' })).toThrow(/DATABASE_URL/);
    expect(() => validateEnv({ ...baseEnv(), AUTH_JWT_SECRET: 'too-short' })).toThrow(/32 bytes/);
  });

  it('requires a 32+ byte ADMIN_JWT_SECRET distinct from AUTH_JWT_SECRET', () => {
    expect(() => validateEnv({ ...baseEnv(), ADMIN_JWT_SECRET: 'short' })).toThrow(/32 bytes/);
    expect(() => validateEnv({ ...baseEnv(), ADMIN_JWT_SECRET: 'x'.repeat(48) })).toThrow(/ADMIN_JWT_SECRET/);
  });

  it('refuses placeholder secrets in production', () => {
    expect(() =>
      validateEnv({
        ...productionEnv(),
        AUTH_JWT_SECRET: 'change-me-to-a-long-random-string-at-least-32-bytes',
      }),
    ).toThrow(/placeholder/);
    expect(() =>
      validateEnv({
        ...productionEnv(),
        ADMIN_JWT_SECRET: 'change-me-to-a-long-random-string-at-least-32-bytes',
      }),
    ).toThrow(/placeholder/);
  });

  it('requires APPLE_CLIENT_IDS in production', () => {
    expect(() => validateEnv({ ...productionEnv(), APPLE_CLIENT_IDS: ' , ' })).toThrow(/APPLE_CLIENT_IDS/);
    expect(() => validateEnv(productionEnv())).not.toThrow();
  });

  it('does not require MAIL_SMTP_URL now that mail is removed', () => {
    expect(() => validateEnv(productionEnv())).not.toThrow();
  });

  it('requires a non-placeholder 32+ byte FILE_SIGNING_SECRET in production local storage', () => {
    expect(() => validateEnv({ ...productionEnv(), FILE_SIGNING_SECRET: '' })).toThrow(/FILE_SIGNING_SECRET/);
    expect(() => validateEnv({ ...productionEnv(), FILE_SIGNING_SECRET: 'too-short' })).toThrow(/32 bytes/);
    expect(() =>
      validateEnv({
        ...productionEnv(),
        FILE_SIGNING_SECRET: 'change-me-to-a-long-random-string-at-least-32-bytes',
      }),
    ).toThrow(/placeholder/);
    expect(() =>
      validateEnv({ ...productionEnv(), FILE_SIGNING_SECRET: undefined, STORAGE_DRIVER: 'oss' }),
    ).not.toThrow(/FILE_SIGNING_SECRET/);
  });

  it('requires a valid 32-byte base64 AI_KEY_ENCRYPTION_SECRET in production', () => {
    expect(() => validateEnv({ ...productionEnv(), AI_KEY_ENCRYPTION_SECRET: '' })).toThrow(
      /AI_KEY_ENCRYPTION_SECRET/,
    );
    expect(() => validateEnv({ ...productionEnv(), AI_KEY_ENCRYPTION_SECRET: 'not base64!' })).toThrow(
      /AI_KEY_ENCRYPTION_SECRET/,
    );
    expect(() =>
      validateEnv({ ...productionEnv(), AI_KEY_ENCRYPTION_SECRET: Buffer.alloc(16).toString('base64') }),
    ).toThrow(/32 bytes/);
    expect(() =>
      validateEnv({
        ...productionEnv(),
        AI_KEY_ENCRYPTION_SECRET: 'change-me-to-a-long-random-string-at-least-32-bytes',
      }),
    ).toThrow(/placeholder/);
  });

  it('validates optional signed URL base URLs and previous signing keys', () => {
    expect(() =>
      validateEnv({
        ...productionEnv(),
        STORAGE_SIGNED_URL_BASE_URL: 'https://api.example.com/files/content',
      }),
    ).not.toThrow();
    expect(() =>
      validateEnv({ ...productionEnv(), STORAGE_SIGNED_URL_BASE_URL: 'https://api.example.com/files?x=1' }),
    ).toThrow(/STORAGE_SIGNED_URL_BASE_URL/);
    expect(() => validateEnv({ ...productionEnv(), FILE_SIGNING_SECRET_PREVIOUS: 'short' })).toThrow(
      /FILE_SIGNING_SECRET_PREVIOUS/,
    );
  });

  it('validates optional Sign in with Apple revocation credentials as an all-or-nothing group', () => {
    const pem = generateKeyPairSync('ec', { namedCurve: 'P-256' })
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString();
    expect(() =>
      validateEnv({ ...baseEnv(), APPLE_TEAM_ID: 'TEAM123456', APPLE_KEY_ID: 'KEY1234567' }),
    ).toThrow(/must all be set together/);
    expect(() =>
      validateEnv({
        ...baseEnv(),
        APPLE_TEAM_ID: 'TEAM123456',
        APPLE_KEY_ID: 'KEY1234567',
        APPLE_PRIVATE_KEY: 'not-a-key',
        APPLE_CLIENT_IDS: 'cn.example.app',
      }),
    ).toThrow(/APPLE_PRIVATE_KEY/);
    expect(() =>
      validateEnv({
        ...baseEnv(),
        APPLE_TEAM_ID: 'TEAM123456',
        APPLE_KEY_ID: 'KEY1234567',
        APPLE_PRIVATE_KEY: pem,
      }),
    ).toThrow(/APPLE_CLIENT_IDS/);
    const escaped = pem.replace(/\n/g, '\\n');
    expect(() =>
      validateEnv({
        ...baseEnv(),
        APPLE_CLIENT_IDS: 'cn.example.app',
        APPLE_TEAM_ID: 'TEAM123456',
        APPLE_KEY_ID: 'KEY1234567',
        APPLE_PRIVATE_KEY: escaped,
      }),
    ).not.toThrow();
    const previousEnv = { ...process.env };
    try {
      Object.assign(process.env, {
        ...baseEnv(),
        APPLE_CLIENT_IDS: 'cn.example.app',
        APPLE_TEAM_ID: 'TEAM123456',
        APPLE_KEY_ID: 'KEY1234567',
        APPLE_PRIVATE_KEY: escaped,
      });
      expect(loadAppConfig().apple.revocation).toEqual({
        teamId: 'TEAM123456',
        keyId: 'KEY1234567',
        privateKeyPem: pem,
      });
      delete process.env.APPLE_TEAM_ID;
      delete process.env.APPLE_KEY_ID;
      delete process.env.APPLE_PRIVATE_KEY;
      expect(loadAppConfig().apple.revocation).toBeNull();
    } finally {
      process.env = previousEnv;
    }
  });

  it('rejects unknown NODE_ENV values', () => {
    expect(() => validateEnv({ ...baseEnv(), NODE_ENV: 'staging' as any })).toThrow();
  });
});

describe('loadAppConfig', () => {
  it('derives defaults from NODE_ENV and WEB_ORIGINS', () => {
    const previous = { ...process.env };
    Object.assign(process.env, baseEnv(), {
      WEB_ORIGINS: 'https://app.example.com/',
    });
    delete process.env.API_PORT;
    delete process.env.PORT;
    try {
      const config = loadAppConfig();
      expect(config.port).toBe(3000);
      expect(config.webOrigins).toEqual(['https://app.example.com']);
      expect(config.auth.jwtAudience).toBe('ios');
      expect(config.auth.accessTokenTtl).toBe('30m');
      expect(config.auth.refreshTokenTtl).toBe('90d');
      expect(config.auth.refreshTokenAbsoluteTtl).toBe('90d');
      expect(config.admin.jwtTtl).toBe('2h');
      expect(config.apple.clientIds).toEqual([]);
    } finally {
      process.env = previous;
    }
  });

  it('parses a comma-separated WEB_ORIGINS list, trimming slashes and blanks', () => {
    const previous = { ...process.env };
    Object.assign(process.env, baseEnv(), {
      WEB_ORIGINS: ' https://a.mypandora.cn/ , https://b.mypandora.cn ,',
    });
    try {
      expect(loadAppConfig().webOrigins).toEqual(['https://a.mypandora.cn', 'https://b.mypandora.cn']);
    } finally {
      process.env = previous;
    }
  });

  it('parses comma-separated APPLE_CLIENT_IDS', () => {
    const previous = { ...process.env };
    Object.assign(process.env, baseEnv(), {
      APPLE_CLIENT_IDS: ' cn.example.app , cn.example.service , ',
    });
    try {
      expect(loadAppConfig().apple.clientIds).toEqual(['cn.example.app', 'cn.example.service']);
    } finally {
      process.env = previous;
    }
  });

  it('rejects WEB_ORIGINS entries that are not bare http(s) origins', () => {
    for (const bad of ['https://a.mypandora.cn/app', 'admin.mypandora.cn', 'ftp://a.mypandora.cn']) {
      const previous = { ...process.env };
      Object.assign(process.env, baseEnv(), { WEB_ORIGINS: bad });
      try {
        expect(() => loadAppConfig()).toThrow(/WEB_ORIGINS/);
      } finally {
        process.env = previous;
      }
    }
  });

  it('lowercases WEB_ORIGINS entries', () => {
    const previous = { ...process.env };
    Object.assign(process.env, baseEnv(), { WEB_ORIGINS: 'HTTPS://Admin.MyPandora.cn' });
    try {
      expect(loadAppConfig().webOrigins).toEqual(['https://admin.mypandora.cn']);
    } finally {
      process.env = previous;
    }
  });

  it('falls back to the local web origin when WEB_ORIGINS is blank', () => {
    const previous = { ...process.env };
    Object.assign(process.env, baseEnv(), { WEB_ORIGINS: ' , ' });
    try {
      expect(loadAppConfig().webOrigins).toEqual(['http://localhost:5173']);
    } finally {
      process.env = previous;
    }
  });
});

describe('production config', () => {
  it('requires WEB_ORIGINS in production instead of falling back to localhost', () => {
    expect(() =>
      validateEnv({
        ...productionEnv(),
        WEB_ORIGINS: '',
      }),
    ).toThrow(/WEB_ORIGINS/);
  });

  it('requires STORAGE_PUBLIC_BASE_URL for local storage in production', () => {
    expect(() =>
      validateEnv({
        ...productionEnv(),
        STORAGE_PUBLIC_BASE_URL: '',
        STORAGE_DRIVER: 'local',
      }),
    ).toThrow(/STORAGE_PUBLIC_BASE_URL/);
  });

  it('requires OSS_CDN_BASE_URL for oss storage in production', () => {
    expect(() =>
      validateEnv({
        ...productionEnv(),
        STORAGE_DRIVER: 'oss',
        OSS_REGION: 'cn-hangzhou',
        OSS_BUCKET: 'my-bucket',
        OSS_ACCESS_KEY_ID: 'key',
        OSS_ACCESS_KEY_SECRET: 'secret',
      }),
    ).toThrow(/OSS_CDN_BASE_URL/);
  });
});

describe('storage public URL', () => {
  it('defaults to the local API files route in development', () => {
    const previous = { ...process.env };
    Object.assign(process.env, baseEnv());
    delete process.env.STORAGE_PUBLIC_BASE_URL;
    delete process.env.API_PORT;
    delete process.env.PORT;
    try {
      expect(loadAppConfig().storage.publicBaseUrl).toBe('http://localhost:3000/api/v1/files');
    } finally {
      process.env = previous;
    }
  });

  it('trims a trailing slash from STORAGE_PUBLIC_BASE_URL', () => {
    const previous = { ...process.env };
    Object.assign(process.env, baseEnv(), {
      STORAGE_PUBLIC_BASE_URL: 'https://api-xxx.mypandora.cn/api/v1/files/',
    });
    try {
      expect(loadAppConfig().storage.publicBaseUrl).toBe('https://api-xxx.mypandora.cn/api/v1/files');
    } finally {
      process.env = previous;
    }
  });
});

describe('Apple IAP env validation', () => {
  it('requires root CA, bundleId and product plan map in production by default', () => {
    expect(() => validateEnv({ ...productionEnv(), APPLE_ROOT_CA_PEM: '' })).toThrow(/APPLE_ROOT_CA/);
    expect(() => validateEnv({ ...productionEnv(), APPLE_BUNDLE_ID: '' })).toThrow(/APPLE_BUNDLE_ID/);
    expect(() => validateEnv({ ...productionEnv(), APPLE_PRODUCT_PLAN_MAP: '' })).toThrow(
      /APPLE_PRODUCT_PLAN_MAP/,
    );
    expect(() =>
      validateEnv({
        ...productionEnv(),
        APPLE_IAP_ENABLED: 'false',
        APPLE_ROOT_CA_PEM: undefined,
        APPLE_BUNDLE_ID: undefined,
        APPLE_PRODUCT_PLAN_MAP: undefined,
      }),
    ).not.toThrow();
  });

  it('rejects invalid product map JSON and unparsable root certificates', () => {
    expect(() => validateEnv({ ...productionEnv(), APPLE_PRODUCT_PLAN_MAP: '{bad json' })).toThrow(
      /APPLE_PRODUCT_PLAN_MAP/,
    );
    expect(() => validateEnv({ ...productionEnv(), APPLE_PRODUCT_PLAN_MAP: '{"p": 1}' })).toThrow(
      /APPLE_PRODUCT_PLAN_MAP/,
    );
    expect(() => validateEnv({ ...productionEnv(), APPLE_ROOT_CA_PEM: 'not-a-certificate' })).toThrow(
      /X\.509/,
    );
  });

  it('validates App Store Connect API key group separately from Sign in with Apple key', () => {
    const keyPem = generateKeyPairSync('ec', { namedCurve: 'P-256' })
      .privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString();
    expect(() => validateEnv({ ...baseEnv(), APPLE_ASC_ISSUER_ID: 'issuer-1' })).toThrow(
      /must all be set together/,
    );
    expect(() =>
      validateEnv({
        ...baseEnv(),
        APPLE_ASC_ISSUER_ID: 'issuer-1',
        APPLE_ASC_KEY_ID: 'asc-key-1',
        APPLE_ASC_PRIVATE_KEY: keyPem,
      }),
    ).not.toThrow();
    const prev = process.env;
    try {
      process.env = {
        ...baseEnv(),
        APPLE_ASC_ISSUER_ID: 'issuer-1',
        APPLE_ASC_KEY_ID: 'asc-key-1',
        APPLE_ASC_PRIVATE_KEY: keyPem,
        APPLE_PRODUCT_PLAN_MAP: '{"com.example.pro":"pro"}',
      };
      const cfg = loadAppConfig();
      expect(cfg.billing.api).toEqual({
        issuerId: 'issuer-1',
        keyId: 'asc-key-1',
        privateKeyPem: keyPem.trim(),
        environment: 'production',
      });
      expect(cfg.billing.productPlanMap).toEqual({ 'com.example.pro': 'pro' });
    } finally {
      process.env = prev;
    }
  });
});
