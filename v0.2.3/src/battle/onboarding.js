/**
 * BeatBattle Match-1 Inline Onboarding Coach & Matches 1–3 Prompts (`site/src/battle/onboarding.js`).
 *
 * Pure state machine + safeStorage persistence under `bb:battle-progress:v1`
 * (preserving `defeatedPersonas`, `bestScoreByPersona`, and external reduced-motion prefs).
 */

import { SOUND_LANES } from '../config.js';
import { patternHasNote } from '../engine/edits.js';
import { beats } from '../engine/scoring.js';
import { safeStorage } from '../ui/safeStorage.js';

export const BATTLE_PROGRESS_STORAGE_KEY = 'bb:battle-progress:v1';

export const CORE_LADDER_PERSONA_IDS = Object.freeze([
  'metronome',
  'hunter_warmup',
  'architect',
  'mirror',
]);

export const STRETCH_LADDER_PERSONA_IDS = Object.freeze([
  'hunter',
  'trickster',
]);

export const CPU_PROGRESSION_ORDER = Object.freeze([
  ...CORE_LADDER_PERSONA_IDS,
  ...STRETCH_LADDER_PERSONA_IDS,
]);

export const CPU_PROGRESSION_LADDER = Object.freeze({
  metronome: Object.freeze({ id: 'metronome', tier: 'core', rung: 1, tierRung: 1 }),
  hunter_warmup: Object.freeze({ id: 'hunter_warmup', tier: 'core', rung: 2, tierRung: 2 }),
  architect: Object.freeze({ id: 'architect', tier: 'core', rung: 3, tierRung: 3 }),
  mirror: Object.freeze({ id: 'mirror', tier: 'core', rung: 4, tierRung: 4 }),
  hunter: Object.freeze({ id: 'hunter', tier: 'stretch', rung: 5, tierRung: 1 }),
  trickster: Object.freeze({ id: 'trickster', tier: 'stretch', rung: 6, tierRung: 2 }),
});

/**
 * Computes Core (4) + Stretch (2) progression stats and the next undefeated rung.
 *
 * @param {string[] | Set<string>} [defeatedPersonas]
 */
export function getLadderSummary(defeatedPersonas = []) {
  const defeated = defeatedPersonas instanceof Set ? defeatedPersonas : new Set(defeatedPersonas ?? []);
  const coreDefeated = CORE_LADDER_PERSONA_IDS.filter((id) => defeated.has(id)).length;
  const stretchDefeated = STRETCH_LADDER_PERSONA_IDS.filter((id) => defeated.has(id)).length;
  const nextRecommendedId = CPU_PROGRESSION_ORDER.find((id) => !defeated.has(id)) ?? null;
  return {
    coreDefeated,
    coreTotal: CORE_LADDER_PERSONA_IDS.length,
    stretchDefeated,
    stretchTotal: STRETCH_LADDER_PERSONA_IDS.length,
    totalDefeated: coreDefeated + stretchDefeated,
    totalOpponents: CPU_PROGRESSION_ORDER.length,
    coreComplete: coreDefeated >= CORE_LADDER_PERSONA_IDS.length,
    allComplete: coreDefeated + stretchDefeated >= CPU_PROGRESSION_ORDER.length,
    nextRecommendedId,
  };
}

/**
 * Returns the recommended next opponent along the progression ladder.
 * Prefers the first undefeated opponent different from `currentPersonaId`; falls back
 * to cycling `CPU_PROGRESSION_ORDER` once all opponents are beaten.
 */
export function getRecommendedNextPersona(defeatedPersonas = [], currentPersonaId = 'metronome') {
  const defeated = defeatedPersonas instanceof Set ? defeatedPersonas : new Set(defeatedPersonas ?? []);
  const nextUndefeated = CPU_PROGRESSION_ORDER.find(
    (id) => id !== currentPersonaId && !defeated.has(id),
  );
  if (nextUndefeated) {
    return nextUndefeated;
  }
  const idx = CPU_PROGRESSION_ORDER.indexOf(currentPersonaId);
  const nextIdx = idx >= 0 ? (idx + 1) % CPU_PROGRESSION_ORDER.length : 0;
  return CPU_PROGRESSION_ORDER[nextIdx];
}

