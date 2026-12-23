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
});
