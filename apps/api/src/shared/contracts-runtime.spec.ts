import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('@starter/contracts runtime export', () => {
  it('loads under plain Node, as nest start and start:prod do', () => {
    const output = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import('@starter/contracts').then((m) => console.log(m.adminSignInSchema.safeParse({ email: 'a@b.co', password: 'correct horse battery' }).success))",
      ],
      { cwd: resolve(import.meta.dirname, '../..'), encoding: 'utf8' },
    );
    expect(output.trim()).toBe('true');
  });

  it('exports the tenant auth, admin auth, sample, file and pagination contracts', () => {
    const output = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import('@starter/contracts').then((m) => {
          const file = m.createFileSchema.safeParse({ purpose: 'clothing' });
          const missing = m.createFileSchema.safeParse({ purpose: 'Not Valid!' }).success;
          const badVisibility = m.createFileSchema.safeParse({ purpose: 'clothing', visibility: 'unlisted' }).success;
          const apple = m.appleSignInSchema.safeParse({ identityToken: 'jwt.token.here', displayName: 'Owner' });
          const badApple = m.appleSignInSchema.safeParse({ identityToken: '' }).success;
          const item = m.sampleItemSchema.parse({
            id: '11111111-1111-4111-8111-111111111111',
            tenantId: '22222222-2222-4222-8222-222222222222',
            createdBy: null,
            title: 'First item',
            content: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
          const paged = m.paginatedSchema(m.sampleItemSchema).parse({ data: [item], total: 1, page: 1, limit: 20, hasNextPage: false });
          console.log(JSON.stringify({ file: file.success && file.data.visibility === 'private', missing, badVisibility, apple: apple.success, badApple, tenantId: item.tenantId, paged: paged.data.length }));
        })`,
      ],
      { cwd: resolve(import.meta.dirname, '../..'), encoding: 'utf8' },
    );
    expect(JSON.parse(output.trim())).toEqual({
      file: true,
      missing: false,
      badVisibility: false,
      apple: true,
      badApple: false,
      tenantId: '22222222-2222-4222-8222-222222222222',
      paged: 1,
    });
  });
});