export const ONBOARDING_STEPS = Object.freeze([
  Object.freeze({
    step: 1,
    id: 'add_note',
    titleKey: 'battleCoachStep1Title',
    bodyKey: 'battleCoachStep1Body',
    idleHintKey: 'battleCoachStep1IdleHint',
  }),
  Object.freeze({
    step: 2,
    id: 'counter_lane',
    titleKey: 'battleCoachStep2Title',
    bodyKey: 'battleCoachStep2Body',
  }),
  Object.freeze({
    step: 3,
    id: 'see_reveal',
    titleKey: 'battleCoachStep3Title',
    bodyKey: 'battleCoachStep3Body',
  }),
  Object.freeze({
    step: 4,
    id: 'slide_or_mute',
    titleKey: 'battleCoachStep4Title',
    bodyKey: 'battleCoachStep4Body',
  }),
]);

export const MATCH_PROMPTS = Object.freeze({
  1: Object.freeze({
    matchNumber: 1,
    id: 'synergy',
    badgeKey: 'battlePromptMatch1Badge',
    titleKey: 'battlePromptMatch1Title',
    bodyKey: 'battlePromptMatch1Body',
  }),
  2: Object.freeze({
    matchNumber: 2,
    id: 'carryover',
    badgeKey: 'battlePromptMatch2Badge',
    titleKey: 'battlePromptMatch2Title',
    bodyKey: 'battlePromptMatch2Body',
  }),
  3: Object.freeze({
    matchNumber: 3,
    id: 'sightlines',
    badgeKey: 'battlePromptMatch3Badge',
    titleKey: 'battlePromptMatch3Title',
    bodyKey: 'battlePromptMatch3Body',
  }),
});

