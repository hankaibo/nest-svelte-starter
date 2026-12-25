import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import type { Request, Response } from 'express';

interface ErrorBody {
  statusCode: number;
  message: string;
  errors?: Record<string, unknown>;
  /** Machine-readable error code, e.g. `QUOTA_EXCEEDED`. */
  code?: string;
  /** Resource that hit a quota, e.g. `storage`. */
  resource?: string;
  path: string;
  timestamp: string;
  requestId?: string;
  stack?: string;
}

/**
 * Catches everything (HttpException and unknown errors) and returns one stable
 * error envelope for the frontend. 5xx details are hidden in production.
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  constructor(private readonly nodeEnv: string = process.env.NODE_ENV ?? 'development') {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request & { id?: string }>();

    const isHttp = exception instanceof HttpException;
    let status = isHttp ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Internal server error';
    let errors: Record<string, unknown> | undefined;
    let code: string | undefined;
    let resource: string | undefined;

    if (exception instanceof ThrottlerException) {
      status = HttpStatus.TOO_MANY_REQUESTS;
      message = 'Too many requests, please try again later';
    } else if (isHttp) {
      const payload = exception.getResponse();
      if (typeof payload === 'string') {
        message = payload;
      } else if (payload && typeof payload === 'object') {
        const record = payload as Record<string, unknown>;
        message = Array.isArray(record.message)
          ? record.message.join(', ')
          : typeof record.message === 'string'
            ? record.message
            : exception.message;
        if (record.errors && typeof record.errors === 'object') {
          errors = record.errors as Record<string, unknown>;
        }
        if (typeof record.code === 'string') code = record.code;
        if (typeof record.resource === 'string') resource = record.resource;
      }
    }

    const isProd = this.nodeEnv === 'production';
    const effectiveMessage =
      !isProd && !isHttp && exception instanceof Error && exception.message
        ? exception.message
        : message;

    const body: ErrorBody = {
      statusCode: status,
      message: isProd && !isHttp ? 'Internal server error' : effectiveMessage,
      ...(errors ? { errors } : {}),
      ...(code ? { code } : {}),
      ...(resource ? { resource } : {}),
      path: request.url,
      timestamp: new Date().toISOString(),
      ...(request.id ? { requestId: String(request.id) } : {}),
      ...(!isProd && exception instanceof Error && status >= 500 ? { stack: exception.stack } : {}),
    };

    if (status >= 500) {
      this.logger.error(
        `${request.method} ${request.url} -> ${status}: ${message}`,
        exception instanceof Error ? exception.stack : undefined,
      );
    } else {
      this.logger.warn(`${request.method} ${request.url} -> ${status}: ${message}`);
    }

    response.status(status).json(body);
  }
}
