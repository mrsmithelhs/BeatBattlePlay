/**
 * Deterministic BeatBattle CPU personas and blind-view decision engine.
 *
 * Pure ES module: zero DOM, zero Web Audio, zero Math.random(), zero wall-clock reads.
 * Structural seed invariance:
 * - `chooseOpening(personaId, seed)` selects opening only (no-op fixed groove for Metronome).
 * - `lockDelaySteps(personaId, seed, turn, speedId)` selects lock delay only (3-6s window).
 * - `computeCpuEdits(view, personaId)` takes NO `seed` parameter and reads only `viewFor()` fields.
 */

import {
  DEFAULT_GRID_STEPS,
  DEFAULT_SPEED_ID,
  EDIT_COSTS,
  ENERGY_SCHEDULE,
  MAX_EDITS_PER_TURN,
  MAX_NOTES_PER_PLAYER,
  MAX_UNCONTESTED_COLUMNS,
  SOUND_LANES,
  STARTER_GROOVE_ORDER,
  STEPS_PER_BEAT,
  SYNERGY_VALUES,
  getSpeedPreset,
} from '../config.js';
import {
  clonePattern,
  normalizeEdits,
  normalizePattern,
  patternHasNote,
} from '../engine/edits.js';
import { createRng } from '../engine/rng.js';
import {
  beats,
  computeConsistency,
  scoreColumns,
  synergyValue,
} from '../engine/scoring.js';

export const METRONOME_SIGNATURE_GROOVE = Object.freeze({
  kick: Object.freeze([0, 8]),
  snare: Object.freeze([4, 12]),
  hat: Object.freeze([2, 6, 10]),
});

export const CPU_PERSONAS = Object.freeze({
  metronome: Object.freeze({
    id: 'metronome',
    name: 'The Metronome',
    styleLabel: 'Repeater',
    oneLineTell: 'Plays the same groove every round',
    countersPerRound: 0,
    weights: Object.freeze({
      wClash: 0,
      wSynergy: 0,
      wSyncopation: 0,
      wConsistency: 0,
      wCarry: 0,
    }),
  }),
  hunter_warmup: Object.freeze({
    id: 'hunter_warmup',
    name: 'The Hunter (warm-up)',
    styleLabel: 'Counter-Hunter',
    oneLineTell: 'Announces one target column before aiming a counter there',
    countersPerRound: 1,
    maxEdits: 1,
    allowUncontested: false,
    weights: Object.freeze({
      wClash: 2,
      wSynergy: 0,
      wSyncopation: 0,
      wConsistency: 1,
      wCarry: 0,
    }),
  }),
  architect: Object.freeze({
    id: 'architect',
    name: 'The Architect',
    styleLabel: 'Groove-Builder',
    oneLineTell: 'Builds balanced 3-lane grooves and banks carryover energy',
    countersPerRound: 2,
    weights: Object.freeze({
      wClash: 1,
      wSynergy: 3,
      wSyncopation: 3,
      wConsistency: 3,
      wCarry: 2,
    }),
  }),
  hunter: Object.freeze({
    id: 'hunter',
    name: 'The Hunter',
    styleLabel: 'Counter-Hunter',
    oneLineTell: 'Reads your last pattern and spends energy on direct counters',
    countersPerRound: null,
    weights: Object.freeze({
      wClash: 2,
      wSynergy: 1,
      wSyncopation: 1,
      wConsistency: 2,
      wCarry: 1,
    }),
  }),
});

export const CPU_PERSONA_ORDER = Object.freeze([
  'metronome',
  'hunter_warmup',
  'architect',
  'hunter',
]);

const EDIT_TYPE_ORDER = Object.freeze({
  add: 0,
  slide: 1,
  mute: 2,
});

const LANE_TIE_ORDER = Object.freeze({
  kick: 0,
  snare: 1,
  hat: 2,
});

