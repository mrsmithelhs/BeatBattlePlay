/**
 * Pure DOM-free BeatBattle grid projection and edit-gesture model.
 *
 * Pure ES module: zero DOM, zero Web Audio, zero Math.random(), zero wall-clock reads.
 */

import {
  DEFAULT_GRID_STEPS,
  EDIT_COSTS,
  MAX_NOTES_PER_PLAYER,
  SOUND_LANES,
} from '../config.js';
import {
  countPatternNotes,
  createEmptyPattern,
  normalizeEdits,
  normalizePattern,
  patternHasNote,
} from '../engine/edits.js';
import { beats, synergyValue } from '../engine/scoring.js';

export const COUNTER_LANE_FOR = Object.freeze({
  snare: 'hat',
  hat: 'kick',
  kick: 'snare',
});

export const READ_EVENT_LABELS = Object.freeze({
  read: 'Read!',
  dodged: 'Dodged!',
  caught: 'Caught',
  calledIt: 'Called it!',
});

export const VERDICT_GLYPHS = Object.freeze({
  A: '▲',
  B: '▼',
  even: '=',
});

/**
 * Returns threat sightline descriptors for opponent notes in `step`.
 * Deliberately exposes only `{ step, oppLane, counterLane, cost }` (never promised point deltas).
 *
 * @param {{
 *   oppPattern: Record<string, readonly number[]>,
 *   step: number,
 *   lanes?: readonly string[],
 * }} params
 * @returns {Array<{ step: number, oppLane: string, counterLane: string, cost: number }>}
 */
export function getThreatSightline({ oppPattern, step, lanes = SOUND_LANES }) {
  if (!Number.isInteger(step) || step < 0 || !oppPattern) return [];
  const sightlines = [];
  for (const oppLane of lanes) {
    if (!patternHasNote(oppPattern, oppLane, step)) continue;
    const counterLane = COUNTER_LANE_FOR[oppLane];
    if (!counterLane || !lanes.includes(counterLane)) continue;
    sightlines.push({
      step,
      oppLane,
      counterLane,
      cost: EDIT_COSTS.add[counterLane],
    });
  }
  return sightlines;
}

/**
 * Returns the recommended counter lanes for a step column based on opponent notes.
 * Aligned strictly with `getThreatSightline()`.
 *
 * @param {{
 *   oppPattern: Record<string, readonly number[]>,
 *   step: number,
 *   lanes?: readonly string[],
 * }} params
 * @returns {string[]}
 */
export function getCounterHintLanesForStep({ oppPattern, step, lanes = SOUND_LANES }) {
  const sightlines = getThreatSightline({ oppPattern, step, lanes });
  const counterLanes = [];
  for (const s of sightlines) {
    if (!counterLanes.includes(s.counterLane)) {
      counterLanes.push(s.counterLane);
    }
  }
  return counterLanes;
}

function formatSideParts(net, uncontested, synergy) {
  const parts = [];
  if (net > 0) parts.push(`⚔+${net}`);
  if (uncontested > 0) parts.push(`◦+${uncontested}`);
  if (synergy > 0) parts.push(`★+${synergy}`);
  return parts;
}

function formatColumnProvenance(col) {
  if (!col) {
    return {
      verdict: null,
      glyph: '',
      provenanceLabel: '',
      clashDelta: 0,
      uncontestedBonus: 0,
      synergyBonus: 0,
    };
  }
  if (col.verdict === 'A') {
    const glyph = VERDICT_GLYPHS.A;
    const parts = formatSideParts(col.netA, col.uncontestedA, col.synergyA);
    return {
      verdict: 'A',
      glyph,
      provenanceLabel: parts.length > 0 ? `${glyph}${parts.join(' ')}` : glyph,
      clashDelta: col.netA,
      uncontestedBonus: col.uncontestedA,
      synergyBonus: col.synergyA,
    };
  }
  if (col.verdict === 'B') {
    const glyph = VERDICT_GLYPHS.B;
    const parts = formatSideParts(col.netB, col.uncontestedB, col.synergyB);
    return {
      verdict: 'B',
      glyph,
      provenanceLabel: parts.length > 0 ? `${glyph}${parts.join(' ')}` : glyph,
      clashDelta: col.netB,
      uncontestedBonus: col.uncontestedB,
      synergyBonus: col.synergyB,
    };
  }
  const partsA = formatSideParts(col.netA, col.uncontestedA, col.synergyA);
  const partsB = formatSideParts(col.netB, col.uncontestedB, col.synergyB);
  const hasTieParts = partsA.length > 0 || partsB.length > 0;
  return {
    verdict: 'even',
    glyph: VERDICT_GLYPHS.even,
    provenanceLabel: hasTieParts
      ? `${VERDICT_GLYPHS.even}${partsA.join(' ') || '0'}/${partsB.join(' ') || '0'}`
      : VERDICT_GLYPHS.even,
    clashDelta: col.netA || col.netB || 0,
    uncontestedBonus: col.uncontestedA || col.uncontestedB || 0,
    synergyBonus: col.synergyA || col.synergyB || 0,
  };
}

