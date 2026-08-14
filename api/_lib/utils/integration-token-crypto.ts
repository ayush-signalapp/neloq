import crypto from 'node:crypto';

// Format: enc:v1:<base64url(iv || tag || ciphertext)>
const TOKEN_PREFIX = 'enc:v1:';
const KEY_ENV = 'INTEGRATIONS_TOKEN_ENCRYPTION_KEY';

function getIntegrationTokenKey(): Buffer {
  const raw = process.env[KEY_ENV];
  if (!raw || raw.trim() === '') {
    throw new Error(`[token-crypto] Missing required env var: ${KEY_ENV}`);
  }

  let key: Buffer;
  try {
    key = Buffer.from(raw.trim(), 'base64');
  } catch {
    throw new Error(`[token-crypto] ${KEY_ENV} must be base64-encoded`);
  }

  if (key.length !== 32) {
    throw new Error(`[token-crypto] ${KEY_ENV} must decode to 32 bytes (AES-256-GCM key)`);
  }

  return key;
}

export function encryptIntegrationToken(plaintext: string): string {
  if (typeof plaintext !== 'string') {
    throw new Error('[token-crypto] Token must be a string');
  }
  if (plaintext === '') return '';
  if (plaintext.startsWith(TOKEN_PREFIX)) return plaintext;

  const key = getIntegrationTokenKey();
  const iv = crypto.randomBytes(12); // GCM recommended 96-bit IV
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  const payload = Buffer.concat([iv, tag, ciphertext]).toString('base64url');
  return `${TOKEN_PREFIX}${payload}`;
}

export function decryptIntegrationToken(stored: string): string {
  if (typeof stored !== 'string') {
    throw new Error('[token-crypto] Token must be a string');
  }

  // Backward compatible: plaintext tokens remain readable.
  if (!stored.startsWith(TOKEN_PREFIX)) return stored;

  const key = getIntegrationTokenKey();
  const encoded = stored.slice(TOKEN_PREFIX.length);

  const buf = Buffer.from(encoded, 'base64url');
  if (buf.length < 12 + 16 + 1) {
    throw new Error('[token-crypto] Encrypted token payload too short');
  }

  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const ciphertext = buf.subarray(28);

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  return plaintext;
}
