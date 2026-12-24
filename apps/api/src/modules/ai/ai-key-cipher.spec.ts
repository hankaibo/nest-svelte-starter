import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { AiKeyCipher } from './ai-key-cipher.js';

const KEY = randomBytes(32);

describe('AiKeyCipher', () => {
  it('round-trips a secret without exposing the plaintext and reports last4', () => {
    const cipher = new AiKeyCipher(KEY);
    const secret = 'sk-live-super-secret-value-9876';
    const { ciphertext, last4 } = cipher.encrypt(secret);
    expect(ciphertext).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(ciphertext).not.toContain(secret);
    expect(last4).toBe('9876');
    expect(cipher.decrypt(ciphertext)).toBe(secret);
  });

  it('uses a random IV so the same secret encrypts differently each time', () => {
    const cipher = new AiKeyCipher(KEY);
    const first = cipher.encrypt('same-secret');
    const second = cipher.encrypt('same-secret');
    expect(first.ciphertext).not.toBe(second.ciphertext);
    expect(cipher.decrypt(first.ciphertext)).toBe('same-secret');
    expect(cipher.decrypt(second.ciphertext)).toBe('same-secret');
  });

  it('rejects tampered ciphertext, wrong keys and malformed formats', () => {
    const cipher = new AiKeyCipher(KEY);
    const { ciphertext } = cipher.encrypt('sk-test-secret');
    const parts = ciphertext.split('.');
    const tamperedData = Buffer.from(parts[3]!, 'base64url');
    tamperedData[0] = (tamperedData[0] ?? 0) ^ 0xff;
    parts[3] = tamperedData.toString('base64url');
    expect(() => cipher.decrypt(parts.join('.'))).toThrow('Unable to decrypt API key');

    const otherCipher = new AiKeyCipher(randomBytes(32));
    expect(() => otherCipher.decrypt(ciphertext)).toThrow('Unable to decrypt API key');
    expect(() => cipher.decrypt('v2.a.b.c')).toThrow('Unsupported API key ciphertext');
    expect(() => cipher.decrypt('nonsense')).toThrow('Unsupported API key ciphertext');
  });

  it('requires a 32-byte key', () => {
    expect(() => new AiKeyCipher(Buffer.alloc(16))).toThrow('32-byte key');
    expect(new AiKeyCipher(KEY.toString('base64'))).toBeInstanceOf(AiKeyCipher);
  });
});