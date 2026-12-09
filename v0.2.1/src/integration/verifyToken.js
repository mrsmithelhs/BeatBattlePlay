import {
  MAX_IAT_SKEW_SECONDS,
  MAX_PARENT_ORIGINS,
  MIN_NONCE_LENGTH,
  REASONS,
  TOKEN_ALG,
  TOKEN_LIFETIME_SECONDS,
} from './protocol.js';

const MAX_TOKEN_LENGTH = 8192;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });
const utf8Encoder = new TextEncoder();

function decodeBase64Url(segment) {
  if (typeof segment !== 'string' || segment.length === 0 || segment.length % 4 === 1) {
    return null;
  }
  if (!BASE64URL_PATTERN.test(segment)) {
    return null;
  }
  const padded = segment + '='.repeat((4 - (segment.length % 4)) % 4);
  const base64 = padded.replace(/-/g, '+').replace(/_/g, '/');
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function decodeJsonSegment(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    return null;
  }
  try {
    const text = utf8Decoder.decode(bytes);
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function decodeStdBase64(base64) {
  if (typeof base64 !== 'string' || base64.length === 0) {
    throw new Error('Invalid SPKI base64');
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function isAllowedOrigin(origin, allowLoopbackHttpOrigins) {
  if (typeof origin !== 'string' || origin.length === 0 || origin === 'null') {
    return false;
  }
  try {
    const parsed = new URL(origin);
    if (parsed.origin !== origin) {
      return false;
    }
    if (parsed.protocol === 'https:') {
      return true;
    }
    if (
      allowLoopbackHttpOrigins &&
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Pure, non-throwing RS256 JWT verification using WebCrypto subtle.
 *
 * @param {string} token
 * @param {object} [options]
 * @returns {Promise<{ ok: true, claims: object } | { ok: false, reason: string }>}
 */
export async function verifyToken(token, options = {}) {
  const {
    keys = [],
    now,
    aud,
    supportedVersions = [],
    allowLoopbackHttpOrigins = false,
  } = options || {};
  const subtle =
    options && Object.prototype.hasOwnProperty.call(options, 'subtle')
      ? options.subtle
      : globalThis.crypto?.subtle;
  try {
    if (!subtle || typeof subtle.importKey !== 'function' || typeof subtle.verify !== 'function') {
      return { ok: false, reason: REASONS.NO_WEBCRYPTO };
    }

    if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN_LENGTH) {
      return { ok: false, reason: REASONS.MALFORMED };
    }

    const parts = token.split('.');
    if (parts.length !== 3) {
      return { ok: false, reason: REASONS.MALFORMED };
    }

    const [headerSeg, payloadSeg, sigSeg] = parts;
    const header = decodeJsonSegment(decodeBase64Url(headerSeg));
    if (!header) {
      return { ok: false, reason: REASONS.MALFORMED };
    }

    if (header.alg !== TOKEN_ALG) {
      return { ok: false, reason: REASONS.BAD_ALG };
    }

    const sigBytes = decodeBase64Url(sigSeg);
    const payloadBytes = decodeBase64Url(payloadSeg);
    if (!sigBytes || !payloadBytes) {
      return { ok: false, reason: REASONS.MALFORMED };
    }

    const keyList = Array.isArray(keys) ? keys : [];
    const matchedKey =
      typeof header.kid === 'string'
        ? keyList.find((entry) => entry && entry.kid === header.kid)
        : null;
    if (!matchedKey) {
      return { ok: false, reason: REASONS.UNKNOWN_KID };
    }

    let cryptoKey;
    try {
      const der = decodeStdBase64(matchedKey.spki);
      cryptoKey = await subtle.importKey(
        'spki',
        der,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify'],
      );
    } catch {
      return { ok: false, reason: REASONS.BAD_SIGNATURE };
    }

    let sigValid = false;
    try {
      const signingInput = utf8Encoder.encode(`${headerSeg}.${payloadSeg}`);
      sigValid = await subtle.verify('RSASSA-PKCS1-v1_5', cryptoKey, sigBytes, signingInput);
    } catch {
      return { ok: false, reason: REASONS.BAD_SIGNATURE };
    }

    if (!sigValid) {
      return { ok: false, reason: REASONS.BAD_SIGNATURE };
    }

    const claims = decodeJsonSegment(payloadBytes);
    if (!claims) {
      return { ok: false, reason: REASONS.MALFORMED };
    }

    if (typeof aud !== 'string' || aud.length === 0 || claims.aud !== aud) {
      return { ok: false, reason: REASONS.WRONG_AUD };
    }

    if (!Array.isArray(supportedVersions) || !supportedVersions.includes(claims.v)) {
      return { ok: false, reason: REASONS.UNSUPPORTED_VERSION };
    }

    if (
      !Number.isInteger(claims.iat) ||
      !Number.isInteger(claims.exp) ||
      claims.exp <= claims.iat ||
      claims.exp - claims.iat > TOKEN_LIFETIME_SECONDS ||
      typeof now !== 'number' ||
      !Number.isFinite(now)
    ) {
      return { ok: false, reason: REASONS.MALFORMED };
    }

    if (claims.iat > now + MAX_IAT_SKEW_SECONDS) {
      return { ok: false, reason: REASONS.IAT_FUTURE };
    }

    if (now >= claims.exp) {
      return { ok: false, reason: REASONS.EXPIRED };
    }

    if (typeof claims.nonce !== 'string' || claims.nonce.length < MIN_NONCE_LENGTH) {
      return { ok: false, reason: REASONS.BAD_NONCE };
    }

    if (
      !Array.isArray(claims.org) ||
      claims.org.length === 0 ||
      claims.org.length > MAX_PARENT_ORIGINS ||
      claims.org.some((origin) => !isAllowedOrigin(origin, allowLoopbackHttpOrigins))
    ) {
      return { ok: false, reason: REASONS.MALFORMED };
    }

    return {
      ok: true,
      claims: Object.freeze({
        ...claims,
        org: Object.freeze([...claims.org]),
      }),
    };
  } catch {
    return { ok: false, reason: REASONS.MALFORMED };
  }
}
