import { describe, expect, it } from 'vitest';
import { adminUsersQuerySchema, setUserStatusSchema, updateUserRolesSchema } from './admin-users.dto.js';

describe('admin user DTOs', () => {
  it('rejects duplicate roles', () => {
    expect(updateUserRolesSchema.safeParse({ roles: ['admin', 'admin'] }).success).toBe(false);
  });

  it('rejects an empty role list', () => {
    expect(updateUserRolesSchema.safeParse({ roles: [] }).success).toBe(false);
  });

  it('rejects unknown roles', () => {
    expect(updateUserRolesSchema.safeParse({ roles: ['owner'] }).success).toBe(false);
  });

  it('accepts user and admin together', () => {
    expect(updateUserRolesSchema.safeParse({ roles: ['user', 'admin'] }).success).toBe(true);
  });

  it('coerces paging query strings to numbers', () => {
    const parsed = adminUsersQuerySchema.parse({ page: '2', limit: '5', search: ' ada ' });
    expect(parsed).toEqual({ page: 2, limit: 5, search: 'ada' });
  });

  it('requires a boolean disabled flag', () => {
    expect(setUserStatusSchema.safeParse({ disabled: 'yes' }).success).toBe(false);
    expect(setUserStatusSchema.safeParse({ disabled: true }).success).toBe(true);
  });
});
