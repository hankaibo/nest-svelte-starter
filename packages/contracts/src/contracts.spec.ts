import { describe, expect, it } from 'vitest';
import { adminPasswordSchema, adminPlatformAuditQuerySchema } from './admin-auth.js';
import { emailSchema, passwordSchema } from './common.js';
import { createFileSchema, fileQuerySchema, filePurposeSchema } from './files.js';
import { createTenantSchema } from './tenants.js';
import { syncPullQuerySchema, syncPushSchema } from './sync.js';

const VALID_PASSWORD = 'Admin-Strong-2026!';
const RECORD_ID = '11111111-1111-4111-8111-111111111111';

const validChange = (index = 0) => ({
  idempotencyKey: `key-${index}`,
  resource: 'sample_item',
  recordId: RECORD_ID,
  operation: 'upsert' as const,
});

describe('contracts: credentials and identity schemas', () => {
  it('enforces the strong password policy for admin credentials', () => {
    expect(adminPasswordSchema.safeParse(VALID_PASSWORD).success).toBe(true);

    const invalidPasswords = [
      'Aa1!short', // shorter than 12 chars
      'admin-lower-123!', // missing uppercase
      'ADMIN-UPPER-123!', // missing lowercase
      'AdminWithoutDigit!', // missing digit
      'AdminWithoutSymbol123', // missing symbol
      'Password-Strong-2026!', // default prefix rejected case-insensitively
      'CHANGEME-Strong-2026!', // change-me / changeme prefix rejected
      `${VALID_PASSWORD}${'x'.repeat(111)}`, // longer than 128 chars
    ];
    for (const password of invalidPasswords) {
      expect(adminPasswordSchema.safeParse(password).success, password).toBe(false);
    }
  });

  it('keeps sign-in password bounds wider than admin creation policy', () => {
    expect(passwordSchema.safeParse('12345678').success).toBe(true);
    expect(passwordSchema.safeParse('1234567').success).toBe(false);
    expect(passwordSchema.safeParse('a'.repeat(128)).success).toBe(true);
    expect(passwordSchema.safeParse('a'.repeat(129)).success).toBe(false);
  });

  it('trims and validates email addresses', () => {
    expect(emailSchema.parse('  User@Example.com ')).toBe('User@Example.com');
    expect(emailSchema.safeParse('not-an-email').success).toBe(false);
    expect(emailSchema.safeParse('').success).toBe(false);
  });
});

describe('contracts: pagination and query defaults', () => {
  it('applies defaults and coerces numeric strings within bounds', () => {
    expect(adminPlatformAuditQuerySchema.parse({})).toEqual({ limit: 50 });
    expect(adminPlatformAuditQuerySchema.parse({ limit: '25' })).toEqual({ limit: 25 });
    expect(adminPlatformAuditQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(adminPlatformAuditQuerySchema.safeParse({ limit: 101 }).success).toBe(false);

    expect(fileQuerySchema.parse({})).toEqual({ limit: 50 });
    expect(fileQuerySchema.parse({ limit: '100', purpose: 'clothing' })).toEqual({
      limit: 100,
      purpose: 'clothing',
    });
    expect(fileQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(fileQuerySchema.safeParse({ limit: 'abc' }).success).toBe(false);
  });

  it('validates file purpose and default visibility', () => {
    expect(createFileSchema.parse({ purpose: 'clothing' })).toEqual({
      purpose: 'clothing',
      visibility: 'private',
    });
    expect(filePurposeSchema.safeParse('a'.repeat(40)).success).toBe(true);
    expect(filePurposeSchema.safeParse('a'.repeat(41)).success).toBe(false);
    expect(filePurposeSchema.safeParse('UPPER').success).toBe(false);
    expect(filePurposeSchema.safeParse('bad purpose!').success).toBe(false);
  });
});

describe('contracts: sync and tenant schemas', () => {
  it('applies sync pull defaults and enforces cursor/resources boundaries', () => {
    expect(syncPullQuerySchema.parse({})).toEqual({ since: '0', limit: 200 });
    expect(syncPullQuerySchema.safeParse({ since: '-1' }).success).toBe(false);
    expect(syncPullQuerySchema.safeParse({ since: '1.5' }).success).toBe(false);
    expect(syncPullQuerySchema.safeParse({ limit: '501' }).success).toBe(false);
    expect(syncPullQuerySchema.safeParse({ resources: 'r'.repeat(1000) }).success).toBe(true);
    expect(syncPullQuerySchema.safeParse({ resources: 'r'.repeat(1001) }).success).toBe(false);
  });

  it('enforces sync push batch size, idempotency key and resource name rules', () => {
    expect(syncPushSchema.safeParse({ changes: [] }).success).toBe(false);
    expect(syncPushSchema.safeParse({ changes: [validChange()] }).success).toBe(true);
    expect(
      syncPushSchema.safeParse({ changes: Array.from({ length: 100 }, (_, i) => validChange(i)) }).success,
    ).toBe(true);
    expect(
      syncPushSchema.safeParse({ changes: Array.from({ length: 101 }, (_, i) => validChange(i)) }).success,
    ).toBe(false);
    expect(
      syncPushSchema.safeParse({ changes: [{ ...validChange(), idempotencyKey: 'k'.repeat(101) }] }).success,
    ).toBe(false);
    expect(
      syncPushSchema.safeParse({ changes: [{ ...validChange(), resource: 'Bad Resource' }] }).success,
    ).toBe(false);
  });

  it('rejects blank tenant names after trimming and enforces max length', () => {
    expect(createTenantSchema.safeParse({ name: '   ' }).success).toBe(false);
    expect(createTenantSchema.parse({ name: '  Demo  ' })).toEqual({ name: 'Demo' });
    expect(createTenantSchema.safeParse({ name: 'a'.repeat(100) }).success).toBe(true);
    expect(createTenantSchema.safeParse({ name: 'a'.repeat(101) }).success).toBe(false);
  });
});
