/**
 * Pure Groove Showcase curated ruleset (`ruleset: 'showcase'`).
 *
 * 8-round match with:
 *   - 2 public Rhythm Cards dealt per player (+3 once per card when all card steps
 *     have >= 1 resolved note without suffering a losing clash on any card step).
 *   - Moving 2-round Hot Beat (`0..3`, i.e. 4-step beat spotlight): +1 per won clash
 *     or qualifying capped Synergy column inside the active Hot Beat, capped at +3/round.
 *
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock reads, zero Math.random().
 */

import { createRng } from '../rng.js';
import { RHYTHM_CARD_ORDER, getRhythmCard, isValidRhythmCardId } from '../rhythmCards.js';

export const SHOWCASE_CARD_BONUS = 3;
export const SHOWCASE_MAX_HOT_BEAT_BONUS = 3;
export const SHOWCASE_CARDS_PER_PLAYER = 2;

const SUBSET_PAIR_A = 'backbeat_anchor';
const SUBSET_PAIR_B = 'four_on_floor';

const ALLOWED_SHOWCASE_RULE_OPTIONS = Object.freeze([
  'cardsA',
  'cardsB',
  'hotBeatSchedule',
]);

function throwBadRuleOptions(message) {
  throw Object.assign(new RangeError(`bad_rule_options: ${message}`), {
    code: 'bad_rule_options',
  });
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function validateCardHand(rawHand, label) {
  if (!Array.isArray(rawHand) || rawHand.length !== SHOWCASE_CARDS_PER_PLAYER) {
    throwBadRuleOptions(`${label} must be an array of ${SHOWCASE_CARDS_PER_PLAYER} card IDs`);
  }
  const seen = Object.create(null);
  const out = [];
  for (let i = 0; i < rawHand.length; i += 1) {
    const id = rawHand[i];
    if (!isValidRhythmCardId(id)) {
      throwBadRuleOptions(`${label}[${i}] has unknown card ID "${String(id)}"`);
    }
    if (seen[id]) {
      throwBadRuleOptions(`${label} contains duplicate card ID "${id}"`);
    }
    seen[id] = true;
    out.push(id);
  }
  return out;
}

function validateHotBeatSchedule(rawSchedule) {
  if (!Array.isArray(rawSchedule) || rawSchedule.length !== 4) {
    throwBadRuleOptions('hotBeatSchedule must be an array of 4 beat indices (0..3)');
  }
  const seen = Object.create(null);
  const out = [];
  for (let i = 0; i < rawSchedule.length; i += 1) {
    const beat = rawSchedule[i];
    if (!Number.isInteger(beat) || beat < 0 || beat > 3) {
      throwBadRuleOptions(`hotBeatSchedule[${i}] must be an integer in 0..3`);
    }
    if (seen[beat]) {
      throwBadRuleOptions(`hotBeatSchedule[${i}] repeats beat ${beat}; all 4 beats must move`);
    }
    seen[beat] = true;
    out.push(beat);
  }
  return out;
}

function isSubsetStarterPair(idA, idB) {
  return (idA === SUBSET_PAIR_A && idB === SUBSET_PAIR_B) || (idA === SUBSET_PAIR_B && idB === SUBSET_PAIR_A);
}

function dealTwoDistinctCards(rng) {
  const first = rng.pick(RHYTHM_CARD_ORDER);
  const secondPool = [];
  for (let i = 0; i < RHYTHM_CARD_ORDER.length; i += 1) {
    const candidate = RHYTHM_CARD_ORDER[i];
    if (candidate === first) continue;
    if (isSubsetStarterPair(first, candidate)) continue;
    secondPool.push(candidate);
  }
  const second = rng.pick(secondPool);
  return [first, second];
}

function dealHotBeatSchedule(rng) {
  const beats = [0, 1, 2, 3];
  for (let i = beats.length - 1; i > 0; i -= 1) {
    const j = rng.nextInt(0, i);
    const tmp = beats[i];
    beats[i] = beats[j];
    beats[j] = tmp;
  }
  return beats;
}

/**
 * Returns `[b*4, b*4+1, b*4+2, b*4+3]` for beat `0..3`, or `[]` when `hotBeat` is null.
 * @param {number | null | undefined} hotBeat
 * @returns {number[]}
 */
export function getHotBeatSteps(hotBeat) {
  if (!Number.isInteger(hotBeat) || hotBeat < 0 || hotBeat > 3) {
    return [];
  }
  const base = hotBeat * 4;
  return [base, base + 1, base + 2, base + 3];
}

/**
 * Resolves active & next Hot Beat metadata for `(turn, isSuddenDeath)` from a 4-window schedule.
 *
 * @param {readonly number[]} hotBeatSchedule
 * @param {number} turn
 * @param {boolean} [isSuddenDeath=false]
 */
export function getShowcaseWindowInfo(hotBeatSchedule, turn, isSuddenDeath = false) {
  const schedule = Array.isArray(hotBeatSchedule) && hotBeatSchedule.length === 4
    ? hotBeatSchedule.slice()
    : [0, 1, 2, 3];

  if (Boolean(isSuddenDeath) || !Number.isInteger(turn) || turn < 1 || turn > 8) {
    return {
      hotBeat: null,
      hotBeatSteps: [],
      nextHotBeat: null,
      hotBeatSchedule: schedule,
    };
  }

  const windowIdx = Math.floor((turn - 1) / 2);
  const hotBeat = schedule[windowIdx];
  const nextHotBeat = windowIdx + 1 < schedule.length ? schedule[windowIdx + 1] : null;
  return {
    hotBeat,
    hotBeatSteps: getHotBeatSteps(hotBeat),
    nextHotBeat,
    hotBeatSchedule: schedule,
  };
}

function buildShowcaseStateEnvelope({
  turn = 1,
  isSuddenDeath = false,
  hotBeatSchedule,
  cards,
  completedCards,
}) {
  const win = getShowcaseWindowInfo(hotBeatSchedule, turn, isSuddenDeath);
  const cardsA = Array.isArray(cards?.A) ? cards.A.slice() : [];
  const cardsB = Array.isArray(cards?.B) ? cards.B.slice() : [];
  const compA = Array.isArray(completedCards?.A) ? completedCards.A.slice() : [];
  const compB = Array.isArray(completedCards?.B) ? completedCards.B.slice() : [];

  return {
    id: 'showcase',
    turn: Number.isInteger(turn) ? turn : 1,
    isSuddenDeath: Boolean(isSuddenDeath),
    hotBeat: win.hotBeat,
    hotBeatSteps: win.hotBeatSteps,
    nextHotBeat: win.nextHotBeat,
    hotBeatSchedule: win.hotBeatSchedule,
    cards: { A: cardsA, B: cardsB },
    completedCards: { A: compA, B: compB },
    A: { cards: cardsA.slice(), completedCards: compA.slice() },
    B: { cards: cardsB.slice(), completedCards: compB.slice() },
  };
}

function readPlayerArray(rs, key, player) {
  const arr = rs?.[player]?.[key] ?? rs?.[key]?.[player];
  return Array.isArray(arr) ? arr.slice() : [];
}

/**
 * Deterministically creates initial Groove Showcase rule state from `config.seed`
 * and optional validated `config.ruleOptions`.
 *
 * @param {object} [config]
 */
export function createShowcaseRuleState(config = {}) {
  const rawOptions = config?.ruleOptions;
  if (rawOptions !== undefined && rawOptions !== null && !isPlainObject(rawOptions)) {
    throwBadRuleOptions('ruleOptions must be a plain object');
  }
  const opts = rawOptions ?? {};
  for (const key of Object.keys(opts)) {
    if (!ALLOWED_SHOWCASE_RULE_OPTIONS.includes(key)) {
      throwBadRuleOptions(`Unknown Showcase ruleOption "${key}"`);
    }
  }

  const cardsA = opts.cardsA !== undefined ? validateCardHand(opts.cardsA, 'cardsA') : null;
  const cardsB = opts.cardsB !== undefined ? validateCardHand(opts.cardsB, 'cardsB') : null;
  const schedule =
    opts.hotBeatSchedule !== undefined ? validateHotBeatSchedule(opts.hotBeatSchedule) : null;

  const seed = Number.isInteger(config?.seed) ? config.seed : 1;
  const rng = createRng(seed);

  const dealtA = dealTwoDistinctCards(rng);
  const dealtB = dealTwoDistinctCards(rng);
  const dealtSchedule = dealHotBeatSchedule(rng);

  return buildShowcaseStateEnvelope({
    turn: Number.isInteger(config?.turn) ? config.turn : 1,
    isSuddenDeath: Boolean(config?.isSuddenDeath),
    hotBeatSchedule: schedule ?? dealtSchedule,
    cards: {
      A: cardsA ?? dealtA,
      B: cardsB ?? dealtB,
    },
    completedCards: { A: [], B: [] },
  });
}

/**
 * Synchronizes `match.ruleState` to `(turn, isSuddenDeath)` at round transitions.
 */
export function syncShowcaseRuleStateForTurn(ruleState, turn, isSuddenDeath = false) {
  return buildShowcaseStateEnvelope({
    turn,
    isSuddenDeath,
    hotBeatSchedule: ruleState?.hotBeatSchedule,
    cards: {
      A: readPlayerArray(ruleState, 'cards', 'A'),
      B: readPlayerArray(ruleState, 'cards', 'B'),
    },
    completedCards: {
      A: readPlayerArray(ruleState, 'completedCards', 'A'),
      B: readPlayerArray(ruleState, 'completedCards', 'B'),
    },
  });
}

/**
 * Projects Groove Showcase `ruleView` for `viewFor(match, playerId)`.
 * All Rhythm Cards and Hot Beat windows are public by design.
 */
export function projectShowcaseRuleView(match, playerId = null) {
  const rs = match?.ruleState ?? createShowcaseRuleState({ seed: match?.config?.seed ?? 1 });
  const view = buildShowcaseStateEnvelope({
    turn: match?.turn ?? 1,
    isSuddenDeath: Boolean(match?.isSuddenDeath),
    hotBeatSchedule: rs.hotBeatSchedule,
    cards: {
      A: readPlayerArray(rs, 'cards', 'A'),
      B: readPlayerArray(rs, 'cards', 'B'),
    },
    completedCards: {
      A: readPlayerArray(rs, 'completedCards', 'A'),
      B: readPlayerArray(rs, 'completedCards', 'B'),
    },
  });
  if (playerId === 'A' || playerId === 'B') {
    const oppId = playerId === 'A' ? 'B' : 'A';
    view.selfCards = view[playerId].cards.slice();
    view.oppCards = view[oppId].cards.slice();
    view.selfCompletedCards = view[playerId].completedCards.slice();
    view.oppCompletedCards = view[oppId].completedCards.slice();
  }
  return view;
}

function patternHasAnyNoteAtStep(pattern, step) {
  if (!pattern || typeof pattern !== 'object') return false;
  const lanes = Object.keys(pattern);
  for (let i = 0; i < lanes.length; i += 1) {
    const steps = pattern[lanes[i]];
    if (Array.isArray(steps) && steps.includes(step)) {
      return true;
    }
  }
  return false;
}

function hasActiveEditAtStep(originMap, step) {
  const byLane = originMap?.byLane;
  if (!byLane || typeof byLane !== 'object') return false;
  const lanes = Object.keys(byLane);
  for (let i = 0; i < lanes.length; i += 1) {
    const entry = byLane[lanes[i]]?.[step];
    if (entry && (entry.kind === 'added' || entry.kind === 'slid')) {
      return true;
    }
  }
  return false;
}

/**
 * Evaluates Groove Showcase Card Completion (`+3` once per card) and Hot Beat (`+1` per
 * qualifying column inside active `hotBeatSteps`, capped at `+3` per round) at Reveal.
 */
export function resolveShowcaseTurn(
  match,
  { columns, nowA, nowB, originMapA = null, originMapB = null },
) {
  const turn = match?.turn ?? 1;
  const isSuddenDeath = Boolean(match?.isSuddenDeath);
  const prevState = match?.ruleState ?? createShowcaseRuleState({ seed: match?.config?.seed ?? 1 });

  const cards = {
    A: readPlayerArray(prevState, 'cards', 'A'),
    B: readPlayerArray(prevState, 'cards', 'B'),
  };
  const completedCards = {
    A: readPlayerArray(prevState, 'completedCards', 'A'),
    B: readPlayerArray(prevState, 'completedCards', 'B'),
  };
  const win = getShowcaseWindowInfo(prevState.hotBeatSchedule, turn, isSuddenDeath);

  const bonusByPlayer = { A: 0, B: 0 };
  const ruleEvents = [];

  // 1. Rhythm Card Completion (+3 once per card when every step has >= 1 note, zero lost clash, and >= 1 active card-step edit)
  for (const player of ['A', 'B']) {
    const nowPat = player === 'A' ? nowA : nowB;
    const originMap = player === 'A' ? originMapA : originMapB;
    const playerCards = cards[player];
    const doneList = completedCards[player];

    for (let i = 0; i < playerCards.length; i += 1) {
      const cardId = playerCards[i];
      if (doneList.includes(cardId)) continue;
      const card = getRhythmCard(cardId);
      if (!card) continue;

      let complete = true;
      let hasActiveCardEdit = !originMap;
      for (let j = 0; j < card.steps.length; j += 1) {
        const step = card.steps[j];
        if (!patternHasAnyNoteAtStep(nowPat, step)) {
          complete = false;
          break;
        }
        const col = Array.isArray(columns) ? columns[step] : null;
        const oppNet = col ? (player === 'A' ? (col.netB ?? 0) : (col.netA ?? 0)) : 0;
        if (oppNet > 0) {
          complete = false;
          break;
        }
        if (originMap && hasActiveEditAtStep(originMap, step)) {
          hasActiveCardEdit = true;
        }
      }

      if (complete && hasActiveCardEdit) {
        doneList.push(cardId);
        bonusByPlayer[player] += SHOWCASE_CARD_BONUS;
        ruleEvents.push({
          type: 'card_completed',
          player,
          cardId,
          label: card.label,
          points: SHOWCASE_CARD_BONUS,
          steps: card.steps.slice(),
        });
      }
    }
  }

  // 2. Active Hot Beat (+1 per won clash or capped Synergy column in hotBeatSteps, capped at +3/round)
  if (!isSuddenDeath && win.hotBeatSteps.length > 0 && Array.isArray(columns)) {
    for (const player of ['A', 'B']) {
      const qualifyingSteps = [];
      for (let i = 0; i < win.hotBeatSteps.length; i += 1) {
        const step = win.hotBeatSteps[i];
        const col = columns[step];
        if (!col) continue;
        const netSelf = player === 'A' ? (col.netA ?? 0) : (col.netB ?? 0);
        const oppNet = player === 'A' ? (col.netB ?? 0) : (col.netA ?? 0);
        const synSelf = player === 'A' ? (col.synergyA ?? 0) : (col.synergyB ?? 0);
        if (netSelf > 0 || (synSelf > 0 && oppNet === 0)) {
          qualifyingSteps.push(step);
        }
      }
      if (qualifyingSteps.length > 0) {
        const awardedSteps = qualifyingSteps.slice(0, SHOWCASE_MAX_HOT_BEAT_BONUS);
        const pts = awardedSteps.length;
        bonusByPlayer[player] += pts;
        ruleEvents.push({
          type: 'hot_beat_bonus',
          player,
          hotBeat: win.hotBeat,
          points: pts,
          steps: awardedSteps,
        });
      }
    }
  }

  const nextRuleState = buildShowcaseStateEnvelope({
    turn,
    isSuddenDeath,
    hotBeatSchedule: win.hotBeatSchedule,
    cards,
    completedCards,
  });

  const ruleView = {
    ...buildShowcaseStateEnvelope({
      turn,
      isSuddenDeath,
      hotBeatSchedule: win.hotBeatSchedule,
      cards,
      completedCards,
    }),
    bonusByPlayer: { A: bonusByPlayer.A, B: bonusByPlayer.B },
    ruleEvents,
  };

  return {
    bonusByPlayer,
    ruleEvents,
    ruleState: nextRuleState,
    ruleView,
  };
}
