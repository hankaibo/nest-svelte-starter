import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  createAiProviderSchema,
  testAiProviderSchema,
  updateAiProviderSchema,
  upsertAiFeatureSchema,
  type AiFeature,
  type AiProvider,
  type AiProviderTestResult,
  type CreateAiProviderInput,
  type TestAiProviderInput,
  type UpdateAiProviderInput,
  type UpsertAiFeatureInput,
} from '@starter/contracts';
import { zBody } from '@shared/zod-validation.pipe.js';
import { ApiZodBody } from '@shared/zod-openapi.js';
import { AdminAuthGuard } from '@modules/platform-admin/admin-auth.guard.js';
import { AiAdminService } from './ai-admin.service.js';

@ApiTags('admin-ai')
@ApiBearerAuth()
@UseGuards(AdminAuthGuard)
@Throttle({ default: { ttl: 60_000, limit: 60 } })
@Controller('admin')
export class AdminAiController {
  constructor(private readonly aiAdminService: AiAdminService) {}

  @Get('ai-providers')
  @ApiOperation({ summary: 'List AI providers (API keys are masked to their last 4 characters)' })
  listProviders(): Promise<AiProvider[]> {
    return this.aiAdminService.listProviders();
  }

  @Post('ai-providers')
  @ApiOperation({ summary: 'Create an AI provider; the API key is stored encrypted and never returned' })
  @ApiZodBody(createAiProviderSchema)
  createProvider(@Body(zBody(createAiProviderSchema)) body: CreateAiProviderInput): Promise<AiProvider> {
    return this.aiAdminService.createProvider(body);
  }

  @Patch('ai-providers/:id')
  @ApiOperation({ summary: 'Update an AI provider; send apiKey to rotate the stored key' })
  @ApiZodBody(updateAiProviderSchema)
  updateProvider(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zBody(updateAiProviderSchema)) body: UpdateAiProviderInput,
  ): Promise<AiProvider> {
    return this.aiAdminService.updateProvider(id, body);
  }

  @Post('ai-providers/:id/test')
  @HttpCode(200)
  @ApiOperation({ summary: 'Send one minimal request with the provider key to verify it works' })
  @ApiZodBody(testAiProviderSchema)
  testProvider(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(zBody(testAiProviderSchema)) body: TestAiProviderInput,
  ): Promise<AiProviderTestResult> {
    return this.aiAdminService.testProvider(id, body);
  }

  @Get('ai-features')
  @ApiOperation({ summary: 'List AI features mapped to a provider and model' })
  listFeatures(): Promise<AiFeature[]> {
    return this.aiAdminService.listFeatures();
  }

  @Put('ai-features/:code')
  @ApiOperation({ summary: 'Create or replace an AI feature; restart the API to load changed model/key settings' })
  @ApiZodBody(upsertAiFeatureSchema)
  putFeature(
    @Param('code') code: string,
    @Body(zBody(upsertAiFeatureSchema)) body: UpsertAiFeatureInput,
  ): Promise<AiFeature> {
    return this.aiAdminService.putFeature(code, body);
  }
}