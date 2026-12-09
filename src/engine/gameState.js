/**
 * Pure immutable BeatBattle match state machine and blind `viewFor` projection.
 *
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock reads, plain JSON only.
 */

import {
  DEFAULT_GRID_STEPS,
  DEFAULT_RULESET_ID,
  DEFAULT_SPEED_ID,
  DEFAULT_TURNS_TOTAL,
  EDIT_COSTS,
  ENERGY_SCHEDULE,
  MAX_BEATBLOCKS_OPENING_NOTES,
  MAX_NOTES_PER_PLAYER,
  MAX_UNCONTESTED_COLUMNS,
  RULESETS,
  SOUND_LANES,
  STARTER_GROOVES,
  getSpeedPreset,
  isTokensEnabledByDefault,
} from '../config.js';
import {
  clonePattern,
  countPatternNotes,
  createEmptyPattern,
  normalizeEdits,
  validatePattern,
} from './edits.js';
import { applyTurnBonus, scoreTurn } from './scoring.js';
import {
  createShowtimeEditCostFn,
  createShowtimeRuleState,
  projectShowtimeRuleView,
  resolveShowtimeTurn,
  syncShowtimeRuleStateForTurn,
} from './rulesets/showtime.js';
import {
  createShowcaseRuleState,
  projectShowcaseRuleView,
  resolveShowcaseTurn,
  syncShowcaseRuleStateForTurn,
} from './rulesets/showcase.js';
import {
  createCallResponseEditCostFn,
  createCallResponseRuleState,
  projectCallResponseRuleView,
  resolveCallResponseTurn,
  syncCallResponseRuleStateForTurn,
} from './rulesets/callResponse.js';

function cloneJson(value) {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(cloneJson);
  }
  const out = {};
  for (const key of Object.keys(value)) {
    out[key] = cloneJson(value[key]);
  }
  return out;
}

function fail(code, message, extra = {}) {
  return {
    ok: false,
    code,
    error: { code, message, ...extra },
  };
}

function getMatchTokensEnabled(match) {
  return Boolean(match?.tokensEnabled ?? match?.config?.tokensEnabled ?? true);
}

const RULESET_HANDLERS = Object.freeze({
  classic: Object.freeze({
    createRuleState() {
      return { id: 'classic' };
    },
    projectRuleView(match) {
      return { id: match.ruleset ?? 'classic' };
    },
    getEditCostFn() {
      return null;
    },
    onTurnResolve(match) {
      return {
        bonusByPlayer: { A: 0, B: 0 },
        ruleState: cloneJson(match.ruleState ?? { id: 'classic' }),
        ruleView: { id: match.ruleset ?? 'classic' },
      };
    },
  }),
  showtime: Object.freeze({
    createRuleState(config) {
      return createShowtimeRuleState(config);
    },
    projectRuleView(match, playerId) {
      return projectShowtimeRuleView(match, playerId);
    },
    syncRuleStateForTurn(ruleState, turn, isSuddenDeath) {
      return syncShowtimeRuleStateForTurn(ruleState, turn, isSuddenDeath);
    },
    getEditCostFn(match) {
      return createShowtimeEditCostFn(match?.turn ?? 1, Boolean(match?.isSuddenDeath));
    },
    onTurnResolve(match, { scored, resA, resB }) {
      return resolveShowtimeTurn(match, {
        columns: scored.columns,
        prevA: match.players.A.pattern,
        prevB: match.players.B.pattern,
        nowA: resA.nextPattern,
        nowB: resB.nextPattern,
      });
    },
  }),
  showcase: Object.freeze({
    createRuleState(config) {
      return createShowcaseRuleState(config);
    },
    projectRuleView(match, playerId) {
      return projectShowcaseRuleView(match, playerId);
    },
    syncRuleStateForTurn(ruleState, turn, isSuddenDeath) {
      return syncShowcaseRuleStateForTurn(ruleState, turn, isSuddenDeath);
    },
    getEditCostFn() {
      return null;
    },
    onTurnResolve(match, { scored, resA, resB }) {
      return resolveShowcaseTurn(match, {
        columns: scored.columns,
        nowA: resA.nextPattern,
        nowB: resB.nextPattern,
        originMapA: resA.originMap,
        originMapB: resB.originMap,
      });
    },
  }),
  call_response: Object.freeze({
    createRuleState(config) {
      return createCallResponseRuleState(config);
    },
    projectRuleView(match, playerId) {
      return projectCallResponseRuleView(match, playerId);
    },
    syncRuleStateForTurn(ruleState, turn, isSuddenDeath) {
      return syncCallResponseRuleStateForTurn(ruleState, turn, isSuddenDeath);
    },
    getEditCostFn(match) {
      return createCallResponseEditCostFn(match?.turn ?? 1, Boolean(match?.isSuddenDeath));
    },
    onTurnResolve(match, { resA, resB }) {
      return resolveCallResponseTurn(match, {
        nowA: resA.nextPattern,
        nowB: resB.nextPattern,
        originMapA: resA.originMap,
        originMapB: resB.originMap,
      });
    },
  }),
});

