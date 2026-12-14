/**
 * BeatBlocks challenge workspace persistence, starter versioning, and safe evaluation.
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock reads, zero eval.
 */

import { convertWorkspaceToProgram, hashProgramJson } from '../converter.js';
import {
  ACCOMPANIMENT_CHALLENGES,
  EFFECTS_CHALLENGES,
  I2_CHALLENGES,
  I3_CHALLENGES,
  TRIGGERS_CHALLENGES,
} from '../challenges.js';
import { evaluateProgram, matchChallenge } from '../evaluator.js';
import { sanitizeWorkspaceTitle } from '../workspaceJson.js';

export const WORKSPACE_KEY_PREFIX = 'bb:workspace:';
export const STARTER_VERSION_KEY_PREFIX = 'bb:starter-version:';
export const ACTIVE_CHALLENGE_KEY = 'bb:active-challenge';
export const OPEN_STUDIO_META_KEY = 'bb:open-studio-meta:v1';
export const OPEN_STUDIO_DEFAULT_TITLE = 'Open Studio';
export const BEATBLOCKS_PROGRESS_KEY = 'bb:beatblocks-progress:v1';
export const GRADED_BEATBLOCKS_CHALLENGE_IDS = Object.freeze([
  ...I2_CHALLENGES.map((c) => c.id),
  ...I3_CHALLENGES.map((c) => c.id),
  ...ACCOMPANIMENT_CHALLENGES.map((c) => c.id),
  ...EFFECTS_CHALLENGES.map((c) => c.id),
  ...TRIGGERS_CHALLENGES.map((c) => c.id),
]);
const GRADED_BEATBLOCKS_ID_SET = new Set(GRADED_BEATBLOCKS_CHALLENGE_IDS);
export const OPEN_STUDIO_DEFAULT_MEASURES = 1;
export const SPEED_PREF_KEY = 'bb:speed';
export const LOOP_PREF_KEY = 'bb:loop';
export const SINGLE_KEY_LOOP_PREF_KEY = 'bb:single-key-loop';

export function clampOpenStudioMeasures(rawMeasures) {
  if (typeof rawMeasures === 'number' && Number.isFinite(rawMeasures)) {
    const intVal = Math.trunc(rawMeasures);
    return Math.min(4, Math.max(1, intVal));
  }
  return OPEN_STUDIO_DEFAULT_MEASURES;
}

export function normalizeOpenStudioMeta(rawMeta) {
  const source = rawMeta && typeof rawMeta === 'object' && !Array.isArray(rawMeta) ? rawMeta : {};
  return {
    version: 1,
    measures: clampOpenStudioMeasures(source.measures),
    title: sanitizeWorkspaceTitle(source.title),
  };
}

export function loadOpenStudioMeta(storage) {
  const fallback = normalizeOpenStudioMeta(null);
  if (!storage || typeof storage.getItem !== 'function') {
    return fallback;
  }
  try {
    const raw = storage.getItem(OPEN_STUDIO_META_KEY);
    if (typeof raw !== 'string' || raw.trim() === '') {
      return fallback;
    }
    let hasForbidden = false;
    const parsed = JSON.parse(raw, (key, value) => {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        hasForbidden = true;
      }
      return value;
    });
    if (hasForbidden || !parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.version !== 1) {
      return fallback;
    }
    return normalizeOpenStudioMeta(parsed);
  } catch {
    return fallback;
  }
}

export function saveOpenStudioMeta(storage, meta) {
  const normalized = normalizeOpenStudioMeta(meta);
  if (!storage || typeof storage.setItem !== 'function') {
    return false;
  }
  try {
    return Boolean(storage.setItem(OPEN_STUDIO_META_KEY, JSON.stringify(normalized)));
  } catch {
    return false;
  }
}

export function readSingleKeyLoopPref(storage) {
  return storage?.getItem?.(SINGLE_KEY_LOOP_PREF_KEY) !== 'false';
}

export function writeSingleKeyLoopPref(storage, enabled) {
  return storage?.setItem?.(SINGLE_KEY_LOOP_PREF_KEY, enabled ? 'true' : 'false') ?? false;
}

