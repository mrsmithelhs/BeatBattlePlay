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
  TOKEN_COSTS,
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
import {
  SHOWTIME_FILL_ZONE_STEPS,
  SHOWTIME_MAX_FILL_BONUS,
  countNotesInSteps,
  createShowtimeEditCostFn,
  getShowtimeEditCost,
} from '../engine/rulesets/showtime.js';
import { getRhythmCard } from '../engine/rhythmCards.js';
import {
  SHOWCASE_MAX_HOT_BEAT_BONUS,
} from '../engine/rulesets/showcase.js';
import {
  CALL_RESPONSE_REQUIRED_CAP,
  createCallResponseEditCostFn,
  isCallResponseAnswerEdit,
} from '../engine/rulesets/callResponse.js';

export const METRONOME_SIGNATURE_GROOVE = Object.freeze({
  kick: Object.freeze([0, 8]),
  snare: Object.freeze([4, 12]),
  hat: Object.freeze([2, 6, 10]),
});

export const MIRROR_OPENING_POOL = Object.freeze([
  Object.freeze({
    kick: Object.freeze([0, 8]),
    snare: Object.freeze([4, 12]),
    hat: Object.freeze([3, 11]),
  }),
  Object.freeze({
    kick: Object.freeze([0, 10]),
    snare: Object.freeze([4, 14]),
    hat: Object.freeze([2, 8]),
  }),
  Object.freeze({
    kick: Object.freeze([2, 8]),
    snare: Object.freeze([4, 12]),
    hat: Object.freeze([0, 10]),
  }),
]);

export const TRICKSTER_OPENING_POOL = Object.freeze([
  Object.freeze({
    kick: Object.freeze([0, 6]),
    snare: Object.freeze([4, 12]),
    hat: Object.freeze([1, 9]),
  }),
  Object.freeze({
    kick: Object.freeze([0, 11]),
    snare: Object.freeze([4, 13]),
    hat: Object.freeze([2, 6]),
  }),
  Object.freeze({
    kick: Object.freeze([0, 8]),
    snare: Object.freeze([5, 12]),
    hat: Object.freeze([3, 14]),
  }),
]);

const COUNTER_LANE_FOR = Object.freeze({
  snare: 'hat',
  hat: 'kick',
  kick: 'snare',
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
  mirror: Object.freeze({
    id: 'mirror',
    name: 'The Mirror',
    styleLabel: 'Echo-Improviser',
    oneLineTell: 'Echoes your rhythm on varied lanes while keeping a tight groove',
    countersPerRound: 2,
    weights: Object.freeze({
      wClash: 1,
      wSynergy: 1.5,
      wSyncopation: 1.5,
      wConsistency: 2,
      wCarry: 1,
      wEcho: 2.5,
    }),
  }),
  trickster: Object.freeze({
    id: 'trickster',
    name: 'The Trickster',
    styleLabel: 'Feint-Reader',
    oneLineTell: 'Predicts your counters, slides out of danger, and sets counter-traps',
    countersPerRound: null,
    weights: Object.freeze({
      wClash: 2,
      wSynergy: 2.5,
      wSyncopation: 2,
      wConsistency: 3,
      wCarry: 1,
      wPredictClash: 1.25,
      wDodge: 1.25,
      wTrap: 2.25,
    }),
  }),
});

