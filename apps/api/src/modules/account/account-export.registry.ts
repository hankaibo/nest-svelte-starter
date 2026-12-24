import { Injectable } from '@nestjs/common';
import type { TenantKind, TenantRole } from '@starter/contracts';

export interface AccountExportTenantContext {
  userId: string;
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  tenantKind: TenantKind;
  plan: string;
  role: TenantRole;
}

/**
 * App modules register one contributor per business slice. Each contributor's key becomes a
 * property under `tenants[].business` in `GET /users/me/export`.
 */
export interface AccountExportContributor {
  key: string;
  exportTenant(context: AccountExportTenantContext): Promise<unknown>;
}

const KEY_PATTERN = /^[a-z][a-zA-Z0-9]{0,39}$/;

@Injectable()
export class AccountExportRegistry {
  private readonly contributors = new Map<string, AccountExportContributor>();

  register(contributor: AccountExportContributor): void {
    if (!KEY_PATTERN.test(contributor.key)) {
      throw new Error(`Invalid account export contributor key: ${contributor.key}`);
    }
    if (this.contributors.has(contributor.key)) {
      throw new Error(`Duplicate account export contributor key: ${contributor.key}`);
    }
    this.contributors.set(contributor.key, contributor);
  }

  async exportTenant(context: AccountExportTenantContext): Promise<Record<string, unknown>> {
    const contributors = [...this.contributors.values()];
    const values = await Promise.all(contributors.map((contributor) => contributor.exportTenant(context)));
    return Object.fromEntries(contributors.map((contributor, index) => [contributor.key, values[index]]));
  }
}
