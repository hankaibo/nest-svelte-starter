export const USER_ROLES = ['user', 'admin'] as const;
export type UserRole = (typeof USER_ROLES)[number];

/** What the rest of the application sees: never includes the password hash. */
export interface AuthUser {
  id: string;
  email: string;
  displayName: string | null;
  emailVerified: boolean;
  roles: UserRole[];
  createdAt: Date;
  avatarKey: string | null;
  avatarUrl: string | null;
}

/** Admin view of a user: the auth shape plus the disable flag. Never includes the password hash. */
export interface AdminUserRecord extends AuthUser {
  disabledAt: Date | null;
}
