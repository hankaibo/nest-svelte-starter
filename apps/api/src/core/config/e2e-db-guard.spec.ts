import { describe, expect, it } from 'vitest';
import { assertE2eDatabaseUrl } from '../../../test/helpers/e2e-db-guard.js';

describe('assertE2eDatabaseUrl', () => {
  it('accepts postgres URLs whose database name ends in _test', () => {
    expect(() =>
      assertE2eDatabaseUrl('postgres://postgres:postgres@localhost:5432/nest_svelte_starter_test'),
    ).not.toThrow();
    expect(() =>
      assertE2eDatabaseUrl('postgresql://user:pass@127.0.0.1:5432/api_test?schema=public'),
    ).not.toThrow();
  });

  it('rejects development or non-test database names and empty paths', () => {
    expect(() =>
      assertE2eDatabaseUrl('postgres://postgres:postgres@localhost:5432/nest_svelte_starter_dev'),
    ).toThrow(/Refusing to run e2e tests/);
    expect(() => assertE2eDatabaseUrl('postgres://postgres:postgres@localhost:5432/postgres')).toThrow(
      /Refusing to run e2e tests/,
    );
    expect(() => assertE2eDatabaseUrl('postgres://postgres:postgres@localhost:5432/')).toThrow();
  });

  it('rejects invalid URLs and non-postgres protocols', () => {
    expect(() => assertE2eDatabaseUrl('not a url')).toThrow(/not a valid URL/);
    expect(() => assertE2eDatabaseUrl('mysql://root@localhost:3306/app_test')).toThrow(/protocol/);
  });
});
