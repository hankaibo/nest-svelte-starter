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
      'ai_features',
      'ai_providers',
      'ai_usage_counters',
      'ai_usage_events',
      'apple_subscription_notifications',
      'apple_subscriptions',
      'audit_events',
      'file_upload_intents',
      'files',
      'memberships',
      'plans',
      'platform_admins',
      'platform_audit_events',
      'refresh_tokens',
      'sample_items',
      'sync_changes',
      'sync_mutations',
      'sync_records',
      'tenant_quota_overrides',
      'tenant_usage',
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
      'role',
      'disabledAt',
      'failedLoginAttempts',
      'lockedUntil',
      'tokenVersion',
      'createdAt',
      'updatedAt',
    ]);
    expect(Object.keys(getTableColumns(schema.platformAuditEvents))).toEqual([
      'id',
      'actorAdminId',
      'targetAdminId',
      'action',
      'data',
      'createdAt',
    ]);
    expect(Object.keys(getTableColumns(schema.tenants))).toContain('slug');
    expect(Object.keys(getTableColumns(schema.tenants))).toContain('kind');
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
    expect(Object.keys(getTableColumns(schema.auditEvents))).toEqual([
      'id',
      'tenantId',
      'actorId',
      'actorType',
      'action',
      'data',
      'createdAt',
    ]);
  });

  it('models plans, quota overrides and usage ledgers', () => {
    expect(Object.keys(getTableColumns(schema.plans))).toEqual([
      'code',
      'name',
      'limits',
      'active',
      'createdAt',
      'updatedAt',
    ]);
    expect(Object.keys(getTableColumns(schema.tenantQuotaOverrides))).toEqual([
      'id',
      'tenantId',
      'key',
      'value',
      'note',
      'expiresAt',
      'createdAt',
      'updatedAt',
    ]);
    expect(Object.keys(getTableColumns(schema.aiProviders))).toEqual([
      'id',
      'name',
      'kind',
      'baseUrl',
      'apiKeyCiphertext',
      'apiKeyLast4',
      'enabled',
      'createdAt',
      'updatedAt',
    ]);
    expect(Object.keys(getTableColumns(schema.aiFeatures))).toEqual([
      'code',
      'providerId',
      'model',
      'maxOutputTokens',
      'timeoutMs',
      'enabled',
      'createdAt',
      'updatedAt',
    ]);
    expect(Object.keys(getTableColumns(schema.aiUsageEvents))).toEqual([
      'id',
      'tenantId',
      'userId',
      'feature',
      'provider',
      'model',
      'status',
      'reservedTokens',
      'inputTokens',
      'outputTokens',
      'totalTokens',
      'latencyMs',
      'requestId',
      'errorCode',
      'createdAt',
    ]);
    expect(Object.keys(getTableColumns(schema.tenantUsage))).toEqual([
      'tenantId',
      'storageBytes',
      'updatedAt',
    ]);
    expect(Object.keys(getTableColumns(schema.aiUsageCounters))).toEqual([
      'tenantId',
      'period',
      'feature',
      'calls',
      'inputTokens',
      'outputTokens',
      'totalTokens',
      'updatedAt',
    ]);
    expect(Object.keys(getTableColumns(schema.files))).toEqual([
      'id',
      'tenantId',
      'uploadedBy',
      'key',
      'sizeBytes',
      'contentType',
      'sha256',
      'purpose',
      'visibility',
      'status',
      'createdAt',
      'deletedAt',
    ]);
    expect(Object.keys(getTableColumns(schema.fileUploadIntents))).toEqual([
      'id',
      'tenantId',
      'uploadedBy',
      'key',
      'purpose',
      'visibility',
      'contentType',
      'sizeBytes',
      'status',
      'fileId',
      'expiresAt',
      'createdAt',
      'completedAt',
    ]);
    const tenantPlan = getTableConfig(schema.tenants).foreignKeys.find(
      (fk) => fk.getName() === 'tenants_plan_plans_code_fk',
    );
    expect(tenantPlan).toBeDefined();
    expect(Object.keys(getTableColumns(schema.tenants))).toContain('planSource');
    expect(Object.keys(getTableColumns(schema.appleSubscriptions))).toContain('originalTransactionId');
    expect(Object.keys(getTableColumns(schema.appleSubscriptionNotifications))).toContain('notificationUuid');
    expect(Object.keys(getTableColumns(schema.syncChanges))).toContain('seq');
    expect(Object.keys(getTableColumns(schema.syncRecords))).toContain('version');
    expect(Object.keys(getTableColumns(schema.syncMutations))).toContain('idempotencyKey');
    expect(Object.keys(getTableColumns(schema.syncMutations))).toContain('requestHash');
  });

  it('allows a user to belong to several tenants and unique Apple subjects', () => {
    const memberships = getTableConfig(schema.memberships);
    const singleTenantIndex = memberships.indexes.find(
      (index) => index.config.name === 'memberships_one_active_per_user_idx',
    );
    expect(singleTenantIndex).toBeUndefined();
    const tenantUserIndex = memberships.indexes.find(
      (index) => index.config.name === 'memberships_tenant_user_idx',
    );
    expect(tenantUserIndex?.config.unique).toBe(true);

    const identities = getTableConfig(schema.userIdentities);
    const identityIndex = identities.indexes.find(
      (index) => index.config.name === 'user_identities_provider_subject_idx',
    );
    expect(identityIndex?.config.unique).toBe(true);
  });
});
