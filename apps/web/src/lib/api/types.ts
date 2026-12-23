import type { AuthUser } from '@starter/contracts';

export type {
	AuthUser,
	SessionInfo,
	Note,
	Paginated,
	SignInInput,
	SignUpInput,
	UpdateProfileInput,
	CreateNoteInput,
	UpdateNoteInput,
	AdminUsersQuery,
	UpdateUserRolesInput,
	SetUserStatusInput
} from '@starter/contracts';

export type UserRole = 'user' | 'admin';

export interface AdminUserRecord extends AuthUser {
	disabledAt: string | null;
}
