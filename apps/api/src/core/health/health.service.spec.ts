import { APP_FILTER } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import { ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PG_POOL } from '@core/database/database.module.js';
import { HttpExceptionFilter } from '@core/filters/http-exception.filter.js';
import { HealthController } from './health.controller.js';
import { HealthService } from './health.service.js';

describe('HealthService', () => {
  it('reports ok/up when the database probe succeeds', async () => {
    const pool = { query: vi.fn().mockResolvedValue({ rows: [{ '?column?': 1 }] }) } as unknown as Pool;
    const result = await new HealthService(pool).check();

    expect(pool.query).toHaveBeenCalledWith('select 1');
    expect(result).toMatchObject({ status: 'ok', database: 'up' });
    expect(typeof result.uptime).toBe('number');
    expect(typeof result.timestamp).toBe('string');
  });

  it('throws a 503 degraded payload when the database probe fails', async () => {
    const pool = { query: vi.fn().mockRejectedValue(new Error('connection refused')) } as unknown as Pool;
    const error = await new HealthService(pool)
      .check()
      .then(() => undefined)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as ServiceUnavailableException).getStatus()).toBe(503);
    expect((error as ServiceUnavailableException).getResponse()).toMatchObject({
      status: 'degraded',
      database: 'down',
    });
  });
});

describe('Health HTTP endpoint envelope', () => {
  let app: INestApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  const bootWithPool = async (query: ReturnType<typeof vi.fn>) => {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        HealthService,
        { provide: PG_POOL, useValue: { query } },
        { provide: APP_FILTER, useClass: HttpExceptionFilter },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
    return app;
  };

  it('serves 200 without authentication when the DB is up', async () => {
    const instance = await bootWithPool(vi.fn().mockResolvedValue({ rows: [{ '?column?': 1 }] }));
    const res = await request(instance.getHttpServer()).get('/health');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', database: 'up' });
  });

  it('serves the standard 503 error envelope when the DB query fails', async () => {
    const instance = await bootWithPool(vi.fn().mockRejectedValue(new Error('connection refused')));
    const res = await request(instance.getHttpServer()).get('/health');

    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ statusCode: 503, message: 'Service Unavailable Exception' });
    expect(res.body).not.toHaveProperty('database');
  });
});
