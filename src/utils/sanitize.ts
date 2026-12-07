const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Recursively removes MongoDB operator keys (`$` prefixes, `.` in keys) and
 * prototype-pollution keys from plain objects and arrays in place.
 */
export function sanitizeMongoPayload<T>(value: T): T {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      value[i] = sanitizeMongoPayload(value[i]);
    }
    return value;
  }

  if (value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (FORBIDDEN_KEYS.has(key) || key.startsWith('$') || key.includes('.')) {
        delete record[key];
      } else {
        record[key] = sanitizeMongoPayload(record[key]);
      }
    }
  }

  return value;
}

/**
 * Escapes RegExp metacharacters to safely use user input inside MongoDB $regex queries.
 */
export function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Normalizes an Indian mobile number input (e.g., "+91 9876543210", "09876543210")
 * into its 10-digit canonical form, returning null if invalid.
 */
export function normalizeIndianMobile(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  const tenDigits =
    digits.length === 12 && digits.startsWith('91')
      ? digits.slice(2)
      : digits.length === 11 && digits.startsWith('0')
        ? digits.slice(1)
        : digits;

  if (!/^[6-9]\d{9}$/.test(tenDigits)) {
    return null;
  }
  return tenDigits;
}

/**
 * Masks a 10-digit mobile number for safe non-PII logging/display (e.g. 98******10).
 */
export function maskMobile(mobile: string): string {
  if (mobile.length < 4) return '****';
  return `${mobile.slice(0, 2)}${'*'.repeat(mobile.length - 4)}${mobile.slice(-2)}`;
}
