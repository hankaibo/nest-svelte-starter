import { describe, expect, it } from 'vitest';
import { loadAppConfig, validateEnv } from './app.config.js';

const baseEnv = (): NodeJS.ProcessEnv => ({
  NODE_ENV: 'development',
  DATABASE_URL: 'postgres://user:pass@localhost:5432/db',
  AUTH_JWT_SECRET: 'x'.repeat(48),
});

describe('validateEnv', () => {
  it('accepts a minimal valid environment', () => {
    expect(() => validateEnv(baseEnv())).not.toThrow();
  });

  it('requires DATABASE_URL and a 32+ byte AUTH_JWT_SECRET', () => {
    expect(() => validateEnv({ ...baseEnv(), DATABASE_URL: '' })).toThrow(/DATABASE_URL/);
    expect(() => validateEnv({ ...baseEnv(), AUTH_JWT_SECRET: 'too-short' })).toThrow(/32 bytes/);
  });

  it('refuses placeholder secrets in production', () => {
    expect(() =>
      validateEnv({
        ...baseEnv(),
        NODE_ENV: 'production',
        AUTH_JWT_SECRET: 'change-me-to-a-long-random-string-at-least-32-bytes',
      }),
    ).toThrow(/placeholder/);
  });

  it('rejects unknown NODE_ENV values', () => {
    expect(() => validateEnv({ ...baseEnv(), NODE_ENV: 'staging' as any })).toThrow();
  });
});

describe('loadAppConfig', () => {
  it('derives defaults from NODE_ENV, WEB_ORIGINS and auth URLs', () => {
    const previous = { ...process.env };
    Object.assign(process.env, baseEnv(), {
      WEB_ORIGINS: 'https://app.example.com/',
      AUTH_JWT_SECRET: 'y'.repeat(48),
    });
    delete process.env.API_PORT;
    delete process.env.PORT;
    try {
      const config = loadAppConfig();
      expect(config.port).toBe(4100);
      expect(config.webOrigins).toEqual(['https://app.example.com']);
      expect(config.auth.emailVerifyUrl).toBe('https://app.example.com/verify-email');
      expect(config.auth.passwordResetUrl).toBe('https://app.example.com/reset-password');
      expect(config.mail.smtpUrl).toBeNull();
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
      expect(loadAppConfig().webOrigins).toEqual(['http://localhost:5180']);
    } finally {
      process.env = previous;
    }
  });
});

describe('production mail', () => {
  it('requires MAIL_SMTP_URL in production', () => {
    expect(() =>
      validateEnv({
        ...baseEnv(),
        NODE_ENV: 'production',
        AUTH_JWT_SECRET: 'q'.repeat(48),
        WEB_ORIGINS: 'https://admin.example.com',
        MAIL_SMTP_URL: '',
      }),
    ).toThrow(/MAIL_SMTP_URL/);
  });

  it('requires WEB_ORIGINS in production instead of falling back to localhost', () => {
    expect(() =>
      validateEnv({
        ...baseEnv(),
        NODE_ENV: 'production',
        AUTH_JWT_SECRET: 'q'.repeat(48),
        MAIL_SMTP_URL: 'smtp://mail.example.com',
        WEB_ORIGINS: '',
      }),
    ).toThrow(/WEB_ORIGINS/);
  });

  it('requires STORAGE_PUBLIC_BASE_URL for local storage in production', () => {
    expect(() =>
      validateEnv({
        ...baseEnv(),
        NODE_ENV: 'production',
        AUTH_JWT_SECRET: 'q'.repeat(48),
        MAIL_SMTP_URL: 'smtp://mail.example.com',
        WEB_ORIGINS: 'https://admin.example.com',
        STORAGE_DRIVER: 'local',
      }),
    ).toThrow(/STORAGE_PUBLIC_BASE_URL/);
  });

  it('requires OSS_CDN_BASE_URL for oss storage in production', () => {
    expect(() =>
      validateEnv({
        ...baseEnv(),
        NODE_ENV: 'production',
        AUTH_JWT_SECRET: 'q'.repeat(48),
        MAIL_SMTP_URL: 'smtp://mail.example.com',
        WEB_ORIGINS: 'https://admin.example.com',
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
      expect(loadAppConfig().storage.publicBaseUrl).toBe('http://localhost:4100/api/v1/files');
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
      expect(loadAppConfig().storage.publicBaseUrl).toBe(
        'https://api-xxx.mypandora.cn/api/v1/files',
      );
    } finally {
      process.env = previous;
    }
  });
});
