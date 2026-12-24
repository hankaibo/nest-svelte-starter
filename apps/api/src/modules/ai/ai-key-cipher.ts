import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const VERSION = 'v1';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export interface EncryptedSecret {
  ciphertext: string;
  /** Last 4 characters of the plaintext, for masked admin listings only. */
  last4: string;
}

/**
 * AES-256-GCM for provider API keys. The ciphertext is `v1.<iv>.<tag>.<data>` (base64url);
 * decryption failures never include the key or plaintext in the error.
 */
export class AiKeyCipher {
  private readonly key: Buffer;

  constructor(key: Buffer | string) {
    const buffer = typeof key === 'string' ? Buffer.from(key, 'base64') : key;
    if (buffer.length !== KEY_BYTES) {
      throw new Error('AiKeyCipher requires a 32-byte key');
    }
    this.key = buffer;
  }

  encrypt(plaintext: string): EncryptedSecret {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, this.key, iv, { authTagLength: TAG_BYTES });
    const data = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      ciphertext: [VERSION, iv.toString('base64url'), tag.toString('base64url'), data.toString('base64url')].join('.'),
      last4: plaintext.slice(-4),
    };
  }

  decrypt(ciphertext: string): string {
    const parts = ciphertext.split('.');
    if (parts.length !== 4 || parts[0] !== VERSION) {
      throw new Error('Unsupported API key ciphertext');
    }
    const iv = Buffer.from(parts[1]!, 'base64url');
    const tag = Buffer.from(parts[2]!, 'base64url');
    const data = Buffer.from(parts[3]!, 'base64url');
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
      throw new Error('Invalid API key ciphertext');
    }
    try {
      const decipher = createDecipheriv(ALGORITHM, this.key, iv, { authTagLength: TAG_BYTES });
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    } catch {
      throw new Error('Unable to decrypt API key');
    }
  }
}