/**
 * Builds a pure renderable snapshot of the 3 x 16 BeatBattle grid, draft costs/mutes,
 * 12-note cap feedback, column verdict provenance, read badges, and threat sightlines.
 *
 * @param {{
 *   ownPattern?: Record<string, readonly number[]>,
 *   oppPattern?: Record<string, readonly number[]>,
 *   draftEdits?: Array<object>,
 *   ownEnergy?: number,
 *   lastResolution?: object | null,
 *   announcedTargetColumns?: readonly number[],
 *   gridSteps?: number,
 *   lanes?: readonly string[],
 *   maxNotesPerPlayer?: number | null,
 *   cursor?: { lane: string, step: number } | null,
 * }} [params]
 */
export function buildGridModel({
  ownPattern,
  oppPattern,
  draftEdits = [],
  ownEnergy = 0,
  lastResolution = null,
  announcedTargetColumns = [],
  gridSteps = DEFAULT_GRID_STEPS,
  lanes = SOUND_LANES,
  maxNotesPerPlayer = MAX_NOTES_PER_PLAYER,
  cursor = null,
} = {}) {
  const safeOwn = ownPattern
    ? normalizePattern(ownPattern, { gridSteps, lanes })
    : createEmptyPattern({ lanes });
  const safeOpp = oppPattern
    ? normalizePattern(oppPattern, { gridSteps, lanes })
    : createEmptyPattern({ lanes });

  const norm = normalizeEdits(safeOwn, draftEdits, ownEnergy, {
    gridSteps,
    lanes,
    maxNotesPerPlayer,
  });
  const fallbackNorm = norm.ok
    ? norm
    : normalizeEdits(safeOwn, [], ownEnergy, {
        gridSteps,
        lanes,
        maxNotesPerPlayer,
      });

  const activeNorm = norm.ok ? norm : fallbackNorm;
  const effectivePattern = activeNorm.nextPattern;
  const ownNoteCount = countPatternNotes(effectivePattern, lanes);
  const startNoteCount = countPatternNotes(safeOwn, lanes);
  const hasCap = maxNotesPerPlayer !== null && Number.isFinite(maxNotesPerPlayer);
  const atDensityCap = hasCap && ownNoteCount >= maxNotesPerPlayer && ownNoteCount >= startNoteCount;
  const remainingEnergy = Math.max(0, ownEnergy - activeNorm.cost);

  const targetSet = new Set(Array.isArray(announcedTargetColumns) ? announcedTargetColumns : []);
  const mutedLookup = {};
  const slidAwayLookup = {};
  for (const lane of lanes) {
    mutedLookup[lane] = new Set();
    slidAwayLookup[lane] = new Map();
    const laneEntries = activeNorm.originMap.byLane?.[lane];
    if (laneEntries) {
      for (const [destStepKey, entry] of Object.entries(laneEntries)) {
        if (entry && entry.kind === 'slid' && Number.isInteger(entry.origStep)) {
          const destStep = Number(destStepKey);
          if (Number.isInteger(destStep)) {
            slidAwayLookup[lane].set(entry.origStep, destStep);
          }
        }
      }
    }
  }
  for (const mutedEntry of activeNorm.originMap.muted) {
    if (mutedLookup[mutedEntry.lane]) {
      mutedLookup[mutedEntry.lane].add(mutedEntry.origStep);
    }
  }

  const rawReadEvents = Array.isArray(lastResolution?.readEvents) ? lastResolution.readEvents : [];
  const readBadges = rawReadEvents.map((ev) => ({
    step: ev.step,
    player: ev.player,
    type: ev.type,
    label: READ_EVENT_LABELS[ev.type] ?? ev.type,
  }));

  const readEventsByStep = Array.from({ length: gridSteps }, () => []);
  for (const badge of readBadges) {
    if (badge.step >= 0 && badge.step < gridSteps) {
      readEventsByStep[badge.step].push(badge);
    }
  }

  const hasResolution = Boolean(lastResolution);
  const resPatternA = hasResolution ? (lastResolution?.patterns?.A ?? safeOwn) : null;
  const resPatternB = hasResolution ? (lastResolution?.patterns?.B ?? safeOpp) : null;

  const stepSightlines = [];
  const stepCounterLaneSets = [];
  const stepOwnSynergy = [];
  const stepBeatingPairs = [];
  const stepResNotesA = [];
  const stepResNotesB = [];
  const columns = [];

  for (let step = 0; step < gridSteps; step += 1) {
    const col = lastResolution?.columns?.[step] ?? null;
    const prov = formatColumnProvenance(col);
    const threatSightlines = getThreatSightline({ oppPattern: safeOpp, step, lanes });
    const counterSet = new Set(threatSightlines.map((s) => s.counterLane));
    stepSightlines.push(threatSightlines);
    stepCounterLaneSets.push(counterSet);

    const ownNotesInStep = [];
    for (const lane of lanes) {
      if (patternHasNote(effectivePattern, lane, step)) ownNotesInStep.push(lane);
    }
    const ownSyn = synergyValue(ownNotesInStep);
    stepOwnSynergy.push(ownSyn);

    const resNotesA = [];
    const resNotesB = [];
    const beatingPairs = [];
    if (hasResolution) {
      for (const lane of lanes) {
        if (patternHasNote(resPatternA, lane, step)) resNotesA.push(lane);
        if (patternHasNote(resPatternB, lane, step)) resNotesB.push(lane);
      }
      for (const la of resNotesA) {
        for (const lb of resNotesB) {
          if (beats(la, lb)) {
            beatingPairs.push({ winnerPlayer: 'A', winLane: la, loseLane: lb });
          } else if (beats(lb, la)) {
            beatingPairs.push({ winnerPlayer: 'B', winLane: lb, loseLane: la });
          }
        }
      }
    }
    stepResNotesA.push(resNotesA);
    stepResNotesB.push(resNotesB);
    stepBeatingPairs.push(beatingPairs);

    columns.push({
      step,
      ...prov,
      netA: col?.netA ?? 0,
      netB: col?.netB ?? 0,
      uncontestedA: col?.uncontestedA ?? 0,
      uncontestedB: col?.uncontestedB ?? 0,
      synergyA: col?.synergyA ?? 0,
      synergyB: col?.synergyB ?? 0,
      ownSynergyValue: ownSyn,
      beatingPairs,
      readEvents: readEventsByStep[step],
      isTargetColumn: targetSet.has(step),
      threatSightlines,
    });
  }

  const cells = {};
  for (const lane of lanes) {
    cells[lane] = [];
    const addCost = EDIT_COSTS.add[lane];
    for (let step = 0; step < gridSteps; step += 1) {
      const hasYours = patternHasNote(effectivePattern, lane, step);
      const hasTheirs = patternHasNote(safeOpp, lane, step);
      const state =
        hasYours && hasTheirs
          ? 'both'
          : hasYours
            ? 'yours'
            : hasTheirs
              ? 'theirs'
              : 'empty';

      const originEntry = activeNorm.originMap.byLane?.[lane]?.[step] ?? null;
      const isDraftMuted = !hasYours && mutedLookup[lane].has(step);
      const origin = originEntry ? originEntry.kind : isDraftMuted ? 'muted' : null;
      const isDraftAdded = origin === 'added';
      const isDraftSlid = origin === 'slid';

      const slidFromStep =
        isDraftSlid && Number.isInteger(originEntry?.origStep) ? originEntry.origStep : null;
      const slidFromDir =
        slidFromStep !== null
          ? slidFromStep < step
            ? -1
            : slidFromStep > step
              ? 1
              : null
          : null;

      const slidToStep = !hasYours && slidAwayLookup[lane].has(step) ? slidAwayLookup[lane].get(step) : null;
      const slidAwayDir =
        slidToStep !== null
          ? slidToStep > step
            ? 1
            : slidToStep < step
              ? -1
              : null
          : null;

      const canAffordAdd =
        !hasYours && !isDraftMuted && remainingEnergy >= addCost && !atDensityCap;
      const isCounterHintTarget = stepCounterLaneSets[step].has(lane);

      let revealClashRole = null;
      let revealClashA = null;
      let revealClashB = null;
      if (hasResolution) {
        const resNotesA = stepResNotesA[step];
        const resNotesB = stepResNotesB[step];
        const hasResA = resNotesA.includes(lane);
        const hasResB = resNotesB.includes(lane);
        const aWins = hasResA && resNotesB.some((lb) => beats(lane, lb));
        const aLoses = hasResA && resNotesB.some((lb) => beats(lb, lane));
        const bWins = hasResB && resNotesA.some((la) => beats(lane, la));
        const bLoses = hasResB && resNotesA.some((la) => beats(la, lane));

        if (hasResA) {
          revealClashA = aWins && !aLoses ? 'win' : aLoses && !aWins ? 'loss' : null;
        }
        if (hasResB) {
          revealClashB = bWins && !bLoses ? 'win' : bLoses && !bWins ? 'loss' : null;
        }

        if (hasResA && !hasResB) {
          revealClashRole = revealClashA;
        } else if (hasResB && !hasResA) {
          revealClashRole = revealClashB;
        } else if (hasResA && hasResB) {
          if ((aWins || bWins) && !(aLoses || bLoses)) revealClashRole = 'win';
          else if ((aLoses || bLoses) && !(aWins || bWins)) revealClashRole = 'loss';
        }
      }

      cells[lane].push({
        lane,
        step,
        state,
        hasYours,
        hasTheirs,
        origin,
        isDraftAdded,
        isDraftMuted,
        isDraftSlid,
        origStep: originEntry?.origStep ?? (isDraftMuted ? step : null),
        slidFromDir,
        slidFromStep,
        slidAwayDir,
        slidToStep,
        draftCost: isDraftAdded ? addCost : isDraftMuted ? 0 : null,
        addCost,
        canAffordAdd,
        isCounterHintTarget,
        revealClashRole,
        revealClashA,
        revealClashB,
        isTargetColumn: targetSet.has(step),
      });
    }
  }

  const validCursor =
    cursor &&
    typeof cursor.lane === 'string' &&
    lanes.includes(cursor.lane) &&
    Number.isInteger(cursor.step) &&
    cursor.step >= 0 &&
    cursor.step < gridSteps
      ? { lane: cursor.lane, step: cursor.step }
      : null;

  return {
    gridSteps,
    lanes: lanes.slice(),
    ownPattern: safeOwn,
    oppPattern: safeOpp,
    effectivePattern,
    ownNoteCount,
    startNoteCount,
    maxNotesPerPlayer,
    atDensityCap,
    canAddNote: !atDensityCap,
    capFeedback: atDensityCap
      ? {
          code: 'density_cap_exceeded',
          count: ownNoteCount,
          max: maxNotesPerPlayer,
        }
      : null,
    draftCost: activeNorm.cost,
    remainingEnergy,
    normalizedEdits: activeNorm.normalizedEdits,
    draftValid: norm.ok,
    draftError: norm.ok ? null : norm.error,
    cells,
    columns,
    readBadges,
    cursor: validCursor,
    cursorThreatSightlines: validCursor
      ? columns[validCursor.step].threatSightlines
      : [],
  };
}

