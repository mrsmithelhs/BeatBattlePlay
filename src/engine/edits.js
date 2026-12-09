/**
 * Pure BeatBattle canonical pattern utilities and deterministic edit replay/normalization.
 *
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock reads, plain JSON only.
 */

import {
  DEFAULT_GRID_STEPS,
  EDIT_COSTS,
  MAX_EDITS_PER_TURN,
  MAX_NOTES_PER_PLAYER,
  SOUND_LANES,
  TOKEN_COSTS,
} from '../config.js';

/**
 * Returns true if `step` is an integer within `[0, gridSteps - 1]`.
 * @param {unknown} step
 * @param {number} gridSteps
 * @returns {boolean}
 */
export function isValidStep(step, gridSteps = DEFAULT_GRID_STEPS) {
  return Number.isInteger(step) && step >= 0 && step < gridSteps;
}

/**
 * Creates an empty canonical pattern with sorted-step arrays per lane.
 * @param {{ lanes?: readonly string[] }} [options]
 * @returns {Record<string, number[]>}
 */
export function createEmptyPattern({ lanes = SOUND_LANES } = {}) {
  const pattern = {};
  for (const lane of lanes) {
    pattern[lane] = [];
  }
  return pattern;
}

/**
 * Returns a deep plain-JSON clone of a canonical pattern.
 * @param {Record<string, readonly number[]>} pattern
 * @param {{ lanes?: readonly string[] }} [options]
 * @returns {Record<string, number[]>}
 */
export function clonePattern(pattern, { lanes = SOUND_LANES } = {}) {
  const out = {};
  for (const lane of lanes) {
    const steps = pattern && Array.isArray(pattern[lane]) ? pattern[lane] : [];
    out[lane] = steps.slice();
  }
  return out;
}

/**
 * Validates and normalizes a pattern into sorted unique integer steps per lane.
 *
 * @param {unknown} rawPattern
 * @param {{ gridSteps?: number, lanes?: readonly string[] }} [options]
 * @returns {{ ok: true, pattern: Record<string, number[]> } | { ok: false, error: { code: string, message: string } }}
 */
export function validatePattern(rawPattern, { gridSteps = DEFAULT_GRID_STEPS, lanes = SOUND_LANES } = {}) {
  if (!rawPattern || typeof rawPattern !== 'object' || Array.isArray(rawPattern)) {
    return {
      ok: false,
      error: { code: 'bad_pattern', message: 'Pattern must be a plain object keyed by lane' },
    };
  }

  for (const key of Object.keys(rawPattern)) {
    if (!lanes.includes(key)) {
      return {
        ok: false,
        error: { code: 'bad_lane', message: `Unknown lane "${key}" in pattern` },
      };
    }
  }

  const out = {};
  for (const lane of lanes) {
    const rawSteps = rawPattern[lane];
    if (rawSteps === undefined) {
      out[lane] = [];
      continue;
    }
    if (!Array.isArray(rawSteps)) {
      return {
        ok: false,
        error: { code: 'bad_pattern', message: `Pattern lane "${lane}" must be an array` },
      };
    }
    const seen = Object.create(null);
    const cleaned = [];
    for (const s of rawSteps) {
      if (!isValidStep(s, gridSteps)) {
        return {
          ok: false,
          error: { code: 'bad_step', message: `Invalid step ${String(s)} on lane "${lane}"` },
        };
      }
      if (!seen[s]) {
        seen[s] = true;
        cleaned.push(s);
      }
    }
    cleaned.sort((a, b) => a - b);
    out[lane] = cleaned;
  }

  return { ok: true, pattern: out };
}

/**
 * Normalizes a pattern, throwing on invalid input.
 *
 * @param {Record<string, readonly number[]>} rawPattern
 * @param {{ gridSteps?: number, lanes?: readonly string[] }} [options]
 * @returns {Record<string, number[]>}
 */
export function normalizePattern(rawPattern, options = {}) {
  const res = validatePattern(rawPattern, options);
  if (!res.ok) {
    throw new Error(`${res.error.code}: ${res.error.message}`);
  }
  return res.pattern;
}

/**
 * Returns true if `pattern` contains a note at `(lane, step)`.
 * @param {Record<string, readonly number[]>} pattern
 * @param {string} lane
 * @param {number} step
 * @returns {boolean}
 */
export function patternHasNote(pattern, lane, step) {
  const arr = pattern && pattern[lane];
  if (!Array.isArray(arr)) return false;
  return arr.includes(step);
}

