/**
 * Multi-tab-safe, zero-PII, zero-timestamp student usage logger (`site/src/usage/eventLog.js`).
 *
 * Pure JS module (DOM listeners are optional/guarded; zero Web Audio, zero network).
 * Persists bounded session history under `bb:usage-history:v1` (`{ version: 1, clearEpoch, sessions }`)
 * using batched deferred flushes plus synchronous flush on `visibilitychange` (hidden) and `pagehide`.
 */

import { safeStorage } from '../ui/safeStorage.js';
import {
  SPEED_ORDER,
  STARTER_GROOVE_ORDER,
} from '../config.js';
import { CPU_PERSONA_ORDER } from '../ai/cpuEngine.js';
import {
  ACCOMPANIMENT_CHALLENGES,
  EFFECTS_CHALLENGES,
  I2_CHALLENGES,
  I3_CHALLENGES,
  TRIGGERS_CHALLENGES,
} from '../beatblocks/challenges.js';

export const USAGE_HISTORY_STORAGE_KEY = 'bb:usage-history:v1';

export const CATALOG_VERSIONS = Object.freeze({
  beatblocks: 'beatblocks-i2-i3',
  beatbattle: 'beatbattle-v1',
});

export const VALID_CATALOG_VERSIONS = new Set([
  'beatblocks-i2-1',
  'beatblocks-i2-i3',
  'beatbattle-v1',
  'mixed',
]);

export const VALID_CHALLENGE_IDS = new Set([
  ...I2_CHALLENGES.map((c) => c.id),
  ...I3_CHALLENGES.map((c) => c.id),
  ...EFFECTS_CHALLENGES.map((c) => c.id),
  ...TRIGGERS_CHALLENGES.map((c) => c.id),
  ...ACCOMPANIMENT_CHALLENGES.map((c) => c.id),
  'open-studio',
]);

export const VALID_PERSONA_IDS = new Set(CPU_PERSONA_ORDER);
export const VALID_SPEED_IDS = new Set(SPEED_ORDER);
export const VALID_OPENING_IDS = new Set([...STARTER_GROOVE_ORDER, 'empty', 'beatblocks']);

export function isValidCatalogVersion(value) {
  return typeof value === 'string' && VALID_CATALOG_VERSIONS.has(value.trim());
}

export const COVERAGE_INCOMPLETE_REASON =
  'Earlier, cleared, or storage-blocked browser sessions may be absent.';

export const VALID_MODES = new Set(['beatblocks', 'beatbattle']);
export const VALID_SESSION_STATUSES = new Set(['in-progress', 'completed', 'abandoned']);
export const VALID_EVIDENCE_COMPLETENESS = new Set(['incomplete', 'in-memory-only']);

export const BEATBLOCKS_EVENT_TYPES = new Set([
  'challenge_loaded',
  'run_started',
  'evaluate_result',
  'match',
  'reset',
]);

export const BEATBLOCKS_OUTCOMES = new Set([
  'matched',
  'not_yet',
  'max_steps',
  'visit_budget',
  'conversion_error',
]);

export const OVERFLOW_REASONS = new Set(['max_steps', 'visit_budget']);

export const BEATBATTLE_EVENT_TYPES = new Set([
  'match_started',
  'round_resolved',
  'match_completed',
]);

export const VALID_WINNERS = new Set(['A', 'B', 'draw']);

const FNV1A_OFFSET_BASIS = 0x811c9dc5;
const FNV1A_PRIME = 0x01000193;
const UTF8_ENCODER = new TextEncoder();

const FORBIDDEN_KEY_TOKENS = new Set([
  'name',
  'email',
  'student',
  'roster',
  'user',
  'ip',
  'account',
  'phone',
  'address',
  'date',
  'timestamp',
  'createdat',
  'updatedat',
  'startedat',
  'endedat',
  'iso',
  'wallclock',
  'epochms',
  'time',
  'workspace',
  'workspacejson',
  'blocks',
  'xml',
  'programtree',
]);