export const OPPONENT_STRATEGY_GUIDES = Object.freeze({
  metronome: Object.freeze({
    personaId: 'metronome',
    tierLabelKey: 'battleLadderTierCore',
    tactic1Key: 'battleScoutMetronomeTactic1',
    tactic2Key: 'battleScoutMetronomeTactic2',
    steps: ONBOARDING_STEPS,
  }),
  hunter_warmup: Object.freeze({
    personaId: 'hunter_warmup',
    tierLabelKey: 'battleLadderTierCore',
    tactic1Key: 'battleScoutHunterWarmupTactic1',
    tactic2Key: 'battleScoutHunterWarmupTactic2',
    steps: Object.freeze([
      Object.freeze({
        step: 1,
        id: 'hw_spot_target',
        titleKey: 'battleStratHwStep1Title',
        bodyKey: 'battleStratHwStep1Body',
        targetSelector: '#btGridRows',
        interactive: true,
      }),
      Object.freeze({
        step: 2,
        id: 'hw_dodge_or_shift',
        titleKey: 'battleStratHwStep2Title',
        bodyKey: 'battleStratHwStep2Body',
        targetSelector: '#btGridRows',
        interactive: true,
      }),
      Object.freeze({
        step: 3,
        id: 'hw_lock_in',
        titleKey: 'battleStratHwStep3Title',
        bodyKey: 'battleStratHwStep3Body',
        targetSelector: '#btLockInBtn',
        interactive: true,
      }),
    ]),
  }),
  architect: Object.freeze({
    personaId: 'architect',
    tierLabelKey: 'battleLadderTierCore',
    tactic1Key: 'battleScoutArchitectTactic1',
    tactic2Key: 'battleScoutArchitectTactic2',
    steps: Object.freeze([
      Object.freeze({
        step: 1,
        id: 'arch_synergy',
        titleKey: 'battleStratArchStep1Title',
        bodyKey: 'battleStratArchStep1Body',
        targetSelector: '#btGridRows',
        interactive: true,
      }),
      Object.freeze({
        step: 2,
        id: 'arch_carryover',
        titleKey: 'battleStratArchStep2Title',
        bodyKey: 'battleStratArchStep2Body',
        targetSelector: '#btPipsA',
        interactive: true,
      }),
      Object.freeze({
        step: 3,
        id: 'arch_break_stack',
        titleKey: 'battleStratArchStep3Title',
        bodyKey: 'battleStratArchStep3Body',
        targetSelector: '#btGridRows',
        interactive: true,
      }),
    ]),
  }),
  mirror: Object.freeze({
    personaId: 'mirror',
    tierLabelKey: 'battleLadderTierCore',
    tactic1Key: 'battleScoutMirrorTactic1',
    tactic2Key: 'battleScoutMirrorTactic2',
    steps: Object.freeze([
      Object.freeze({
        step: 1,
        id: 'mir_syncopate',
        titleKey: 'battleStratMirStep1Title',
        bodyKey: 'battleStratMirStep1Body',
        targetSelector: '#btGridRows',
        interactive: true,
      }),
      Object.freeze({
        step: 2,
        id: 'mir_vary',
        titleKey: 'battleStratMirStep2Title',
        bodyKey: 'battleStratMirStep2Body',
        targetSelector: '#btGridRows',
        interactive: true,
      }),
      Object.freeze({
        step: 3,
        id: 'mir_counter_echo',
        titleKey: 'battleStratMirStep3Title',
        bodyKey: 'battleStratMirStep3Body',
        targetSelector: '#btGridRows',
        interactive: true,
      }),
    ]),
  }),
  hunter: Object.freeze({
    personaId: 'hunter',
    tierLabelKey: 'battleLadderTierStretch',
    tactic1Key: 'battleScoutHunterTactic1',
    tactic2Key: 'battleScoutHunterTactic2',
    steps: Object.freeze([
      Object.freeze({
        step: 1,
        id: 'hun_sightlines',
        titleKey: 'battleStratHunStep1Title',
        bodyKey: 'battleStratHunStep1Body',
        targetSelector: '#btGridRows',
        interactive: true,
      }),
      Object.freeze({
        step: 2,
        id: 'hun_spread_slide',
        titleKey: 'battleStratHunStep2Title',
        bodyKey: 'battleStratHunStep2Body',
        targetSelector: '#btGridRows',
        interactive: true,
      }),
    ]),
  }),
  trickster: Object.freeze({
    personaId: 'trickster',
    tierLabelKey: 'battleLadderTierStretch',
    tactic1Key: 'battleScoutTricksterTactic1',
    tactic2Key: 'battleScoutTricksterTactic2',
    steps: Object.freeze([
      Object.freeze({
        step: 1,
        id: 'tri_pair_synergy',
        titleKey: 'battleStratTriStep1Title',
        bodyKey: 'battleStratTriStep1Body',
        targetSelector: '#btGridRows',
        interactive: true,
      }),
      Object.freeze({
        step: 2,
        id: 'tri_punish_dodge',
        titleKey: 'battleStratTriStep2Title',
        bodyKey: 'battleStratTriStep2Body',
        targetSelector: '#btGridRows',
        interactive: true,
      }),
    ]),
  }),
});

const VALID_PROMPT_IDS = new Set(['synergy', 'carryover', 'sightlines']);
const TUTORIAL_STATE_STORAGE_KEY = 'bb:tutorial-state:v1';

function readBattleTutorialFlags(storage) {
  const emptyFlags = () => ({
    walkthroughSeen: false,
    welcomeSeen: false,
    dismissedTips: [],
    seenBriefings: [],
  });
  if (!storage || typeof storage.getItem !== 'function') {
    return emptyFlags();
  }
  try {
    const raw = storage.getItem(TUTORIAL_STATE_STORAGE_KEY);
    if (!raw || typeof raw !== 'string') return emptyFlags();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) {
      return emptyFlags();
    }
    const battle = parsed.surfaces?.battle;
    if (!battle || typeof battle !== 'object') {
      return emptyFlags();
    }
    const dismissedTips = Array.isArray(battle.dismissedTips)
      ? battle.dismissedTips.filter((id) => typeof id === 'string' && VALID_PROMPT_IDS.has(id))
      : [];
    const seenBriefings = Array.isArray(battle.seenBriefings)
      ? battle.seenBriefings.filter((id) => typeof id === 'string' && id.trim().length > 0)
      : [];
    return {
      walkthroughSeen: Boolean(battle.walkthroughSeen),
      welcomeSeen: Boolean(battle.welcomeSeen),
      dismissedTips,
      seenBriefings,
    };
  } catch {
    return emptyFlags();
  }
}

