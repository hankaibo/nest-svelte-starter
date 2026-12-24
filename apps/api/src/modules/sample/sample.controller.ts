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
import { AuthenticationGuard, CurrentUser } from '@nestjs/authentication';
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
import type { AuthUser } from '@modules/tenant-auth/tenant-auth.types.js';
import { TenantPolicy } from '@modules/tenants/tenant-policy.js';
import { SampleService } from './sample.service.js';

@ApiTags('sample-items')
@ApiBearerAuth()
@UseGuards(AuthenticationGuard, AuthorizationGuard)
@Can(TenantPolicy, 'signedIn')
@Controller('sample-items')
export class SampleController {
  constructor(private readonly sampleService: SampleService) {}

  @Post()
  @ApiOperation({ summary: 'Create a tenant-isolated sample item (emits sample.created via outbox)' })
  create(@CurrentUser() user: AuthUser, @Body(zBody(createSampleItemSchema)) dto: CreateSampleItemInput) {
    return this.sampleService.create(user, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List sample items in the current tenant (paginated, optional search)' })
  async findAll(@CurrentUser() user: AuthUser, @Query(zBody(querySampleItemsSchema)) query: QuerySampleItemsInput) {
    const [rows, total] = await this.sampleService.findAll(user, query);
    return paginate(rows, total, query.page, query.limit);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a sample item in the current tenant' })
  findOne(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.sampleService.findOne(user, id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update a sample item in the current tenant' })
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zBody(updateSampleItemSchema)) dto: UpdateSampleItemInput,
  ) {
    return this.sampleService.update(user, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a sample item in the current tenant' })
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.sampleService.remove(user, id);
  }
}