function splitKeyTokens(key) {
  return String(key)
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function isForbiddenUsageKey(key) {
  if (typeof key !== 'string' || !key) return false;
  if (key === 'timelineOmitted') return false;
  const lower = key.toLowerCase();
  if (FORBIDDEN_KEY_TOKENS.has(lower)) return true;
  const tokens = splitKeyTokens(key);
  return tokens.some((tok) => FORBIDDEN_KEY_TOKENS.has(tok));
}

function utf8ByteLength(str) {
  return UTF8_ENCODER.encode(str).length;
}

export function formatHex32(uint32) {
  return (uint32 >>> 0).toString(16).padStart(8, '0');
}

export function fnv1a32Update(hash, text) {
  let h = hash >>> 0;
  const bytes = UTF8_ENCODER.encode(String(text));
  for (let i = 0; i < bytes.length; i += 1) {
    h ^= bytes[i];
    h = Math.imul(h, FNV1A_PRIME) >>> 0;
  }
  return h >>> 0;
}

export function computeEventsChainDigest(events) {
  let h = FNV1A_OFFSET_BASIS;
  if (Array.isArray(events)) {
    for (const ev of events) {
      h = fnv1a32Update(h, `${JSON.stringify(ev)}\n`);
    }
  }
  return formatHex32(h);
}

function rotateHexByte0(prevSessionId, nextBytes) {
  let hex = '';
  for (let i = 0; i < 16; i += 1) {
    hex += (nextBytes[i] & 0xff).toString(16).padStart(2, '0');
  }
  if (prevSessionId && hex === prevSessionId) {
    const bumped = ((nextBytes[0] & 0xff) + 1) & 0xff;
    hex = bumped.toString(16).padStart(2, '0') + hex.slice(2);
  }
  return hex;
}

function generateSessionId(randomBytesFn, prevSessionId = null) {
  let bytes = null;
  if (typeof randomBytesFn === 'function') {
    const res = randomBytesFn(16);
    if (res && typeof res.length === 'number' && res.length >= 16) {
      bytes = res;
    }
  }
  if (!bytes) {
    const cryptoObj = globalThis.crypto;
    if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
      throw new Error('crypto.getRandomValues is required to generate sessionId');
    }
    bytes = cryptoObj.getRandomValues(new Uint8Array(16));
  }
  return rotateHexByte0(prevSessionId, bytes);
}

function toNonNegInt(value, fallback = null) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return fallback;
  }
  return Math.trunc(value);
}

function toFiniteInt(value, fallback = null) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.trunc(value);
}

function toCleanString(value, maxLen = 64) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLen) return null;
  return trimmed;
}

export function createEmptySummary(mode) {
  if (mode === 'beatblocks') {
    return {
      challengesAttempted: 0,
      challengesMatched: 0,
      runsTriggered: 0,
      resets: 0,
      overflows: 0,
    };
  }
  if (mode === 'beatbattle') {
    return {
      matchesStarted: 0,
      matchesCompleted: 0,
      wins: 0,
      losses: 0,
      draws: 0,
      roundsResolved: 0,
    };
  }
  return {};
}

export function projectSummary(mode, rawSummary) {
  const base = createEmptySummary(mode);
  if (!rawSummary || typeof rawSummary !== 'object' || Array.isArray(rawSummary)) {
    return base;
  }
  for (const key of Object.keys(base)) {
    const val = toNonNegInt(rawSummary[key], 0);
    base[key] = val;
  }
  return base;
}

