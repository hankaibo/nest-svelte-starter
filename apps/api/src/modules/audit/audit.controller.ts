import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AuthenticationGuard } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { auditEventQuerySchema, type AuditEvent, type AuditEventQuery } from '@starter/contracts';
import { zBody } from '@shared/zod-validation.pipe.js';
import { CurrentMembership, MinRole, type Membership } from '@modules/tenants/membership.js';
import { TenantGuard } from '@modules/tenants/tenant.guard.js';
import { TenantPolicy } from '@modules/tenants/tenant-policy.js';
import { AuditRepository } from './audit.repository.js';

@ApiTags('tenant-audit')
@ApiBearerAuth()
@UseGuards(AuthenticationGuard, TenantGuard, AuthorizationGuard)
@Can(TenantPolicy, 'signedIn')
@Controller('tenants/:tenantId/audit-events')
export class AuditController {
  constructor(private readonly auditRepository: AuditRepository) {}

  @Get()
  @MinRole('admin')
  @ApiOperation({ summary: 'Latest audit events of the tenant (admin+)' })
  list(
    @CurrentMembership() membership: Membership,
    @Query(zBody(auditEventQuerySchema)) query: AuditEventQuery,
  ): Promise<AuditEvent[]> {
    return this.auditRepository.listLatest(membership.tenantId, query.limit);
  }
}