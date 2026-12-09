import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

import { ApiError } from './errors';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;

export type EncryptedSecret = {
  ciphertext: string;
  iv: string;
  authTag: string;
};

// Read per call so builds and unrelated routes work without the variable.
function encryptionKey(): Buffer {
  const raw = process.env.AI_KEY_ENCRYPTION_SECRET;
  const key = raw ? Buffer.from(raw, 'base64') : null;

  if (!key || key.length !== 32) {
    throw new ApiError(
      503,
      'Hint assistant key storage is not configured. Please tell an organiser.',
    );
  }

  return key;
}

/**
 * `context` is authenticated but not stored. Passing the owner's user ID means
 * a ciphertext copied onto another user's record fails to decrypt.
 */
export function encryptSecret(plaintext: string, context: string): EncryptedSecret {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, encryptionKey(), iv);
  cipher.setAAD(Buffer.from(context, 'utf8'));

  const ciphertext = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);

  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
  };
}

export function decryptSecret(secret: EncryptedSecret, context: string): string {
  const decipher = createDecipheriv(
    ALGORITHM,
    encryptionKey(),
    Buffer.from(secret.iv, 'base64'),
  );
  decipher.setAAD(Buffer.from(context, 'utf8'));
  decipher.setAuthTag(Buffer.from(secret.authTag, 'base64'));

  return Buffer.concat([
    decipher.update(Buffer.from(secret.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}
