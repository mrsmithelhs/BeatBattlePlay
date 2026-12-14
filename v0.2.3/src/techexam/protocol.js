/**
 * TechExam `blockly-surface-protocol-v1` constants and payload limits.
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock reads.
 */

export const CHANNEL = 'TECHEXAM_BLOCKLY_V1';
export const PROTOCOL_VERSION = 1;
export const SUPPORTED_VERSIONS = Object.freeze([1]);
export const AUD = 'techexam';
export const BOOT_FRAGMENT_KEY = 'te-boot';
export const CHANNEL_TIMEOUT_MS = 15000;

export const MESSAGE_TYPES = Object.freeze({
  TE_READY: 'TE_READY',
  TE_CHANNEL_OPEN: 'TE_CHANNEL_OPEN',
  TE_ITEM_LOAD: 'TE_ITEM_LOAD',
  TE_REQUEST_SUBMIT: 'TE_REQUEST_SUBMIT',
  TE_RESULT: 'TE_RESULT',
  TE_SUBMIT: 'TE_SUBMIT',
  TE_ERROR: 'TE_ERROR',
});

export const ERROR_CODES = Object.freeze({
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
  SUBMIT_TIMEOUT: 'submit-timeout',
  OVERSIZED_PAYLOAD: 'oversized-payload',
  INVALID_WORKSPACE: 'invalid-workspace',
  ITEM_MISMATCH: 'item-mismatch',
});

export const RESULT_STATUSES = Object.freeze([
  'matched',
  'close',
  'failed',
  'needs_review',
]);

export const PILOT_TOOLBOX_ALLOWLIST = Object.freeze([
  'bb_play_drum',
  'bb_rest',
  'bb_repeat',
  'bb_play_together',
  'bb_play_in_order',
]);

export const DEFAULT_LANE_LABELS = Object.freeze({
  kick: 'Kick',
  snare: 'Snare',
  hat: 'Hi-Hat',
});

export const MIN_TEMPO_BPM = 40;
export const MAX_TEMPO_BPM = 200;
export const DEFAULT_TEMPO_BPM = 120;

export const MIN_MEASURES = 1;
export const MAX_MEASURES = 4;

export const MAX_WORKSPACE_BYTES = 65536;
export const MAX_BLOCK_NODES = 1000;
export const MAX_STATEMENT_DEPTH = 32;
export const MAX_CHAIN_DEPTH = 256;
export const MAX_NEUTRAL_PROGRAM_BYTES = 32768;

export const OP_ID_PATTERN = /^[a-zA-Z0-9_-]{12,64}$/;

export const FORBIDDEN_KEYS = Object.freeze([
  '__proto__',
  'constructor',
  'prototype',
]);

export const PII_KEYS = Object.freeze([
  'email',
  'student',
  'timestamp',
]);
