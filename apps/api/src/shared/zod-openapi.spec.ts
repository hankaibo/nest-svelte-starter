import { describe, expect, it } from 'vitest';
import { createFileSchema, createTenantSchema } from '@starter/contracts';
import { ApiZodBody, zodMultipartBodySchema, zodToOpenApiSchema } from './zod-openapi.js';

describe('zod-openapi', () => {
  it('converts Zod contracts to OpenAPI 3.0 schemas without a $schema marker', () => {
    const schema = zodToOpenApiSchema(createTenantSchema);

    expect(schema).toMatchObject({
      type: 'object',
      properties: { name: { type: 'string', minLength: 1, maxLength: 100 } },
      required: ['name'],
    });
    expect(schema).not.toHaveProperty('$schema');
  });

  it('adds a binary multipart file field while keeping the contract fields', () => {
    const schema = zodMultipartBodySchema(createFileSchema);

    expect(schema).toMatchObject({
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        purpose: { type: 'string' },
        visibility: { type: 'string' },
      },
    });
    expect(schema.required).toEqual(expect.arrayContaining(['file', 'purpose']));
  });

  it('attaches the generated schema as Swagger body metadata', () => {
    class ExampleController {
      @ApiZodBody(createTenantSchema)
      create(): void {}
    }

    const parameters = Reflect.getMetadata(
      'swagger/apiParameters',
      ExampleController.prototype.create,
    ) as Array<Record<string, unknown>>;

    expect(parameters).toHaveLength(1);
    expect(parameters[0]).toMatchObject({
      in: 'body',
      required: true,
      schema: {
        type: 'object',
        properties: { name: { type: 'string' } },
        required: ['name'],
      },
    });
  });
});