export type {
	AdminQuery,
	AdminSignInInput,
	AdminTenantDetail,
	AdminTenantUser,
	AdminToken,
	AdminUser,
	AdminUserDetail,
	AdminUserMembership,
	Paginated,
	SetTenantStatusInput,
	SetTenantUserStatusInput,
	Tenant,
	TenantMember,
	TenantStatus
} from '@starter/contracts';

export interface HealthResult {
	status: 'ok';
	database: 'up';
	uptime: number;
	timestamp: string;
}
