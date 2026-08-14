/**
 * Inngest REST API auth uses the signing key directly as a Bearer token.
 *
 * The signing key format is: signkey-<env>-<key>
 * The full key is passed as-is in the Authorization header.
 *
 * Note: SHA256 hashing of the key is used for webhook signature
 * verification, NOT for REST API authentication.
 */
export function buildAuthHeader(signingKey: string): string {
  return `Bearer ${signingKey}`;
}