export const CPU_PERSONA_ORDER = Object.freeze([
  'metronome',
  'hunter_warmup',
  'architect',
  'hunter',
  'mirror',
  'trickster',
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

const FLOAT_SCORE_EPS = 1e-9;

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
  if (personaId === 'mirror') {
    return {
      opening: {
        pattern: clonePattern(rng.pick(MIRROR_OPENING_POOL)),
      },
    };
  }
  if (personaId === 'trickster') {
    return {
      opening: {
        pattern: clonePattern(rng.pick(TRICKSTER_OPENING_POOL)),
      },
    };
  }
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
  const getEditCostFn = () => createRulesetEditCostFnForView(view);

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
      getEditCost: getEditCostFn(),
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
        getEditCost: getEditCostFn(),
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

function createRulesetEditCostFnForView(view) {
  const rv = view?.ruleView;
  if (view?.ruleset === 'showtime' || rv?.id === 'showtime') {
    return createShowtimeEditCostFn(rv);
  }
  if (view?.ruleset === 'call_response' || rv?.id === 'call_response') {
    return createCallResponseEditCostFn(rv);
  }
  return null;
}

function getCandidateMinNewCost(cand, baseCost, showtimeCtx, callResponseCtx, currentHasAnswerEdit) {
  if (showtimeCtx?.isShowtime) {
    return getShowtimeEditCost(cand, baseCost, showtimeCtx.ruleView);
  }
  if (callResponseCtx?.isAnswerRound && !currentHasAnswerEdit && isCallResponseAnswerEdit(cand)) {
    return Math.max(0, baseCost - 1);
  }
  return baseCost;
}

function resolveShowcaseContext(view, options = {}) {
  const ruleView = view?.ruleView;
  const isShowcase = view?.ruleset === 'showcase' || ruleView?.id === 'showcase';
  if (!isShowcase) {
    return {
      isShowcase: false,
      hotBeatSteps: [],
      selfIncompleteCards: [],
      oppIncompleteCards: [],
      oppCardStepsSet: Object.create(null),
      selfCardStepsSet: Object.create(null),
    };
  }
  const rv = ruleView ?? { id: 'showcase' };
  const selfId = options.selfId === 'A' ? 'A' : 'B';
  const oppId = selfId === 'A' ? 'B' : 'A';
  const selfCards = Array.isArray(rv.selfCards)
    ? rv.selfCards
    : Array.isArray(rv[selfId]?.cards)
      ? rv[selfId].cards
      : Array.isArray(rv.cards?.[selfId])
        ? rv.cards[selfId]
        : [];
  const selfCompleted = Array.isArray(rv.selfCompletedCards)
    ? rv.selfCompletedCards
    : Array.isArray(rv[selfId]?.completedCards)
      ? rv[selfId].completedCards
      : Array.isArray(rv.completedCards?.[selfId])
        ? rv.completedCards[selfId]
        : [];
  const oppCards = Array.isArray(rv.oppCards)
    ? rv.oppCards
    : Array.isArray(rv[oppId]?.cards)
      ? rv[oppId].cards
      : Array.isArray(rv.cards?.[oppId])
        ? rv.cards[oppId]
        : [];
  const oppCompleted = Array.isArray(rv.oppCompletedCards)
    ? rv.oppCompletedCards
    : Array.isArray(rv[oppId]?.completedCards)
      ? rv[oppId].completedCards
      : Array.isArray(rv.completedCards?.[oppId])
        ? rv.completedCards[oppId]
        : [];

  const selfIncompleteCards = [];
  const selfCardStepsSet = Object.create(null);
  for (let i = 0; i < selfCards.length; i += 1) {
    const id = selfCards[i];
    if (selfCompleted.includes(id)) continue;
    const card = getRhythmCard(id);
    if (!card) continue;
    selfIncompleteCards.push(card);
    for (let j = 0; j < card.steps.length; j += 1) {
      selfCardStepsSet[card.steps[j]] = true;
    }
  }

  const oppIncompleteCards = [];
  const oppCardStepsSet = Object.create(null);
  for (let i = 0; i < oppCards.length; i += 1) {
    const id = oppCards[i];
    if (oppCompleted.includes(id)) continue;
    const card = getRhythmCard(id);
    if (!card) continue;
    oppIncompleteCards.push(card);
    for (let j = 0; j < card.steps.length; j += 1) {
      oppCardStepsSet[card.steps[j]] = true;
    }
  }

  return {
    isShowcase: true,
    hotBeatSteps: Array.isArray(rv.hotBeatSteps) ? rv.hotBeatSteps : [],
    selfIncompleteCards,
    oppIncompleteCards,
    oppCardStepsSet,
    selfCardStepsSet,
  };
}

function resolveCallResponseContext(view, options = {}) {
  const ruleView = view?.ruleView;
  const isCallResponse = view?.ruleset === 'call_response' || ruleView?.id === 'call_response';
  if (!isCallResponse || !ruleView?.isAnswerRound || Boolean(ruleView?.isSuddenDeath)) {
    return {
      isCallResponse,
      isAnswerRound: false,
      targetSteps: [],
      targetLanesByStep: {},
      requiredMatches: 0,
    };
  }
  const selfId = options.selfId === 'A' ? 'A' : 'B';
  const targetSteps = Array.isArray(ruleView.selfTargetSteps)
    ? ruleView.selfTargetSteps
    : Array.isArray(ruleView[selfId]?.targetSteps)
      ? ruleView[selfId].targetSteps
      : [];
  const targetLanesByStep =
    ruleView.selfTargetLanesByStep ?? ruleView[selfId]?.targetLanesByStep ?? {};
  const requiredMatches =
    targetSteps.length >= CALL_RESPONSE_REQUIRED_CAP
      ? CALL_RESPONSE_REQUIRED_CAP
      : targetSteps.length;

  return {
    isCallResponse: true,
    isAnswerRound: Boolean(ruleView.isAnswerRound && !ruleView.isSuddenDeath),
    targetSteps,
    targetLanesByStep,
    requiredMatches,
  };
}

function computeShowcaseHeuristic({
  showcaseCtx,
  persona,
  cpuGrid,
  startGrid = null,
  lanes,
  oppNotesAtStep,
  oppEnergy,
  baseColStats,
  s1 = -1,
  st1 = null,
  s2 = -1,
  st2 = null,
}) {
  if (!showcaseCtx?.isShowcase || persona.id === 'metronome') return 0;

  const colStatAt = (step) => (step === s1 ? st1 : step === s2 ? st2 : baseColStats[step]);
  let bonus = 0;

  // 1. Hot Beat (+1 per won clash or qualifying capped Synergy column inside active Hot Beat, max +3)
  if (showcaseCtx.hotBeatSteps.length > 0) {
    const gridLen = baseColStats.length;
    const synCandidates = [];
    for (let s = 0; s < gridLen; s += 1) {
      const st = colStatAt(s);
      if (st && st.rawSynB > 0 && st.netA === 0) {
        synCandidates.push({ step: s, val: st.rawSynB });
      }
    }
    synCandidates.sort((a, b) => b.val - a.val || a.step - b.step);
    const cappedSynSteps = new Set();
    const maxSynCols = SYNERGY_VALUES.maxColumns ?? 4;
    for (let i = 0; i < Math.min(maxSynCols, synCandidates.length); i += 1) {
      cappedSynSteps.add(synCandidates[i].step);
    }

    let qualifying = 0;
    for (let i = 0; i < showcaseCtx.hotBeatSteps.length; i += 1) {
      const step = showcaseCtx.hotBeatSteps[i];
      const st = colStatAt(step);
      if (st && (st.netB > 0 || cappedSynSteps.has(step))) {
        qualifying += 1;
      }
    }
    const hotWeight =
      persona.id === 'hunter_warmup'
        ? 0.25
        : persona.id === 'trickster'
          ? 1.25
          : persona.id === 'architect' || persona.id === 'mirror'
            ? 0.9
            : 0.85;
    bonus += Math.min(SHOWCASE_MAX_HOT_BEAT_BONUS, qualifying) * hotWeight;
  }

  // 2. Own uncompleted Rhythm Cards (+3 once on clean completion with >= 1 active card-step edit)
  if (persona.id !== 'hunter_warmup' && showcaseCtx.selfIncompleteCards.length > 0) {
    const completeVal =
      persona.id === 'trickster' ? 4.2 : persona.id === 'architect' ? 3.5 : 3.2;
    const stepVal = persona.id === 'trickster' ? 0.85 : 0.65;

    for (let ci = 0; ci < showcaseCtx.selfIncompleteCards.length; ci += 1) {
      const card = showcaseCtx.selfIncompleteCards[ci];
      let cleanSteps = 0;
      let hasCardEdit = !startGrid;
      for (let si = 0; si < card.steps.length; si += 1) {
        const step = card.steps[si];
        let hasAny = false;
        for (let li = 0; li < cpuGrid.length; li += 1) {
          if (cpuGrid[li][step] === 1) {
            hasAny = true;
            if (startGrid && startGrid[li][step] === 0) {
              hasCardEdit = true;
            }
          }
        }
        const st = colStatAt(step);
        if (hasAny && (!st || st.netA === 0)) {
          cleanSteps += 1;
        }
      }
      const missing = card.steps.length - cleanSteps;
      if (missing === 0 && hasCardEdit) {
        bonus += completeVal;
      } else if (missing === 0) {
        bonus += cleanSteps * stepVal * 0.25;
      } else if (missing <= 2) {
        bonus += cleanSteps * stepVal;
      }
    }
  }

  // 3. Trickster predictive counters & bluffs against opponent's public Rhythm Cards
  if (persona.id === 'trickster' && showcaseCtx.oppIncompleteCards.length > 0) {
    for (let ci = 0; ci < showcaseCtx.oppIncompleteCards.length; ci += 1) {
      const card = showcaseCtx.oppIncompleteCards[ci];
      const missingOppSteps = [];
      for (let si = 0; si < card.steps.length; si += 1) {
        const step = card.steps[si];
        const oppNotes = oppNotesAtStep[step] ?? [];
        if (oppNotes.length > 0) {
          const st = colStatAt(step);
          if (st && st.netB > 0) {
            // Winning clash on opponent's card step directly blocks their +3 card completion!
            bonus += 1.1;
          }
        } else {
          missingOppSteps.push(step);
        }
      }
      // If opponent is 1 step away from completing a card, pre-counter its preferred lane
      if (missingOppSteps.length === 1 && oppEnergy >= 1) {
        const targetStep = missingOppSteps[0];
        const expectedOppLane = card.preferredLanes[0] ?? 'hat';
        for (let li = 0; li < lanes.length; li += 1) {
          if (cpuGrid[li][targetStep] === 1 && beats(lanes[li], expectedOppLane)) {
            bonus += 1.35;
            break;
          }
        }
      }
    }
  }

  return bonus;
}

function computeCallResponseHeuristic({
  callResponseCtx,
  persona,
  cpuGrid,
  startGrid = null,
  lanes,
}) {
  if (!callResponseCtx?.isAnswerRound || persona.id === 'metronome' || persona.id === 'hunter_warmup') {
    return 0;
  }

  const targetSteps = callResponseCtx.targetSteps;
  const targetLanesByStep = callResponseCtx.targetLanesByStep;
  const required = callResponseCtx.requiredMatches;
  if (required <= 0) return 0;

  let matchedCount = 0;
  let variedCount = 0;
  let activeMatchedCount = 0;
  let partialScore = 0;

  const isMirror = persona.id === 'mirror';
  const variedStepReward = isMirror ? 1.85 : 1.05;
  const parrotStepReward = isMirror ? 0.55 : 0.35;
  const answeredCompleteBonus = isMirror ? 4.2 : 2.6;
  const parrotCompleteBonus = isMirror ? 0.75 : 0.55;

  for (let i = 0; i < targetSteps.length; i += 1) {
    const step = targetSteps[i];
    const callLanes = targetLanesByStep[step] ?? [];
    let hasAny = false;
    let hasVaried = false;
    let hasNewEdit = !startGrid;
    for (let li = 0; li < lanes.length; li += 1) {
      if (cpuGrid[li][step] === 1) {
        hasAny = true;
        if (!callLanes.includes(lanes[li])) {
          hasVaried = true;
        }
        if (startGrid && startGrid[li][step] === 0) {
          hasNewEdit = true;
        }
      }
    }
    if (!hasAny) continue;
    matchedCount += 1;
    if (hasVaried) variedCount += 1;
    if (hasNewEdit) activeMatchedCount += 1;
    if (matchedCount <= required) {
      partialScore += hasVaried ? variedStepReward : parrotStepReward;
    }
  }

  if (matchedCount >= required && activeMatchedCount >= 1) {
    return partialScore + (variedCount > 0 ? answeredCompleteBonus : parrotCompleteBonus);
  }
  return partialScore;
}

function resolveShowtimeContext(view, options = {}) {
  const ruleView = view?.ruleView;
  const isShowtime = view?.ruleset === 'showtime' || ruleView?.id === 'showtime';
  if (!isShowtime) {
    return {
      isShowtime: false,
      getEditCost: null,
      ruleView: null,
      phase: 'classic',
      fillZoneSteps: [],
      breakZoneSteps: [],
      selfBreakPrimed: false,
      selfDropAwarded: false,
    };
  }
  const rv = ruleView ?? { id: 'showtime', fillZoneSteps: [], breakZoneSteps: [] };
  const selfId = options.selfId === 'A' ? 'A' : 'B';
  return {
    isShowtime: true,
    getEditCost: createShowtimeEditCostFn(rv),
    ruleView: rv,
    phase: rv.phase ?? 'intro',
    fillZoneSteps: Array.isArray(rv.fillZoneSteps) ? rv.fillZoneSteps : [],
    breakZoneSteps: Array.isArray(rv.breakZoneSteps) ? rv.breakZoneSteps : [],
    selfBreakPrimed:
      typeof rv.selfBreakPrimed === 'boolean' ? rv.selfBreakPrimed : Boolean(rv.breakPrimed?.[selfId]),
    selfDropAwarded:
      typeof rv.selfDropAwarded === 'boolean' ? rv.selfDropAwarded : Boolean(rv.dropAwarded?.[selfId]),
  };
}

function computeShowtimeHeuristic({
  showtimeCtx,
  persona,
  weights,
  cpuGrid,
  kickLaneIdx,
  baseColStats,
  s1 = -1,
  st1 = null,
  s2 = -1,
  st2 = null,
  startBeat4Count = 0,
}) {
  if (!showtimeCtx?.isShowtime) return 0;

  const colStatAt = (step) => (step === s1 ? st1 : step === s2 ? st2 : baseColStats[step]);
  let bonus = 0;

  // R4 & R8 Fill Clash: +1 per won Beat-4 column (netB > 0), capped at +3.
  if (showtimeCtx.fillZoneSteps.length > 0) {
    let wonCols = 0;
    for (let i = 0; i < showtimeCtx.fillZoneSteps.length; i += 1) {
      const st = colStatAt(showtimeCtx.fillZoneSteps[i]);
      if (st && st.netB > 0) wonCols += 1;
    }
    const wFill = persona.id === 'hunter_warmup' ? 0.35 : Math.max(0.8, (weights.wClash ?? 1) * 0.65);
    bonus += Math.min(SHOWTIME_MAX_FILL_BONUS, wonCols) * wFill;
  }

  // R5 Break: tactical personas weigh clearing Beat 4 when holding >=1 standing Beat-4 note.
  if (
    showtimeCtx.phase === 'break' &&
    startBeat4Count >= 1 &&
    !showtimeCtx.selfDropAwarded &&
    persona.id !== 'hunter_warmup' &&
    persona.id !== 'metronome'
  ) {
    let curBeat4Count = 0;
    for (let li = 0; li < cpuGrid.length; li += 1) {
      const row = cpuGrid[li];
      for (let i = 0; i < showtimeCtx.breakZoneSteps.length; i += 1) {
        if (row[showtimeCtx.breakZoneSteps[i]] === 1) curBeat4Count += 1;
      }
    }
    const breakVal =
      persona.id === 'architect'
        ? 6.5
        : persona.id === 'trickster'
          ? 6.2
          : persona.id === 'mirror'
            ? 5.6
            : startBeat4Count <= 2
              ? 4.2
              : 0;
    if (breakVal > 0) {
      if (curBeat4Count === 0) {
        bonus += breakVal;
      } else if (curBeat4Count < startBeat4Count) {
        bonus += breakVal * 0.6 * ((startBeat4Count - curBeat4Count) / startBeat4Count);
      }
    }
  }

  // R6 Build & R7 Drop: primed CPU targets Beat-4 clash win OR Beat-1 Kick win/uncontested.
  if (
    (showtimeCtx.phase === 'build' || showtimeCtx.phase === 'drop') &&
    showtimeCtx.selfBreakPrimed &&
    !showtimeCtx.selfDropAwarded
  ) {
    let beat4Won = false;
    for (let i = 0; i < SHOWTIME_FILL_ZONE_STEPS.length; i += 1) {
      const st = colStatAt(SHOWTIME_FILL_ZONE_STEPS[i]);
      if (st && st.netB > 0) {
        beat4Won = true;
        break;
      }
    }
    const st0 = colStatAt(0);
    const beat1KickWon =
      kickLaneIdx >= 0 &&
      cpuGrid[kickLaneIdx][0] === 1 &&
      Boolean(st0 && (st0.netB > 0 || st0.unconB > 0));
    if (beat4Won || beat1KickWon) {
      bonus += persona.id === 'hunter_warmup' ? 2.5 : persona.id === 'mirror' ? 6.2 : 4.8;
    }
  }

  return bonus;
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

function selectCpuTokenEdit({
  view,
  persona,
  startPattern,
  currentNorm,
  oppNotesAtStep,
  gridSteps,
  lanes,
  maxNotesPerPlayer,
  showtimeCtx = null,
  showcaseCtx = null,
  callResponseCtx = null,
}) {
  if (!view?.tokensEnabled) return currentNorm.normalizedEdits;
  if (persona.id === 'metronome' || persona.id === 'hunter_warmup') {
    return currentNorm.normalizedEdits;
  }

  const ownEnergy = view.ownEnergy;
  const remainingEnergy = Math.max(0, ownEnergy - currentNorm.cost);
  if (remainingEnergy < Math.min(TOKEN_COSTS.accent, TOKEN_COSTS.shield)) {
    return currentNorm.normalizedEdits;
  }

  const oppPattern = normalizePattern(view.oppRevealedPattern, { gridSteps, lanes });
  const oppEnergy = Number.isFinite(view.oppEnergy) ? view.oppEnergy : ENERGY_SCHEDULE.baseEarly;
  const turnsTotal = view.turnsTotal ?? 8;
  const isFinalRound = (view.turn ?? 1) >= turnsTotal;
  const wCarry = isFinalRound ? 0 : (persona.weights?.wCarry ?? 0);
  const wClash = persona.weights?.wClash ?? 1;
  const wSynergy = persona.weights?.wSynergy ?? 1;
  const carryBefore = Math.min(ENERGY_SCHEDULE.maxCarryover, remainingEnergy);

  const cols = scoreColumns(oppPattern, currentNorm.nextPattern, {
    gridSteps,
    lanes,
  });

  const shieldBias =
    persona.id === 'architect'
      ? 1.65
      : persona.id === 'trickster'
        ? 1.0
        : persona.id === 'mirror'
          ? 1.1
          : 0.75;
  const accentBias =
    persona.id === 'hunter'
      ? 1.15
      : persona.id === 'mirror' || persona.id === 'trickster'
        ? 1.1
        : 0.9;
  const minShieldScore =
    persona.id === 'architect'
      ? 3.6
      : persona.id === 'trickster'
        ? 7.4
        : persona.id === 'mirror'
          ? 3.8
          : 4.5;
  const minAccentScore =
    persona.id === 'hunter'
      ? 2.8
      : persona.id === 'trickster'
        ? 2.75
        : persona.id === 'mirror'
          ? 2.1
          : 2.8;

  let bestToken = null;
  let bestScore = 0;

  for (let step = 0; step < gridSteps; step += 1) {
    const oppNotes = oppNotesAtStep[step];
    const ownNotes = [];
    for (const lane of lanes) {
      if (patternHasNote(currentNorm.nextPattern, lane, step)) ownNotes.push(lane);
    }
    if (ownNotes.length === 0) continue;

    const synVal = synergyValue(ownNotes);
    const col = cols[step];
    const isDownbeat = step % 4 === 0;
    const isBeat1Or3 = step === 0 || step === 8;

    for (const lane of ownNotes) {
      const originKind = currentNorm.originMap?.byLane?.[lane]?.[step]?.kind ?? 'kept';

      // 1. Evaluate Shield (2⚡)
      if (remainingEnergy >= TOKEN_COSTS.shield) {
        const counterLane = COUNTER_LANE_FOR[lane];
        const oppAlreadyCounters = Boolean(counterLane && oppNotes.includes(counterLane));
        const oppCost = counterLane ? (EDIT_COSTS.add[counterLane] ?? 99) : 99;
        const oppCanCounter = !oppAlreadyCounters && oppEnergy >= oppCost;
        const wasSlid = originKind === 'slid';

        let rawShieldVal = 0;
        const tricksterShieldEligible = persona.id !== 'trickster' || (synVal >= 2 && isBeat1Or3);
        const isShowcaseProtect =
          showcaseCtx?.isShowcase &&
          (showcaseCtx.selfCardStepsSet[step] === true || showcaseCtx.hotBeatSteps.includes(step));
        const isAnswerProtect =
          callResponseCtx?.isAnswerRound && callResponseCtx.targetSteps.includes(step);
        if (oppAlreadyCounters && tricksterShieldEligible && (synVal > 0 || isDownbeat || isShowcaseProtect || isAnswerProtect)) {
          const otherLoss = oppNotes.some(
            (ol) => ol !== counterLane && ownNotes.some((sl) => beats(ol, sl)),
          );
          const synRecover = !otherLoss && synVal > 0 ? synVal * 0.5 * wSynergy : 0;
          const modeProtect = isShowcaseProtect ? 1.1 : isAnswerProtect ? 0.8 : 0;
          rawShieldVal = 2 * wClash + synRecover + modeProtect;
        } else if (oppCanCounter && !wasSlid && persona.id !== 'trickster' && synVal >= 2 && isBeat1Or3) {
          const cheapThreat = oppCost === 1 ? 0.75 : oppCost === 2 ? 0.45 : 0.2;
          const synProtect = synVal * 0.65;
          rawShieldVal = cheapThreat + synProtect + 0.45;
        }

        if (rawShieldVal > 0) {
          const carryAfter = Math.min(
            ENERGY_SCHEDULE.maxCarryover,
            remainingEnergy - TOKEN_COSTS.shield,
          );
          const carryLoss = wCarry * (carryBefore - carryAfter);
          const shieldScore = rawShieldVal * shieldBias - carryLoss;
          if (
            shieldScore >= minShieldScore - FLOAT_SCORE_EPS &&
            (shieldScore > bestScore + FLOAT_SCORE_EPS ||
              (bestToken &&
                Math.abs(shieldScore - bestScore) <= FLOAT_SCORE_EPS &&
                compareTokenTieBreak({ type: 'shield', lane, step }, bestToken) < 0))
          ) {
            bestScore = shieldScore;
            bestToken = { type: 'shield', lane, step };
          }
        }
      }

      // 2. Evaluate Accent (1⚡)
      if (remainingEnergy >= TOKEN_COSTS.accent) {
        const oppHasNote = oppNotes.length > 0;
        const canWinOrTieClash = col.netA === 0;
        const directlyCountered = oppNotes.some((ol) => beats(ol, lane));
        let rawAccentVal = 0;

        if (oppHasNote && canWinOrTieClash && !directlyCountered) {
          const isNewCounter = col.netB > 0 && originKind !== 'kept';
          let showtimeAccentBoost = 0;
          if (showtimeCtx?.isShowtime && col.netB === 0) {
            if (showtimeCtx.fillZoneSteps.includes(step)) {
              showtimeAccentBoost += 0.9 * wClash;
            }
            if (
              (showtimeCtx.phase === 'build' || showtimeCtx.phase === 'drop') &&
              showtimeCtx.selfBreakPrimed &&
              !showtimeCtx.selfDropAwarded &&
              (SHOWTIME_FILL_ZONE_STEPS.includes(step) ||
                (step === 0 && lane === 'kick' && col.uncontestedB === 0))
            ) {
              showtimeAccentBoost += 2.2;
            }
          }
          let showcaseAccentBoost = 0;
          if (showcaseCtx?.isShowcase && col.netB === 0 && showcaseCtx.hotBeatSteps.includes(step)) {
            showcaseAccentBoost = 0.85;
          }
          rawAccentVal =
            wClash * 0.95 +
            (col.netB === 0 ? 0.75 : 0.2) +
            (isNewCounter ? 0.85 : 0) +
            (isDownbeat ? 0.4 : 0) +
            showtimeAccentBoost +
            showcaseAccentBoost;
        }

        if (rawAccentVal > 0) {
          const carryAfter = Math.min(
            ENERGY_SCHEDULE.maxCarryover,
            remainingEnergy - TOKEN_COSTS.accent,
          );
          const carryLoss = wCarry * (carryBefore - carryAfter);
          const accentScore = rawAccentVal * accentBias - carryLoss;
          if (
            accentScore >= minAccentScore - FLOAT_SCORE_EPS &&
            (accentScore > bestScore + FLOAT_SCORE_EPS ||
              (bestToken &&
                Math.abs(accentScore - bestScore) <= FLOAT_SCORE_EPS &&
                compareTokenTieBreak({ type: 'accent', lane, step }, bestToken) < 0))
          ) {
            bestScore = accentScore;
            bestToken = { type: 'accent', lane, step };
          }
        }
      }
    }
  }

  if (!bestToken) {
    return currentNorm.normalizedEdits;
  }

  const withToken = normalizeEdits(
    startPattern,
    currentNorm.normalizedEdits.concat(bestToken),
    ownEnergy,
    {
      gridSteps,
      lanes,
      maxNotesPerPlayer,
      tokensEnabled: true,
      getEditCost: createRulesetEditCostFnForView(view),
    },
  );
  return withToken.ok ? withToken.normalizedEdits : currentNorm.normalizedEdits;
}

function compareTokenTieBreak(a, b) {
  if (a.type !== b.type) {
    return a.type === 'shield' ? -1 : 1;
  }
  const laneDiff = (LANE_TIE_ORDER[a.lane] ?? 99) - (LANE_TIE_ORDER[b.lane] ?? 99);
  if (laneDiff !== 0) return laneDiff;
  return a.step - b.step;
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
  const showtimeCtx = resolveShowtimeContext(view, options);
  const showcaseCtx = resolveShowcaseContext(view, options);
  const callResponseCtx = resolveCallResponseContext(view, options);
  const kickLaneIdx = lanes.indexOf('kick');
  const startBeat4Count = showtimeCtx.isShowtime ? countNotesInSteps(startPattern) : 0;
  const oppEnergy = Number.isFinite(view.oppEnergy) ? view.oppEnergy : ENERGY_SCHEDULE.baseEarly;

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
    getEditCost: createRulesetEditCostFnForView(view),
  });
  let currentPattern = currentNorm.nextPattern;

  const cpuGrid = lanes.map((l) => {
    const row = new Uint8Array(gridSteps);
    for (const s of currentPattern[l]) row[s] = 1;
    return row;
  });
  const startGrid = cpuGrid.map((row) => row.slice());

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

    const showtimeBonus = computeShowtimeHeuristic({
      showtimeCtx,
      persona,
      weights,
      cpuGrid,
      kickLaneIdx,
      baseColStats: colStats,
      startBeat4Count,
    });
    const showcaseBonus = computeShowcaseHeuristic({
      showcaseCtx,
      persona,
      cpuGrid,
      startGrid,
      lanes,
      oppNotesAtStep,
      oppEnergy,
      baseColStats: colStats,
    });
    const callResponseBonus = computeCallResponseHeuristic({
      callResponseCtx,
      persona,
      cpuGrid,
      startGrid,
      lanes,
    });

    const score =
      weights.wClash * clashSum +
      unconWeight * unconSum +
      weights.wSynergy * synDiff +
      weights.wSyncopation * (syncopation + variety) +
      weights.wConsistency * consistency +
      weights.wCarry * carry +
      showtimeBonus +
      showcaseBonus +
      callResponseBonus;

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
    const currentHasAnswerEdit = callResponseCtx.isAnswerRound && currentEdits.some(isCallResponseAnswerEdit);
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
          stepCandidates.push({
            type: 'add',
            lane,
            step,
            li,
            minNewCost: getCandidateMinNewCost(
              { type: 'add', lane, step },
              addCost,
              showtimeCtx,
              callResponseCtx,
              currentHasAnswerEdit,
            ),
          });
        } else {
          if (step - 1 >= 0 && row[step - 1] === 0) {
            stepCandidates.push({
              type: 'slide',
              lane,
              fromStep: step,
              toStep: step - 1,
              li,
              minNewCost: getCandidateMinNewCost(
                { type: 'slide', lane, fromStep: step, toStep: step - 1 },
                EDIT_COSTS.slide,
                showtimeCtx,
                callResponseCtx,
                currentHasAnswerEdit,
              ),
            });
          }
          if (step + 1 < gridSteps && row[step + 1] === 0) {
            stepCandidates.push({
              type: 'slide',
              lane,
              fromStep: step,
              toStep: step + 1,
              li,
              minNewCost: getCandidateMinNewCost(
                { type: 'slide', lane, fromStep: step, toStep: step + 1 },
                EDIT_COSTS.slide,
                showtimeCtx,
                callResponseCtx,
                currentHasAnswerEdit,
              ),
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
              getEditCost: createRulesetEditCostFnForView(view),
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

          let st2 = null;
          let prevSynA2 = 0;
          let prevSynB2 = 0;
          if (s2 !== -1) {
            st2 = computeColumnStats(oppNotesAtStep, cpuGrid, lanes, s2);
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
            const showtimeBonus = computeShowtimeHeuristic({
              showtimeCtx,
              persona,
              weights,
              cpuGrid,
              kickLaneIdx,
              baseColStats: base.colStats,
              s1,
              st1,
              s2,
              st2,
              startBeat4Count,
            });
            const showcaseBonus = computeShowcaseHeuristic({
              showcaseCtx,
              persona,
              cpuGrid,
              startGrid,
              lanes,
              oppNotesAtStep,
              oppEnergy,
              baseColStats: base.colStats,
              s1,
              st1,
              s2,
              st2,
            });
            const callResponseBonus = computeCallResponseHeuristic({
              callResponseCtx,
              persona,
              cpuGrid,
              startGrid,
              lanes,
            });
            candScore =
              weights.wClash * clashSum +
              unconWeight * unconSum +
              weights.wSynergy * synDiff +
              weights.wSyncopation * (syncopation + variety) +
              weights.wConsistency * consistency +
              weights.wCarry * carry +
              showtimeBonus +
              showcaseBonus +
              callResponseBonus;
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
        getEditCost: createRulesetEditCostFnForView(view),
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

  const finalEdits = selectCpuTokenEdit({
    view,
    persona,
    startPattern,
    currentNorm,
    oppNotesAtStep,
    gridSteps,
    lanes,
    maxNotesPerPlayer,
    showtimeCtx,
    showcaseCtx,
    callResponseCtx,
  });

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
    edits: finalEdits,
    announcedTargetColumns,
  };
}

/**
 * Computes Mirror's blind-view edits: echoes opponent's prior onset columns on varied
 * lanes (`countersPerRound: 2`), while balancing groove consistency (`>= 50%`) and synergy.
 */
function computeMirrorEdits(view, persona, options = {}) {
  const turn = view.turn;
  const gridSteps = view.gridSteps ?? DEFAULT_GRID_STEPS;
  const lanes = Array.isArray(view.lanes) ? view.lanes : SOUND_LANES;
  const startPattern = normalizePattern(view.ownPattern, { gridSteps, lanes });
  const oppPattern = normalizePattern(view.oppRevealedPattern, { gridSteps, lanes });
  const ownEnergy = view.ownEnergy;
  const weights = options.weights ?? persona.weights;
  const maxCounterCols =
    options.countersPerRound !== undefined
      ? (options.countersPerRound ?? Infinity)
      : (persona.countersPerRound ?? Infinity);
  const maxNotesPerPlayer =
    options.maxNotesPerPlayer !== undefined ? options.maxNotesPerPlayer : MAX_NOTES_PER_PLAYER;
  const hasDensityCap = maxNotesPerPlayer !== null && Number.isFinite(maxNotesPerPlayer);
  const unconCap =
    options.maxUncontestedColumns !== undefined
      ? (options.maxUncontestedColumns ?? Infinity)
      : MAX_UNCONTESTED_COLUMNS;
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

  const halfGrid = Math.max(1, Math.floor(gridSteps / 2));
  const showtimeCtx = resolveShowtimeContext(view, options);
  const showcaseCtx = resolveShowcaseContext(view, options);
  const callResponseCtx = resolveCallResponseContext(view, options);
  const kickLaneIdx = lanes.indexOf('kick');
  const startBeat4Count = showtimeCtx.isShowtime ? countNotesInSteps(startPattern) : 0;
  const oppEnergy = Number.isFinite(view.oppEnergy) ? view.oppEnergy : ENERGY_SCHEDULE.baseEarly;

  function scoreMirrorColumnEcho(step, cpuGrid, colStat) {
    const oppNotes = oppNotesAtStep[step];
    let variedCount = 0;
    let sameCount = 0;
    let cpuCount = 0;
    for (let li = 0; li < lanes.length; li += 1) {
      if (cpuGrid[li][step] !== 1) continue;
      cpuCount += 1;
      if (oppNotes.includes(lanes[li])) sameCount += 1;
      else variedCount += 1;
    }
    let echo = 0;
    if (oppNotes.length > 0 && cpuCount > 0) {
      if (variedCount > 0 && sameCount === 0) {
        echo += colStat.netA === 0 ? (cpuCount >= 2 ? 1.25 : 1) : 0.2;
      } else if (variedCount > 0 && sameCount > 0) {
        echo += colStat.netA === 0 ? 0.5 : 0;
      } else if (sameCount > 0) {
        echo -= 0.5;
      }
    } else if (oppNotes.length === 0 && cpuCount > 0) {
      const mirrorStep = (step + halfGrid) % gridSteps;
      const mirrorOppNotes = oppNotesAtStep[mirrorStep];
      if (mirrorOppNotes.length > 0) {
        let answerVaried = false;
        for (let li = 0; li < lanes.length; li += 1) {
          if (cpuGrid[li][step] === 1 && !mirrorOppNotes.includes(lanes[li])) {
            answerVaried = true;
            break;
          }
        }
        if (answerVaried) echo += 0.4;
      }
    }
    return echo;
  }

  let currentEdits = [];
  let currentNorm = normalizeEdits(startPattern, [], ownEnergy, {
    gridSteps,
    lanes,
    maxNotesPerPlayer,
    getEditCost: createRulesetEditCostFnForView(view),
  });
  let currentPattern = currentNorm.nextPattern;

  const cpuGrid = lanes.map((l) => {
    const row = new Uint8Array(gridSteps);
    for (const s of currentPattern[l]) row[s] = 1;
    return row;
  });
  const startGrid = cpuGrid.map((row) => row.slice());

  const startTotalNotes = lanes.reduce((sum, l) => sum + startPattern[l].length, 0);

  function evaluateMirrorState() {
    const colStats = new Array(gridSteps);
    const echoPerStep = new Float64Array(gridSteps);
    const rawSynA = new Int32Array(gridSteps);
    const rawSynB = new Int32Array(gridSteps);
    let clashSum = 0;
    let rawUnconCountA = 0;
    let rawUnconCountB = 0;
    let counterColCount = 0;
    let echoSum = 0;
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
      const echo = scoreMirrorColumnEcho(s, cpuGrid, st);
      echoPerStep[s] = echo;
      echoSum += echo;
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

    const showtimeBonus = computeShowtimeHeuristic({
      showtimeCtx,
      persona,
      weights,
      cpuGrid,
      kickLaneIdx,
      baseColStats: colStats,
      startBeat4Count,
    });
    const showcaseBonus = computeShowcaseHeuristic({
      showcaseCtx,
      persona,
      cpuGrid,
      startGrid,
      lanes,
      oppNotesAtStep,
      oppEnergy,
      baseColStats: colStats,
    });
    const callResponseBonus = computeCallResponseHeuristic({
      callResponseCtx,
      persona,
      cpuGrid,
      startGrid,
      lanes,
    });

    const score =
      weights.wClash * clashSum +
      unconSum +
      weights.wSynergy * synDiff +
      weights.wSyncopation * (syncopation + variety) +
      weights.wConsistency * consistency +
      weights.wCarry * carry +
      weights.wEcho * echoSum +
      showtimeBonus +
      showcaseBonus +
      callResponseBonus;

    return {
      colStats,
      echoPerStep,
      rawSynA,
      rawSynB,
      clashSum,
      rawUnconCountA,
      rawUnconCountB,
      echoSum,
      isCounterCol,
      counterColCount,
      laneCounts,
      totalNotes,
      score,
    };
  }

  const touchedCells = lanes.map(() => new Uint8Array(gridSteps));

  while (currentEdits.length < MAX_EDITS_PER_TURN) {
    const base = evaluateMirrorState();
    const currentHasAnswerEdit = callResponseCtx.isAnswerRound && currentEdits.some(isCallResponseAnswerEdit);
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
          stepCandidates.push({
            type: 'add',
            lane,
            step,
            li,
            minNewCost: getCandidateMinNewCost(
              { type: 'add', lane, step },
              addCost,
              showtimeCtx,
              callResponseCtx,
              currentHasAnswerEdit,
            ),
          });
        } else {
          if (step - 1 >= 0 && row[step - 1] === 0) {
            stepCandidates.push({
              type: 'slide',
              lane,
              fromStep: step,
              toStep: step - 1,
              li,
              minNewCost: getCandidateMinNewCost(
                { type: 'slide', lane, fromStep: step, toStep: step - 1 },
                EDIT_COSTS.slide,
                showtimeCtx,
                callResponseCtx,
                currentHasAnswerEdit,
              ),
            });
          }
          if (step + 1 < gridSteps && row[step + 1] === 0) {
            stepCandidates.push({
              type: 'slide',
              lane,
              fromStep: step,
              toStep: step + 1,
              li,
              minNewCost: getCandidateMinNewCost(
                { type: 'slide', lane, fromStep: step, toStep: step + 1 },
                EDIT_COSTS.slide,
                showtimeCtx,
                callResponseCtx,
                currentHasAnswerEdit,
              ),
            });
          }
          stepCandidates.push({ type: 'mute', lane, step, li, minNewCost: EDIT_COSTS.mute ?? 0 });
        }

        for (const cand of stepCandidates) {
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
            candKeptCount = cand.type === 'add' ? currentNorm.keptCount : currentNorm.keptCount - 1;
            candMutedCount = currentNorm.originMap.muted.length + (cand.type === 'mute' ? 1 : 0);
          } else {
            const rawCand =
              cand.type === 'slide'
                ? { type: 'slide', lane: cand.lane, fromStep: cand.fromStep, toStep: cand.toStep }
                : { type: cand.type, lane: cand.lane, step: cand.step };
            norm = normalizeEdits(startPattern, currentEdits.concat(rawCand), ownEnergy, {
              gridSteps,
              lanes,
              maxNotesPerPlayer,
              getEditCost: createRulesetEditCostFnForView(view),
            });
            if (!norm.ok) continue;
            candCost = norm.cost;
            candM = norm.m;
            candKeptCount = norm.keptCount;
            candMutedCount = norm.originMap.muted.length;
          }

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
          let echoSum = base.echoSum - base.echoPerStep[s1] + scoreMirrorColumnEcho(s1, cpuGrid, st1);
          const prevSynA1 = base.rawSynA[s1];
          const prevSynB1 = base.rawSynB[s1];
          base.rawSynA[s1] = st1.rawSynA;
          base.rawSynB[s1] = st1.rawSynB;

          let st2 = null;
          let prevSynA2 = 0;
          let prevSynB2 = 0;
          if (s2 !== -1) {
            st2 = computeColumnStats(oppNotesAtStep, cpuGrid, lanes, s2);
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
            echoSum = echoSum - base.echoPerStep[s2] + scoreMirrorColumnEcho(s2, cpuGrid, st2);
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
            const showtimeBonus = computeShowtimeHeuristic({
              showtimeCtx,
              persona,
              weights,
              cpuGrid,
              kickLaneIdx,
              baseColStats: base.colStats,
              s1,
              st1,
              s2,
              st2,
              startBeat4Count,
            });
            const showcaseBonus = computeShowcaseHeuristic({
              showcaseCtx,
              persona,
              cpuGrid,
              startGrid,
              lanes,
              oppNotesAtStep,
              oppEnergy,
              baseColStats: base.colStats,
              s1,
              st1,
              s2,
              st2,
            });
            const callResponseBonus = computeCallResponseHeuristic({
              callResponseCtx,
              persona,
              cpuGrid,
              startGrid,
              lanes,
            });
            candScore =
              weights.wClash * clashSum +
              unconSum +
              weights.wSynergy * synDiff +
              weights.wSyncopation * (syncopation + variety) +
              weights.wConsistency * consistency +
              weights.wCarry * carry +
              weights.wEcho * echoSum +
              showtimeBonus +
              showcaseBonus +
              callResponseBonus;
          }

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
          if (delta <= FLOAT_SCORE_EPS) continue;

          if (
            bestCandidate === null ||
            delta > bestDelta + FLOAT_SCORE_EPS ||
            (Math.abs(delta - bestDelta) <= FLOAT_SCORE_EPS &&
              compareEditTieBreak(cand, bestCandidate) < 0)
          ) {
            bestCandidate = cand;
            bestNorm = norm;
            bestDelta = delta;
          }
        }
      }
    }

    if (!bestCandidate || bestDelta <= FLOAT_SCORE_EPS) break;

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
        getEditCost: createRulesetEditCostFnForView(view),
      });

    if (!committedNorm.ok) break;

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

  const finalEdits = selectCpuTokenEdit({
    view,
    persona,
    startPattern,
    currentNorm,
    oppNotesAtStep,
    gridSteps,
    lanes,
    maxNotesPerPlayer,
    showtimeCtx,
    showcaseCtx,
    callResponseCtx,
  });

  return {
    edits: finalEdits,
    announcedTargetColumns: [],
  };
}