export function isLoopShortcutMatch(event, singleKeyLoopEnabled) {
  if (!event || (event.code !== 'KeyL' && event.key !== 'l' && event.key !== 'L')) {
    return false;
  }
  if (event.ctrlKey || event.metaKey || event.shiftKey) {
    return false;
  }
  if (event.altKey) {
    return true;
  }
  return Boolean(singleKeyLoopEnabled);
}

export function getWorkspaceStorageKey(challengeId) {
  return `${WORKSPACE_KEY_PREFIX}${challengeId}`;
}

export function getStarterVersionStorageKey(challengeId) {
  return `${STARTER_VERSION_KEY_PREFIX}${challengeId}`;
}

function safeParseJson(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.blocks && Array.isArray(parsed.blocks.blocks)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function programsMatchStarter(savedWorkspace, starterWorkspace) {
  if (JSON.stringify(savedWorkspace) === JSON.stringify(starterWorkspace)) {
    return true;
  }
  try {
    const savedProgram = convertWorkspaceToProgram(savedWorkspace);
    const starterProgram = convertWorkspaceToProgram(starterWorkspace);
    return hashProgramJson(savedProgram) === hashProgramJson(starterProgram);
  } catch {
    return false;
  }
}

/**
 * Loads a challenge's workspace from safeStorage without ever discarding
 * student work when a starterVersion changes (`docs/design/beatblocks.md` §7).
 *
 * @param {{ getItem: Function, setItem: Function }} storage
 * @param {object} challenge
 * @returns {{ workspaceJson: object, starterUpdated: boolean, fromStorage: boolean }}
 */
export function loadChallengeWorkspace(storage, challenge) {
  if (!challenge || !challenge.id) {
    throw new Error('loadChallengeWorkspace requires a valid challenge object.');
  }
  const wsKey = getWorkspaceStorageKey(challenge.id);
  const verKey = getStarterVersionStorageKey(challenge.id);

  const savedRaw = storage.getItem(wsKey);
  const savedVersion = storage.getItem(verKey);
  const parsed = safeParseJson(savedRaw);

  if (!parsed) {
    storage.setItem(wsKey, JSON.stringify(challenge.starterWorkspace));
    storage.setItem(verKey, challenge.starterVersion);
    return {
      workspaceJson: challenge.starterWorkspace,
      starterUpdated: false,
      fromStorage: false,
    };
  }

  if (savedVersion === challenge.starterVersion) {
    return {
      workspaceJson: parsed,
      starterUpdated: false,
      fromStorage: true,
    };
  }

  // If the saved workspace converts to the same starter program, stamp the new version quietly.
  if (programsMatchStarter(parsed, challenge.starterWorkspace)) {
    storage.setItem(verKey, challenge.starterVersion);
    return {
      workspaceJson: parsed,
      starterUpdated: false,
      fromStorage: true,
    };
  }

  // Starter changed (or pre-versioned save): preserve student's saved workspace and surface reset option.
  return {
    workspaceJson: parsed,
    starterUpdated: true,
    fromStorage: true,
  };
}

export function saveChallengeWorkspace(storage, challenge, workspaceJson, options = {}) {
  if (!challenge || !challenge.id || !workspaceJson) return false;
  const wsKey = getWorkspaceStorageKey(challenge.id);
  const verKey = getStarterVersionStorageKey(challenge.id);
  const ok = storage.setItem(wsKey, JSON.stringify(workspaceJson));
  if (!options.preservePendingStarterUpdate && storage.getItem(verKey) === null) {
    storage.setItem(verKey, challenge.starterVersion);
  }
  return ok;
}

export function resetChallengeToStarter(storage, challenge) {
  if (!challenge || !challenge.id) {
    throw new Error('resetChallengeToStarter requires a valid challenge object.');
  }
  const wsKey = getWorkspaceStorageKey(challenge.id);
  const verKey = getStarterVersionStorageKey(challenge.id);
  storage.setItem(wsKey, JSON.stringify(challenge.starterWorkspace));
  storage.setItem(verKey, challenge.starterVersion);
  if (challenge.kind === 'sandbox' || challenge.id === 'open-studio') {
    saveOpenStudioMeta(storage, {
      version: 1,
      measures: OPEN_STUDIO_DEFAULT_MEASURES,
      title: OPEN_STUDIO_DEFAULT_TITLE,
    });
  }
  return {
    workspaceJson: challenge.starterWorkspace,
    starterUpdated: false,
  };
}

export function acknowledgeStarterUpdate(storage, challenge) {
  if (!challenge || !challenge.id) return false;
  return storage.setItem(getStarterVersionStorageKey(challenge.id), challenge.starterVersion);
}

/**
 * Safely converts and evaluates a Blockly workspace JSON against an active challenge.
 * Distinguishes `overflow.reason === 'max_steps'` vs `'visit_budget'`.
 */
export function evaluateWorkspaceSafely(workspaceJson, challenge) {
  try {
    const program = convertWorkspaceToProgram(workspaceJson);
    const evalResult = evaluateProgram(program);
    const matchResult =
      challenge && challenge.kind !== 'sandbox' && challenge.target
        ? matchChallenge(evalResult, challenge, program)
        : null;
    const overflow = evalResult.overflow
      ? {
          reason: evalResult.overflow.reason === 'visit_budget' ? 'visit_budget' : 'max_steps',
          blockId: evalResult.overflow.blockId ?? null,
          step: evalResult.overflow.step ?? 0,
        }
      : null;

    return {
      ok: true,
      program,
      evalResult,
      matchResult,
      overflow,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      program: null,
      evalResult: null,
      matchResult: { matched: false, reason: 'conversion_error' },
      overflow: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function normalizeBeatBlocksProgress(raw) {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const list = Array.isArray(input.passedStages) ? input.passedStages : [];
  const seen = new Set();
  const passedStages = [];
  for (const id of list) {
    const trimmed = typeof id === 'string' ? id.trim() : '';
    if (trimmed && GRADED_BEATBLOCKS_ID_SET.has(trimmed) && !seen.has(trimmed)) {
      seen.add(trimmed);
      passedStages.push(trimmed);
    }
  }
  passedStages.sort();
  return {
    version: 1,
    passedStages,
  };
}

export function readBeatBlocksProgressEnvelope(storage) {
  try {
    const raw = storage?.getItem?.(BEATBLOCKS_PROGRESS_KEY);
    if (!raw) return { status: 'empty', data: null };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { status: 'corrupt', data: null };
    }
    if (Object.hasOwn(parsed, 'version') && parsed.version !== 1) {
      return { status: 'unsupported_version', data: null };
    }
    return { status: 'ok', data: parsed };
  } catch {
    return { status: 'corrupt', data: null };
  }
}

export function loadBeatBlocksProgress(storage) {
  const env = readBeatBlocksProgressEnvelope(storage);
  if (env.status !== 'ok') {
    return { version: 1, passedStages: [] };
  }
  return normalizeBeatBlocksProgress(env.data);
}

export function saveBeatBlocksProgress(storage, progress) {
  const env = readBeatBlocksProgressEnvelope(storage);
  if (env.status === 'unsupported_version') {
    return { version: 1, passedStages: [] };
  }
  const normalized = normalizeBeatBlocksProgress(progress);
  try {
    storage?.setItem?.(BEATBLOCKS_PROGRESS_KEY, JSON.stringify(normalized));
  } catch {
    // non-fatal under private/restricted storage
  }
  return normalized;
}

export function recordBeatBlocksStagePassed(storage, stageId) {
  const env = readBeatBlocksProgressEnvelope(storage);
  if (env.status === 'unsupported_version') {
    return { changed: false, progress: { version: 1, passedStages: [] }, unsupportedVersion: true };
  }
  const normalizedId = typeof stageId === 'string' ? stageId.trim() : '';
  const current = loadBeatBlocksProgress(storage);
  if (!normalizedId || !GRADED_BEATBLOCKS_ID_SET.has(normalizedId)) {
    return { changed: false, progress: current };
  }
  if (current.passedStages.includes(normalizedId)) {
    return { changed: false, progress: current };
  }
  const next = saveBeatBlocksProgress(storage, {
    version: 1,
    passedStages: [...current.passedStages, normalizedId],
  });
  return { changed: true, progress: next };
}
