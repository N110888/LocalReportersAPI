import crypto from 'node:crypto';

/**
 * Generates a cryptographically secure numeric OTP string.
 */
export function generateNumericOtp(digits = 6): string {
  const min = 10 ** (digits - 1);
  const max = 10 ** digits;
  return String(crypto.randomInt(min, max));
}

/**
 * Generates a URL-safe cryptographically random opaque token.
 */
export function generateOpaqueToken(bytes = 48): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

/**
 * Computes an irreversible SHA-256 hex digest for storing tokens/OTPs safely at rest.
 */
export function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}