export function projectEvent(mode, rawEvent, overrideSeq = null) {
  if (!rawEvent || typeof rawEvent !== 'object' || Array.isArray(rawEvent)) {
    return null;
  }

  const seq = overrideSeq !== null ? toNonNegInt(overrideSeq, null) : toNonNegInt(rawEvent.seq, null);
  if (seq === null) return null;

  if (mode === 'beatblocks') {
    if (!BEATBLOCKS_EVENT_TYPES.has(rawEvent.type)) return null;
    const out = {
      seq,
      type: rawEvent.type,
    };
    const challengeId = toCleanString(rawEvent.challengeId, 64);
    if (challengeId !== null && VALID_CHALLENGE_IDS.has(challengeId)) {
      out.challengeId = challengeId;
    }

    if (typeof rawEvent.outcome === 'string' && BEATBLOCKS_OUTCOMES.has(rawEvent.outcome)) {
      out.outcome = rawEvent.outcome;
    }

    const measures = toNonNegInt(rawEvent.measures, null);
    if (measures !== null) out.measures = measures;

    const stepElapsedCount = toNonNegInt(rawEvent.stepElapsedCount, null);
    if (stepElapsedCount !== null) out.stepElapsedCount = stepElapsedCount;

    if (
      (out.outcome === 'max_steps' || out.outcome === 'visit_budget') &&
      typeof rawEvent.overflowReason === 'string' &&
      OVERFLOW_REASONS.has(rawEvent.overflowReason)
    ) {
      out.overflowReason = rawEvent.overflowReason;
    }

    return out;
  }

  if (mode === 'beatbattle') {
    if (!BEATBATTLE_EVENT_TYPES.has(rawEvent.type)) return null;
    const out = {
      seq,
      type: rawEvent.type,
    };

    const personaId = toCleanString(rawEvent.personaId, 64);
    if (personaId !== null && VALID_PERSONA_IDS.has(personaId)) out.personaId = personaId;

    const speedId = toCleanString(rawEvent.speedId, 32);
    if (speedId !== null && VALID_SPEED_IDS.has(speedId)) out.speedId = speedId;

    const openingId = toCleanString(rawEvent.openingId, 64);
    if (openingId !== null && VALID_OPENING_IDS.has(openingId)) out.openingId = openingId;

    const turn = toNonNegInt(rawEvent.turn, null);
    if (turn !== null) out.turn = turn;

    const scoreA = toFiniteInt(rawEvent.scoreA, null);
    if (scoreA !== null) out.scoreA = scoreA;

    const scoreB = toFiniteInt(rawEvent.scoreB, null);
    if (scoreB !== null) out.scoreB = scoreB;

    if (typeof rawEvent.winner === 'string' && VALID_WINNERS.has(rawEvent.winner)) {
      out.winner = rawEvent.winner;
    }

    if (typeof rawEvent.isSuddenDeath === 'boolean') {
      out.isSuddenDeath = rawEvent.isSuddenDeath;
    }

    if (typeof rawEvent.playWhenReady === 'boolean') {
      out.playWhenReady = rawEvent.playWhenReady;
    }

    return out;
  }

  return null;
}

export function projectSession(rawSession, { includeCatalogVersion = false } = {}) {
  if (!rawSession || typeof rawSession !== 'object' || Array.isArray(rawSession)) {
    return null;
  }
  const mode = rawSession.mode;
  if (!VALID_MODES.has(mode)) return null;

  const sessionId = toCleanString(rawSession.sessionId, 64);
  if (!sessionId || !/^[0-9a-f]{32}$/i.test(sessionId)) return null;

  const status = VALID_SESSION_STATUSES.has(rawSession.status)
    ? rawSession.status
    : 'in-progress';

  const events = [];
  if (Array.isArray(rawSession.events)) {
    for (const rawEv of rawSession.events) {
      const projected = projectEvent(mode, rawEv);
      if (projected) events.push(projected);
    }
  }

  const rawEvidence =
    rawSession.evidence && typeof rawSession.evidence === 'object' ? rawSession.evidence : {};
  const completeness = VALID_EVIDENCE_COMPLETENESS.has(rawEvidence.completeness)
    ? rawEvidence.completeness
    : 'incomplete';
  const timelineOmitted = toNonNegInt(rawEvidence.timelineOmitted, 0);
  const rawDigest =
    typeof rawEvidence.chainDigest === 'string' && /^[0-9a-f]{8}$/i.test(rawEvidence.chainDigest)
      ? rawEvidence.chainDigest.toLowerCase()
      : computeEventsChainDigest(events);

  const projected = {
    sessionId: sessionId.toLowerCase(),
    mode,
    status,
    evidence: {
      completeness,
      timelineOmitted,
      chainDigest: rawDigest,
    },
    summary: projectSummary(mode, rawSession.summary),
    events,
  };

  if (includeCatalogVersion) {
    const rawCv = toCleanString(rawSession.catalogVersion, 64);
    projected.catalogVersion =
      rawCv !== null && isValidCatalogVersion(rawCv) ? rawCv : CATALOG_VERSIONS[mode];
  }

  return projected;
}