function readRawProgressEnvelope(storage) {
  if (!storage || typeof storage.getItem !== 'function') return { status: 'missing', data: null };
  let raw;
  try {
    raw = storage.getItem(BATTLE_PROGRESS_STORAGE_KEY);
  } catch {
    return { status: 'error', data: null };
  }
  if (!raw || typeof raw !== 'string') return { status: 'missing', data: null };
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { status: 'corrupt', data: null };
    }
    if (parsed.version !== 1) {
      return { status: 'unsupported_version', data: parsed };
    }
    return { status: 'ok', data: parsed };
  } catch {
    return { status: 'corrupt', data: null };
  }
}

/**
 * Loads onboarding progress fields (`onboarded`, `matchesCompleted`, `dismissedPrompts`)
 * from `bb:battle-progress:v1`.
 *
 * @param {object} [storage]
 * @returns {{ onboarded: boolean, matchesCompleted: number, dismissedPrompts: string[] }}
 */
export function loadOnboardingProgress(storage = safeStorage) {
  const env = readRawProgressEnvelope(storage);
  const parsed = env.status === 'ok' ? env.data : null;
  if (!parsed) {
    return {
      onboarded: false,
      matchesCompleted: 0,
      dismissedPrompts: [],
    };
  }
  const onboarded = Boolean(parsed.onboarded);
  const matchesCompleted =
    Number.isInteger(parsed.matchesCompleted) && parsed.matchesCompleted >= 0
      ? Math.min(9999, parsed.matchesCompleted)
      : 0;
  const dismissedPrompts = [];
  if (Array.isArray(parsed.dismissedPrompts)) {
    for (const id of parsed.dismissedPrompts) {
      if (typeof id === 'string' && VALID_PROMPT_IDS.has(id) && !dismissedPrompts.includes(id)) {
        dismissedPrompts.push(id);
      }
    }
  }
  return {
    onboarded,
    matchesCompleted,
    dismissedPrompts,
  };
}

function readBattlePromptMeta(storage) {
  const env = readRawProgressEnvelope(storage);
  const parsed = env.status === 'ok' ? env.data : null;
  if (!parsed) {
    return { helpResetEpoch: 0, promptReplayFromMatch: 0 };
  }
  const helpResetEpoch =
    Number.isInteger(parsed.helpResetEpoch) && parsed.helpResetEpoch >= 0 ? parsed.helpResetEpoch : 0;
  const promptReplayFromMatch =
    Number.isInteger(parsed.promptReplayFromMatch) && parsed.promptReplayFromMatch >= 0
      ? Math.min(9999, parsed.promptReplayFromMatch)
      : 0;
  return { helpResetEpoch, promptReplayFromMatch };
}

export function updateBattleProgress(storage = safeStorage, mutator) {
  const env = readRawProgressEnvelope(storage);
  if (env.status === 'unsupported_version') {
    return {
      envelope: null,
      persisted: false,
      unsupportedVersion: true,
    };
  }
  const base = env.status === 'ok' && env.data ? { ...env.data } : { version: 1 };
  if (!Array.isArray(base.defeatedPersonas)) base.defeatedPersonas = [];
  if (!base.bestScoreByPersona || typeof base.bestScoreByPersona !== 'object' || Array.isArray(base.bestScoreByPersona)) {
    base.bestScoreByPersona = {};
  }
  const mutated = typeof mutator === 'function' ? mutator(base) : base;
  const nextEnvelope = {
    ...base,
    ...(mutated && typeof mutated === 'object' ? mutated : {}),
    version: 1,
  };

  let persisted = false;
  if (storage && typeof storage.setItem === 'function') {
    try {
      persisted = Boolean(storage.setItem(BATTLE_PROGRESS_STORAGE_KEY, JSON.stringify(nextEnvelope)));
    } catch {
      persisted = false;
    }
  }
  return {
    envelope: nextEnvelope,
    persisted,
    unsupportedVersion: false,
  };
}

/**
 * Merges onboarding fields into `bb:battle-progress:v1` without clobbering
 * `defeatedPersonas`, `bestScoreByPersona`, or any unrelated keys.
 *
 * @param {object} [storage]
 * @param {{ onboarded?: boolean, matchesCompleted?: number, dismissedPrompts?: string[] }} [patch]
 */