/**
 * Moves the keyboard cursor across the 3 x 16 grid, clamping at grid bounds.
 *
 * @param {{ lane: string, step: number } | null} cursor
 * @param {'up' | 'down' | 'left' | 'right'} direction
 * @param {{ lanes?: readonly string[], gridSteps?: number }} [options]
 */
export function moveGridCursor(
  cursor,
  direction,
  { lanes = SOUND_LANES, gridSteps = DEFAULT_GRID_STEPS } = {},
) {
  const currentLaneIdx =
    cursor && typeof cursor.lane === 'string' && lanes.includes(cursor.lane)
      ? lanes.indexOf(cursor.lane)
      : 0;
  const currentStep =
    cursor && Number.isInteger(cursor.step)
      ? Math.max(0, Math.min(gridSteps - 1, cursor.step))
      : 0;

  let nextLaneIdx = currentLaneIdx;
  let nextStep = currentStep;

  if (direction === 'up') nextLaneIdx = Math.max(0, currentLaneIdx - 1);
  else if (direction === 'down') nextLaneIdx = Math.min(lanes.length - 1, currentLaneIdx + 1);
  else if (direction === 'left') nextStep = Math.max(0, currentStep - 1);
  else if (direction === 'right') nextStep = Math.min(gridSteps - 1, currentStep + 1);

  return {
    lane: lanes[nextLaneIdx],
    step: nextStep,
  };
}

