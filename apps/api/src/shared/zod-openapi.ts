import { applyDecorators } from '@nestjs/common';
import { ApiBody, type SchemaObject } from '@nestjs/swagger';
import { z, type ZodTypeAny } from 'zod';

/**
 * Converts a shared Zod contract into the OpenAPI 3.0 schema shape used by
 * `@nestjs/swagger`. Zod 4 ships this natively, so Swagger docs stay on the same
 * contract as runtime validation without adding a `zod-to-openapi` dependency.
 */
export const zodToOpenApiSchema = (schema: ZodTypeAny): SchemaObject =>
  z.toJSONSchema(schema, { target: 'openapi-3.0', io: 'input' }) as SchemaObject;

/** Documents a JSON request body directly from its Zod schema. Pair it with `@Body(zBody(schema))`. */
export const ApiZodBody = (schema: ZodTypeAny) =>
  applyDecorators(ApiBody({ schema: zodToOpenApiSchema(schema) }));

/** Same as {@link zodToOpenApiSchema}, plus a binary multipart file field. */
export const zodMultipartBodySchema = (
  schema: ZodTypeAny,
  fileField = 'file',
): SchemaObject => {
  const object = zodToOpenApiSchema(schema);
  const properties = object.properties ?? {};
  return {
    ...object,
    properties: {
      [fileField]: { type: 'string', format: 'binary' },
      ...properties,
    },
    required: [...new Set([fileField, ...(object.required ?? [])])],
  };
};