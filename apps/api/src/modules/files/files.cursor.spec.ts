import { describe, expect, it } from 'vitest';
import { decodeFileCursor, encodeFileCursor } from './files.cursor.js';

describe('files cursor', () => {
  it('round-trips createdAt and id', () => {
    const createdAt = new Date('2026-12-24T08:00:00.123Z');
    const id = '0b6f4d8e-2f0e-4c5e-9a6e-8f7d6c5b4a39';
    expect(decodeFileCursor(encodeFileCursor({ createdAt, id }))).toEqual({ createdAt, id });
  });

  it('rejects malformed or non-uuid cursors', () => {
    expect(decodeFileCursor('not-base64-json')).toBeNull();
    expect(decodeFileCursor(Buffer.from(JSON.stringify({ c: '2026-12-24T00:00:00Z', i: 'nope' })).toString('base64url'))).toBeNull();
    expect(decodeFileCursor(Buffer.from(JSON.stringify({ c: 'not-a-date', i: '0b6f4d8e-2f0e-4c5e-9a6e-8f7d6c5b4a39' })).toString('base64url'))).toBeNull();
  });
});