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
        "import('@starter/contracts').then((m) => console.log(m.signUpSchema.safeParse({ email: 'a@b.co', password: 'correct horse battery' }).success))",
      ],
      { cwd: resolve(import.meta.dirname, '../..'), encoding: 'utf8' },
    );
    expect(output.trim()).toBe('true');
  });

  it('exports uploadedFileSchema and avatar fields on authUserSchema', () => {
    const output = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import('@starter/contracts').then((m) => {
          const file = m.uploadedFileSchema.safeParse({ key: 'a.png', url: 'https://api.test/files/a.png', contentType: 'image/png', size: 1 });
          const missing = m.uploadedFileSchema.safeParse({ key: 'a.png' }).success;
          const user = m.authUserSchema.parse({
            id: '11111111-1111-4111-8111-111111111111', email: 'a@b.co', displayName: null,
            emailVerified: true, roles: ['user'], createdAt: new Date().toISOString(),
            avatarKey: 'a.png', avatarUrl: 'https://api.test/files/a.png'
          });
          console.log(JSON.stringify({ file: file.success, missing, avatarKey: user.avatarKey, avatarUrl: user.avatarUrl }));
        })`,
      ],
      { cwd: resolve(import.meta.dirname, '../..'), encoding: 'utf8' },
    );
    expect(JSON.parse(output.trim())).toEqual({
      file: true,
      missing: false,
      avatarKey: 'a.png',
      avatarUrl: 'https://api.test/files/a.png',
    });
  });
});
