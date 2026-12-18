import { createHmac, timingSafeEqual } from 'node:crypto';

/** Requests older or newer than this are refused (replay protection, R13). */
export const SIGNATURE_TOLERANCE_SECONDS = 300;
export const TIMESTAMP_HEADER = 'x-flowforge-timestamp';
export const SIGNATURE_HEADER = 'x-flowforge-signature';

/** `v1=<hex HMAC-SHA256(secret, timestamp + "." + rawBody)>` (api spec T3). */
export function signWebhook(
  secret: string,
  timestamp: number | string,
  rawBody: Buffer | string,
): string {
  const hmac = createHmac('sha256', secret);
  hmac.update(`${timestamp}.`);
  hmac.update(rawBody);
  return `v1=${hmac.digest('hex')}`;
}

export type SignatureCheck = 'ok' | 'TIMESTAMP_OUT_OF_RANGE' | 'INVALID_SIGNATURE';

/** Verifies timestamp and signature; the comparison takes the same time for any wrong value. */
export function verifyWebhookSignature(options: {
  secret: string;
  rawBody: Buffer;
  timestamp: string | undefined;
  signature: string | undefined;
  nowSeconds?: number;
}): SignatureCheck {
  const now = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!options.timestamp || !/^\d{1,12}$/.test(options.timestamp)) return 'TIMESTAMP_OUT_OF_RANGE';
  if (Math.abs(now - Number(options.timestamp)) > SIGNATURE_TOLERANCE_SECONDS)
    return 'TIMESTAMP_OUT_OF_RANGE';
  if (!options.signature) return 'INVALID_SIGNATURE';
  const expected = Buffer.from(signWebhook(options.secret, options.timestamp, options.rawBody));
  // A request may list several signatures (during secret rotation): any one may match.
  const candidates = options.signature
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.startsWith('v1='));
  const matches = candidates.some((candidate) => {
    const given = Buffer.from(candidate);
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  return matches ? 'ok' : 'INVALID_SIGNATURE';
}