function getRulesetHandler(rulesetId) {
  if (typeof rulesetId !== 'string' || !Object.hasOwn(RULESET_HANDLERS, rulesetId)) {
    const label = typeof rulesetId === 'string' ? `"${rulesetId}"` : `(${typeof rulesetId})`;
    throw Object.assign(
      new RangeError(`bad_ruleset: Unregistered ruleset ${label}`),
      { code: 'bad_ruleset' },
    );
  }
  return RULESET_HANDLERS[rulesetId];
}

function resolveRulesetId(rawRuleset) {
  const ruleset = rawRuleset === undefined ? DEFAULT_RULESET_ID : rawRuleset;
  if (
    typeof ruleset !== 'string' ||
    !Object.hasOwn(RULESETS, ruleset) ||
    !Object.hasOwn(RULESET_HANDLERS, ruleset)
  ) {
    const label = typeof ruleset === 'string' ? `"${ruleset}"` : `(${typeof ruleset})`;
    throw Object.assign(
      new RangeError(`bad_ruleset: Unknown ruleset ${label}`),
      { code: 'bad_ruleset' },
    );
  }
  return ruleset;
}

/**
 * Computes starting energy for `nextTurn` given unspent energy from the prior turn.
 *
 * @param {number} unspent
 * @param {number} nextTurn
 * @param {number} [turnsTotal=DEFAULT_TURNS_TOTAL]
 * @param {typeof ENERGY_SCHEDULE} [schedule=ENERGY_SCHEDULE]
 * @returns {number}
 */
export function computeTurnEnergy(
  unspent,
  nextTurn,
  turnsTotal = DEFAULT_TURNS_TOTAL,
  schedule = ENERGY_SCHEDULE,
) {
  let base;
  let cap;
  if (nextTurn <= 1) {
    base = schedule.baseEarly;
    cap = schedule.capEarly;
  } else if (nextTurn > turnsTotal) {
    base = schedule.suddenDeathBase;
    cap = schedule.suddenDeathCap;
  } else if (nextTurn > turnsTotal - schedule.lateTurnsCount) {
    base = schedule.baseLate;
    cap = schedule.capLate;
  } else {
    base = schedule.baseEarly;
    cap = schedule.capEarly;
  }
  const carryover = Math.min(schedule.maxCarryover, Math.max(0, unspent));
  return Math.min(cap, base + carryover);
}

function createInitialPlayerState(lanes, initialEnergy) {
  return {
    pattern: createEmptyPattern({ lanes }),
    openingPattern: createEmptyPattern({ lanes }),
    energy: initialEnergy,
    draftEdits: [],
    draftResult: null,
    locked: false,
    totalScore: 0,
    columnsWon: 0,
    musicalityTotal: 0,
  };
}

/**
 * Creates a new immutable match state in the `'opening'` phase.
 *
 * @param {{
 *   matchId?: string,
 *   mode?: string,
 *   personaId?: string,
 *   tokensEnabled?: boolean,
 *   ruleset?: string,
 *   seed?: number,
 *   speed?: string,
 *   bpm?: number,
 *   measuresPerTurn?: number,
 *   gridSteps?: number,
 *   lanes?: readonly string[],
 *   turnsTotal?: number,
 *   playWhenReady?: boolean,
 *   maxNotesPerPlayer?: number | null,
 *   maxUncontestedColumns?: number | null,
 * }} [config]
 */
