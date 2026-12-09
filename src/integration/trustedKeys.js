/**
 * Published RS256 SPKI public keys trusted to frame BeatBattle inside a Google Apps Script shell.
 * Ships empty by default so unconfigured production deploys fail closed until an owner key is added.
 * Run `node scripts/dev/gas-keygen.mjs` to generate a keypair and copy the `{ kid, spki }` entry here.
 */
export const TRUSTED_KEYS = Object.freeze([]);
