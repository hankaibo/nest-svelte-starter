import { describe, expect, it } from 'vitest';
import type { AuthUser } from '@modules/tenant-auth/tenant-auth.types.js';
import { TenantPolicy } from './tenant-policy.js';

const user = (role: AuthUser['role']): AuthUser => ({
  id: '11111111-1111-4111-8111-111111111111',
  displayName: 'Member',
  tenantId: '22222222-2222-4222-8222-222222222222',
  role,
  avatarKey: null,
  avatarUrl: null,
  createdAt: '2026-01-01T00:00:00.000Z',
});

describe('TenantPolicy', () => {
  const policy = new TenantPolicy();

  it('allows a signed-in tenant user and rejects null', () => {
    expect(policy.signedIn(user('member'))).toBe(true);
    expect(policy.signedIn(null)).toBe(false);
  });

  it('allows owner and admin to manage members, rejects member, role-less and null', () => {
    expect(policy.manageMembers(user('owner'))).toBe(true);
    expect(policy.manageMembers(user('admin'))).toBe(true);
    expect(policy.manageMembers(user('member'))).toBe(false);
    expect(policy.manageMembers(user(undefined))).toBe(false);
    expect(policy.manageMembers(null)).toBe(false);
  });
});