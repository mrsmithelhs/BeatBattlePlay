/**
 * Published RS256 SPKI public keys trusted to frame BeatBattle inside a Google Apps Script shell.
 * Ships empty by default so unconfigured production deploys fail closed until an owner key is added.
 * Run `node scripts/dev/gas-keygen.mjs` to generate a keypair and copy the `{ kid, spki }` entry here.
 */
export const TRUSTED_KEYS = Object.freeze([Object.freeze({ kid: "bb-20261210-87d075", spki: "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEApEbrTKhAR5be4fGGRbUHKIS212pbsBklkkXVYsKn9pkb4/vpADp4uBMECfCwVRqnGasE8gQCrBF/MNYKMCXIwK7xJH+3BXJoHaVUFE1sMLtpFPPZbkohl2A7+ZPv2+8nxQi91e8yu2C+d/Fg07Ip5q/76W8sgW1zc81XxeIaIfxUevYH2onRgPxzVEG2aXOj9auHk+ckG8hPNpF2YftsXUr7yjEUDmcj+H+PF8TtOXVTPys5OUIllgN19FOoXmogTymgb2TtWqvbCwgGi4NbQoNBRGRfWZ8K7m7bXQj4OxcBSZlGWklRFkv6nCkGFD+jyu7DTw4EUiU0izVPHc2UBQIDAQAB" }),
]);
