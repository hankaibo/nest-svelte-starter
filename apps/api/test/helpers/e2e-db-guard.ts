/**
 * Safety guard for e2e setup. Every e2e spec TRUNCATEs its tables before running, so the
 * resolved database URL must point at a dedicated test database whose name ends in `_test`.
 */
export function assertE2eDatabaseUrl(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('Unsafe e2e DATABASE_URL: value is not a valid URL.');
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error(`Unsafe e2e DATABASE_URL protocol "${parsed.protocol}" (expected postgres/postgresql).`);
  }
  const rawPath = parsed.pathname.replace(/^\/+/, '');
  let dbName = '';
  try {
    dbName = decodeURIComponent(rawPath).trim();
  } catch {
    throw new Error('Unsafe e2e DATABASE_URL: database name is not valid URI encoding.');
  }
  if (!dbName || !/^[A-Za-z0-9_-]+$/.test(dbName) || !dbName.toLowerCase().endsWith('_test')) {
    throw new Error(
      `Refusing to run e2e tests against database "${dbName || '(none)'}": ` +
        'e2e suites TRUNCATE all business tables. Use a dedicated database whose name ends in "_test" ' +
        'via TEST_DATABASE_URL (for example nest_svelte_starter_test).',
    );
  }
}
