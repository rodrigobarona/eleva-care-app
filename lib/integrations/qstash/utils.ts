import crypto from 'node:crypto';

/**
 * @deprecated Use `isAuthorizedCronRequest(request)` from
 * `@/lib/integrations/qstash/cron-auth`, which also verifies real QStash
 * signatures. Kept for compatibility; it only accepts the CRON_API_KEY or a
 * valid internal HMAC verification token. A user agent or the mere presence
 * of a signature header is never accepted (both are trivial to spoof).
 */
export async function isVerifiedQStashRequest(headers: Headers): Promise<boolean> {
  const apiKey = headers.get('x-api-key');
  const expectedKey = process.env.CRON_API_KEY;
  if (
    apiKey &&
    expectedKey &&
    apiKey.length === expectedKey.length &&
    crypto.timingSafeEqual(Buffer.from(apiKey), Buffer.from(expectedKey))
  ) {
    return true;
  }

  const verificationToken = headers.get('x-internal-qstash-verification');
  if (!verificationToken) return false;

  // Verify the token's signature
  try {
    // Get QStash signature keys from environment
    const currentKey = process.env.QSTASH_CURRENT_SIGNING_KEY;
    if (!currentKey) {
      console.error('Missing QSTASH_CURRENT_SIGNING_KEY for verification');
      return false;
    }

    // Parse the token parts (format: timestamp.signature)
    const [timestamp, signature] = verificationToken.split('.');
    if (!timestamp || !signature) {
      console.warn('Invalid verification token format');
      return false;
    }

    // Check if the token is too old (30 minutes max - increased from 10 for reliability)
    const tokenTime = Number.parseInt(timestamp, 10);
    const now = Math.floor(Date.now() / 1000);
    if (now - tokenTime > 1800) {
      // 30 minutes
      console.warn('QStash verification token expired');
      return false;
    }

    // Verify HMAC signature
    const hmac = crypto.createHmac('sha256', currentKey);
    hmac.update(timestamp);
    const expectedSignature = hmac.digest('hex');

    const isValidSignature = crypto.timingSafeEqual(
      Buffer.from(signature, 'hex'),
      Buffer.from(expectedSignature, 'hex'),
    );

    if (isValidSignature) {
      console.log('QStash request validated with valid internal verification token');
    } else {
      console.warn('QStash request has invalid signature');
    }

    return isValidSignature;
  } catch (error) {
    console.error('Error verifying QStash token:', error);
    return false;
  }
}
