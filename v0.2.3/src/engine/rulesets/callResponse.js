/**
 * Pure Call & Response curated ruleset (`ruleset: 'call_response'`).
 *
 * 8-round Trading Fours sparring:
 *   - After R2, R4, and R6 resolve, captures each opponent's resolved Beat 1–2
 *     (`steps 0..7`) onsets shifted `+8` (`steps 8..15`) into Answer Rounds R3, R5, and R7.
 *   - On Answer Rounds (R3/R5/R7, non-Sudden-Death):
 *       * First canonical `add` (`step in 8..15`) or `slide` (`toStep in 8..15`)
 *         receives a single `-1 ⚡` discount (min `0 ⚡`).
 *       * At Reveal: let `N = targetSteps.length`, `required = N >= 3 ? 3 : N`.
 *         If `N >= 1` and player hits `>= required` distinct `targetSteps`:
 *           - `+3` (`quality: 'answered'`) if `>= 1` matched step uses a lane absent
 *             from opponent's Call at `step - 8`.
 *           - `+1` (`quality: 'parrot'`) if matched steps use only exact Call lanes.
 *   - Clears stale targets after R3/R5/R7 resolve so R4/R6/R8 and Sudden Death are standard.
 *
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock reads, zero external imports.
 */

export const CALL_WINDOW_STEPS = Object.freeze([0, 1, 2, 3, 4, 5, 6, 7]);
export const ANSWER_WINDOW_STEPS = Object.freeze([8, 9, 10, 11, 12, 13, 14, 15]);
export const CALL_CAPTURE_ROUNDS = Object.freeze([2, 4, 6]);
export const ANSWER_ROUNDS = Object.freeze([3, 5, 7]);
export const CALL_RESPONSE_ANSWERED_BONUS = 3;
export const CALL_RESPONSE_PARROT_BONUS = 1;
export const CALL_RESPONSE_REQUIRED_CAP = 3;

const CANONICAL_LANES = Object.freeze(['kick', 'snare', 'hat']);

function createEmptyTargets() {
  return {
    targetSteps: [],
    targetLanesByStep: {},
  };
}

function cloneTargets(raw) {
  const targetSteps = Array.isArray(raw?.targetSteps)
    ? raw.targetSteps.filter((s) => Number.isInteger(s) && s >= 8 && s <= 15).slice()
    : [];
  const targetLanesByStep = {};
  if (raw?.targetLanesByStep && typeof raw.targetLanesByStep === 'object') {
    for (let i = 0; i < targetSteps.length; i += 1) {
      const s = targetSteps[i];
      const lanes = raw.targetLanesByStep[s];
      targetLanesByStep[s] = Array.isArray(lanes) ? lanes.slice() : [];
    }
  }
  return { targetSteps, targetLanesByStep };
}

/**
 * Returns true when `(turn, isSuddenDeath)` is an Answer Round (`R3`, `R5`, `R7`, not Sudden Death).
 * @param {number} turn
 * @param {boolean} [isSuddenDeath=false]
 * @returns {boolean}
 */
export function isCallResponseAnswerRound(turn, isSuddenDeath = false) {
  return !Boolean(isSuddenDeath) && (turn === 3 || turn === 5 || turn === 7);
}

/**
 * Returns true when `(turn, isSuddenDeath)` captures Beat 1–2 Call patterns (`R2`, `R4`, `R6`).
 * @param {number} turn
 * @param {boolean} [isSuddenDeath=false]
 * @returns {boolean}
 */
export function isCallResponseCaptureRound(turn, isSuddenDeath = false) {
  return !Boolean(isSuddenDeath) && (turn === 2 || turn === 4 || turn === 6);
}

/**
 * Returns true if `edit` is an Answer-window `add` (`step in 8..15`) or `slide` (`toStep in 8..15`).
 * @param {{ type?: string, step?: number, toStep?: number } | null | undefined} edit
 * @returns {boolean}
 */
export function isCallResponseAnswerEdit(edit) {
  if (!edit || typeof edit !== 'object') return false;
  if (edit.type === 'add') {
    return Number.isInteger(edit.step) && edit.step >= 8 && edit.step <= 15;
  }
  if (edit.type === 'slide') {
    return Number.isInteger(edit.toStep) && edit.toStep >= 8 && edit.toStep <= 15;
  }
  return false;
}

/**
 * Returns a fresh single-use `-1 ⚡` Answer-edit pricing closure for `normalizeEdits`,
 * or `null` when no Answer discount applies.
 *
 * IMPORTANT: Callers must create a fresh closure per `normalizeEdits` invocation so the
 * single-use discount state is never leaked across separate draft/player evaluations.
 *
 * @param {object | number | null | undefined} ruleViewOrTurn
 * @param {boolean} [isSuddenDeath=false]
 */