// Fixed deterministic non-countering (turn, ownPattern) ordered primary + fallback edit lists for The Metronome
// (apply the first valid edit each round, maintaining predictable m = 1 behavior).
const METRONOME_TURN_SCRIPT = Object.freeze({
  1: Object.freeze([{ type: 'add', lane: 'hat', step: 14 }]),
  2: Object.freeze([
    { type: 'slide', lane: 'hat', fromStep: 10, toStep: 11 },
    { type: 'add', lane: 'hat', step: 11 },
  ]),
  3: Object.freeze([
    { type: 'slide', lane: 'hat', fromStep: 11, toStep: 10 },
    { type: 'add', lane: 'hat', step: 15 },
  ]),
  4: Object.freeze([{ type: 'add', lane: 'hat', step: 15 }]),
  5: Object.freeze([
    { type: 'slide', lane: 'hat', fromStep: 6, toStep: 7 },
    { type: 'add', lane: 'hat', step: 7 },
  ]),
  6: Object.freeze([
    { type: 'slide', lane: 'hat', fromStep: 7, toStep: 6 },
    { type: 'add', lane: 'hat', step: 3 },
  ]),
  7: Object.freeze([
    { type: 'slide', lane: 'hat', fromStep: 14, toStep: 13 },
    { type: 'add', lane: 'hat', step: 13 },
  ]),
  8: Object.freeze([
    { type: 'slide', lane: 'hat', fromStep: 13, toStep: 14 },
    { type: 'add', lane: 'hat', step: 1 },
  ]),
  9: Object.freeze([
    { type: 'slide', lane: 'hat', fromStep: 2, toStep: 3 },
    { type: 'add', lane: 'hat', step: 5 },
  ]),
});

const METRONOME_FALLBACK_OFFBEATS = Object.freeze([14, 15, 3, 7, 11, 13, 1, 5, 9]);

function assertPersona(personaId) {
  if (typeof personaId !== 'string' || !Object.hasOwn(CPU_PERSONAS, personaId)) {
    throw new RangeError(`Unknown CPU persona "${String(personaId)}"`);
  }
  return CPU_PERSONAS[personaId];
}

