/**
 * Published RS256 SPKI public keys trusted to frame `/techexam/` inside TechExam's GAS portal (`aud: 'techexam'`).
 * Kept strictly isolated from BeatBattle's `site/src/integration/trustedKeys.js` (`aud: 'beatbattle'`).
 * Configured with TechExam's published RS256 SPKI public key (`te-20261211-85aa80`).
 */
export const TECHEXAM_TRUSTED_KEYS = Object.freeze([Object.freeze(
  { kid: "te-20261211-85aa80", spki: "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAo43mNvB/mOf8iKK7c6IDbn5SCd5vVRVlN9ybVKxliKK3ZQMjItjOqFM7o5pQ6MJ6wlbtCJ2GqwbPtM+gU59pMsMsLiUBY92iNfFJGZ7o3fwsOxkMspgXmLvut3v4ahPRtxUD2Q/u8P3uPaBv3sf4QrpZ9sy7fih6S7BiyBAfkd+Nbe2/a5J/IP+SzM8rNLrWxDrpbmkt+c1q08qTrKMaJ9bmjJquiomZAyDZeEaNa7O4zDhX+/+hlsCGwdg7U20VOsvmgfHYTIOdk7nYvoru27GfTceko3Z13B4TOHleGeRZSLlVKvMgCyqmzQIbEZJ2FbSX3Uem1dE8GlVXiW++7QIDAQAB" }
)]);
export const TRUSTED_KEYS = TECHEXAM_TRUSTED_KEYS;
