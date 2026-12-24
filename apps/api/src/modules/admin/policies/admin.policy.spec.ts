import { describe, expect, it } from 'vitest';
import type { AuthUser } from '@modules/users/user.types.js';
import { AdminPolicy } from './admin.policy.js';

const user = (roles: AuthUser['roles']): AuthUser => ({
  id: '00000000-0000-4000-8000-000000000001',
  email: 'ada@example.com',
  displayName: 'Ada',
  emailVerified: true,
  roles,
  createdAt: new Date(0),
  avatarKey: null,
  avatarUrl: null,
});

describe('AdminPolicy', () => {
  const policy = new AdminPolicy();

  it('denies guests', () => {
    expect(policy.manageUsers(null)).toBe(false);
    expect(policy.updateUserRoles(null)).toBe(false);
    expect(policy.setUserStatus(null)).toBe(false);
  });

  it('denies plain users', () => {
    expect(policy.manageUsers(user(['user']))).toBe(false);
    expect(policy.updateUserRoles(user(['user']))).toBe(false);
    expect(policy.setUserStatus(user(['user']))).toBe(false);
  });

  it('allows admins', () => {
    expect(policy.manageUsers(user(['user', 'admin']))).toBe(true);
    expect(policy.updateUserRoles(user(['user', 'admin']))).toBe(true);
    expect(policy.setUserStatus(user(['user', 'admin']))).toBe(true);
  });
});
