import { UUID_RE } from './constants.js';

export interface FileCursor {
  createdAt: Date;
  id: string;
}

/** Opaque keyset cursor over the `(created_at desc, id desc)` ordering. */
export const encodeFileCursor = (row: { createdAt: Date; id: string }): string =>
  Buffer.from(JSON.stringify({ c: row.createdAt.toISOString(), i: row.id }), 'utf8').toString('base64url');

/** Returns null for malformed or tampered cursors; callers answer with a 400. */
export const decodeFileCursor = (value: string): FileCursor | null => {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as {
      c?: unknown;
      i?: unknown;
    };
    if (typeof parsed.c !== 'string' || typeof parsed.i !== 'string' || !UUID_RE.test(parsed.i)) {
      return null;
    }
    const createdAt = new Date(parsed.c);
    if (Number.isNaN(createdAt.getTime())) return null;
    return { createdAt, id: parsed.i };
  } catch {
    return null;
  }
};