export function createCallResponseEditCostFn(ruleViewOrTurn, isSuddenDeath = false) {
  let isAnswer = false;
  if (ruleViewOrTurn && typeof ruleViewOrTurn === 'object') {
    if (ruleViewOrTurn.id !== undefined && ruleViewOrTurn.id !== 'call_response') {
      return null;
    }
    if (!ruleViewOrTurn.isAnswerRound || Boolean(ruleViewOrTurn.isSuddenDeath)) {
      return null;
    }
    if (
      Number.isInteger(ruleViewOrTurn.turn) &&
      !isCallResponseAnswerRound(ruleViewOrTurn.turn, Boolean(ruleViewOrTurn.isSuddenDeath))
    ) {
      return null;
    }
    isAnswer = true;
  } else if (Number.isInteger(ruleViewOrTurn)) {
    isAnswer = isCallResponseAnswerRound(ruleViewOrTurn, isSuddenDeath);
  }

  if (!isAnswer) {
    return null;
  }

  let discountUsed = false;
  return (edit, baseCost) => {
    if (!edit || typeof baseCost !== 'number' || !Number.isFinite(baseCost)) {
      return baseCost;
    }
    if (!discountUsed && isCallResponseAnswerEdit(edit)) {
      discountUsed = true;
      return Math.max(0, baseCost - 1);
    }
    return baseCost;
  };
}

function buildCallResponseStateEnvelope({ turn = 1, isSuddenDeath = false, targetsA, targetsB }) {
  const safeTurn = Number.isInteger(turn) ? turn : 1;
  const safeSD = Boolean(isSuddenDeath);
  const isAnswerRound = isCallResponseAnswerRound(safeTurn, safeSD);
  const safeA = isAnswerRound ? cloneTargets(targetsA) : createEmptyTargets();
  const safeB = isAnswerRound ? cloneTargets(targetsB) : createEmptyTargets();

  return {
    id: 'call_response',
    turn: safeTurn,
    isSuddenDeath: safeSD,
    isAnswerRound,
    callWindowSteps: CALL_WINDOW_STEPS.slice(),
    answerWindowSteps: isAnswerRound ? ANSWER_WINDOW_STEPS.slice() : [],
    A: safeA,
    B: safeB,
  };
}

/**
 * Creates initial Call & Response state for Round 1.
 * @param {object} [config]
 */
export function createCallResponseRuleState(config = {}) {
  return buildCallResponseStateEnvelope({
    turn: Number.isInteger(config?.turn) ? config.turn : 1,
    isSuddenDeath: Boolean(config?.isSuddenDeath),
    targetsA: createEmptyTargets(),
    targetsB: createEmptyTargets(),
  });
}

/**
 * Synchronizes `match.ruleState` to `(turn, isSuddenDeath)` at round transitions.
 * Preserves captured targets on Answer Rounds (`R3`, `R5`, `R7`) and clears stale
 * targets on non-Answer rounds and Sudden Death.
 */
export function syncCallResponseRuleStateForTurn(ruleState, turn, isSuddenDeath = false) {
  const isAnswer = isCallResponseAnswerRound(turn, isSuddenDeath);
  return buildCallResponseStateEnvelope({
    turn,
    isSuddenDeath,
    targetsA: isAnswer ? ruleState?.A : createEmptyTargets(),
    targetsB: isAnswer ? ruleState?.B : createEmptyTargets(),
  });
}

/**
 * Projects Call & Response `ruleView` for `viewFor(match, playerId)`.
 */
export function projectCallResponseRuleView(match, playerId = null) {
  const rs = match?.ruleState ?? createCallResponseRuleState();
  const view = buildCallResponseStateEnvelope({
    turn: match?.turn ?? 1,
    isSuddenDeath: Boolean(match?.isSuddenDeath),
    targetsA: rs.A,
    targetsB: rs.B,
  });
  if (playerId === 'A' || playerId === 'B') {
    view.selfTargetSteps = view[playerId].targetSteps.slice();
    view.selfTargetLanesByStep = cloneTargets(view[playerId]).targetLanesByStep;
  }
  return view;
}

/**
 * Extracts shifted `[8..15]` target steps and Call lanes from an opponent's resolved `[0..7]` pattern.
 *
 * @param {Record<string, readonly number[]>} oppPattern
 * @param {readonly string[]} [lanes=CANONICAL_LANES]
 */
export function extractCallTargetsFromOppPattern(oppPattern, lanes = CANONICAL_LANES) {
  const targetSteps = [];
  const targetLanesByStep = {};
  if (!oppPattern || typeof oppPattern !== 'object') {
    return { targetSteps, targetLanesByStep };
  }
  const activeLanes = Object.keys(oppPattern);
  const orderedLanes = lanes.filter((l) => activeLanes.includes(l));
  for (let i = 0; i < activeLanes.length; i += 1) {
    if (!orderedLanes.includes(activeLanes[i])) {
      orderedLanes.push(activeLanes[i]);
    }
  }

  for (let callStep = 0; callStep < 8; callStep += 1) {
    const presentLanes = [];
    for (let li = 0; li < orderedLanes.length; li += 1) {
      const lane = orderedLanes[li];
      const arr = oppPattern[lane];
      if (Array.isArray(arr) && arr.includes(callStep)) {
        presentLanes.push(lane);
      }
    }
    if (presentLanes.length > 0) {
      const answerStep = callStep + 8;
      targetSteps.push(answerStep);
      targetLanesByStep[answerStep] = presentLanes;
    }
  }

  return { targetSteps, targetLanesByStep };
}