export function createMatch(config = {}) {
  const ruleset = resolveRulesetId(config?.ruleset);
  const handler = getRulesetHandler(ruleset);
  const speed = config.speed ?? DEFAULT_SPEED_ID;
  const preset = getSpeedPreset(speed);
  const gridSteps = config.gridSteps ?? DEFAULT_GRID_STEPS;
  const lanes = Array.isArray(config.lanes) ? config.lanes.slice() : SOUND_LANES.slice();
  const turnsTotal = config.turnsTotal ?? DEFAULT_TURNS_TOTAL;
  const maxNotesPerPlayer =
    config.maxNotesPerPlayer === undefined ? MAX_NOTES_PER_PLAYER : config.maxNotesPerPlayer;
  const maxUncontestedColumns =
    config.maxUncontestedColumns === undefined
      ? MAX_UNCONTESTED_COLUMNS
      : config.maxUncontestedColumns;

  if (!Number.isInteger(gridSteps) || gridSteps <= 0) {
    throw new RangeError(`gridSteps must be a positive integer; got ${String(gridSteps)}`);
  }
  if (!Number.isInteger(turnsTotal) || turnsTotal <= 0) {
    throw new RangeError(`turnsTotal must be a positive integer; got ${String(turnsTotal)}`);
  }
  if (
    (ruleset === 'showtime' || ruleset === 'showcase' || ruleset === 'call_response') &&
    turnsTotal !== DEFAULT_TURNS_TOTAL
  ) {
    throw Object.assign(
      new RangeError(`bad_turns_total: ${ruleset} requires turnsTotal === ${DEFAULT_TURNS_TOTAL}; got ${String(turnsTotal)}`),
      { code: 'bad_turns_total' },
    );
  }
  if (ruleset !== 'showcase' && config.ruleOptions !== undefined && config.ruleOptions !== null) {
    throw Object.assign(
      new RangeError(`bad_rule_options: ruleOptions is not supported for ruleset "${ruleset}"`),
      { code: 'bad_rule_options' },
    );
  }
  if (
    maxNotesPerPlayer !== null &&
    (!Number.isInteger(maxNotesPerPlayer) || maxNotesPerPlayer <= 0)
  ) {
    throw new RangeError(
      `maxNotesPerPlayer must be null or a positive integer; got ${String(maxNotesPerPlayer)}`,
    );
  }
  if (
    maxUncontestedColumns !== null &&
    (!Number.isInteger(maxUncontestedColumns) || maxUncontestedColumns <= 0)
  ) {
    throw new RangeError(
      `maxUncontestedColumns must be null or a positive integer; got ${String(maxUncontestedColumns)}`,
    );
  }
  if (lanes.length === 0) {
    throw new RangeError('lanes must be a non-empty array');
  }
  for (const lane of lanes) {
    if (typeof lane !== 'string' || !Object.hasOwn(EDIT_COSTS.add, lane)) {
      throw new RangeError(`Unsupported lane "${String(lane)}" missing from EDIT_COSTS.add`);
    }
  }

  const tokensEnabled =
    config.tokensEnabled !== undefined
      ? Boolean(config.tokensEnabled)
      : typeof config.personaId === 'string'
        ? isTokensEnabledByDefault(config.personaId)
        : true;

  const normalizedConfig = {
    matchId: config.matchId ?? 'M_1',
    mode: config.mode ?? 'cpu',
    personaId: typeof config.personaId === 'string' ? config.personaId : null,
    tokensEnabled,
    ruleset,
    seed: config.seed ?? 1,
    speed: preset.id,
    bpm: config.bpm ?? preset.bpm,
    measuresPerTurn: config.measuresPerTurn ?? preset.measuresPerTurn,
    gridSteps,
    lanes,
    turnsTotal,
    playWhenReady: Boolean(config.playWhenReady),
    maxNotesPerPlayer,
    maxUncontestedColumns,
  };

  const r1Energy = computeTurnEnergy(0, 1, turnsTotal);

  return {
    config: normalizedConfig,
    tokensEnabled,
    ruleset,
    ruleState: handler.createRuleState(
      config.ruleOptions !== undefined
        ? { ...normalizedConfig, ruleOptions: config.ruleOptions }
        : normalizedConfig,
    ),
    phase: 'opening',
    turn: 1,
    isSuddenDeath: false,
    openingsApplied: false,
    players: {
      A: createInitialPlayerState(lanes, r1Energy),
      B: createInitialPlayerState(lanes, r1Energy),
    },
    revealedHistory: [],
    previousTurnResolution: null,
    winner: null,
    tieBreakReason: null,
  };
}

