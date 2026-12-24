import { getTableColumns, getTableName } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import * as schema from './index.js';

describe('iOS SaaS scaffold schema', () => {
  it('exposes only the expected public tables', () => {
    const tables = Object.values(schema)
      .filter((value) => typeof value === 'object' && value !== null && Symbol.for('drizzle:Name') in value)
      .map((value) => getTableName(value as never))
      .sort();
    expect(tables).toEqual([
      'memberships',
      'platform_admins',
      'refresh_tokens',
      'sample_items',
      'tenants',
      'user_identities',
      'users',
    ]);
  });

  it('models platform admins, tenants, users, identities, memberships and sample items', () => {
    expect(Object.keys(getTableColumns(schema.platformAdmins))).toEqual([
      'id',
      'email',
      'passwordHash',
      'displayName',
      'disabledAt',
      'createdAt',
      'updatedAt',
    ]);
    expect(Object.keys(getTableColumns(schema.tenants))).toContain('slug');
    expect(Object.keys(getTableColumns(schema.users))).toEqual([
      'id',
      'displayName',
      'avatarKey',
      'disabledAt',
      'createdAt',
      'updatedAt',
    ]);
    expect(Object.keys(getTableColumns(schema.userIdentities))).toContain('providerSubject');
    expect(Object.keys(getTableColumns(schema.memberships))).toEqual([
      'id',
      'tenantId',
      'userId',
      'role',
      'status',
      'createdAt',
      'updatedAt',
    ]);
    expect(Object.keys(getTableColumns(schema.sampleItems))).toContain('tenantId');
    expect(Object.keys(getTableColumns(schema.refreshTokens))).toContain('familyId');
  });

  it('enforces one active membership per user and unique Apple subjects', () => {
    const memberships = getTableConfig(schema.memberships);
    const activeIndex = memberships.indexes.find((index) => index.config.name === 'memberships_one_active_per_user_idx');
    expect(activeIndex?.config.unique).toBe(true);
    expect(activeIndex?.config.where).toBeDefined();

    const identities = getTableConfig(schema.userIdentities);
    const identityIndex = identities.indexes.find(
      (index) => index.config.name === 'user_identities_provider_subject_idx',
    );
    expect(identityIndex?.config.unique).toBe(true);
  });
});