export function saveOnboardingProgress(storage = safeStorage, patch = {}) {
  const result = updateBattleProgress(storage, (existing) => {
    const existingOnboarded = Boolean(existing.onboarded);
    const existingMatches =
      Number.isInteger(existing.matchesCompleted) && existing.matchesCompleted >= 0
        ? Math.min(9999, existing.matchesCompleted)
        : 0;
    const existingDismissed = Array.isArray(existing.dismissedPrompts)
      ? existing.dismissedPrompts.filter((id) => VALID_PROMPT_IDS.has(id))
      : [];

    const existingResetEpoch =
      Number.isInteger(existing.helpResetEpoch) && existing.helpResetEpoch >= 0
        ? existing.helpResetEpoch
        : 0;
    const existingReplayFrom =
      Number.isInteger(existing.promptReplayFromMatch) && existing.promptReplayFromMatch >= 0
        ? Math.min(9999, existing.promptReplayFromMatch)
        : 0;
    const nextMatchesCompleted =
      Number.isInteger(patch.matchesCompleted) && patch.matchesCompleted >= 0
        ? Math.max(existingMatches, Math.min(9999, patch.matchesCompleted))
        : existingMatches;

    if (
      Number.isInteger(patch.expectedResetEpoch) &&
      existingResetEpoch > patch.expectedResetEpoch
    ) {
      return {
        onboarded: existingOnboarded,
        matchesCompleted: nextMatchesCompleted,
        dismissedPrompts: existingDismissed,
        helpResetEpoch: existingResetEpoch,
        promptReplayFromMatch: existingReplayFrom,
      };
    }

    const nextOnboarded =
      patch.onboarded !== undefined ? Boolean(patch.onboarded) || existingOnboarded : existingOnboarded;
    const mergedDismissed = Array.isArray(patch.dismissedPrompts)
      ? Array.from(new Set([...existingDismissed, ...patch.dismissedPrompts.filter((id) => VALID_PROMPT_IDS.has(id))]))
      : existingDismissed;

    return {
      onboarded: nextOnboarded,
      matchesCompleted: nextMatchesCompleted,
      dismissedPrompts: mergedDismissed,
    };
  });

  if (result.unsupportedVersion || !result.envelope) {
    return {
      progress: loadOnboardingProgress(storage),
      persisted: false,
    };
  }
  return {
    progress: {
      onboarded: Boolean(result.envelope.onboarded),
      matchesCompleted:
        Number.isInteger(result.envelope.matchesCompleted) && result.envelope.matchesCompleted >= 0
          ? result.envelope.matchesCompleted
          : 0,
      dismissedPrompts: Array.isArray(result.envelope.dismissedPrompts)
        ? result.envelope.dismissedPrompts
        : [],
    },
    persisted: result.persisted,
  };
}

/**
 * Increments `matchesCompleted` cleanly in `bb:battle-progress:v1` while preserving
 * `defeatedPersonas`, `bestScoreByPersona`, `onboarded`, and `dismissedPrompts`.
 */
export function recordMatchCompletedInProgress(storage = safeStorage) {
  const cur = loadOnboardingProgress(storage);
  return saveOnboardingProgress(storage, {
    matchesCompleted: cur.matchesCompleted + 1,
  });
}