function getNotesAtStep(pattern, step) {
  const present = [];
  if (!pattern || typeof pattern !== 'object') return present;
  const lanes = Object.keys(pattern);
  for (let i = 0; i < lanes.length; i += 1) {
    const lane = lanes[i];
    const arr = pattern[lane];
    if (Array.isArray(arr) && arr.includes(step)) {
      present.push(lane);
    }
  }
  return present;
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
 * Evaluates Call & Response Answer scoring on `R3`, `R5`, and `R7` and captures
 * opponent Beat 1–2 Call patterns after `R2`, `R4`, and `R6` resolve.
 */
export function resolveCallResponseTurn(
  match,
  { nowA, nowB, originMapA = null, originMapB = null },
) {
  const turn = match?.turn ?? 1;
  const isSuddenDeath = Boolean(match?.isSuddenDeath);
  const prevState = match?.ruleState ?? createCallResponseRuleState();

  const isAnswer = isCallResponseAnswerRound(turn, isSuddenDeath);
  const evalTargetsA = isAnswer ? cloneTargets(prevState.A) : createEmptyTargets();
  const evalTargetsB = isAnswer ? cloneTargets(prevState.B) : createEmptyTargets();

  const bonusByPlayer = { A: 0, B: 0 };
  const ruleEvents = [];

  if (isAnswer) {
    for (const player of ['A', 'B']) {
      const nowPat = player === 'A' ? nowA : nowB;
      const originMap = player === 'A' ? originMapA : originMapB;
      const targets = player === 'A' ? evalTargetsA : evalTargetsB;
      const targetSteps = targets.targetSteps;
      const totalTargets = targetSteps.length;
      if (totalTargets === 0) continue;

      const requiredMatches =
        totalTargets >= CALL_RESPONSE_REQUIRED_CAP ? CALL_RESPONSE_REQUIRED_CAP : totalTargets;
      const matchedSteps = [];
      const variedSteps = [];
      let activeMatchedCount = 0;

      for (let i = 0; i < targetSteps.length; i += 1) {
        const step = targetSteps[i];
        const selfLanes = getNotesAtStep(nowPat, step);
        if (selfLanes.length === 0) continue;
        matchedSteps.push(step);
        if (originMap && hasActiveEditAtStep(originMap, step)) {
          activeMatchedCount += 1;
        }
        const callLanes = targets.targetLanesByStep[step] ?? [];
        const hasVariedLane = selfLanes.some((lane) => !callLanes.includes(lane));
        if (hasVariedLane) {
          variedSteps.push(step);
        }
      }

      const hasActiveEngagement = !originMap || activeMatchedCount >= 1;
      if (hasActiveEngagement && matchedSteps.length >= requiredMatches) {
        const quality = variedSteps.length > 0 ? 'answered' : 'parrot';
        const points =
          quality === 'answered' ? CALL_RESPONSE_ANSWERED_BONUS : CALL_RESPONSE_PARROT_BONUS;
        bonusByPlayer[player] += points;
        ruleEvents.push({
          type: 'answer_bonus',
          player,
          points,
          quality,
          matchedSteps,
          variedSteps,
          targetSteps: targetSteps.slice(),
        });
      }
    }
  }

  // Capture Beat 1–2 Call after R2, R4, R6 for upcoming R3, R5, R7; clear otherwise.
  const isCapture = isCallResponseCaptureRound(turn, isSuddenDeath);
  const lanes = Array.isArray(match?.config?.lanes) ? match.config.lanes : CANONICAL_LANES;
  const nextTargetsA = isCapture
    ? extractCallTargetsFromOppPattern(nowB, lanes)
    : createEmptyTargets();
  const nextTargetsB = isCapture
    ? extractCallTargetsFromOppPattern(nowA, lanes)
    : createEmptyTargets();

  // Note: ruleState carries next-turn captured targets (if capture round) or empty targets;
  // gameState's syncRuleStateForTurn will promote them when turn advances to R3/R5/R7.
  const nextRuleState = {
    id: 'call_response',
    turn,
    isSuddenDeath,
    isAnswerRound: isAnswer,
    callWindowSteps: CALL_WINDOW_STEPS.slice(),
    answerWindowSteps: isAnswer ? ANSWER_WINDOW_STEPS.slice() : [],
    A: nextTargetsA,
    B: nextTargetsB,
  };

  const ruleView = {
    ...buildCallResponseStateEnvelope({
      turn,
      isSuddenDeath,
      targetsA: evalTargetsA,
      targetsB: evalTargetsB,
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