/**
 * Toggles a cell (`add` if empty in current working pattern; `mute`/cancel if occupied),
 * returning validated canonical edits via `normalizeEdits`.
 *
 * @param {{
 *   ownPattern: Record<string, readonly number[]>,
 *   draftEdits?: Array<object>,
 *   ownEnergy: number,
 *   lane: string,
 *   step: number,
 *   gridSteps?: number,
 *   lanes?: readonly string[],
 *   maxNotesPerPlayer?: number | null,
 * }} params
 */
export function toggleGridCell({
  ownPattern,
  draftEdits = [],
  ownEnergy,
  lane,
  step,
  gridSteps = DEFAULT_GRID_STEPS,
  lanes = SOUND_LANES,
  maxNotesPerPlayer = MAX_NOTES_PER_PLAYER,
}) {
  const baseNorm = normalizeEdits(ownPattern, draftEdits, ownEnergy, {
    gridSteps,
    lanes,
    maxNotesPerPlayer,
  });
  if (!baseNorm.ok) {
    return { ok: false, edits: draftEdits.slice(), normalized: null, error: baseNorm.error };
  }

  const isOccupied = patternHasNote(baseNorm.nextPattern, lane, step);
  const candidate = isOccupied
    ? { type: 'mute', lane, step }
    : { type: 'add', lane, step };

  const nextEdits = baseNorm.normalizedEdits.concat(candidate);
  const nextNorm = normalizeEdits(ownPattern, nextEdits, ownEnergy, {
    gridSteps,
    lanes,
    maxNotesPerPlayer,
  });

  if (!nextNorm.ok) {
    return {
      ok: false,
      edits: baseNorm.normalizedEdits,
      normalized: baseNorm,
      error: nextNorm.error,
    };
  }

  return {
    ok: true,
    edits: nextNorm.normalizedEdits,
    normalized: nextNorm,
    error: null,
  };
}