function getEffectiveCounterPlacementKeys({
  effectivePattern = null,
  normalizedEdits = [],
  oppPattern = null,
  lanes = SOUND_LANES,
} = {}) {
  const keys = [];
  if (!oppPattern) return keys;
  if (effectivePattern) {
    for (const lane of lanes) {
      const steps = Array.isArray(effectivePattern[lane]) ? effectivePattern[lane] : [];
      for (const step of steps) {
        if (!Number.isInteger(step)) continue;
        for (const oppLane of lanes) {
          if (patternHasNote(oppPattern, oppLane, step) && beats(lane, oppLane)) {
            keys.push(`${lane}:${step}`);
            break;
          }
        }
      }
    }
    return keys;
  }

  // Fallback when caller does not supply effectivePattern: ignore intermediate slide cells,
  // tracking net slide destinations & adds (excluding later muted/slid origins).
  const activePositions = new Set();
  const mutedOrSlidFrom = new Set();
  if (Array.isArray(normalizedEdits)) {
    for (const edit of normalizedEdits) {
      if (!edit || typeof edit.lane !== 'string') continue;
      if (edit.type === 'mute' && Number.isInteger(edit.step)) {
        mutedOrSlidFrom.add(`${edit.lane}:${edit.step}`);
        activePositions.delete(`${edit.lane}:${edit.step}`);
      } else if (edit.type === 'slide' && Number.isInteger(edit.toStep)) {
        if (Number.isInteger(edit.fromStep)) {
          mutedOrSlidFrom.add(`${edit.lane}:${edit.fromStep}`);
          activePositions.delete(`${edit.lane}:${edit.fromStep}`);
        }
        activePositions.add(`${edit.lane}:${edit.toStep}`);
      } else if (edit.type === 'add' && Number.isInteger(edit.step)) {
        activePositions.add(`${edit.lane}:${edit.step}`);
      }
    }
  }
  for (const pos of activePositions) {
    if (mutedOrSlidFrom.has(pos)) continue;
    const colon = pos.indexOf(':');
    const lane = pos.slice(0, colon);
    const step = Number(pos.slice(colon + 1));
    for (const oppLane of lanes) {
      if (patternHasNote(oppPattern, oppLane, step) && beats(lane, oppLane)) {
        keys.push(pos);
        break;
      }
    }
  }
  return keys;
}

function getEditActionKeys(normalizedEdits, allowedTypes) {
  const keys = [];
  if (!Array.isArray(normalizedEdits)) return keys;
  for (const edit of normalizedEdits) {
    if (!edit || !allowedTypes.has(edit.type) || typeof edit.lane !== 'string') continue;
    const step = edit.type === 'slide' ? edit.toStep : edit.step;
    if (Number.isInteger(step)) {
      keys.push(`${edit.type}:${edit.lane}:${step}`);
    }
  }
  return keys;
}

/**
 * Creates the Match-1 onboarding & Matches 1–3 prompt state controller.
 *
 * @param {{
 *   storage?: object,
 *   hasBeatBlocksOpening?: boolean,
 * }} [options]
 */
