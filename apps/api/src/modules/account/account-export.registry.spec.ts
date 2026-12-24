import { describe, expect, it } from 'vitest';
import { AccountExportRegistry } from './account-export.registry.js';

const context = {
  userId: '11111111-1111-4111-8111-111111111111',
  tenantId: '22222222-2222-4222-8222-222222222222',
  tenantName: 'Demo',
  tenantSlug: 'demo-abcd',
  tenantKind: 'personal' as const,
  plan: 'free',
  role: 'owner' as const,
};

describe('AccountExportRegistry', () => {
  it('merges contributor outputs by key per tenant', async () => {
    const registry = new AccountExportRegistry();
    registry.register({ key: 'sampleItems', exportTenant: async () => [{ id: 'a' }] });
    registry.register({ key: 'visits', exportTenant: async (ctx) => [{ tenantId: ctx.tenantId }] });
    await expect(registry.exportTenant(context)).resolves.toEqual({
      sampleItems: [{ id: 'a' }],
      visits: [{ tenantId: context.tenantId }],
    });
  });

  it('rejects invalid and duplicate keys', () => {
    const registry = new AccountExportRegistry();
    expect(() => registry.register({ key: 'Bad-Key', exportTenant: async () => [] })).toThrow(
      'Invalid account export contributor key',
    );
    registry.register({ key: 'visits', exportTenant: async () => [] });
    expect(() => registry.register({ key: 'visits', exportTenant: async () => [] })).toThrow(
      'Duplicate account export contributor key',
    );
  });
});