/**
 * Slides a note 1 step left/right (`direction: -1 | 1 | 'left' | 'right'`) or to an adjacent `toStep`,
 * returning validated canonical edits via `normalizeEdits`.
 *
 * @param {{
 *   ownPattern: Record<string, readonly number[]>,
 *   draftEdits?: Array<object>,
 *   ownEnergy: number,
 *   lane: string,
 *   fromStep: number,
 *   direction?: -1 | 1 | 'left' | 'right',
 *   toStep?: number,
 *   gridSteps?: number,
 *   lanes?: readonly string[],
 *   maxNotesPerPlayer?: number | null,
 * }} params
 */
export function slideGridNote({
  ownPattern,
  draftEdits = [],
  ownEnergy,
  lane,
  fromStep,
  direction,
  toStep,
  gridSteps = DEFAULT_GRID_STEPS,
  lanes = SOUND_LANES,
  maxNotesPerPlayer = MAX_NOTES_PER_PLAYER,
}) {
  const baseNorm = normalizeEdits(ownPattern, draftEdits, ownEnergy, {
    gridSteps,
    lanes,
    maxNotesPerPlayer,
  });
  if (!baseNorm.ok) {
    return { ok: false, edits: draftEdits.slice(), normalized: null, error: baseNorm.error };
  }

  const delta =
    direction === 'left' || direction === -1
      ? -1
      : direction === 'right' || direction === 1
        ? 1
        : 0;
  const resolvedToStep = Number.isInteger(toStep) ? toStep : fromStep + delta;

  const candidate = { type: 'slide', lane, fromStep, toStep: resolvedToStep };
  const nextEdits = baseNorm.normalizedEdits.concat(candidate);
  const nextNorm = normalizeEdits(ownPattern, nextEdits, ownEnergy, {
    gridSteps,
    lanes,
    maxNotesPerPlayer,
  });

  if (!nextNorm.ok) {
    return {
      ok: false,
      edits: baseNorm.normalizedEdits,
      normalized: baseNorm,
      error: nextNorm.error,
    };
  }

  return {
    ok: true,
    edits: nextNorm.normalizedEdits,
    normalized: nextNorm,
    error: null,
  };
}

export const nudgeGridNote = slideGridNote;