function resolveBeatBlocksOpening(bb, { gridSteps, lanes, maxNotes }) {
  if (!bb || typeof bb !== 'object' || Array.isArray(bb)) {
    return fail('bad_opening', 'BeatBlocks opening must be an object');
  }
  if (bb.overflow != null) {
    return fail('opening_overflow', 'BeatBlocks opening overflowed measure limit');
  }
  if (bb.measures !== 1) {
    return fail(
      'opening_wrong_measure_count',
      `BeatBlocks opening must have measures === 1 (got ${String(bb.measures)})`,
    );
  }
  if (!Array.isArray(bb.events)) {
    return fail('bad_opening', 'BeatBlocks opening must include an events array');
  }

  const seen = {};
  for (const lane of lanes) {
    seen[lane] = {};
  }

  const pattern = createEmptyPattern({ lanes });
  let noteCount = 0;

  for (let i = 0; i < bb.events.length; i += 1) {
    const ev = bb.events[i];
    if (!ev || typeof ev !== 'object') {
      return fail('bad_opening', `Invalid event at index ${i}`);
    }
    const lane = ev.sound ?? ev.lane;
    if (typeof lane !== 'string' || !lanes.includes(lane)) {
      return fail('bad_lane', `Unknown lane "${String(lane)}" in opening event ${i}`);
    }
    const { step } = ev;
    if (!Number.isInteger(step) || step < 0) {
      return fail('bad_step', `Invalid step ${String(step)} in opening event ${i}`);
    }
    if (step >= gridSteps) {
      return fail(
        'opening_wrong_measure_count',
        `BeatBlocks opening event at step ${step} exceeds 1-measure limit (${gridSteps} steps)`,
      );
    }
    if (!seen[lane][step]) {
      seen[lane][step] = true;
      pattern[lane].push(step);
      noteCount += 1;
    }
  }

  if (noteCount > maxNotes) {
    return fail(
      'opening_too_many_notes',
      `BeatBlocks opening has ${noteCount} notes (max ${maxNotes})`,
    );
  }

  for (const lane of lanes) {
    pattern[lane].sort((a, b) => a - b);
  }

  return { ok: true, pattern };
}

function resolveOpening(opening, { gridSteps, lanes, maxNotes = MAX_BEATBLOCKS_OPENING_NOTES }) {
  if (!opening || typeof opening !== 'object' || Array.isArray(opening)) {
    return fail('bad_opening', 'Opening must be a plain object');
  }

  if (opening.start === 'empty' || opening.kind === 'empty') {
    if (opening.starter !== undefined || opening.beatblocks !== undefined || opening.events !== undefined) {
      return fail('bad_opening', 'Empty opening cannot also specify starter or beatblocks fields');
    }
    return { ok: true, pattern: createEmptyPattern({ lanes }) };
  }

  if (opening.starter !== undefined && (opening.beatblocks !== undefined || opening.events !== undefined)) {
    return fail('bad_opening', 'Ambiguous opening cannot specify both starter and beatblocks');
  }

  if (typeof opening.starter === 'string') {
    const groove = Object.hasOwn(STARTER_GROOVES, opening.starter)
      ? STARTER_GROOVES[opening.starter]
      : null;
    if (!groove) {
      return fail('unknown_starter', `Unknown starter groove "${opening.starter}"`);
    }
    const validated = validatePattern(groove.pattern, { gridSteps, lanes });
    if (!validated.ok) {
      return fail(validated.error.code, validated.error.message);
    }
    return { ok: true, pattern: validated.pattern };
  }

  if (opening.beatblocks && typeof opening.beatblocks === 'object') {
    return resolveBeatBlocksOpening(opening.beatblocks, { gridSteps, lanes, maxNotes });
  }

  if (Array.isArray(opening.events) || opening.kind === 'beatblocks') {
    return resolveBeatBlocksOpening(opening, { gridSteps, lanes, maxNotes });
  }

  if (opening.pattern && typeof opening.pattern === 'object') {
    const validated = validatePattern(opening.pattern, { gridSteps, lanes });
    if (!validated.ok) {
      return fail(validated.error.code, validated.error.message);
    }
    const count = countPatternNotes(validated.pattern, lanes);
    if (count > maxNotes) {
      return fail(
        'opening_too_many_notes',
        `Opening pattern has ${count} notes (max ${maxNotes})`,
      );
    }
    return { ok: true, pattern: validated.pattern };
  }

  return fail('bad_opening', 'Unrecognized opening format');
}