/**
 * Returns total note count across all lanes of a pattern.
 * @param {Record<string, readonly number[]>} pattern
 * @param {readonly string[]} [lanes]
 * @returns {number}
 */
export function countPatternNotes(pattern, lanes = SOUND_LANES) {
  let total = 0;
  for (const lane of lanes) {
    if (pattern && Array.isArray(pattern[lane])) {
      total += pattern[lane].length;
    }
  }
  return total;
}

/**
 * Converts a canonical pattern into sorted `{ step, sound }` events.
 * @param {Record<string, readonly number[]>} pattern
 * @param {readonly string[]} [lanes]
 * @returns {Array<{ step: number, sound: string }>}
 */
export function patternToEvents(pattern, lanes = SOUND_LANES) {
  const events = [];
  for (let laneIdx = 0; laneIdx < lanes.length; laneIdx += 1) {
    const lane = lanes[laneIdx];
    const steps = pattern && Array.isArray(pattern[lane]) ? pattern[lane] : [];
    for (const step of steps) {
      events.push({ step, sound: lane, _laneIdx: laneIdx });
    }
  }
  events.sort((a, b) => (a.step !== b.step ? a.step - b.step : a._laneIdx - b._laneIdx));
  return events.map(({ step, sound }) => ({ step, sound }));
}

/**
 * Normalizes, prices, and replays a player's `edits[]` list against `startPattern`
 * using identity-tracking sequential replay.
 *
 * @param {Record<string, readonly number[]>} startPattern
 * @param {unknown} edits
 * @param {number} availableEnergy
 * @param {{
 *   gridSteps?: number,
 *   lanes?: readonly string[],
 *   maxEdits?: number,
 *   editCosts?: typeof EDIT_COSTS,
 *   tokenCosts?: typeof TOKEN_COSTS,
 *   tokensEnabled?: boolean,
 *   maxNotesPerPlayer?: number | null,
 *   getEditCost?: ((edit: object, baseCost: number) => number) | null,
 * }} [options]
 */
