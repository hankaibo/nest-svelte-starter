import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthenticationGuard } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  createSampleItemSchema,
  querySampleItemsSchema,
  updateSampleItemSchema,
  type CreateSampleItemInput,
  type QuerySampleItemsInput,
  type UpdateSampleItemInput,
} from '@starter/contracts';
import { paginate } from '@shared/pagination.js';
import { zBody } from '@shared/zod-validation.pipe.js';
import { ApiZodBody } from '@shared/zod-openapi.js';
import { TenantPolicy } from '@modules/tenants/tenant-policy.js';
import { CurrentMembership, type Membership } from '@modules/tenants/membership.js';
import { TenantGuard } from '@modules/tenants/tenant.guard.js';
import { SampleService } from './sample.service.js';

@ApiTags('sample-items')
@ApiBearerAuth()
@UseGuards(AuthenticationGuard, TenantGuard, AuthorizationGuard)
@Can(TenantPolicy, 'signedIn')
@Controller('tenants/:tenantId/sample-items')
export class SampleController {
  constructor(private readonly sampleService: SampleService) {}

  @Post()
  @ApiOperation({ summary: 'Create a tenant-isolated sample item (emits sample.created via outbox)' })
  @ApiZodBody(createSampleItemSchema)
  create(@CurrentMembership() membership: Membership, @Body(zBody(createSampleItemSchema)) dto: CreateSampleItemInput) {
    return this.sampleService.create(membership, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List sample items in the current tenant (paginated, optional search)' })
  async findAll(@CurrentMembership() membership: Membership, @Query(zBody(querySampleItemsSchema)) query: QuerySampleItemsInput) {
    const [rows, total] = await this.sampleService.findAll(membership, query);
    return paginate(rows, total, query.page, query.limit);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a sample item in the current tenant' })
  findOne(@CurrentMembership() membership: Membership, @Param('id', ParseUUIDPipe) id: string) {
    return this.sampleService.findOne(membership, id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a sample item in the current tenant' })
  @ApiZodBody(updateSampleItemSchema)
  update(
    @CurrentMembership() membership: Membership,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zBody(updateSampleItemSchema)) dto: UpdateSampleItemInput,
  ) {
    return this.sampleService.update(membership, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a sample item in the current tenant' })
  remove(@CurrentMembership() membership: Membership, @Param('id', ParseUUIDPipe) id: string) {
    return this.sampleService.remove(membership, id);
  }
}