/**
 * Applies symmetric Round 1 openings for players A and B and transitions
 * the match from `'opening'` to Round 1 `'planning'`.
 *
 * @param {object} match
 * @param {object} openingA
 * @param {object} openingB
 */
export function applyOpenings(match, openingA, openingB) {
  if (!match || match.phase !== 'opening' || match.openingsApplied) {
    return fail('openings_already_applied', 'Openings can only be applied once during opening phase');
  }

  const { gridSteps, lanes } = match.config;
  const resA = resolveOpening(openingA, { gridSteps, lanes });
  if (!resA.ok) {
    return fail(resA.error.code, resA.error.message, { player: 'A' });
  }
  const resB = resolveOpening(openingB, { gridSteps, lanes });
  if (!resB.ok) {
    return fail(resB.error.code, resB.error.message, { player: 'B' });
  }

  const nextMatch = cloneJson(match);
  nextMatch.phase = 'planning';
  nextMatch.openingsApplied = true;
  nextMatch.players.A.pattern = resA.pattern;
  nextMatch.players.A.openingPattern = clonePattern(resA.pattern, { lanes });
  nextMatch.players.B.pattern = resB.pattern;
  nextMatch.players.B.openingPattern = clonePattern(resB.pattern, { lanes });

  return { ok: true, match: nextMatch };
}

/**
 * Validates and stores a player's draft `edits[]` for the current planning round
 * without mutating prior state or exposing anything to the opponent.
 *
 * @param {object} match
 * @param {'A' | 'B'} playerId
 * @param {Array<object>} edits
 */
export function submitDraft(match, playerId, edits) {
  if (!match || match.phase !== 'planning') {
    return fail('bad_phase', `Cannot submit draft in phase "${String(match?.phase)}"`);
  }
  if (playerId !== 'A' && playerId !== 'B') {
    return fail('bad_player', `Invalid player "${String(playerId)}"`);
  }

  const player = match.players[playerId];
  if (player.locked) {
    return fail('locked', `Player ${playerId} has already locked in`);
  }

  const { gridSteps, lanes, maxNotesPerPlayer } = match.config;
  const tokensEnabled = getMatchTokensEnabled(match);
  const ruleset = match.ruleset ?? DEFAULT_RULESET_ID;
  const handler = getRulesetHandler(ruleset);
  const getEditCost = handler.getEditCostFn?.(match) ?? null;
  const normalized = normalizeEdits(player.pattern, edits, player.energy, {
    gridSteps,
    lanes,
    maxNotesPerPlayer,
    tokensEnabled,
    getEditCost,
  });
  if (!normalized.ok) {
    return {
      ok: false,
      code: normalized.error.code,
      error: normalized.error,
    };
  }

  const sanitizedEdits = normalized.normalizedEdits.length >= 0
    ? edits.map((edit) =>
        edit.type === 'slide'
          ? { type: 'slide', lane: edit.lane, fromStep: edit.fromStep, toStep: edit.toStep }
          : { type: edit.type, lane: edit.lane, step: edit.step },
      )
    : [];

  const nextMatch = cloneJson(match);
  nextMatch.players[playerId].draftEdits = sanitizedEdits;
  nextMatch.players[playerId].draftResult = normalized;

  return {
    ok: true,
    match: nextMatch,
    draft: cloneJson(normalized),
  };
}

/**
 * Clears a player's unsubmitted draft edits before Lock In.
 * Blocked with `{ ok: false, code: 'locked' }` after Lock In.
 *
 * @param {object} match
 * @param {'A' | 'B'} playerId
 */
export function revertDraft(match, playerId) {
  if (!match || match.phase !== 'planning') {
    return fail('bad_phase', `Cannot revert draft in phase "${String(match?.phase)}"`);
  }
  if (playerId !== 'A' && playerId !== 'B') {
    return fail('bad_player', `Invalid player "${String(playerId)}"`);
  }

  if (match.players[playerId].locked) {
    return fail('locked', `Player ${playerId} cannot revert draft after Lock In`);
  }

  const nextMatch = cloneJson(match);
  nextMatch.players[playerId].draftEdits = [];
  nextMatch.players[playerId].draftResult = null;

  return { ok: true, match: nextMatch };
}

