import {
  type ArgumentsHost,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { HttpExceptionFilter } from './http-exception.filter.js';

const runFilter = (exception: unknown) => {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({ status }),
      getRequest: () => ({ url: '/api/v1/tenants/t1/usage', method: 'GET' }),
    }),
  } as unknown as ArgumentsHost;

  new HttpExceptionFilter().catch(exception, host);
  return { status, body: json.mock.calls[0]?.[0] };
};

describe('HttpExceptionFilter', () => {
  it('forwards machine-readable code and resource fields', () => {
    const { status, body } = runFilter(
      new ForbiddenException({
        statusCode: 403,
        message: 'Quota exceeded for storage',
        code: 'QUOTA_EXCEEDED',
        resource: 'storage',
      }),
    );
    expect(status).toHaveBeenCalledWith(403);
    expect(body).toMatchObject({
      statusCode: 403,
      message: 'Quota exceeded for storage',
      code: 'QUOTA_EXCEEDED',
      resource: 'storage',
      path: '/api/v1/tenants/t1/usage',
    });
  });

  it('keeps validation errors and omits code/resource when absent', () => {
    const { status, body } = runFilter(
      new UnprocessableEntityException({
        statusCode: 422,
        message: 'Validation failed',
        errors: { plan: 'Unknown or inactive plan' },
      }),
    );
    expect(status).toHaveBeenCalledWith(422);
    expect(body).toMatchObject({ statusCode: 422, errors: { plan: 'Unknown or inactive plan' } });
    expect(body).not.toHaveProperty('code');
    expect(body).not.toHaveProperty('resource');
  });

  it('hides unknown error details in every environment', () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    try {
      const { status, body } = runFilter(
        new Error('Failed query: select "password_hash" from "platform_admins"'),
      );
      expect(status).toHaveBeenCalledWith(500);
      expect(body).toMatchObject({ statusCode: 500, message: 'Internal server error' });
      expect(body).not.toHaveProperty('stack');
      expect(JSON.stringify(body)).not.toContain('Failed query');
      expect(JSON.stringify(body)).not.toContain('password_hash');
    } finally {
      process.env.NODE_ENV = previous;
    }
  });

  it('passes through plain HttpException messages', () => {
    const { status, body } = runFilter(new NotFoundException('Tenant not found'));
    expect(status).toHaveBeenCalledWith(404);
    expect(body).toMatchObject({ statusCode: 404, message: 'Tenant not found' });
  });
});