function readStoredHistory(storage, storageKey) {
  const empty = { version: 1, clearEpoch: 0, sessions: [], rawText: null };
  if (!storage || typeof storage.getItem !== 'function') {
    return { ...empty, readOk: false };
  }
  try {
    const raw = storage.getItem(storageKey);
    if (!raw || typeof raw !== 'string') {
      return { ...empty, readOk: true, rawText: raw ?? null };
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.version !== 1) {
      return { ...empty, readOk: false, rawText: raw };
    }
    const clearEpoch = toNonNegInt(parsed.clearEpoch, 0);
    const sessions = [];
    if (Array.isArray(parsed.sessions)) {
      for (const s of parsed.sessions) {
        const projected = projectSession(s, { includeCatalogVersion: true });
        if (projected) sessions.push(projected);
      }
    }
    return { version: 1, clearEpoch, sessions, readOk: true, rawText: raw };
  } catch {
    return { ...empty, readOk: false, rawText: null };
  }
}

function pickVictimSessionIndex(sessions, ownSessionId, requireEvents = false) {
  // Priority 1: oldest completed/abandoned session that is not ownSessionId
  for (let i = 0; i < sessions.length; i += 1) {
    const s = sessions[i];
    if (s.sessionId === ownSessionId) continue;
    if (s.status === 'in-progress') continue;
    if (!requireEvents || s.events.length > 0) return i;
  }
  // Priority 2: oldest other session that is not ownSessionId
  for (let i = 0; i < sessions.length; i += 1) {
    const s = sessions[i];
    if (s.sessionId === ownSessionId) continue;
    if (!requireEvents || s.events.length > 0) return i;
  }
  // Priority 3: own session (if allowed/required)
  for (let i = 0; i < sessions.length; i += 1) {
    const s = sessions[i];
    if (!requireEvents || s.events.length > 0) return i;
  }
  return -1;
}

function applyStorageCaps(wrapper, limits, ownSessionId) {
  const { maxSessions, maxEvents, maxSerializedBytes } = limits;
  const sessions = wrapper.sessions;

  while (sessions.length > maxSessions && sessions.length > 0) {
    const idx = pickVictimSessionIndex(sessions, ownSessionId, false);
    if (idx === -1) break;
    sessions.splice(idx, 1);
  }

  let totalEvents = 0;
  for (const s of sessions) {
    totalEvents += s.events.length;
  }

  while (totalEvents > maxEvents && totalEvents > 0) {
    const idx = pickVictimSessionIndex(sessions, ownSessionId, true);
    if (idx === -1) break;
    const victim = sessions[idx];
    victim.events.shift();
    victim.evidence.timelineOmitted += 1;
    totalEvents -= 1;
  }

  let serialized = JSON.stringify(wrapper);
  while (utf8ByteLength(serialized) > maxSerializedBytes) {
    const eventVictimIdx = pickVictimSessionIndex(sessions, ownSessionId, true);
    if (eventVictimIdx !== -1) {
      const victim = sessions[eventVictimIdx];
      victim.events.shift();
      victim.evidence.timelineOmitted += 1;
      serialized = JSON.stringify(wrapper);
      continue;
    }

    const sessionVictimIdx = pickVictimSessionIndex(sessions, ownSessionId, false);
    if (sessionVictimIdx !== -1 && sessions[sessionVictimIdx].sessionId !== ownSessionId) {
      sessions.splice(sessionVictimIdx, 1);
      serialized = JSON.stringify(wrapper);
      continue;
    }

    break;
  }

  return serialized;
}