export function createOnboardingController({
  storage = safeStorage,
  hasBeatBlocksOpening = false,
} = {}) {
  const persisted = loadOnboardingProgress(storage);
  const initialMeta = readBattlePromptMeta(storage);
  const tutorialFlags = readBattleTutorialFlags(storage);
  let onboarded = persisted.onboarded;
  let matchesCompleted = persisted.matchesCompleted;
  let helpResetEpoch = initialMeta.helpResetEpoch;
  let promptReplayFromMatch = initialMeta.promptReplayFromMatch;
  const dismissedPrompts = new Set([...persisted.dismissedPrompts, ...tutorialFlags.dismissedTips]);

  // BeatBlocks bridge precedence: never overwrite imported opening or force-lock playWhenReady.
  const shouldAutoOnboard = !hasBeatBlocksOpening && !onboarded && !tutorialFlags.walkthroughSeen;
  const shouldShowWelcome =
    !hasBeatBlocksOpening && !onboarded && !tutorialFlags.walkthroughSeen && !tutorialFlags.welcomeSeen;
  let coachActive = shouldAutoOnboard;
  let coachStep = shouldAutoOnboard ? 1 : 0;
  let activeGuidePersonaId = 'metronome';
  let activePrompt = null;
  let prevPhase = 'idle';
  let suppressPromptThisMatch = false;
  let step1BaselineAdds = new Set();
  let step2BaselineCounters = new Set();
  let step4BaselineActions = new Set();

  function getActiveSteps() {
    const guide = OPPONENT_STRATEGY_GUIDES[activeGuidePersonaId];
    return guide?.steps ?? ONBOARDING_STEPS;
  }

  function syncFromStorage() {
    const latest = loadOnboardingProgress(storage);
    const latestMeta = readBattlePromptMeta(storage);
    matchesCompleted = Math.max(matchesCompleted, latest.matchesCompleted);
    if (latestMeta.helpResetEpoch > helpResetEpoch) {
      helpResetEpoch = latestMeta.helpResetEpoch;
      promptReplayFromMatch = latestMeta.promptReplayFromMatch;
      onboarded = latest.onboarded;
      dismissedPrompts.clear();
      for (const id of latest.dismissedPrompts) dismissedPrompts.add(id);
      return;
    }
    onboarded = onboarded || latest.onboarded;
    for (const id of latest.dismissedPrompts) dismissedPrompts.add(id);
  }

  function persistState() {
    syncFromStorage();
    const res = saveOnboardingProgress(storage, {
      onboarded,
      matchesCompleted,
      dismissedPrompts: Array.from(dismissedPrompts),
      expectedResetEpoch: helpResetEpoch,
    });
    if (res?.progress) {
      const latestMeta = readBattlePromptMeta(storage);
      matchesCompleted = Math.max(matchesCompleted, res.progress.matchesCompleted);
      if (latestMeta.helpResetEpoch > helpResetEpoch) {
        helpResetEpoch = latestMeta.helpResetEpoch;
        promptReplayFromMatch = latestMeta.promptReplayFromMatch;
        onboarded = res.progress.onboarded;
        dismissedPrompts.clear();
        for (const id of res.progress.dismissedPrompts) dismissedPrompts.add(id);
      } else {
        onboarded = onboarded || res.progress.onboarded;
        for (const id of res.progress.dismissedPrompts) dismissedPrompts.add(id);
      }
    }
  }

  function enterStep(stepNum, { normalizedEdits = [], oppPattern = null, effectivePattern = null } = {}) {
    coachStep = stepNum;
    step1BaselineAdds.clear();
    step2BaselineCounters.clear();
    step4BaselineActions.clear();
    if (stepNum === 1) {
      step1BaselineAdds = new Set(getEditActionKeys(normalizedEdits, new Set(['add'])));
    } else if (stepNum === 2) {
      step2BaselineCounters = new Set(
        getEffectiveCounterPlacementKeys({ effectivePattern, normalizedEdits, oppPattern }),
      );
    } else if (stepNum === 4) {
      step4BaselineActions = new Set(getEditActionKeys(normalizedEdits, new Set(['slide', 'mute'])));
    }
  }

  function launchWalkthrough({ normalizedEdits = [] } = {}) {
    activeGuidePersonaId = 'metronome';
    coachActive = true;
    activePrompt = null;
    suppressPromptThisMatch = false;
    enterStep(1, { normalizedEdits });
    return getState();
  }

  function launchOpponentGuide(
    personaId,
    { normalizedEdits = [], oppPattern = null, effectivePattern = null } = {},
  ) {
    const safeId = Object.hasOwn(OPPONENT_STRATEGY_GUIDES, personaId) ? personaId : 'metronome';
    activeGuidePersonaId = safeId;
    coachActive = true;
    activePrompt = null;
    suppressPromptThisMatch = false;
    enterStep(1, { normalizedEdits, oppPattern, effectivePattern });
    return getState();
  }

  function prevStep({ normalizedEdits = [], oppPattern = null, effectivePattern = null } = {}) {
    if (!coachActive || coachStep <= 1) return getState();
    enterStep(coachStep - 1, { normalizedEdits, oppPattern, effectivePattern });
    return getState();
  }

  function nextStep({ normalizedEdits = [], oppPattern = null, effectivePattern = null } = {}) {
    if (!coachActive) return getState();
    const steps = getActiveSteps();
    if (coachStep < steps.length) {
      enterStep(coachStep + 1, { normalizedEdits, oppPattern, effectivePattern });
    } else if (activeGuidePersonaId === 'metronome') {
      completeOnboarding();
    } else {
      coachActive = false;
      coachStep = 0;
      activeGuidePersonaId = 'metronome';
    }
    return getState();
  }

  function skipTips() {
    if (!coachActive) return false;
    const wasBasics = activeGuidePersonaId === 'metronome';
    coachActive = false;
    coachStep = 0;
    activeGuidePersonaId = 'metronome';
    suppressPromptThisMatch = prevPhase !== 'idle';
    activePrompt = null;
    step1BaselineAdds.clear();
    step2BaselineCounters.clear();
    step4BaselineActions.clear();
    if (wasBasics && !onboarded) {
      onboarded = true;
      persistState();
    }
    return true;
  }

  function completeOnboarding() {
    coachActive = false;
    coachStep = 0;
    step1BaselineAdds.clear();
    step2BaselineCounters.clear();
    step4BaselineActions.clear();
    if (!onboarded) {
      onboarded = true;
      persistState();
    }
  }

  function dismissPrompt() {
    if (!activePrompt) return false;
    dismissedPrompts.add(activePrompt.id);
    activePrompt = null;
    persistState();
    return true;
  }

  function handleEscape() {
    if (activePrompt) {
      return dismissPrompt();
    }
    return false;
  }

  function updatePromptForMatch(phase) {
    if (coachActive || suppressPromptThisMatch) {
      activePrompt = null;
      return;
    }
    if (phase !== 'opening' && phase !== 'planning') {
      if (phase === 'idle' || phase === 'match_over') {
        activePrompt = null;
      }
      return;
    }
    syncFromStorage();
    const tutFlags = readBattleTutorialFlags(storage);
    for (const id of tutFlags.dismissedTips) dismissedPrompts.add(id);
    const matchNum = Math.max(0, matchesCompleted - promptReplayFromMatch) + 1;
    const candidate = MATCH_PROMPTS[matchNum] ?? null;
    if (!candidate || dismissedPrompts.has(candidate.id)) {
      activePrompt = null;
      return;
    }
    activePrompt = candidate;
  }

  /**
   * Advances the 4-step coach and Matches 1–3 prompt state from match snapshots/actions.
   */
  function onSnapshot({
    phase = 'idle',
    oppPattern = null,
    effectivePattern = null,
    normalizedEdits = [],
    lastAction = null,
  } = {}) {
    const previousPhase = prevPhase;
    prevPhase = phase;
    if (phase === 'opening' && previousPhase !== 'opening') {
      suppressPromptThisMatch = false;
    }

    if (coachActive && activeGuidePersonaId === 'metronome') {
      if (coachStep === 1 && phase === 'planning') {
        const currentAdds = getEditActionKeys(normalizedEdits, new Set(['add']));
        const addedNote =
          (lastAction?.type === 'add' && lastAction?.ok !== false) ||
          currentAdds.some((k) => !step1BaselineAdds.has(k));
        if (addedNote) {
          enterStep(2, { normalizedEdits, oppPattern, effectivePattern });
        }
      } else if (coachStep === 2 && phase === 'planning') {
        const counterKeys = getEffectiveCounterPlacementKeys({
          effectivePattern,
          normalizedEdits,
          oppPattern,
        });
        const hasNewCounter = counterKeys.some((k) => !step2BaselineCounters.has(k));
        if (hasNewCounter) {
          enterStep(3);
        }
      } else if (coachStep === 3) {
        if (previousPhase === 'reveal' && (phase === 'planning' || phase === 'match_over')) {
          enterStep(4, { normalizedEdits });
        }
      } else if (coachStep === 4 && phase === 'planning') {
        const currentSlideMute = getEditActionKeys(normalizedEdits, new Set(['slide', 'mute']));
        const didSlideOrStandingMute =
          (lastAction?.type === 'slide' && lastAction?.ok !== false) ||
          currentSlideMute.some((k) => !step4BaselineActions.has(k));
        if (didSlideOrStandingMute) {
          completeOnboarding();
        }
      }
    }

    updatePromptForMatch(phase);
    return getState();
  }

  function onMatchCompleted() {
    syncFromStorage();
    matchesCompleted += 1;
    suppressPromptThisMatch = false;
    activePrompt = null;
    persistState();
    return getState();
  }

  function getState() {
    const steps = getActiveSteps();
    const currentStepMeta = coachActive ? steps[coachStep - 1] ?? null : null;
    return {
      coachActive,
      coachStep,
      totalSteps: steps.length,
      activeGuidePersonaId,
      isBasicsGuide: activeGuidePersonaId === 'metronome',
      shouldShowWelcome,
      currentStepMeta,
      activePrompt,
      onboarded,
      matchesCompleted,
      dismissedPrompts: Array.from(dismissedPrompts),
      shouldAutoLaunchFirstMatch: shouldAutoOnboard,
      shouldForcePlayWhenReady: shouldAutoOnboard,
      shouldDefaultMetronome: shouldAutoOnboard,
      showHowToPlay: true,
    };
  }

  return {
    getState,
    launchWalkthrough,
    launchOpponentGuide,
    prevStep,
    nextStep,
    skipTips,
    dismissPrompt,
    handleEscape,
    onSnapshot,
    onMatchCompleted,
  };
}