/**
 * Locks in a player's stored validated draft (`[]` if no draft was submitted).
 *
 * @param {object} match
 * @param {'A' | 'B'} playerId
 */
export function lockInTurn(match, playerId) {
  if (!match || match.phase !== 'planning') {
    return fail('bad_phase', `Cannot lock in during phase "${String(match?.phase)}"`);
  }
  if (playerId !== 'A' && playerId !== 'B') {
    return fail('bad_player', `Invalid player "${String(playerId)}"`);
  }

  const player = match.players[playerId];
  if (player.locked) {
    return fail('already_locked', `Player ${playerId} is already locked in`);
  }

  const { gridSteps, lanes, maxNotesPerPlayer } = match.config;
  const tokensEnabled = getMatchTokensEnabled(match);
  const ruleset = match.ruleset ?? DEFAULT_RULESET_ID;
  const handler = getRulesetHandler(ruleset);
  const getEditCost = handler.getEditCostFn?.(match) ?? null;
  const editsToLock = Array.isArray(player.draftEdits) ? player.draftEdits : [];
  const draftResult = normalizeEdits(player.pattern, editsToLock, player.energy, {
    gridSteps,
    lanes,
    maxNotesPerPlayer,
    tokensEnabled,
    getEditCost,
  });
  if (!draftResult.ok) {
    return {
      ok: false,
      code: draftResult.error.code,
      error: draftResult.error,
    };
  }

  const nextMatch = cloneJson(match);
  nextMatch.players[playerId].draftResult = draftResult;
  nextMatch.players[playerId].locked = true;

  return { ok: true, match: nextMatch };
}

/**
 * Resolves the current round once both players have locked in, producing a plain-JSON
 * `TurnResolution` and advancing to the next round, sudden death, or `'match_over'`.
 *
 * @param {object} match
 */
