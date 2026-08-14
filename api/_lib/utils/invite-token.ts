import { createHash, randomBytes } from 'node:crypto';

// Invite tokens are bearer secrets embedded in email links.
// Store only a hash at rest; compare by hashing the presented token.

export function generateInviteToken(): string {
  // 32 bytes -> 256 bits of entropy; base64url is URL-safe.
  return randomBytes(32).toString('base64url');
}

export function hashInviteToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}