export function createUsageLogger({
  mode,
  catalogVersion = CATALOG_VERSIONS[mode],
  storage = safeStorage,
  storageKey = USAGE_HISTORY_STORAGE_KEY,
  randomBytesFn = null,
  flushDelayMs = 800,
  maxSessions = 50,
  maxEvents = 2000,
  maxSerializedBytes = 1048576,
  windowRef = typeof globalThis.window !== 'undefined' ? globalThis.window : null,
  documentRef = typeof globalThis.document !== 'undefined' ? globalThis.document : null,
} = {}) {
  if (!VALID_MODES.has(mode)) {
    throw new TypeError(`Invalid usage logger mode: "${String(mode)}"`);
  }

  const rawCv = toCleanString(catalogVersion, 64);
  const resolvedCatalogVersion =
    rawCv !== null && isValidCatalogVersion(rawCv) ? rawCv : CATALOG_VERSIONS[mode];
  let sessionId = generateSessionId(randomBytesFn);
  const limits = {
    maxSessions: Math.max(1, toNonNegInt(maxSessions, 50)),
    maxEvents: Math.max(0, toNonNegInt(maxEvents, 2000)),
    maxSerializedBytes: Math.max(256, toNonNegInt(maxSerializedBytes, 1048576)),
  };

  let localClearEpoch = readStoredHistory(storage, storageKey).clearEpoch;
  let pendingClearEpoch = 0;
  let storageBlocked = storage?.isPersistent?.() === false;
  let destroyed = false;
  let flushTimerId = null;

  let nextSeq = 0;
  let chainHash = FNV1A_OFFSET_BASIS;
  const attemptedChallengeIds = new Set();
  const matchedChallengeIds = new Set();

  let ownSession = {
    sessionId,
    mode,
    catalogVersion: resolvedCatalogVersion,
    status: 'in-progress',
    evidence: {
      completeness: storageBlocked ? 'in-memory-only' : 'incomplete',
      timelineOmitted: 0,
      chainDigest: formatHex32(chainHash),
    },
    summary: createEmptySummary(mode),
    events: [],
  };

  let mirroredSessions = [];

  function resetOwnSessionState(completeness) {
    sessionId = generateSessionId(randomBytesFn, sessionId);
    nextSeq = 0;
    chainHash = FNV1A_OFFSET_BASIS;
    attemptedChallengeIds.clear();
    matchedChallengeIds.clear();
    ownSession = {
      sessionId,
      mode,
      catalogVersion: resolvedCatalogVersion,
      status: 'in-progress',
      evidence: {
        completeness,
        timelineOmitted: 0,
        chainDigest: formatHex32(chainHash),
      },
      summary: createEmptySummary(mode),
      events: [],
    };
  }

  function hasOwnActivity() {
    if (ownSession.events.length > 0 || ownSession.evidence.timelineOmitted > 0) {
      return true;
    }
    return Object.values(ownSession.summary).some((n) => n > 0);
  }

  function currentCompleteness() {
    if (storageBlocked || storage?.isPersistent?.() === false) {
      return 'in-memory-only';
    }
    return 'incomplete';
  }

  function cancelScheduledFlush() {
    if (flushTimerId !== null) {
      clearTimeout(flushTimerId);
      flushTimerId = null;
    }
  }

  function scheduleFlush() {
    if (destroyed || flushTimerId !== null) return;
    const delay = Math.max(0, toNonNegInt(flushDelayMs, 800));
    flushTimerId = setTimeout(() => {
      flushTimerId = null;
      if (!destroyed) {
        persistNow();
      }
    }, delay);
  }

  function adoptEpochClear(newEpoch) {
    localClearEpoch = newEpoch;
    mirroredSessions = [];
    resetOwnSessionState(currentCompleteness());
  }

  function carryForwardStoredEvictionBoundary(storedOwn) {
    if (!storedOwn) return;
    if (storedOwn.evidence.timelineOmitted > ownSession.evidence.timelineOmitted) {
      ownSession.evidence.timelineOmitted = storedOwn.evidence.timelineOmitted;
    }
    if (storedOwn.events.length > 0) {
      const minRetainedSeq = storedOwn.events[0].seq;
      ownSession.events = ownSession.events.filter((ev) => ev.seq >= minRetainedSeq);
    } else if (storedOwn.evidence.timelineOmitted > 0 && ownSession.events.length > 0) {
      ownSession.events = [];
    }
  }

  function persistNow(attempt = 0) {
    cancelScheduledFlush();
    const isPersistentBackend = storage?.isPersistent?.() !== false;
    const stored = readStoredHistory(storage, storageKey);

    if (!stored.readOk && storage && typeof storage.getItem === 'function') {
      ownSession.evidence.completeness = currentCompleteness();
      return { ok: false, readFailed: true, clearEpoch: localClearEpoch, persisted: false };
    }

    if (stored.clearEpoch > localClearEpoch) {
      pendingClearEpoch = 0;
      adoptEpochClear(stored.clearEpoch);
      return { ok: true, clearedByOtherTab: true, clearEpoch: localClearEpoch, persisted: false };
    }

    // If a prior clearHistory() failed to hit backing storage, discard stale lower-epoch stored sessions cleanly
    const effectiveStoredSessions =
      pendingClearEpoch > 0 && stored.clearEpoch < pendingClearEpoch
        ? []
        : isPersistentBackend
          ? stored.sessions
          : mirroredSessions;

    const sessions = effectiveStoredSessions.map((s) =>
      projectSession(s, { includeCatalogVersion: true }),
    );
    ownSession.evidence.completeness = currentCompleteness();

    const storedOwn = sessions.find((s) => s.sessionId === sessionId);
    carryForwardStoredEvictionBoundary(storedOwn);

    if (hasOwnActivity()) {
      const ownCopy = projectSession(ownSession, { includeCatalogVersion: true });
      const existingIdx = sessions.findIndex((s) => s.sessionId === sessionId);
      if (existingIdx >= 0) {
        sessions[existingIdx] = ownCopy;
      } else {
        sessions.push(ownCopy);
      }
    }

    const wrapper = {
      version: 1,
      clearEpoch: localClearEpoch,
      sessions,
    };

    const serialized = applyStorageCaps(wrapper, limits, sessionId);

    const cappedOwn = wrapper.sessions.find((s) => s.sessionId === sessionId);
    if (cappedOwn) {
      ownSession.events = cappedOwn.events.map((ev) => ({ ...ev }));
      ownSession.evidence.timelineOmitted = cappedOwn.evidence.timelineOmitted;
    }

    if (utf8ByteLength(serialized) > limits.maxSerializedBytes) {
      storageBlocked = true;
      ownSession.evidence.completeness = 'in-memory-only';
      mirroredSessions = wrapper.sessions.map((s) =>
        projectSession(s, { includeCatalogVersion: true }),
      );
      return {
        ok: false,
        quotaExceeded: true,
        clearEpoch: localClearEpoch,
        persisted: false,
      };
    }

    // Pre-write CAS guard: if backing storage changed between readStoredHistory and setItem, re-merge once
    if (storage && typeof storage.getItem === 'function' && isPersistentBackend) {
      const preWrite = readStoredHistory(storage, storageKey);
      if (!preWrite.readOk) {
        ownSession.evidence.completeness = currentCompleteness();
        return { ok: false, readFailed: true, clearEpoch: localClearEpoch, persisted: false };
      }
      if (preWrite.clearEpoch > localClearEpoch) {
        pendingClearEpoch = 0;
        adoptEpochClear(preWrite.clearEpoch);
        return { ok: true, clearedByOtherTab: true, clearEpoch: localClearEpoch, persisted: false };
      }
      if (preWrite.rawText !== stored.rawText && attempt < 2) {
        return persistNow(attempt + 1);
      }
    }

    let persisted = false;
    if (storage && typeof storage.setItem === 'function') {
      try {
        persisted = Boolean(storage.setItem(storageKey, serialized));
      } catch {
        persisted = false;
      }
    }

    if (persisted) {
      pendingClearEpoch = 0;
      const postRead = readStoredHistory(storage, storageKey);
      if (postRead.readOk && postRead.clearEpoch > localClearEpoch) {
        adoptEpochClear(postRead.clearEpoch);
        return {
          ok: true,
          clearedByOtherTab: true,
          clearEpoch: localClearEpoch,
          persisted: false,
        };
      }
    }

    if (!persisted || storage?.isPersistent?.() === false) {
      storageBlocked = true;
      ownSession.evidence.completeness = 'in-memory-only';
      if (cappedOwn) {
        cappedOwn.evidence.completeness = 'in-memory-only';
      }
    } else {
      storageBlocked = false;
      ownSession.evidence.completeness = 'incomplete';
      if (cappedOwn) {
        cappedOwn.evidence.completeness = 'incomplete';
      }
    }

    mirroredSessions = wrapper.sessions.map((s) =>
      projectSession(s, { includeCatalogVersion: true }),
    );

    return { ok: true, clearedByOtherTab: false, clearEpoch: localClearEpoch, persisted };
  }

  function applyEventToSummaryAndStatus(cleanEvent) {
    if (mode === 'beatblocks') {
      if (
        cleanEvent.challengeId &&
        (cleanEvent.type === 'challenge_loaded' || cleanEvent.type === 'run_started')
      ) {
        attemptedChallengeIds.add(cleanEvent.challengeId);
        ownSession.summary.challengesAttempted = attemptedChallengeIds.size;
      }
      if (cleanEvent.type === 'run_started') {
        ownSession.summary.runsTriggered += 1;
      } else if (cleanEvent.type === 'reset') {
        ownSession.summary.resets += 1;
      } else if (cleanEvent.type === 'evaluate_result') {
        if (
          cleanEvent.outcome === 'max_steps' ||
          cleanEvent.outcome === 'visit_budget'
        ) {
          ownSession.summary.overflows += 1;
        }
      } else if (cleanEvent.type === 'match') {
        if (cleanEvent.challengeId) {
          matchedChallengeIds.add(cleanEvent.challengeId);
          ownSession.summary.challengesMatched = matchedChallengeIds.size;
        } else {
          ownSession.summary.challengesMatched += 1;
        }
        ownSession.status = 'completed';
      }
      return;
    }

    if (mode === 'beatbattle') {
      if (cleanEvent.type === 'match_started') {
        ownSession.summary.matchesStarted += 1;
      } else if (cleanEvent.type === 'round_resolved') {
        ownSession.summary.roundsResolved += 1;
      } else if (cleanEvent.type === 'match_completed') {
        ownSession.summary.matchesCompleted += 1;
        if (cleanEvent.winner === 'A') ownSession.summary.wins += 1;
        else if (cleanEvent.winner === 'B') ownSession.summary.losses += 1;
        else if (cleanEvent.winner === 'draw') ownSession.summary.draws += 1;
        ownSession.status = 'completed';
      }
    }
  }

  function logEvent(rawEvent) {
    if (destroyed) return null;

    const cleanEvent = projectEvent(mode, rawEvent, nextSeq);
    if (!cleanEvent) return null;

    nextSeq += 1;
    chainHash = fnv1a32Update(chainHash, `${JSON.stringify(cleanEvent)}\n`);
    ownSession.evidence.chainDigest = formatHex32(chainHash);
    ownSession.evidence.completeness = currentCompleteness();
    ownSession.events.push(cleanEvent);

    applyEventToSummaryAndStatus(cleanEvent);
    scheduleFlush();
    return { ...cleanEvent };
  }

  function clearHistory() {
    cancelScheduledFlush();
    const isPersistentBefore = storage?.isPersistent?.() !== false;
    const stored = readStoredHistory(storage, storageKey);
    const nextEpoch = Math.max(localClearEpoch, pendingClearEpoch, stored.clearEpoch) + 1;
    localClearEpoch = nextEpoch;
    mirroredSessions = [];

    const emptyWrapper = {
      version: 1,
      clearEpoch: nextEpoch,
      sessions: [],
    };

    let persisted = false;
    if (storage && typeof storage.setItem === 'function') {
      try {
        persisted = Boolean(storage.setItem(storageKey, JSON.stringify(emptyWrapper)));
      } catch {
        persisted = false;
      }
    }

    if (!persisted || storage?.isPersistent?.() === false || !isPersistentBefore) {
      storageBlocked = !persisted || storage?.isPersistent?.() === false;
      pendingClearEpoch = persisted ? 0 : nextEpoch;
    } else {
      storageBlocked = false;
      pendingClearEpoch = 0;
    }

    resetOwnSessionState(currentCompleteness());
    return { ok: persisted, clearEpoch: localClearEpoch, persisted };
  }

  function handlePageHide() {
    if (ownSession.status === 'in-progress') {
      ownSession.status = 'abandoned';
    }
    return persistNow();
  }

  function getHistorySnapshot() {
    const isPersistentBackend = storage?.isPersistent?.() !== false;
    const stored = readStoredHistory(storage, storageKey);
    if (stored.clearEpoch > localClearEpoch) {
      pendingClearEpoch = 0;
      adoptEpochClear(stored.clearEpoch);
    }

    const baseSessions =
      pendingClearEpoch > 0 && stored.clearEpoch < pendingClearEpoch
        ? mirroredSessions.map((s) => projectSession(s, { includeCatalogVersion: true }))
        : isPersistentBackend && stored.sessions.length > 0
          ? stored.sessions.map((s) => projectSession(s, { includeCatalogVersion: true }))
          : mirroredSessions.map((s) => projectSession(s, { includeCatalogVersion: true }));

    ownSession.evidence.completeness = currentCompleteness();
    if (hasOwnActivity()) {
      const ownCopy = projectSession(ownSession, { includeCatalogVersion: true });
      const idx = baseSessions.findIndex((s) => s.sessionId === sessionId);
      if (idx >= 0) baseSessions[idx] = ownCopy;
      else baseSessions.push(ownCopy);
    }

    const snapshot = {
      version: 1,
      clearEpoch: localClearEpoch,
      sessions: baseSessions,
    };
    applyStorageCaps(snapshot, limits, sessionId);
    return snapshot;
  }

  function getSession() {
    return projectSession(
      {
        ...ownSession,
        evidence: { ...ownSession.evidence, completeness: currentCompleteness() },
      },
      { includeCatalogVersion: true },
    );
  }

  function handleVisibilityChange() {
    if (documentRef?.visibilityState === 'hidden') {
      persistNow();
    }
  }

  function handlePageShow(event) {
    if (event?.persisted && ownSession.status === 'abandoned') {
      ownSession.status = 'in-progress';
      if (hasOwnActivity()) {
        scheduleFlush();
      }
    }
  }

  function handleStorageEvent(event) {
    if (!event || (event.key !== null && event.key !== storageKey)) return;
    const stored = readStoredHistory(storage, storageKey);
    if (stored.clearEpoch > localClearEpoch) {
      adoptEpochClear(stored.clearEpoch);
    }
  }

  if (documentRef && typeof documentRef.addEventListener === 'function') {
    documentRef.addEventListener('visibilitychange', handleVisibilityChange);
  }
  if (windowRef && typeof windowRef.addEventListener === 'function') {
    windowRef.addEventListener('pagehide', handlePageHide);
    windowRef.addEventListener('pageshow', handlePageShow);
    windowRef.addEventListener('storage', handleStorageEvent);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    cancelScheduledFlush();
    if (documentRef && typeof documentRef.removeEventListener === 'function') {
      documentRef.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    if (windowRef && typeof windowRef.removeEventListener === 'function') {
      windowRef.removeEventListener('pagehide', handlePageHide);
      windowRef.removeEventListener('pageshow', handlePageShow);
      windowRef.removeEventListener('storage', handleStorageEvent);
    }
  }

  return {
    getSessionId: () => sessionId,
    getClearEpoch: () => localClearEpoch,
    logEvent,
    flush: persistNow,
    persistNow,
    clearHistory,
    handlePageHide,
    getHistorySnapshot,
    getSession,
    destroy,
  };
}