/**
 * Computes Trickster's deterministic 1-ply counter-prediction edits strictly from `viewFor(match, 'B')`:
 * predicts which standing notes the opponent is likely to counter (`snare->hat`, `kick->snare`, `hat->kick`),
 * then rewards dodging exposed columns via `slide` (`dodged`) or pre-countering/setting `calledIt` traps.
 */
function computeTricksterEdits(view, persona, options = {}) {
  const turn = view.turn;
  const gridSteps = view.gridSteps ?? DEFAULT_GRID_STEPS;
  const lanes = Array.isArray(view.lanes) ? view.lanes : SOUND_LANES;
  const startPattern = normalizePattern(view.ownPattern, { gridSteps, lanes });
  const oppPattern = normalizePattern(view.oppRevealedPattern, { gridSteps, lanes });
  const ownEnergy = view.ownEnergy;
  const oppEnergy = Number.isFinite(view.oppEnergy) ? view.oppEnergy : ENERGY_SCHEDULE.baseEarly;
  const weights = options.weights ?? persona.weights;
  const maxNotesPerPlayer =
    options.maxNotesPerPlayer !== undefined ? options.maxNotesPerPlayer : MAX_NOTES_PER_PLAYER;
  const hasDensityCap = maxNotesPerPlayer !== null && Number.isFinite(maxNotesPerPlayer);
  const unconCap =
    options.maxUncontestedColumns !== undefined
      ? (options.maxUncontestedColumns ?? Infinity)
      : MAX_UNCONTESTED_COLUMNS;
  const muteRefund = ENERGY_SCHEDULE.muteCarryoverRefund ?? 0;
  const showtimeCtx = resolveShowtimeContext(view, options);
  const showcaseCtx = resolveShowcaseContext(view, options);
  const callResponseCtx = resolveCallResponseContext(view, options);
  const kickLaneIdx = lanes.indexOf('kick');
  const startBeat4Count = showtimeCtx.isShowtime ? countNotesInSteps(startPattern) : 0;

  // 1-ply opponent counter prediction against Trickster's standing pattern.
  const oppNotesAtStep = Array.from({ length: gridSteps }, (_, step) =>
    lanes.filter((l) => patternHasNote(oppPattern, l, step)),
  );
  const predictedTargets = [];
  for (let step = 0; step < gridSteps; step += 1) {
    const selfNotes = lanes.filter((l) => patternHasNote(startPattern, l, step));
    if (selfNotes.length === 0) continue;
    const oppNotes = oppNotesAtStep[step];
    const hasSynergy = synergyValue(selfNotes) > 0;
    const isBeat1Or3 = step === 0 || step === 8;
    const isStrongBeat = step % 4 === 0;

    for (const selfLane of selfNotes) {
      const expectedOppLane = COUNTER_LANE_FOR[selfLane];
      if (!expectedOppLane || !lanes.includes(expectedOppLane)) continue;
      if (oppNotes.includes(expectedOppLane)) continue;
      const oppCost = getShowtimeEditCost(
        { type: 'add', lane: expectedOppLane, step },
        EDIT_COSTS.add[expectedOppLane],
        showtimeCtx.ruleView,
      );
      if (oppCost > oppEnergy) continue;

      const isUnshielded = !selfNotes.some((l) => beats(l, expectedOppLane));
      const alreadyCaught = oppNotes.some((ol) => beats(ol, selfLane));
      const costUrgency = oppCost === 1 ? 3 : oppCost === 2 ? 2 : 1;
      const beatUrgency = isBeat1Or3 ? 2 : isStrongBeat ? 1.2 : 0.5;
      const priority =
        (isUnshielded ? 3 : 0.75) +
        costUrgency +
        beatUrgency +
        (hasSynergy ? 2 : 0) -
        (alreadyCaught ? 1 : 0);

      if (priority > 0) {
        predictedTargets.push({
          step,
          selfLane,
          expectedOppLane,
          oppCost,
          priority,
        });
      }
    }
  }

  predictedTargets.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    if (a.oppCost !== b.oppCost) return a.oppCost - b.oppCost;
    if (a.step !== b.step) return a.step - b.step;
    return (LANE_TIE_ORDER[a.expectedOppLane] ?? 99) - (LANE_TIE_ORDER[b.expectedOppLane] ?? 99);
  });

  const predOppNotesAtStep = oppNotesAtStep.map((arr) => arr.slice());
  const predictedTargetAtStep = Array.from({ length: gridSteps }, () => []);
  const predictedTargetSteps = [];
  let budgetLeft = oppEnergy;
  let predColsUsed = 0;
  for (const target of predictedTargets) {
    if (target.oppCost > budgetLeft) continue;
    if (predOppNotesAtStep[target.step].includes(target.expectedOppLane)) continue;
    if (predictedTargetAtStep[target.step].length === 0 && predColsUsed >= 4) continue;
    budgetLeft -= target.oppCost;
    if (predictedTargetAtStep[target.step].length === 0) {
      predColsUsed += 1;
      predictedTargetSteps.push(target.step);
    }
    predOppNotesAtStep[target.step].push(target.expectedOppLane);
    predictedTargetAtStep[target.step].push(target);
  }

  let currentEdits = [];
  let currentNorm = normalizeEdits(startPattern, [], ownEnergy, {
    gridSteps,
    lanes,
    maxNotesPerPlayer,
    getEditCost: createRulesetEditCostFnForView(view),
  });
  let currentPattern = currentNorm.nextPattern;

  const cpuGrid = lanes.map((l) => {
    const row = new Uint8Array(gridSteps);
    for (const s of currentPattern[l]) row[s] = 1;
    return row;
  });

  const startHasNote = lanes.map((l) => {
    const row = new Uint8Array(gridSteps);
    for (const s of startPattern[l]) row[s] = 1;
    return row;
  });
  const startGrid = startHasNote;
  const keptAt = lanes.map((_, li) => startHasNote[li].slice());
  const slidAwayFrom = lanes.map(() => new Uint8Array(gridSteps));
  const touchedCells = lanes.map(() => new Uint8Array(gridSteps));

  const startTotalNotes = lanes.reduce((sum, l) => sum + startPattern[l].length, 0);

  function computePredictedClashMargin(step) {
    const predOppNotes = predOppNotesAtStep[step];
    if (predOppNotes.length === 0) return 0;
    let clashOpp = 0;
    let clashCpu = 0;
    for (let i = 0; i < predOppNotes.length; i += 1) {
      const lo = predOppNotes[i];
      for (let li = 0; li < lanes.length; li += 1) {
        if (cpuGrid[li][step] !== 1) continue;
        const lc = lanes[li];
        if (beats(lo, lc)) clashOpp += 2;
        else if (beats(lc, lo)) clashCpu += 2;
      }
    }
    return Math.max(0, clashCpu - clashOpp) - Math.max(0, clashOpp - clashCpu);
  }

  function scoreTricksterPredictionAtStep(step, colStat, normOriginMap = null) {
    const targets = predictedTargetAtStep[step];
    if (targets.length === 0) {
      return { predClash: 0, dodgeScore: 0, trapScore: 0 };
    }
    const predClash = computePredictedClashMargin(step) - colStat.clashMargin;
    let dodgeScore = 0;
    let trapScore = 0;

    for (const t of targets) {
      const liSelf = lanes.indexOf(t.selfLane);
      const stillAtStep = liSelf >= 0 && cpuGrid[liSelf][step] === 1;
      if (!stillAtStep && liSelf >= 0) {
        let slidAway = false;
        if (normOriginMap) {
          const entries = normOriginMap.byLane?.[t.selfLane];
          if (entries) {
            for (const k of Object.keys(entries)) {
              const entry = entries[k];
              if (entry && entry.kind === 'slid' && entry.origStep === step) {
                slidAway = true;
                break;
              }
            }
          }
        } else {
          slidAway = slidAwayFrom[liSelf][step] === 1;
        }
        if (slidAway) {
          dodgeScore += Math.min(2.5, t.priority * 0.35);
        }
      }

      for (let li = 0; li < lanes.length; li += 1) {
        if (cpuGrid[li][step] !== 1) continue;
        const lc = lanes[li];
        if (!beats(lc, t.expectedOppLane)) continue;
        const isKeptStanding = normOriginMap
          ? startHasNote[li][step] === 1 && normOriginMap.byLane?.[lc]?.[step]?.kind === 'kept'
          : keptAt[li][step] === 1;
        if (isKeptStanding) {
          trapScore += Math.min(2.5, t.priority * 0.4);
        } else {
          trapScore += Math.min(1.5, t.priority * 0.25);
        }
      }
    }

    return { predClash, dodgeScore, trapScore };
  }

  function evaluateTricksterBaseline() {
    const colStats = new Array(gridSteps);
    const predStats = new Array(gridSteps);
    const rawSynA = new Int32Array(gridSteps);
    const rawSynB = new Int32Array(gridSteps);
    let clashSum = 0;
    let rawUnconCountA = 0;
    let rawUnconCountB = 0;
    let predClashSum = 0;
    let dodgeSum = 0;
    let trapSum = 0;

    for (let s = 0; s < gridSteps; s += 1) {
      const st = computeColumnStats(oppNotesAtStep, cpuGrid, lanes, s);
      colStats[s] = st;
      rawSynA[s] = st.rawSynA;
      rawSynB[s] = st.rawSynB;
      clashSum += st.clashMargin;
      rawUnconCountA += st.unconA;
      rawUnconCountB += st.unconB;

      const pred = scoreTricksterPredictionAtStep(s, st, null);
      predStats[s] = pred;
      predClashSum += pred.predClash;
      dodgeSum += pred.dodgeScore;
      trapSum += pred.trapScore;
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

    const showtimeBonus = computeShowtimeHeuristic({
      showtimeCtx,
      persona,
      weights,
      cpuGrid,
      kickLaneIdx,
      baseColStats: colStats,
      startBeat4Count,
    });
    const showcaseBonus = computeShowcaseHeuristic({
      showcaseCtx,
      persona,
      cpuGrid,
      startGrid,
      lanes,
      oppNotesAtStep,
      oppEnergy,
      baseColStats: colStats,
    });
    const callResponseBonus = computeCallResponseHeuristic({
      callResponseCtx,
      persona,
      cpuGrid,
      startGrid,
      lanes,
    });

    const score =
      weights.wClash * clashSum +
      unconSum +
      weights.wSynergy * synDiff +
      weights.wSyncopation * (syncopation + variety) +
      weights.wConsistency * consistency +
      weights.wCarry * carry +
      weights.wPredictClash * predClashSum +
      weights.wDodge * dodgeSum +
      weights.wTrap * trapSum +
      showtimeBonus +
      showcaseBonus +
      callResponseBonus;

    return {
      colStats,
      predStats,
      rawSynA,
      rawSynB,
      clashSum,
      rawUnconCountA,
      rawUnconCountB,
      predClashSum,
      dodgeSum,
      trapSum,
      laneCounts,
      totalNotes,
      score,
    };
  }

  while (currentEdits.length < MAX_EDITS_PER_TURN) {
    const base = evaluateTricksterBaseline();
    const currentHasAnswerEdit = callResponseCtx.isAnswerRound && currentEdits.some(isCallResponseAnswerEdit);
    let slidesUsed = 0;
    for (let ei = 0; ei < currentEdits.length; ei += 1) {
      if (currentEdits[ei].type === 'slide') slidesUsed += 1;
    }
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
          stepCandidates.push({
            type: 'add',
            lane,
            step,
            li,
            minNewCost: getCandidateMinNewCost(
              { type: 'add', lane, step },
              addCost,
              showtimeCtx,
              callResponseCtx,
              currentHasAnswerEdit,
            ),
          });
        } else {
          const isBreakZoneSlide =
            showtimeCtx.isShowtime &&
            showtimeCtx.phase === 'break' &&
            showtimeCtx.breakZoneSteps.includes(step);
          const isFillSlide =
            showtimeCtx.isShowtime &&
            (showtimeCtx.fillZoneSteps.includes(step - 1) ||
              showtimeCtx.fillZoneSteps.includes(step + 1));
          const isShowcaseHotSlide =
            showcaseCtx.isShowcase &&
            (showcaseCtx.hotBeatSteps.includes(step - 1) ||
              showcaseCtx.hotBeatSteps.includes(step + 1) ||
              showcaseCtx.selfCardStepsSet[step - 1] === true ||
              showcaseCtx.selfCardStepsSet[step + 1] === true);
          const isThreatOrCaught =
            predictedTargetAtStep[step].some((t) => t.selfLane === lane) ||
            base.colStats[step].netB < 0 ||
            isBreakZoneSlide ||
            isFillSlide ||
            isShowcaseHotSlide;
          if (slidesUsed < 2 && isThreatOrCaught) {
            if (step - 1 >= 0 && row[step - 1] === 0) {
              stepCandidates.push({
                type: 'slide',
                lane,
                fromStep: step,
                toStep: step - 1,
                li,
                minNewCost: getCandidateMinNewCost(
                  { type: 'slide', lane, fromStep: step, toStep: step - 1 },
                  EDIT_COSTS.slide,
                  showtimeCtx,
                  callResponseCtx,
                  currentHasAnswerEdit,
                ),
              });
            }
            if (step + 1 < gridSteps && row[step + 1] === 0) {
              stepCandidates.push({
                type: 'slide',
                lane,
                fromStep: step,
                toStep: step + 1,
                li,
                minNewCost: getCandidateMinNewCost(
                  { type: 'slide', lane, fromStep: step, toStep: step + 1 },
                  EDIT_COSTS.slide,
                  showtimeCtx,
                  callResponseCtx,
                  currentHasAnswerEdit,
                ),
              });
            }
          }
          stepCandidates.push({ type: 'mute', lane, step, li, minNewCost: EDIT_COSTS.mute ?? 0 });
        }

        for (const cand of stepCandidates) {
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
            candKeptCount = cand.type === 'add' ? currentNorm.keptCount : currentNorm.keptCount - 1;
            candMutedCount = currentNorm.originMap.muted.length + (cand.type === 'mute' ? 1 : 0);
          } else {
            const rawCand =
              cand.type === 'slide'
                ? { type: 'slide', lane: cand.lane, fromStep: cand.fromStep, toStep: cand.toStep }
                : { type: cand.type, lane: cand.lane, step: cand.step };
            norm = normalizeEdits(startPattern, currentEdits.concat(rawCand), ownEnergy, {
              gridSteps,
              lanes,
              maxNotesPerPlayer,
              getEditCost: createRulesetEditCostFnForView(view),
            });
            if (!norm.ok) continue;
            candCost = norm.cost;
            candM = norm.m;
            candKeptCount = norm.keptCount;
            candMutedCount = norm.originMap.muted.length;
          }

          let s1;
          let s2 = -1;
          let totalNotesDelta = 0;
          let prevKept1 = 0;
          let prevSlid1 = 0;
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
            prevKept1 = keptAt[li][s1];
            keptAt[li][s1] = 0;
          } else {
            row[cand.fromStep] = 0;
            row[cand.toStep] = 1;
            s1 = cand.fromStep;
            s2 = cand.toStep;
            prevKept1 = keptAt[li][s1];
            prevSlid1 = slidAwayFrom[li][s1];
            keptAt[li][s1] = 0;
            if (startHasNote[li][s1] === 1) {
              slidAwayFrom[li][s1] = 1;
            }
          }

          const originForPred = norm ? norm.originMap : null;
          const st1 = computeColumnStats(oppNotesAtStep, cpuGrid, lanes, s1);
          const old1 = base.colStats[s1];

          let clashSum = base.clashSum - old1.clashMargin + st1.clashMargin;
          let rawUnconCountA = base.rawUnconCountA - old1.unconA + st1.unconA;
          let rawUnconCountB = base.rawUnconCountB - old1.unconB + st1.unconB;
          const prevSynA1 = base.rawSynA[s1];
          const prevSynB1 = base.rawSynB[s1];
          base.rawSynA[s1] = st1.rawSynA;
          base.rawSynB[s1] = st1.rawSynB;

          let st2 = null;
          let prevSynA2 = 0;
          let prevSynB2 = 0;
          if (s2 !== -1) {
            st2 = computeColumnStats(oppNotesAtStep, cpuGrid, lanes, s2);
            const old2 = base.colStats[s2];
            clashSum = clashSum - old2.clashMargin + st2.clashMargin;
            rawUnconCountA = rawUnconCountA - old2.unconA + st2.unconA;
            rawUnconCountB = rawUnconCountB - old2.unconB + st2.unconB;
            prevSynA2 = base.rawSynA[s2];
            prevSynB2 = base.rawSynB[s2];
            base.rawSynA[s2] = st2.rawSynA;
            base.rawSynB[s2] = st2.rawSynB;
          }

          let predClashSum = 0;
          let dodgeSum = 0;
          let trapSum = 0;
          if (originForPred) {
            for (const ps of predictedTargetSteps) {
              const colSt = ps === s1 ? st1 : ps === s2 ? st2 : base.colStats[ps];
              const p = scoreTricksterPredictionAtStep(ps, colSt, originForPred);
              predClashSum += p.predClash;
              dodgeSum += p.dodgeScore;
              trapSum += p.trapScore;
            }
          } else {
            const p1 = scoreTricksterPredictionAtStep(s1, st1, null);
            const oldP1 = base.predStats[s1];
            predClashSum = base.predClashSum - oldP1.predClash + p1.predClash;
            dodgeSum = base.dodgeSum - oldP1.dodgeScore + p1.dodgeScore;
            trapSum = base.trapSum - oldP1.trapScore + p1.trapScore;
            if (s2 !== -1) {
              const p2 = scoreTricksterPredictionAtStep(s2, st2, null);
              const oldP2 = base.predStats[s2];
              predClashSum = predClashSum - oldP2.predClash + p2.predClash;
              dodgeSum = dodgeSum - oldP2.dodgeScore + p2.dodgeScore;
              trapSum = trapSum - oldP2.trapScore + p2.trapScore;
            }
          }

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
          const showtimeBonus = computeShowtimeHeuristic({
            showtimeCtx,
            persona,
            weights,
            cpuGrid,
            kickLaneIdx,
            baseColStats: base.colStats,
            s1,
            st1,
            s2,
            st2,
            startBeat4Count,
          });
          const showcaseBonus = computeShowcaseHeuristic({
            showcaseCtx,
            persona,
            cpuGrid,
            startGrid,
            lanes,
            oppNotesAtStep,
            oppEnergy,
            baseColStats: base.colStats,
            s1,
            st1,
            s2,
            st2,
          });
          const callResponseBonus = computeCallResponseHeuristic({
            callResponseCtx,
            persona,
            cpuGrid,
            startGrid,
            lanes,
          });
          const candScore =
            weights.wClash * clashSum +
            unconSum +
            weights.wSynergy * synDiff +
            weights.wSyncopation * (syncopation + variety) +
            weights.wConsistency * consistency +
            weights.wCarry * carry +
            weights.wPredictClash * predClashSum +
            weights.wDodge * dodgeSum +
            weights.wTrap * trapSum +
            showtimeBonus +
            showcaseBonus +
            callResponseBonus;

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
            keptAt[li][s1] = prevKept1;
          } else {
            row[cand.fromStep] = 1;
            row[cand.toStep] = 0;
            keptAt[li][s1] = prevKept1;
            slidAwayFrom[li][s1] = prevSlid1;
          }

          const delta = candScore - base.score;
          if (delta <= FLOAT_SCORE_EPS) continue;

          if (
            bestCandidate === null ||
            delta > bestDelta + FLOAT_SCORE_EPS ||
            (Math.abs(delta - bestDelta) <= FLOAT_SCORE_EPS &&
              compareEditTieBreak(cand, bestCandidate) < 0)
          ) {
            bestCandidate = cand;
            bestNorm = norm;
            bestDelta = delta;
          }
        }
      }
    }

    if (!bestCandidate || bestDelta <= FLOAT_SCORE_EPS) break;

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
        getEditCost: createRulesetEditCostFnForView(view),
      });

    if (!committedNorm.ok) break;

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

    // Sync keptAt & slidAwayFrom from authoritative originMap for the affected lane.
    const affectedLane = bestCandidate.lane;
    const laneEntries = committedNorm.originMap?.byLane?.[affectedLane] ?? {};
    keptAt[bestCandidate.li].fill(0);
    slidAwayFrom[bestCandidate.li].fill(0);
    for (let s = 0; s < gridSteps; s += 1) {
      const entry = laneEntries[s];
      if (entry?.kind === 'kept') {
        keptAt[bestCandidate.li][s] = 1;
      } else if (entry?.kind === 'slid' && Number.isInteger(entry.origStep)) {
        slidAwayFrom[bestCandidate.li][entry.origStep] = 1;
      }
    }
  }

  const finalEdits = selectCpuTokenEdit({
    view,
    persona,
    startPattern,
    currentNorm,
    oppNotesAtStep,
    gridSteps,
    lanes,
    maxNotesPerPlayer,
    showtimeCtx,
    showcaseCtx,
    callResponseCtx,
  });

  return {
    edits: finalEdits,
    announcedTargetColumns: [],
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
  if (persona.id === 'mirror') {
    return computeMirrorEdits(view, persona, options);
  }
  if (persona.id === 'trickster') {
    return computeTricksterEdits(view, persona, options);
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