export function normalizeEdits(
  startPattern,
  edits,
  availableEnergy,
  {
    gridSteps = DEFAULT_GRID_STEPS,
    lanes = SOUND_LANES,
    maxEdits = MAX_EDITS_PER_TURN,
    editCosts = EDIT_COSTS,
    tokenCosts = TOKEN_COSTS,
    tokensEnabled = true,
    maxNotesPerPlayer = MAX_NOTES_PER_PLAYER,
    getEditCost = null,
  } = {},
) {
  if (!Array.isArray(edits)) {
    return {
      ok: false,
      error: {
        code: 'bad_type',
        index: null,
        message: 'edits must be an array',
      },
    };
  }

  if (edits.length > maxEdits) {
    return {
      ok: false,
      error: {
        code: 'too_many_edits',
        index: null,
        message: `Edit list length ${edits.length} exceeds limit of ${maxEdits}`,
      },
    };
  }

  if (
    typeof availableEnergy !== 'number' ||
    !Number.isFinite(availableEnergy) ||
    availableEnergy < 0
  ) {
    return {
      ok: false,
      error: {
        code: 'bad_energy',
        index: null,
        message: `availableEnergy must be a finite non-negative number; got ${String(availableEnergy)}`,
      },
    };
  }

  let basePattern;
  try {
    basePattern = normalizePattern(startPattern, { gridSteps, lanes });
  } catch (err) {
    return {
      ok: false,
      error: {
        code: 'bad_pattern',
        index: null,
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }

  if (
    !editCosts ||
    typeof editCosts.slide !== 'number' ||
    !Number.isFinite(editCosts.slide) ||
    editCosts.slide < 0 ||
    !editCosts.add ||
    typeof editCosts.add !== 'object'
  ) {
    return {
      ok: false,
      error: {
        code: 'bad_config',
        index: null,
        message: 'Invalid editCosts configuration',
      },
    };
  }
  for (const lane of lanes) {
    const laneCost = Object.hasOwn(editCosts.add, lane) ? editCosts.add[lane] : undefined;
    if (typeof laneCost !== 'number' || !Number.isFinite(laneCost) || laneCost < 0) {
      return {
        ok: false,
        error: {
          code: 'bad_lane',
          index: null,
          message: `Missing or invalid add cost for lane "${lane}"`,
        },
      };
    }
  }

  if (
    !tokenCosts ||
    typeof tokenCosts !== 'object' ||
    typeof tokenCosts.accent !== 'number' ||
    !Number.isFinite(tokenCosts.accent) ||
    tokenCosts.accent < 0 ||
    typeof tokenCosts.shield !== 'number' ||
    !Number.isFinite(tokenCosts.shield) ||
    tokenCosts.shield < 0
  ) {
    return {
      ok: false,
      error: {
        code: 'bad_config',
        index: null,
        message: 'Invalid tokenCosts configuration',
      },
    };
  }

  if (
    maxNotesPerPlayer !== null &&
    maxNotesPerPlayer !== Infinity &&
    (!Number.isInteger(maxNotesPerPlayer) || maxNotesPerPlayer <= 0)
  ) {
    return {
      ok: false,
      error: {
        code: 'bad_config',
        index: null,
        message: `maxNotesPerPlayer must be null, Infinity, or a positive integer; got ${String(maxNotesPerPlayer)}`,
      },
    };
  }

  // Initialize working grid: each occupied cell tracks either { kind: 'standing', origStep, wasMuted? } or { kind: 'draft' }.
  const grid = {};
  const mutedByLane = {};
  for (const lane of lanes) {
    grid[lane] = new Array(gridSteps).fill(null);
    mutedByLane[lane] = Object.create(null);
    for (const s of basePattern[lane]) {
      grid[lane][s] = { kind: 'standing', origStep: s, wasMuted: false };
    }
  }

  const resolveEditCost =
    typeof getEditCost === 'function'
      ? (editObj, baseCost) => {
          const adjusted = getEditCost(editObj, baseCost);
          return typeof adjusted === 'number' && Number.isFinite(adjusted) && adjusted >= 0
            ? adjusted
            : NaN;
        }
      : (_editObj, baseCost) => baseCost;

  // Sequential replay with zero mutation of startPattern.
  let activeToken = null;
  for (let i = 0; i < edits.length; i += 1) {
    const edit = edits[i];
    if (!edit || typeof edit !== 'object' || Array.isArray(edit)) {
      return {
        ok: false,
        error: { code: 'bad_type', index: i, message: 'Each edit must be an object' },
      };
    }

    const { type, lane } = edit;
    if (
      type !== 'add' &&
      type !== 'mute' &&
      type !== 'slide' &&
      type !== 'accent' &&
      type !== 'shield'
    ) {
      return {
        ok: false,
        error: { code: 'bad_type', index: i, message: `Unknown edit type "${String(type)}"` },
      };
    }

    if (typeof lane !== 'string' || !lanes.includes(lane)) {
      return {
        ok: false,
        error: { code: 'bad_lane', index: i, message: `Invalid lane "${String(lane)}"` },
      };
    }

    if (type === 'accent' || type === 'shield') {
      if (!tokensEnabled) {
        return {
          ok: false,
          error: {
            code: 'tokens_disabled',
            index: i,
            message: 'Tactical tokens are disabled for this match',
          },
        };
      }
      const { step } = edit;
      if (!isValidStep(step, gridSteps)) {
        return {
          ok: false,
          error: { code: 'bad_step', index: i, message: `Invalid step ${String(step)}` },
        };
      }
      if (grid[lane][step] === null) {
        return {
          ok: false,
          error: {
            code: 'bad_token_target',
            index: i,
            message: `Cannot place ${type} token on empty cell (${lane}, ${step})`,
          },
        };
      }
      activeToken = { type, lane, step };
      continue;
    }

    if (type === 'add') {
      const { step } = edit;
      if (!isValidStep(step, gridSteps)) {
        return {
          ok: false,
          error: { code: 'bad_step', index: i, message: `Invalid step ${String(step)}` },
        };
      }
      if (grid[lane][step] !== null) {
        return {
          ok: false,
          error: {
            code: 'cell_occupied',
            index: i,
            message: `Cannot add at occupied cell (${lane}, ${step})`,
          },
        };
      }
      if (mutedByLane[lane][step] === true) {
        delete mutedByLane[lane][step];
        grid[lane][step] = { kind: 'standing', origStep: step, wasMuted: true };
      } else {
        grid[lane][step] = { kind: 'draft' };
      }
    } else if (type === 'mute') {
      const { step } = edit;
      if (!isValidStep(step, gridSteps)) {
        return {
          ok: false,
          error: { code: 'bad_step', index: i, message: `Invalid step ${String(step)}` },
        };
      }
      const token = grid[lane][step];
      if (token === null) {
        return {
          ok: false,
          error: {
            code: 'cell_empty',
            index: i,
            message: `Cannot mute empty cell (${lane}, ${step})`,
          },
        };
      }
      grid[lane][step] = null;
      if (activeToken && activeToken.lane === lane && activeToken.step === step) {
        activeToken = null;
      }
      if (token.kind === 'standing') {
        mutedByLane[lane][token.origStep] = true;
      }
    } else {
      // type === 'slide'
      const { fromStep, toStep } = edit;
      if (!isValidStep(fromStep, gridSteps) || !isValidStep(toStep, gridSteps)) {
        return {
          ok: false,
          error: {
            code: 'bad_step',
            index: i,
            message: `Invalid slide step (${String(fromStep)} -> ${String(toStep)})`,
          },
        };
      }
      if (Math.abs(toStep - fromStep) !== 1) {
        return {
          ok: false,
          error: {
            code: 'non_adjacent_slide',
            index: i,
            message: `Slide must move exactly 1 step (${fromStep} -> ${toStep})`,
          },
        };
      }
      const token = grid[lane][fromStep];
      if (token === null) {
        return {
          ok: false,
          error: {
            code: 'cell_empty',
            index: i,
            message: `Cannot slide from empty cell (${lane}, ${fromStep})`,
          },
        };
      }
      if (grid[lane][toStep] !== null) {
        return {
          ok: false,
          error: {
            code: 'cell_occupied',
            index: i,
            message: `Cannot slide into occupied cell (${lane}, ${toStep})`,
          },
        };
      }
      grid[lane][toStep] = token;
      grid[lane][fromStep] = null;
      if (activeToken && activeToken.lane === lane && activeToken.step === fromStep) {
        activeToken = null;
      }
    }
  }

  // Post-replay canonical normalization, originMap construction, and pricing.
  const normalizedEdits = [];
  const nextPattern = createEmptyPattern({ lanes });
  const originMap = {
    byLane: {},
    muted: [],
  };

  let cost = 0;
  let keptCount = 0;

  for (const lane of lanes) {
    originMap.byLane[lane] = {};

    // Step A: Demote order-inverted restored standing notes (origA < origB && finalA >= finalB)
    // to draft + muted so canonical slide emission preserves monotone order and exact replay idempotence.
    let hasInversion = true;
    while (hasInversion) {
      hasInversion = false;
      const standing = [];
      for (let s = 0; s < gridSteps; s += 1) {
        const t = grid[lane][s];
        if (t && t.kind === 'standing') {
          standing.push({ origStep: t.origStep, finalStep: s, wasMuted: Boolean(t.wasMuted) });
        }
      }
      for (let i = 0; i < standing.length && !hasInversion; i += 1) {
        for (let j = i + 1; j < standing.length; j += 1) {
          if (standing[i].origStep > standing[j].origStep) {
            const a = standing[i];
            const b = standing[j];
            const victim =
              a.wasMuted && b.wasMuted
                ? a.origStep > b.origStep
                  ? a
                  : b
                : a.wasMuted
                  ? a
                  : b;
            grid[lane][victim.finalStep] = { kind: 'draft' };
            mutedByLane[lane][victim.origStep] = true;
            hasInversion = true;
            break;
          }
        }
      }
    }

    // Step B: Reconcile any uncrossed draft@s + muted@s into standing(kept) for permutation invariance.
    const slideIntervals = [];
    for (let s = 0; s < gridSteps; s += 1) {
      const token = grid[lane][s];
      if (token && token.kind === 'standing' && s !== token.origStep) {
        slideIntervals.push([Math.min(token.origStep, s), Math.max(token.origStep, s)]);
      }
    }
    const isStepCrossedByFinalSlide = (step) =>
      slideIntervals.some(([lo, hi]) => step >= lo && step <= hi);

    for (let s = 0; s < gridSteps; s += 1) {
      const token = grid[lane][s];
      if (token && token.kind === 'draft' && mutedByLane[lane][s] === true && !isStepCrossedByFinalSlide(s)) {
        delete mutedByLane[lane][s];
        grid[lane][s] = { kind: 'standing', origStep: s, wasMuted: true };
      }
    }

    const mutedSteps = Object.keys(mutedByLane[lane])
      .map((k) => Number(k))
      .sort((a, b) => a - b);

    const rightSlides = [];
    const leftSlides = [];
    const adds = [];

    for (let s = 0; s < gridSteps; s += 1) {
      const token = grid[lane][s];
      if (!token) continue;
      nextPattern[lane].push(s);

      if (token.kind === 'standing') {
        if (s === token.origStep) {
          keptCount += 1;
          originMap.byLane[lane][s] = { kind: 'kept', origStep: s };
        } else {
          originMap.byLane[lane][s] = { kind: 'slid', origStep: token.origStep };
          if (s > token.origStep) {
            rightSlides.push({ origStep: token.origStep, finalStep: s });
          } else {
            leftSlides.push({ origStep: token.origStep, finalStep: s });
          }
        }
      } else {
        originMap.byLane[lane][s] = { kind: 'added' };
        adds.push(s);
      }
    }

    // Emit in canonical replay-safe order per lane:
    // 1. Mutes (origStep asc) -> frees muted cells
    for (const origStep of mutedSteps) {
      const muteEdit = { type: 'mute', lane, step: origStep };
      normalizedEdits.push(muteEdit);
      originMap.muted.push({ lane, origStep });
      cost += resolveEditCost(muteEdit, editCosts.mute ?? 0);
    }

    const hasCostHook = typeof getEditCost === 'function';

    // 2. Right slides (origStep desc) -> rightmost vacates first
    rightSlides.sort((a, b) => b.origStep - a.origStep);
    for (const sl of rightSlides) {
      const dist = sl.finalStep - sl.origStep;
      for (let k = 0; k < dist; k += 1) {
        const hopEdit = {
          type: 'slide',
          lane,
          fromStep: sl.origStep + k,
          toStep: sl.origStep + k + 1,
        };
        normalizedEdits.push(hopEdit);
        if (hasCostHook) {
          cost += resolveEditCost(hopEdit, editCosts.slide);
        }
      }
      if (!hasCostHook) {
        cost += dist * editCosts.slide;
      }
    }

    // 3. Left slides (origStep asc) -> leftmost vacates first
    leftSlides.sort((a, b) => a.origStep - b.origStep);
    for (const sl of leftSlides) {
      const dist = sl.origStep - sl.finalStep;
      for (let k = 0; k < dist; k += 1) {
        const hopEdit = {
          type: 'slide',
          lane,
          fromStep: sl.origStep - k,
          toStep: sl.origStep - k - 1,
        };
        normalizedEdits.push(hopEdit);
        if (hasCostHook) {
          cost += resolveEditCost(hopEdit, editCosts.slide);
        }
      }
      if (!hasCostHook) {
        cost += dist * editCosts.slide;
      }
    }

    // 4. Draft adds (step asc)
    const addCost = editCosts.add[lane];
    for (const step of adds) {
      const addEdit = { type: 'add', lane, step };
      normalizedEdits.push(addEdit);
      cost += resolveEditCost(addEdit, addCost);
    }
  }

  // 5. At most 1 active tactical token (applied after note edits for idempotent replay)
  if (activeToken !== null) {
    normalizedEdits.push({
      type: activeToken.type,
      lane: activeToken.lane,
      step: activeToken.step,
    });
    cost += tokenCosts[activeToken.type];
  }

  // Budget check runs strictly after normalization/cancellations.
  if (!Number.isFinite(cost) || cost > availableEnergy) {
    return {
      ok: false,
      error: {
        code: !Number.isFinite(cost) ? 'bad_config' : 'over_budget',
        index: null,
        message: !Number.isFinite(cost)
          ? 'Normalized edit cost must be finite'
          : `Normalized edit cost ${cost} exceeds available energy ${availableEnergy}`,
        cost,
        availableEnergy,
      },
    };
  }

  // Density cap check runs strictly after normalization/cancellations and over_budget.
  const startTotalNotes = countPatternNotes(basePattern, lanes);
  const nextTotalNotes = countPatternNotes(nextPattern, lanes);
  if (
    maxNotesPerPlayer !== null &&
    Number.isFinite(maxNotesPerPlayer) &&
    nextTotalNotes > maxNotesPerPlayer &&
    nextTotalNotes > startTotalNotes
  ) {
    return {
      ok: false,
      error: {
        code: 'density_cap_exceeded',
        index: null,
        message: `Normalized pattern has ${nextTotalNotes} notes, exceeding cap of ${maxNotesPerPlayer}`,
        noteCount: nextTotalNotes,
        maxNotesPerPlayer,
      },
    };
  }

  return {
    ok: true,
    normalizedEdits,
    cost,
    m: normalizedEdits.length,
    keptCount,
    nextPattern,
    originMap,
    activeToken: activeToken ? { ...activeToken } : null,
  };
}
