import { type ArgumentMetadata, type PipeTransform, UnprocessableEntityException } from '@nestjs/common';
import { ZodError, type ZodTypeAny } from 'zod';

export class ZodValidationPipe implements PipeTransform {
  constructor(private readonly schema: ZodTypeAny) {}

  transform(value: unknown, _metadata: ArgumentMetadata) {
    const result = this.schema.safeParse(value);
    if (result.success) return result.data;
    throw this.toException(result.error);
  }

  private toException(error: ZodError) {
    const errors: Record<string, string> = {};
    for (const issue of error.issues) {
      const key = issue.path.length > 0 ? issue.path.join('.') : 'body';
      if (!errors[key]) errors[key] = issue.message;
    }
    return new UnprocessableEntityException({
      statusCode: 422,
      message: 'Validation failed',
      errors,
    });
  }
}

export const zBody = <T extends ZodTypeAny>(schema: T) => new ZodValidationPipe(schema);
