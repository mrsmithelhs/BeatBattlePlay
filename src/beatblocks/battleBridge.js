/**
 * Pure BeatBlocks <-> BeatBattle Round-1 opening bridge.
 *
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock reads, zero eval.
 * Enforces DECISION-016 (1-measure, <= 7-note openings, no silent truncation)
 * and canonical URL/storage codec limits.
 */

import {
  DEFAULT_GRID_STEPS,
  MAX_BEATBLOCKS_OPENING_NOTES,
  SOUND_LANES,
} from '../config.js';
import {
  countPatternNotes,
  createEmptyPattern,
  validatePattern,
} from '../engine/edits.js';

export const PENDING_BATTLE_OPENING_KEY = 'bb:pending-battle-opening:v1';
export const OPENING_PAYLOAD_MAX_BYTES = 1024;
export { MAX_BEATBLOCKS_OPENING_NOTES };

const ENVELOPE_KEYS = Object.freeze(['v', 'p']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const UTF8_ENCODER = new TextEncoder();

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function hasOnlyExactKeys(obj, expectedKeys) {
  if (!isPlainObject(obj)) return false;
  const ownKeys = Object.getOwnPropertyNames(obj);
  if (ownKeys.length !== expectedKeys.length) return false;
  for (const key of ownKeys) {
    if (FORBIDDEN_KEYS.has(key) || !expectedKeys.includes(key)) {
      return false;
    }
  }
  for (const key of expectedKeys) {
    if (!Object.hasOwn(obj, key)) {
      return false;
    }
  }
  return true;
}

function countUniqueEvents(events, lanes = SOUND_LANES) {
  if (!Array.isArray(events)) return 0;
  const seen = new Set();
  for (const ev of events) {
    if (!ev || typeof ev !== 'object') continue;
    const lane = ev.sound ?? ev.lane;
    if (typeof lane !== 'string' || !lanes.includes(lane)) continue;
    if (!Number.isInteger(ev.step) || ev.step < 0) continue;
    seen.add(`${lane}:${ev.step}`);
  }
  return seen.size;
}

/**
 * Converts BeatBlocks `evaluateProgram()` output into a canonical BeatBattle
 * `{ kick, snare, hat }` pattern grid containing unique sorted integer steps
 * in Measure 1 (`0 <= step < gridSteps`).
 *
 * @param {object | null | undefined} evalResult
 * @param {{ gridSteps?: number, lanes?: readonly string[] }} [options]
 * @returns {Record<string, number[]>}
 */
export function eventsToPatternGrid(
  evalResult,
  { gridSteps = DEFAULT_GRID_STEPS, lanes = SOUND_LANES } = {},
) {
  const pattern = createEmptyPattern({ lanes });
  const seen = {};
  for (const lane of lanes) {
    seen[lane] = Object.create(null);
  }

  const events = Array.isArray(evalResult?.events) ? evalResult.events : [];
  for (const ev of events) {
    if (!ev || typeof ev !== 'object') continue;
    const lane = ev.sound ?? ev.lane;
    if (typeof lane !== 'string' || !lanes.includes(lane)) continue;
    const { step } = ev;
    if (!Number.isInteger(step) || step < 0 || step >= gridSteps) continue;
    if (!seen[lane][step]) {
      seen[lane][step] = true;
      pattern[lane].push(step);
    }
  }

  for (const lane of lanes) {
    pattern[lane].sort((a, b) => a - b);
  }

  return pattern;
}

/**
 * Validates a BeatBlocks `evaluateProgram()` result as a BeatBattle Round-1 opening.
 * Enforces overflow check first, strict `measures === 1` (never defaulting or truncating),
 * valid `0..15` integer steps, non-empty pattern, and `<= MAX_BEATBLOCKS_OPENING_NOTES` (`7`).
 *
 * @param {object | null | undefined} evalResult
 */
export function validateBeatBlocksOpening(evalResult) {
  if (evalResult?.overflow) {
    return { ok: false, code: 'opening_overflow' };
  }

  const measures = evalResult?.measures;
  if (!Number.isInteger(measures)) {
    return {
      ok: false,
      code: 'opening_wrong_measure_count',
      measures: null,
      noteCount: 0,
    };
  }

  const events = Array.isArray(evalResult?.events) ? evalResult.events : [];
  const totalEventCount = countUniqueEvents(events, SOUND_LANES);

  if (measures !== 1) {
    return {
      ok: false,
      code: 'opening_wrong_measure_count',
      measures,
      noteCount: totalEventCount,
    };
  }

  for (const ev of events) {
    if (
      !ev ||
      typeof ev !== 'object' ||
      !Number.isInteger(ev.step) ||
      ev.step < 0 ||
      ev.step >= DEFAULT_GRID_STEPS
    ) {
      return {
        ok: false,
        code: 'opening_wrong_measure_count',
        measures,
        noteCount: totalEventCount,
      };
    }
  }

  const pattern = eventsToPatternGrid(evalResult, {
    gridSteps: DEFAULT_GRID_STEPS,
    lanes: SOUND_LANES,
  });
  const noteCount = countPatternNotes(pattern, SOUND_LANES);

  if (noteCount === 0) {
    return {
      ok: false,
      code: 'opening_empty',
      measures,
      noteCount: 0,
    };
  }

  if (noteCount > MAX_BEATBLOCKS_OPENING_NOTES) {
    return {
      ok: false,
      code: 'opening_too_many_notes',
      measures,
      noteCount,
      maxNotes: MAX_BEATBLOCKS_OPENING_NOTES,
    };
  }

  return {
    ok: true,
    pattern,
    noteCount,
    measures,
  };
}

/**
 * Encodes a clean 1-measure (`1..7` notes, `0..15` steps, `kick`/`snare`/`hat` keys only)
 * pattern into the canonical compact transport string, bounded to `OPENING_PAYLOAD_MAX_BYTES` (`1024`).
 * Returns `null` if the pattern is invalid or exceeds the byte limit.
 *
 * @param {Record<string, readonly number[]>} pattern
 * @returns {string | null}
 */
export function encodeOpeningPayload(pattern) {
  if (!isPlainObject(pattern)) return null;
  for (const key of Object.getOwnPropertyNames(pattern)) {
    if (FORBIDDEN_KEYS.has(key) || !SOUND_LANES.includes(key)) {
      return null;
    }
  }

  const validated = validatePattern(pattern, {
    gridSteps: DEFAULT_GRID_STEPS,
    lanes: SOUND_LANES,
  });
  if (!validated.ok) return null;

  const noteCount = countPatternNotes(validated.pattern, SOUND_LANES);
  if (noteCount < 1 || noteCount > MAX_BEATBLOCKS_OPENING_NOTES) {
    return null;
  }

  const encoded = encodeURIComponent(JSON.stringify({ v: 1, p: validated.pattern }));
  if (UTF8_ENCODER.encode(encoded).length > OPENING_PAYLOAD_MAX_BYTES) {
    return null;
  }
  return encoded;
}

/**
 * Decodes and strictly validates a compact opening payload string from either
 * `safeStorage` or `#opening=`. Rejects oversized strings before decoding,
 * prototype-pollution keys, invalid versions, out-of-range steps, or `> 7` notes.
 *
 * @param {unknown} raw
 * @returns {Record<string, number[]> | null}
 */
export function decodeOpeningPayload(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > OPENING_PAYLOAD_MAX_BYTES) {
    return null;
  }
  if (UTF8_ENCODER.encode(raw).length > OPENING_PAYLOAD_MAX_BYTES) {
    return null;
  }

  let jsonStr;
  try {
    jsonStr = decodeURIComponent(raw);
  } catch {
    return null;
  }

  let hasForbiddenKey = false;
  let parsed;
  try {
    parsed = JSON.parse(jsonStr, (key, value) => {
      if (FORBIDDEN_KEYS.has(key)) {
        hasForbiddenKey = true;
      }
      return value;
    });
  } catch {
    return null;
  }

  if (hasForbiddenKey || !hasOnlyExactKeys(parsed, ENVELOPE_KEYS)) {
    return null;
  }
  if (parsed.v !== 1) {
    return null;
  }
  if (!hasOnlyExactKeys(parsed.p, SOUND_LANES)) {
    return null;
  }

  for (const lane of SOUND_LANES) {
    const laneSteps = parsed.p[lane];
    if (!Array.isArray(laneSteps)) {
      return null;
    }
    let prevStep = -1;
    for (const step of laneSteps) {
      if (!Number.isInteger(step) || step < 0 || step >= DEFAULT_GRID_STEPS || step <= prevStep) {
        return null;
      }
      prevStep = step;
    }
  }

  const validated = validatePattern(parsed.p, {
    gridSteps: DEFAULT_GRID_STEPS,
    lanes: SOUND_LANES,
  });
  if (!validated.ok) return null;

  const noteCount = countPatternNotes(validated.pattern, SOUND_LANES);
  if (noteCount < 1 || noteCount > MAX_BEATBLOCKS_OPENING_NOTES) {
    return null;
  }

  return validated.pattern;
}

