export const CHANNEL = 'BEAT_BATTLE_V1';
export const PROTOCOL_VERSION = 1;
export const SUPPORTED_VERSIONS = Object.freeze([1]);
export const AUD = 'beatbattle';
export const BOOT_FRAGMENT_KEY = 'bb-boot';
export const TOKEN_ALG = 'RS256';
export const TOKEN_LIFETIME_SECONDS = 600;
export const MAX_IAT_SKEW_SECONDS = 300;
export const MAX_PARENT_ORIGINS = 4;
export const MIN_NONCE_LENGTH = 16;
export const CHANNEL_TIMEOUT_MS = 15000;
export const RPC_TIMEOUT_MS = 15000;
export const PENDING_QUEUE_LIMIT = 8;
export const MAX_ACCOUNT_LABEL_LENGTH = 254;

export const ALLOWED_NAV_PATHS = Object.freeze([
  '',
  'beatblocks/',
  'battle/',
  'playground/',
  'credits/',
]);

export const ALLOWED_RPC_METHODS = Object.freeze(['ping']);

export const MESSAGE_TYPES = Object.freeze({
  CHANNEL_OPEN: 'BB_CHANNEL_OPEN',
  CHANNEL_READY: 'BB_CHANNEL_READY',
  RPC_REQUEST: 'BB_RPC_REQUEST',
  RPC_RESPONSE: 'BB_RPC_RESPONSE',
  NAVIGATE: 'BB_NAVIGATE',
  PROGRESS_HYDRATE: 'BB_PROGRESS_HYDRATE',
  PROGRESS_SYNC: 'BB_PROGRESS_SYNC',
  MILESTONE_EVENT: 'BB_MILESTONE_EVENT',
  REQUEST_PROGRESS: 'BB_REQUEST_PROGRESS',
  PROGRESS_RESPONSE: 'BB_PROGRESS_RESPONSE',
});

export const REASONS = Object.freeze({
  MALFORMED: 'malformed',
  BAD_ALG: 'bad-alg',
  UNKNOWN_KID: 'unknown-kid',
  BAD_SIGNATURE: 'bad-signature',
  WRONG_AUD: 'wrong-aud',
  UNSUPPORTED_VERSION: 'unsupported-version',
  IAT_FUTURE: 'iat-future',
  EXPIRED: 'expired',
  BAD_NONCE: 'bad-nonce',
  NO_WEBCRYPTO: 'no-webcrypto',
  PARENT_ORIGIN_MISMATCH: 'parent-origin-mismatch',
  CHANNEL_TIMEOUT: 'channel-timeout',
  RPC_TIMEOUT: 'rpc-timeout',
  UNSUPPORTED_RPC: 'unsupported-rpc-method',
  DISPOSED: 'disposed',
});