export function resolveTurn(match) {
  if (!match || match.phase !== 'planning') {
    return fail('bad_phase', `Cannot resolve turn in phase "${String(match?.phase)}"`);
  }
  const pA = match.players.A;
  const pB = match.players.B;
  if (!pA.locked || !pB.locked) {
    return fail('not_locked', 'Both players must lock in before resolving turn');
  }

  const { gridSteps, lanes, turnsTotal, maxNotesPerPlayer, maxUncontestedColumns } = match.config;
  const tokensEnabled = getMatchTokensEnabled(match);
  const ruleset = match.ruleset ?? DEFAULT_RULESET_ID;
  const handler = getRulesetHandler(ruleset);
  const resA = normalizeEdits(
    pA.pattern,
    Array.isArray(pA.draftEdits) ? pA.draftEdits : [],
    pA.energy,
    {
      gridSteps,
      lanes,
      maxNotesPerPlayer,
      tokensEnabled,
      getEditCost: handler.getEditCostFn?.(match) ?? null,
    },
  );
  if (!resA.ok) {
    return fail(resA.error.code, `Player A draft invalid at resolveTurn: ${resA.error.message}`, {
      player: 'A',
    });
  }
  const resB = normalizeEdits(
    pB.pattern,
    Array.isArray(pB.draftEdits) ? pB.draftEdits : [],
    pB.energy,
    {
      gridSteps,
      lanes,
      maxNotesPerPlayer,
      tokensEnabled,
      getEditCost: handler.getEditCostFn?.(match) ?? null,
    },
  );
  if (!resB.ok) {
    return fail(resB.error.code, `Player B draft invalid at resolveTurn: ${resB.error.message}`, {
      player: 'B',
    });
  }

  const scored = scoreTurn({
    turn: match.turn,
    prevA: pA.pattern,
    prevB: pB.pattern,
    nowA: resA.nextPattern,
    nowB: resB.nextPattern,
    originMapA: resA.originMap,
    originMapB: resB.originMap,
    mA: resA.m,
    mB: resB.m,
    keptCountA: resA.keptCount,
    keptCountB: resB.keptCount,
    gridSteps,
    lanes,
    maxUncontestedColumns,
    tokensA: resA.activeToken ?? null,
    tokensB: resB.activeToken ?? null,
  });

  const ruleOutcome = handler.onTurnResolve(match, {
    scored,
    resA,
    resB,
  });
  const finalTurnScore = applyTurnBonus(scored.turnScore, ruleOutcome.bonusByPlayer);

  const totalScoreA = pA.totalScore + finalTurnScore.A;
  const totalScoreB = pB.totalScore + finalTurnScore.B;

  // Columns won & musicality totals for tie-breaks cover regular Rounds 1..turnsTotal only.
  const isRegularRound = match.turn <= turnsTotal;
  const columnsWonA = pA.columnsWon + (isRegularRound ? scored.columnsWon.A : 0);
  const columnsWonB = pB.columnsWon + (isRegularRound ? scored.columnsWon.B : 0);
  const musicalityTotalA = pA.musicalityTotal + (isRegularRound ? scored.musicalityTotal.A : 0);
  const musicalityTotalB = pB.musicalityTotal + (isRegularRound ? scored.musicalityTotal.B : 0);

  let nextPhase = 'planning';
  let nextTurn = match.turn + 1;
  let nextIsSuddenDeath = false;
  let winner = null;
  let tieBreakReason = null;

  if (match.turn === turnsTotal) {
    if (totalScoreA !== totalScoreB) {
      nextPhase = 'match_over';
      winner = totalScoreA > totalScoreB ? 'A' : 'B';
      tieBreakReason = 'totalScore';
    } else if (columnsWonA !== columnsWonB) {
      nextPhase = 'match_over';
      winner = columnsWonA > columnsWonB ? 'A' : 'B';
      tieBreakReason = 'columnsWon';
    } else if (musicalityTotalA !== musicalityTotalB) {
      nextPhase = 'match_over';
      winner = musicalityTotalA > musicalityTotalB ? 'A' : 'B';
      tieBreakReason = 'musicalityTotal';
    } else {
      // Tied on all 3 criteria after turnsTotal -> 1 sudden-death round.
      nextPhase = 'planning';
      nextTurn = turnsTotal + 1;
      nextIsSuddenDeath = true;
    }
  } else if (match.turn > turnsTotal) {
    // Maximum 1 sudden-death round; resolve to winner or 'draw'.
    nextPhase = 'match_over';
    nextTurn = match.turn;
    nextIsSuddenDeath = true;
    if (totalScoreA !== totalScoreB) {
      winner = totalScoreA > totalScoreB ? 'A' : 'B';
      tieBreakReason = 'suddenDeath';
    } else {
      winner = 'draw';
      tieBreakReason = 'draw';
    }
  }

  const muteRefundPerNote = ENERGY_SCHEDULE.muteCarryoverRefund ?? 0;
  const mutedCountA = resA.originMap.muted.length;
  const mutedCountB = resB.originMap.muted.length;
  const netMutedCountA = Math.min(
    mutedCountA,
    Math.max(0, countPatternNotes(pA.pattern, lanes) - countPatternNotes(resA.nextPattern, lanes)),
  );
  const netMutedCountB = Math.min(
    mutedCountB,
    Math.max(0, countPatternNotes(pB.pattern, lanes) - countPatternNotes(resB.nextPattern, lanes)),
  );
  const muteCarryBonusA = netMutedCountA * muteRefundPerNote;
  const muteCarryBonusB = netMutedCountB * muteRefundPerNote;
  const unspentA = pA.energy - resA.cost;
  const unspentB = pB.energy - resB.cost;
  const energyNext =
    nextPhase === 'match_over'
      ? { A: 0, B: 0 }
      : {
          A: computeTurnEnergy(unspentA + muteCarryBonusA, nextTurn, turnsTotal),
          B: computeTurnEnergy(unspentB + muteCarryBonusB, nextTurn, turnsTotal),
        };

  const resolution = {
    turn: match.turn,
    isSuddenDeath: match.isSuddenDeath,
    tokensEnabled,
    ruleset,
    ruleView: cloneJson(ruleOutcome.ruleView),
    columns: scored.columns,
    readEvents: scored.readEvents,
    musicality: scored.musicality,
    tokens: {
      A: resA.activeToken ? cloneJson(resA.activeToken) : null,
      B: resB.activeToken ? cloneJson(resB.activeToken) : null,
    },
    edits: {
      A: {
        cost: resA.cost,
        m: resA.m,
        keptCount: resA.keptCount,
        mutedCount: mutedCountA,
        netMutedCount: netMutedCountA,
        normalizedEdits: cloneJson(resA.normalizedEdits),
      },
      B: {
        cost: resB.cost,
        m: resB.m,
        keptCount: resB.keptCount,
        mutedCount: mutedCountB,
        netMutedCount: netMutedCountB,
        normalizedEdits: cloneJson(resB.normalizedEdits),
      },
    },
    patterns: {
      A: clonePattern(resA.nextPattern, { lanes }),
      B: clonePattern(resB.nextPattern, { lanes }),
    },
    energyNext,
    turnScore: finalTurnScore,
    totalScore: { A: totalScoreA, B: totalScoreB },
    columnsWon: { A: columnsWonA, B: columnsWonB },
    musicalityTotal: { A: musicalityTotalA, B: musicalityTotalB },
    matchOver: nextPhase === 'match_over',
    winner,
    tieBreakReason,
  };

  const nextMatch = cloneJson(match);
  nextMatch.ruleset = ruleset;
  const stateTurn = nextPhase === 'match_over' ? match.turn : nextTurn;
  const stateIsSuddenDeath = nextPhase === 'match_over' ? match.isSuddenDeath : nextIsSuddenDeath;
  nextMatch.ruleState = cloneJson(
    handler.syncRuleStateForTurn
      ? handler.syncRuleStateForTurn(ruleOutcome.ruleState, stateTurn, stateIsSuddenDeath)
      : ruleOutcome.ruleState,
  );
  nextMatch.phase = nextPhase;
  nextMatch.turn = nextTurn;
  nextMatch.isSuddenDeath = nextIsSuddenDeath;
  nextMatch.winner = winner;
  nextMatch.tieBreakReason = tieBreakReason;
  nextMatch.previousTurnResolution = cloneJson(resolution);
  nextMatch.revealedHistory.push(cloneJson(resolution));

  nextMatch.players.A.pattern = clonePattern(resA.nextPattern, { lanes });
  nextMatch.players.A.energy = energyNext.A;
  nextMatch.players.A.draftEdits = [];
  nextMatch.players.A.draftResult = null;
  nextMatch.players.A.locked = false;
  nextMatch.players.A.totalScore = totalScoreA;
  nextMatch.players.A.columnsWon = columnsWonA;
  nextMatch.players.A.musicalityTotal = musicalityTotalA;

  nextMatch.players.B.pattern = clonePattern(resB.nextPattern, { lanes });
  nextMatch.players.B.energy = energyNext.B;
  nextMatch.players.B.draftEdits = [];
  nextMatch.players.B.draftResult = null;
  nextMatch.players.B.locked = false;
  nextMatch.players.B.totalScore = totalScoreB;
  nextMatch.players.B.columnsWon = columnsWonB;
  nextMatch.players.B.musicalityTotal = musicalityTotalB;

  return {
    ok: true,
    match: nextMatch,
    resolution,
  };
}