/**
 * Validates, encodes, writes to `safeStorage` (if persistent/available), and builds
 * the relative navigation URL (`../battle/` or `../battle/#opening=<encoded>`).
 *
 * @param {object | null | undefined} evalResult
 * @param {{ setItem?: (key: string, value: string) => boolean } | null | undefined} storage
 */
export function prepareBeatBattleLaunch(evalResult, storage) {
  const validation = validateBeatBlocksOpening(evalResult);
  if (!validation.ok) {
    return {
      ok: false,
      validation,
      encoded: null,
      stored: false,
      usedHashFallback: false,
      url: null,
    };
  }

  const encoded = encodeOpeningPayload(validation.pattern);
  if (!encoded) {
    return {
      ok: false,
      validation: { ok: false, code: 'opening_encode_failed' },
      encoded: null,
      stored: false,
      usedHashFallback: false,
      url: null,
    };
  }

  let stored = false;
  if (storage && typeof storage.setItem === 'function') {
    try {
      stored = storage.setItem(PENDING_BATTLE_OPENING_KEY, encoded) === true;
    } catch {
      stored = false;
    }
  }

  const skippedTriggers = Array.isArray(evalResult?.triggers) ? evalResult.triggers.length : 0;
  const url = stored ? '../battle/' : `../battle/#opening=${encoded}`;
  return {
    ok: true,
    validation,
    encoded,
    stored,
    usedHashFallback: !stored,
    url,
    skippedTriggers,
    hasSkippedTriggers: skippedTriggers > 0,
  };
}

