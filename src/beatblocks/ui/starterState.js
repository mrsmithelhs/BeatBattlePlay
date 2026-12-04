/**
 * BeatBlocks challenge workspace persistence, starter versioning, and safe evaluation.
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock reads, zero eval.
 */

import { convertWorkspaceToProgram, hashProgramJson } from '../converter.js';
import { evaluateProgram, matchChallenge } from '../evaluator.js';

export const WORKSPACE_KEY_PREFIX = 'bb:workspace:';
export const STARTER_VERSION_KEY_PREFIX = 'bb:starter-version:';
export const ACTIVE_CHALLENGE_KEY = 'bb:active-challenge';
export const SPEED_PREF_KEY = 'bb:speed';
export const LOOP_PREF_KEY = 'bb:loop';
export const SINGLE_KEY_LOOP_PREF_KEY = 'bb:single-key-loop';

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
    const matchResult = challenge ? matchChallenge(evalResult, challenge, program) : null;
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