/**
 * Returns the strict blind projection of `match` for `playerId`, guaranteeing
 * opponent pending drafts and lock states are never exposed.
 *
 * @param {object} match
 * @param {'A' | 'B'} playerId
 */
export function viewFor(match, playerId) {
  if (playerId !== 'A' && playerId !== 'B') {
    throw new RangeError(`Invalid playerId "${String(playerId)}"`);
  }
  const oppId = playerId === 'A' ? 'B' : 'A';
  const own = match.players[playerId];
  const opp = match.players[oppId];
  const ruleset = match.ruleset ?? DEFAULT_RULESET_ID;
  const handler = getRulesetHandler(ruleset);

  return {
    turn: match.turn,
    turnsTotal: match.config.turnsTotal,
    gridSteps: match.config.gridSteps,
    lanes: match.config.lanes.slice(),
    ownPattern: clonePattern(own.pattern, { lanes: match.config.lanes }),
    ownEnergy: own.energy,
    oppRevealedPattern: clonePattern(opp.pattern, { lanes: match.config.lanes }),
    oppEnergy: opp.energy,
    revealedHistory: cloneJson(match.revealedHistory),
    previousTurnResolution: cloneJson(match.previousTurnResolution),
    tokensEnabled: getMatchTokensEnabled(match),
    ruleset,
    ruleView: cloneJson(handler.projectRuleView(match, playerId)),
  };
}