/**
 * Extracts the raw `opening` value from a URL hash string (`#opening=...`).
 *
 * @param {unknown} hash
 * @returns {{ present: boolean, raw: string | null }}
 */
export function extractHashOpeningParam(hash) {
  if (typeof hash !== 'string' || hash.length === 0) {
    return { present: false, raw: null };
  }
  const trimmed = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!trimmed) {
    return { present: false, raw: null };
  }
  const parts = trimmed.split('&');
  for (const part of parts) {
    if (part === 'opening' || part.startsWith('opening=')) {
      const eqIdx = part.indexOf('=');
      return {
        present: true,
        raw: eqIdx >= 0 ? part.slice(eqIdx + 1) : '',
      };
    }
  }
  return { present: false, raw: null };
}

/**
 * Consumes a pending BeatBlocks opening once on BeatBattle boot (`#opening=` first,
 * then `safeStorage`), immediately clearing both transient handoff sources.
 *
 * @param {{
 *   hash?: string,
 *   storage?: { getItem?: Function, removeItem?: Function } | null,
 *   clearHash?: (() => void) | null,
 * }} [options]
 */
export function consumePendingBeatBlocksOpening({
  hash = '',
  storage = null,
  clearHash = null,
} = {}) {
  const hashParam = extractHashOpeningParam(hash);
  let storageRaw = null;
  if (storage && typeof storage.getItem === 'function') {
    try {
      storageRaw = storage.getItem(PENDING_BATTLE_OPENING_KEY);
    } catch {
      storageRaw = null;
    }
  }

  if (!hashParam.present && (typeof storageRaw !== 'string' || storageRaw.length === 0)) {
    return {
      status: 'none',
      source: null,
      pattern: null,
      noteCount: 0,
      hadHashOpening: false,
    };
  }

  // Clear both transient sources immediately so future reloads do not replay stale imports.
  if (storage && typeof storage.removeItem === 'function') {
    try {
      storage.removeItem(PENDING_BATTLE_OPENING_KEY);
    } catch {
      // Ignore storage removal errors
    }
  }
  if (hashParam.present && typeof clearHash === 'function') {
    try {
      clearHash();
    } catch {
      // Ignore history replaceState restrictions
    }
  }

  const hashDecoded = hashParam.present ? decodeOpeningPayload(hashParam.raw) : null;
  const hasStorageRaw = typeof storageRaw === 'string' && storageRaw.length > 0;
  const storageDecoded = !hashDecoded && hasStorageRaw ? decodeOpeningPayload(storageRaw) : null;
  const decoded = hashDecoded ?? storageDecoded;
  const source = hashDecoded ? 'hash' : hasStorageRaw ? 'storage' : 'hash';

  if (!decoded) {
    return {
      status: 'invalid',
      source,
      pattern: null,
      noteCount: 0,
      hadHashOpening: hashParam.present,
    };
  }

  const revalidated = validatePattern(decoded, {
    gridSteps: DEFAULT_GRID_STEPS,
    lanes: SOUND_LANES,
  });
  const noteCount = revalidated.ok ? countPatternNotes(revalidated.pattern, SOUND_LANES) : 0;
  if (!revalidated.ok || noteCount < 1 || noteCount > MAX_BEATBLOCKS_OPENING_NOTES) {
    return {
      status: 'invalid',
      source,
      pattern: null,
      noteCount: 0,
      hadHashOpening: hashParam.present,
    };
  }

  return {
    status: 'imported',
    source,
    pattern: revalidated.pattern,
    noteCount,
    hadHashOpening: hashParam.present,
  };
}