function hashPersonaId(personaId) {
  let h = 2166136261;
  for (let i = 0; i < personaId.length; i += 1) {
    h ^= personaId.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Returns CPU persona metadata by id.
 * @param {string} personaId
 */
export function getCpuPersona(personaId) {
  return assertPersona(personaId);
}

/**
 * Chooses the CPU's Round 1 opening pattern/starter.
 * For `metronome`, `seed` is an explicit no-op and always returns the 7-note signature groove.
 *
 * @param {string} personaId
 * @param {number} [seed=1]
 * @returns {{ opening: object }}
 */
export function chooseOpening(personaId, seed = 1) {
  assertPersona(personaId);
  if (personaId === 'metronome') {
    return {
      opening: {
        pattern: clonePattern(METRONOME_SIGNATURE_GROOVE),
      },
    };
  }
  const rng = createRng((seed ^ hashPersonaId(personaId)) | 0);
  const starterId = rng.pick(STARTER_GROOVE_ORDER);
  return {
    opening: {
      starter: starterId,
    },
  };
}

/**
 * Computes deterministic lock-in delay in steps within the provisional 3-6s window
 * converted via `SPEED_PRESETS[speedId].bpm` at `STEPS_PER_BEAT` (4 steps/beat).
 *
 * @param {string} personaId
 * @param {number} [seed=1]
 * @param {number} [turn=1]
 * @param {string} [speedId=DEFAULT_SPEED_ID]
 * @returns {number}
 */
export function lockDelaySteps(personaId, seed = 1, turn = 1, speedId = DEFAULT_SPEED_ID) {
  assertPersona(personaId);
  const preset = getSpeedPreset(speedId);
  const stepsPerSecond = (preset.bpm * STEPS_PER_BEAT) / 60;
  const minSteps = Math.max(1, Math.round(3 * stepsPerSecond));
  const maxSteps = Math.max(minSteps, Math.round(6 * stepsPerSecond));
  const mixedSeed = (seed ^ Math.imul(turn | 0, 0x9e3779b1) ^ hashPersonaId(personaId)) | 0;
  const rng = createRng(mixedSeed);
  return rng.nextInt(minSteps, maxSteps);
}

function columnNetClashB(oppPattern, cpuPattern, step, lanes) {
  let clashOpp = 0;
  let clashCpu = 0;
  for (const laneOpp of lanes) {
    if (!patternHasNote(oppPattern, laneOpp, step)) continue;
    for (const laneCpu of lanes) {
      if (!patternHasNote(cpuPattern, laneCpu, step)) continue;
      if (beats(laneOpp, laneCpu)) clashOpp += 2;
      else if (beats(laneCpu, laneOpp)) clashCpu += 2;
    }
  }
  return Math.max(0, clashCpu - clashOpp);
}

function getCounterColumns(basePattern, candPattern, oppPattern, gridSteps, lanes) {
  const cols = [];
  for (let step = 0; step < gridSteps; step += 1) {
    let oppHasNote = false;
    for (const lane of lanes) {
      if (patternHasNote(oppPattern, lane, step)) {
        oppHasNote = true;
        break;
      }
    }
    if (!oppHasNote) continue;
    const baseNetB = columnNetClashB(oppPattern, basePattern, step, lanes);
    const candNetB = columnNetClashB(oppPattern, candPattern, step, lanes);
    if (candNetB > baseNetB) {
      cols.push(step);
    }
  }
  return cols;
}

function computeMetronomeEdits(view, options = {}) {
  // Strictly ignore opponent pattern/history; read only own planning fields.
  const turn = view.turn;
  const gridSteps = view.gridSteps ?? DEFAULT_GRID_STEPS;
  const lanes = Array.isArray(view.lanes) ? view.lanes : SOUND_LANES;
  const ownPattern = normalizePattern(view.ownPattern, { gridSteps, lanes });
  const ownEnergy = view.ownEnergy;
  const maxNotesPerPlayer =
    options.maxNotesPerPlayer !== undefined ? options.maxNotesPerPlayer : MAX_NOTES_PER_PLAYER;

  const candidates = METRONOME_TURN_SCRIPT[turn] ?? METRONOME_TURN_SCRIPT[9];
  for (const candidate of candidates) {
    if (
      (candidate.type === 'add' && candidate.step >= gridSteps) ||
      (candidate.type === 'slide' &&
        (candidate.fromStep >= gridSteps || candidate.toStep >= gridSteps))
    ) {
      continue;
    }
    const res = normalizeEdits(ownPattern, [candidate], ownEnergy, {
      gridSteps,
      lanes,
      maxNotesPerPlayer,
    });
    if (res.ok && res.normalizedEdits.length > 0) {
      return {
        edits: res.normalizedEdits,
        announcedTargetColumns: [],
      };
    }
  }

  if (lanes.includes('hat')) {
    for (const step of METRONOME_FALLBACK_OFFBEATS) {
      if (step >= gridSteps) continue;
      const candidate = { type: 'add', lane: 'hat', step };
      const res = normalizeEdits(ownPattern, [candidate], ownEnergy, {
        gridSteps,
        lanes,
        maxNotesPerPlayer,
      });
      if (res.ok && res.normalizedEdits.length > 0) {
        return {
          edits: res.normalizedEdits,
          announcedTargetColumns: [],
        };
      }
    }
  }

  return {
    edits: [],
    announcedTargetColumns: [],
  };
}

function compareEditTieBreak(a, b) {
  const typeDiff = EDIT_TYPE_ORDER[a.type] - EDIT_TYPE_ORDER[b.type];
  if (typeDiff !== 0) return typeDiff;

  const laneDiff = (LANE_TIE_ORDER[a.lane] ?? 99) - (LANE_TIE_ORDER[b.lane] ?? 99);
  if (laneDiff !== 0) return laneDiff;

  const stepA = a.type === 'slide' ? a.toStep : a.step;
  const stepB = b.type === 'slide' ? b.toStep : b.step;
  if (stepA !== stepB) return stepA - stepB;

  const fromA = a.type === 'slide' ? a.fromStep : -1;
  const fromB = b.type === 'slide' ? b.fromStep : -1;
  return fromA - fromB;
}

function computeTopSynergySum(rawSynArr, maxCols = SYNERGY_VALUES.maxColumns) {
  const nonzero = [];
  for (let i = 0; i < rawSynArr.length; i += 1) {
    const v = rawSynArr[i];
    if (v > 0) nonzero.push(v);
  }
  if (nonzero.length <= maxCols) {
    let sum = 0;
    for (let i = 0; i < nonzero.length; i += 1) sum += nonzero[i];
    return sum;
  }
  nonzero.sort((a, b) => b - a);
  let sum = 0;
  for (let i = 0; i < maxCols; i += 1) sum += nonzero[i];
  return sum;
}

function computeColumnStats(oppNotesAtStep, cpuGrid, lanes, step) {
  const oppNotes = oppNotesAtStep[step];
  const cpuNotes = [];
  for (let li = 0; li < lanes.length; li += 1) {
    if (cpuGrid[li][step]) cpuNotes.push(lanes[li]);
  }
  let clashOpp = 0;
  let clashCpu = 0;
  for (let i = 0; i < oppNotes.length; i += 1) {
    const lo = oppNotes[i];
    for (let j = 0; j < cpuNotes.length; j += 1) {
      const lc = cpuNotes[j];
      if (beats(lo, lc)) clashOpp += 2;
      else if (beats(lc, lo)) clashCpu += 2;
    }
  }
  const netA = Math.max(0, clashOpp - clashCpu);
  const netB = Math.max(0, clashCpu - clashOpp);
  const unconA = oppNotes.length > 0 && cpuNotes.length === 0 ? 1 : 0;
  const unconB = cpuNotes.length > 0 && oppNotes.length === 0 ? 1 : 0;
  const rawSynA = netB === 0 ? synergyValue(oppNotes) : 0;
  const rawSynB = netA === 0 ? synergyValue(cpuNotes) : 0;
  return {
    netA,
    netB,
    clashMargin: netB - netA,
    unconA,
    unconB,
    rawSynA,
    rawSynB,
  };
}

function computeVarietyFromCounts(laneCounts) {
  let usedLanes = 0;
  let totalNotes = 0;
  let maxLane = 0;
  for (let i = 0; i < laneCounts.length; i += 1) {
    const c = laneCounts[i];
    if (c > 0) {
      usedLanes += 1;
      totalNotes += c;
      if (c > maxLane) maxLane = c;
    }
  }
  if (totalNotes === 0 || usedLanes < 2) return 0;
  if (usedLanes === 2) return 1;
  return maxLane * 5 <= totalNotes * 3 ? 3 : 2;
}

function computeSyncopationFromGrid(cpuGrid, laneCount, gridSteps) {
  let strongCount = 0;
  let nonStrongCount = 0;
  let oddCount = 0;
  let nonStrongLanes = 0;
  for (let li = 0; li < laneCount; li += 1) {
    const row = cpuGrid[li];
    let laneNonStrong = false;
    for (let s = 0; s < gridSteps; s += 1) {
      if (!row[s]) continue;
      if (s % 4 === 0) {
        strongCount += 1;
      } else {
        nonStrongCount += 1;
        laneNonStrong = true;
        if (s % 2 === 1) oddCount += 1;
      }
    }
    if (laneNonStrong) nonStrongLanes += 1;
  }
  if (strongCount < 2 || strongCount * 3 < nonStrongCount) return 0;
  if (nonStrongCount >= 4 && nonStrongLanes >= 2) return 3;
  if (nonStrongCount >= 3 && oddCount >= 1) return 2;
  if (nonStrongCount >= 2) return 1;
  return 0;
}

function computeHunterEdits(view, persona, options = {}) {
  const turn = view.turn;
  const gridSteps = view.gridSteps ?? DEFAULT_GRID_STEPS;
  const lanes = Array.isArray(view.lanes) ? view.lanes : SOUND_LANES;
  const startPattern = normalizePattern(view.ownPattern, { gridSteps, lanes });
  const oppPattern = normalizePattern(view.oppRevealedPattern, { gridSteps, lanes });
  const ownEnergy = view.ownEnergy;
  const weights = options.weights ?? persona.weights;
  const rawMaxCounters =
    options.countersPerRound !== undefined ? options.countersPerRound : persona.countersPerRound;
  const maxCounterCols =
    rawMaxCounters === null || rawMaxCounters === undefined ? Infinity : rawMaxCounters;
  const maxEdits = options.maxEdits ?? persona.maxEdits ?? Infinity;
  const allowUncontested =
    options.allowUncontested !== undefined
      ? options.allowUncontested
      : (persona.allowUncontested ?? true);
  const unconWeight = allowUncontested === false ? 0 : 1;
  const maxNotesPerPlayer =
    options.maxNotesPerPlayer !== undefined ? options.maxNotesPerPlayer : MAX_NOTES_PER_PLAYER;
  const hasDensityCap = maxNotesPerPlayer !== null && Number.isFinite(maxNotesPerPlayer);
  const rawMaxUncon =
    options.maxUncontestedColumns !== undefined
      ? options.maxUncontestedColumns
      : MAX_UNCONTESTED_COLUMNS;
  const unconCap = rawMaxUncon === null || rawMaxUncon === undefined ? Infinity : rawMaxUncon;
  const muteRefund = ENERGY_SCHEDULE.muteCarryoverRefund ?? 0;

  const oppNotesAtStep = Array.from({ length: gridSteps }, (_, step) =>
    lanes.filter((l) => patternHasNote(oppPattern, l, step)),
  );
  const oppHasNoteAtStep = oppNotesAtStep.map((arr) => arr.length > 0);
  const startNetBAtStep = scoreColumns(oppPattern, startPattern, {
    gridSteps,
    lanes,
    maxUncontestedColumns: unconCap,
  }).map((c) => c.netB);

  let currentEdits = [];
  let currentNorm = normalizeEdits(startPattern, [], ownEnergy, {
    gridSteps,
    lanes,
    maxNotesPerPlayer,
  });
  let currentPattern = currentNorm.nextPattern;

  const cpuGrid = lanes.map((l) => {
    const row = new Uint8Array(gridSteps);
    for (const s of currentPattern[l]) row[s] = 1;
    return row;
  });

  const startTotalNotes = lanes.reduce((sum, l) => sum + startPattern[l].length, 0);

  function evaluateCurrentBaseline() {
    const colStats = new Array(gridSteps);
    const rawSynA = new Int32Array(gridSteps);
    const rawSynB = new Int32Array(gridSteps);
    let clashSum = 0;
    let rawUnconCountA = 0;
    let rawUnconCountB = 0;
    let counterColCount = 0;
    const isCounterCol = new Uint8Array(gridSteps);

    for (let s = 0; s < gridSteps; s += 1) {
      const st = computeColumnStats(oppNotesAtStep, cpuGrid, lanes, s);
      colStats[s] = st;
      rawSynA[s] = st.rawSynA;
      rawSynB[s] = st.rawSynB;
      clashSum += st.clashMargin;
      rawUnconCountA += st.unconA;
      rawUnconCountB += st.unconB;
      if (oppHasNoteAtStep[s] && st.netB > startNetBAtStep[s]) {
        isCounterCol[s] = 1;
        counterColCount += 1;
      }
    }
    const unconSum = Math.min(unconCap, rawUnconCountB) - Math.min(unconCap, rawUnconCountA);

    const laneCounts = lanes.map((l) => currentPattern[l].length);
    const totalNotes = laneCounts.reduce((a, b) => a + b, 0);
    const variety = computeVarietyFromCounts(laneCounts);
    const syncopation = computeSyncopationFromGrid(cpuGrid, lanes.length, gridSteps);
    const consistency = computeConsistency({
      turn,
      totalNotes,
      prevTotalNotes: startTotalNotes,
      keptCount: currentNorm.keptCount,
      m: currentNorm.m,
    });
    const mutedStandingCount = currentNorm.originMap.muted.length;
    const netMutedCount = Math.min(mutedStandingCount, Math.max(0, startTotalNotes - totalNotes));
    const carry = Math.min(
      ENERGY_SCHEDULE.maxCarryover,
      Math.max(0, ownEnergy - currentNorm.cost) + netMutedCount * muteRefund,
    );
    const synDiff =
      computeTopSynergySum(rawSynB, SYNERGY_VALUES.maxColumns) -
      computeTopSynergySum(rawSynA, SYNERGY_VALUES.maxColumns);

    const score =
      weights.wClash * clashSum +
      unconWeight * unconSum +
      weights.wSynergy * synDiff +
      weights.wSyncopation * (syncopation + variety) +
      weights.wConsistency * consistency +
      weights.wCarry * carry;

    return {
      colStats,
      rawSynA,
      rawSynB,
      clashSum,
      rawUnconCountA,
      rawUnconCountB,
      isCounterCol,
      counterColCount,
      laneCounts,
      totalNotes,
      score,
    };
  }

  // Track which cells were modified in currentEdits so pure non-overlapping edits skip repeated normalizeEdits.
  const touchedCells = lanes.map(() => new Uint8Array(gridSteps));

  while (currentEdits.length < maxEdits && currentEdits.length < MAX_EDITS_PER_TURN) {
    const base = evaluateCurrentBaseline();
    let bestCandidate = null;
    let bestNorm = null;
    let bestDelta = 0;

    for (let li = 0; li < lanes.length; li += 1) {
      const lane = lanes[li];
      const row = cpuGrid[li];
      const addCost = EDIT_COSTS.add[lane];

      for (let step = 0; step < gridSteps; step += 1) {
        const occupied = row[step] === 1;
        const stepCandidates = [];
        if (!occupied) {
          stepCandidates.push({ type: 'add', lane, step, li, minNewCost: addCost });
        } else {
          if (step - 1 >= 0 && row[step - 1] === 0) {
            stepCandidates.push({
              type: 'slide',
              lane,
              fromStep: step,
              toStep: step - 1,
              li,
              minNewCost: EDIT_COSTS.slide,
            });
          }
          if (step + 1 < gridSteps && row[step + 1] === 0) {
            stepCandidates.push({
              type: 'slide',
              lane,
              fromStep: step,
              toStep: step + 1,
              li,
              minNewCost: EDIT_COSTS.slide,
            });
          }
          stepCandidates.push({ type: 'mute', lane, step, li, minNewCost: EDIT_COSTS.mute ?? 0 });
        }

        for (const cand of stepCandidates) {
          // Fast exact cost/m/keptCount/mutedCount when candidate cells were not previously touched this round.
          let candCost;
          let candM;
          let candKeptCount;
          let candMutedCount;
          let norm = null;
          const touchesPrevCell =
            cand.type === 'slide'
              ? touchedCells[li][cand.fromStep] === 1 || touchedCells[li][cand.toStep] === 1
              : touchedCells[li][cand.step] === 1;

          if (!touchesPrevCell) {
            candCost = currentNorm.cost + cand.minNewCost;
            if (candCost > ownEnergy) continue;
            const nextTotalNotes =
              base.totalNotes + (cand.type === 'add' ? 1 : cand.type === 'mute' ? -1 : 0);
            if (hasDensityCap && nextTotalNotes > maxNotesPerPlayer && nextTotalNotes > startTotalNotes) {
              continue;
            }
            candM = currentNorm.m + 1;
            candKeptCount =
              cand.type === 'add' ? currentNorm.keptCount : currentNorm.keptCount - 1;
            candMutedCount =
              currentNorm.originMap.muted.length + (cand.type === 'mute' ? 1 : 0);
          } else {
            // Fall back to exact normalizeEdits when lane already has edits in this round (handles cancellations/chains).
            const rawCand =
              cand.type === 'slide'
                ? { type: 'slide', lane: cand.lane, fromStep: cand.fromStep, toStep: cand.toStep }
                : { type: cand.type, lane: cand.lane, step: cand.step };
            norm = normalizeEdits(startPattern, currentEdits.concat(rawCand), ownEnergy, {
              gridSteps,
              lanes,
              maxNotesPerPlayer,
            });
            if (!norm.ok) continue;
            candCost = norm.cost;
            candM = norm.m;
            candKeptCount = norm.keptCount;
            candMutedCount = norm.originMap.muted.length;
          }

          // Temporarily mutate cpuGrid & laneCounts to score candidate in O(1).
          let s1;
          let s2 = -1;
          let totalNotesDelta = 0;
          if (cand.type === 'add') {
            row[cand.step] = 1;
            base.laneCounts[li] += 1;
            totalNotesDelta = 1;
            s1 = cand.step;
          } else if (cand.type === 'mute') {
            row[cand.step] = 0;
            base.laneCounts[li] -= 1;
            totalNotesDelta = -1;
            s1 = cand.step;
          } else {
            row[cand.fromStep] = 0;
            row[cand.toStep] = 1;
            s1 = cand.fromStep;
            s2 = cand.toStep;
          }

          const st1 = computeColumnStats(oppNotesAtStep, cpuGrid, lanes, s1);
          const old1 = base.colStats[s1];
          let nextCounterCols = base.counterColCount;
          if (oppHasNoteAtStep[s1]) {
            const wasCounter = base.isCounterCol[s1] === 1;
            const nowCounter = st1.netB > startNetBAtStep[s1];
            if (!wasCounter && nowCounter) nextCounterCols += 1;
            else if (wasCounter && !nowCounter) nextCounterCols -= 1;
          }

          let clashSum = base.clashSum - old1.clashMargin + st1.clashMargin;
          let rawUnconCountA = base.rawUnconCountA - old1.unconA + st1.unconA;
          let rawUnconCountB = base.rawUnconCountB - old1.unconB + st1.unconB;
          const prevSynA1 = base.rawSynA[s1];
          const prevSynB1 = base.rawSynB[s1];
          base.rawSynA[s1] = st1.rawSynA;
          base.rawSynB[s1] = st1.rawSynB;

          let prevSynA2 = 0;
          let prevSynB2 = 0;
          if (s2 !== -1) {
            const st2 = computeColumnStats(oppNotesAtStep, cpuGrid, lanes, s2);
            const old2 = base.colStats[s2];
            if (oppHasNoteAtStep[s2]) {
              const wasCounter = base.isCounterCol[s2] === 1;
              const nowCounter = st2.netB > startNetBAtStep[s2];
              if (!wasCounter && nowCounter) nextCounterCols += 1;
              else if (wasCounter && !nowCounter) nextCounterCols -= 1;
            }
            clashSum = clashSum - old2.clashMargin + st2.clashMargin;
            rawUnconCountA = rawUnconCountA - old2.unconA + st2.unconA;
            rawUnconCountB = rawUnconCountB - old2.unconB + st2.unconB;
            prevSynA2 = base.rawSynA[s2];
            prevSynB2 = base.rawSynB[s2];
            base.rawSynA[s2] = st2.rawSynA;
            base.rawSynB[s2] = st2.rawSynB;
          }

          let candScore = -Infinity;
          if (nextCounterCols <= maxCounterCols) {
            const unconSum =
              Math.min(unconCap, rawUnconCountB) - Math.min(unconCap, rawUnconCountA);
            const synDiff =
              computeTopSynergySum(base.rawSynB, SYNERGY_VALUES.maxColumns) -
              computeTopSynergySum(base.rawSynA, SYNERGY_VALUES.maxColumns);
            const variety = computeVarietyFromCounts(base.laneCounts);
            const syncopation = computeSyncopationFromGrid(cpuGrid, lanes.length, gridSteps);
            const candTotalNotes = base.totalNotes + totalNotesDelta;
            const consistency = computeConsistency({
              turn,
              totalNotes: candTotalNotes,
              prevTotalNotes: startTotalNotes,
              keptCount: candKeptCount,
              m: candM,
            });
            const candNetMuted = Math.min(
              candMutedCount,
              Math.max(0, startTotalNotes - candTotalNotes),
            );
            const carry = Math.min(
              ENERGY_SCHEDULE.maxCarryover,
              Math.max(0, ownEnergy - candCost) + candNetMuted * muteRefund,
            );
            candScore =
              weights.wClash * clashSum +
              unconWeight * unconSum +
              weights.wSynergy * synDiff +
              weights.wSyncopation * (syncopation + variety) +
              weights.wConsistency * consistency +
              weights.wCarry * carry;
          }

          // Restore temporary mutations immediately.
          base.rawSynA[s1] = prevSynA1;
          base.rawSynB[s1] = prevSynB1;
          if (s2 !== -1) {
            base.rawSynA[s2] = prevSynA2;
            base.rawSynB[s2] = prevSynB2;
          }
          if (cand.type === 'add') {
            row[cand.step] = 0;
            base.laneCounts[li] -= 1;
          } else if (cand.type === 'mute') {
            row[cand.step] = 1;
            base.laneCounts[li] += 1;
          } else {
            row[cand.fromStep] = 1;
            row[cand.toStep] = 0;
          }

          const delta = candScore - base.score;
          if (delta <= 0) continue;

          if (
            bestCandidate === null ||
            delta > bestDelta ||
            (delta === bestDelta && compareEditTieBreak(cand, bestCandidate) < 0)
          ) {
            bestCandidate = cand;
            bestNorm = norm;
            bestDelta = delta;
          }
        }
      }
    }

    if (!bestCandidate || bestDelta <= 0) {
      break;
    }

    const rawBest =
      bestCandidate.type === 'slide'
        ? {
            type: 'slide',
            lane: bestCandidate.lane,
            fromStep: bestCandidate.fromStep,
            toStep: bestCandidate.toStep,
          }
        : { type: bestCandidate.type, lane: bestCandidate.lane, step: bestCandidate.step };

    const committedNorm =
      bestNorm ??
      normalizeEdits(startPattern, currentEdits.concat(rawBest), ownEnergy, {
        gridSteps,
        lanes,
        maxNotesPerPlayer,
      });

    if (!committedNorm.ok) {
      break;
    }

    currentEdits = committedNorm.normalizedEdits;
    currentNorm = committedNorm;
    currentPattern = committedNorm.nextPattern;
    if (bestCandidate.type === 'slide') {
      cpuGrid[bestCandidate.li][bestCandidate.fromStep] = 0;
      cpuGrid[bestCandidate.li][bestCandidate.toStep] = 1;
      touchedCells[bestCandidate.li][bestCandidate.fromStep] = 1;
      touchedCells[bestCandidate.li][bestCandidate.toStep] = 1;
    } else if (bestCandidate.type === 'add') {
      cpuGrid[bestCandidate.li][bestCandidate.step] = 1;
      touchedCells[bestCandidate.li][bestCandidate.step] = 1;
    } else {
      cpuGrid[bestCandidate.li][bestCandidate.step] = 0;
      touchedCells[bestCandidate.li][bestCandidate.step] = 1;
    }
  }

  const finalCounterCols = getCounterColumns(
    startPattern,
    currentPattern,
    oppPattern,
    gridSteps,
    lanes,
  );
  const announcedTargetColumns =
    persona.id === 'hunter_warmup' ? finalCounterCols.slice(0, maxCounterCols) : [];

  return {
    edits: currentEdits,
    announcedTargetColumns,
  };
}

/**
 * Computes deterministic CPU edits strictly from `viewFor(match, 'B')` with NO `seed` parameter.
 *
 * @param {object} view
 * @param {string} personaId
 * @returns {{ edits: Array<object>, announcedTargetColumns: number[] }}
 */
export function computeCpuEdits(view, personaId, options = {}) {
  const persona = assertPersona(personaId);
  if (persona.id === 'metronome') {
    return computeMetronomeEdits(view, options);
  }
  return computeHunterEdits(view, persona, options);
}

/**
 * Evaluates a parameterized Hunter configuration cleanly using the exact production
 * greedy algorithm (for counterfactual harness runs). Takes NO `seed` parameter.
 *
 * @param {object} view
 * @param {{
 *   weights?: object,
 *   countersPerRound?: number | null,
 *   maxEdits?: number,
 *   allowUncontested?: boolean,
 *   maxNotesPerPlayer?: number | null,
 *   maxUncontestedColumns?: number | null,
 * }} [options]
 */
export function computeHunterWithConfig(view, options = {}) {
  return computeHunterEdits(view, CPU_PERSONAS.hunter, options);
}
