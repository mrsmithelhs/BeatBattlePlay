/**
 * Pure DOM-free BeatBattle Match Driver.
 *
 * Coordinates `turnClock.js`, `MatchTransport`, `scheduler.js` (`onStepSchedule`),
 * `mixer.js`, and `kits` (`player: kitB`, `opponent: kitA`) with audio-timestamped
 * visual event queuing and `onRoundStarted` intent buffering.
 *
 * Zero DOM APIs; strictly uses async `transport.submitTurn` (never `stepTurnSync`).
 */

import {
  AUDIO_SCHEDULER_CONFIG,
  DEFAULT_GRID_STEPS,
  DEFAULT_SPEED_ID,
  DEFAULT_TURNS_TOTAL,
  MAX_NOTES_PER_PLAYER,
  SOUND_LANES,
  STARTER_GROOVES,
  STEPS_PER_BEAT,
} from '../config.js';
import {
  clonePattern,
  createEmptyPattern,
  normalizeEdits,
  normalizePattern,
  patternHasNote,
} from '../engine/edits.js';
import {
  createTurnClock,
  lockPlayer,
  setMatchOver,
  startPlanning,
  tick as tickClock,
} from '../engine/turnClock.js';
import {
  buildGridModel,
  slideGridNote,
  toggleGridCell,
} from './gridModel.js';

function resolveOpeningFallback(opening, { gridSteps, lanes }) {
  if (!opening || typeof opening !== 'object') {
    return createEmptyPattern({ lanes });
  }
  if (typeof opening.starter === 'string' && Object.hasOwn(STARTER_GROOVES, opening.starter)) {
    return normalizePattern(STARTER_GROOVES[opening.starter].pattern, { gridSteps, lanes });
  }
  if (opening.pattern && typeof opening.pattern === 'object') {
    return normalizePattern(opening.pattern, { gridSteps, lanes });
  }
  return createEmptyPattern({ lanes });
}

function playPatternStep(kit, pattern, step, time, lanes) {
  if (!kit || typeof kit.playSound !== 'function' || !pattern) return;
  for (const lane of lanes) {
    if (patternHasNote(pattern, lane, step)) {
      kit.playSound(lane, time);
    }
  }
}

const NON_RETRYABLE_SUBMIT_CODES = new Set([
  'stale_turn',
  'bad_phase',
  'not_connected',
  'duplicate_turn',
  'already_locked',
]);

function cloneJsonOrNull(value) {
  return value ?? null;
}

export function createMatchDriver({
  scheduler,
  mixer = null,
  kits = {},
  transport,
  getAudioTime = () => 0,
  scheduleAheadSec = AUDIO_SCHEDULER_CONFIG.scheduleAheadSec,
  onStateChange = null,
  onVisualEvent = null,
  onError = null,
} = {}) {
  if (!scheduler || typeof scheduler.start !== 'function') {
    throw new TypeError('createMatchDriver requires a valid scheduler');
  }
  if (!transport || typeof transport.connect !== 'function' || typeof transport.submitTurn !== 'function') {
    throw new TypeError('createMatchDriver requires a valid MatchTransport');
  }

  let matchToken = 0;
  let connectingToken = null;
  let active = false;
  let disposed = false;
  let lastConfig = null;

  let gridSteps = DEFAULT_GRID_STEPS;
  let lanes = SOUND_LANES.slice();
  let maxNotesPerPlayer = MAX_NOTES_PER_PLAYER;
  let speed = DEFAULT_SPEED_ID;
  let playWhenReady = false;

  let clock = null;
  let scheduledTurn = 0;
  let openingPatternA = createEmptyPattern({ lanes });
  let openingPatternB = createEmptyPattern({ lanes });
  let ownPattern = createEmptyPattern({ lanes });
  let oppPattern = createEmptyPattern({ lanes });
  let ownEnergy = 0;
  let oppEnergy = 0;
  let draftEdits = [];

  let submittedTurns = new Set();
  let submitAttemptsByTurn = new Map();
  const nonRetryableFailedTurns = new Set();
  let submissionInFlightTurn = null;
  const playerSucceededLockStepByTurn = new Map();
  const resolvedTurns = new Map();
  const cpuDelayStepsByTurn = new Map();

  // Visual state updated strictly when audio-timestamped queue drains in onFrame(nowTime)
  let visualQueue = [];
  const pendingRoundStartedByTurn = new Map();
  const drainedEnterPlanningTurns = new Set();
  let visiblePhase = 'idle';
  let visibleTurn = 0;
  let visibleStep = -1;
  let visibleCountIn = false;
  let visibleLocked = { A: false, B: false };
  let visibleOwnPattern = createEmptyPattern({ lanes });
  let visibleOppPattern = createEmptyPattern({ lanes });
  let visibleOwnEnergy = 0;
  let visibleOppEnergy = 0;
  let visibleIsSuddenDeath = false;
  let visibleAnnouncedTargetColumns = [];
  let visibleLastResolution = null;
  let lastError = null;
  let editError = null;

  const unsubRoundStarted = transport.onRoundStarted((payload) => {
    const isAlive = active || connectingToken === matchToken;
    if (!isAlive || !payload || !Number.isInteger(payload.turn)) return;
    if (drainedEnterPlanningTurns.has(payload.turn)) {
      applyRoundStartedToVisible(payload);
      emitState();
    } else {
      pendingRoundStartedByTurn.set(payload.turn, payload);
    }
    const meta = transport.getRoundMetadata?.();
    if (meta && Number.isInteger(meta.turn) && Number.isInteger(meta.cpuDelaySteps)) {
      cpuDelayStepsByTurn.set(meta.turn, meta.cpuDelaySteps);
    }
  });

  const unsubTurnResolved = transport.onTurnResolved((resolution) => {
    const isAlive = active || connectingToken === matchToken;
    if (!isAlive || !resolution || !Number.isInteger(resolution.turn)) return;
    resolvedTurns.set(resolution.turn, resolution);
  });

  function applyRoundStartedToVisible(payload) {
    visibleTurn = payload.turn;
    visibleIsSuddenDeath = Boolean(payload.isSuddenDeath);
    visibleOwnEnergy = payload.energy?.A ?? visibleOwnEnergy;
    visibleOppEnergy = payload.energy?.B ?? visibleOppEnergy;
    visibleAnnouncedTargetColumns = Array.isArray(payload.opponentIntent?.targetColumns)
      ? payload.opponentIntent.targetColumns.slice()
      : [];
  }

  function resetInternalState() {
    connectingToken = null;
    active = false;
    clock = null;
    scheduledTurn = 0;
    openingPatternA = createEmptyPattern({ lanes });
    openingPatternB = createEmptyPattern({ lanes });
    ownPattern = createEmptyPattern({ lanes });
    oppPattern = createEmptyPattern({ lanes });
    ownEnergy = 0;
    oppEnergy = 0;
    draftEdits = [];
    submittedTurns = new Set();
    submitAttemptsByTurn = new Map();
    nonRetryableFailedTurns.clear();
    submissionInFlightTurn = null;
    playerSucceededLockStepByTurn.clear();
    resolvedTurns.clear();
    cpuDelayStepsByTurn.clear();
    visualQueue = [];
    pendingRoundStartedByTurn.clear();
    drainedEnterPlanningTurns.clear();
    visiblePhase = 'idle';
    visibleTurn = 0;
    visibleStep = -1;
    visibleCountIn = false;
    visibleLocked = { A: false, B: false };
    visibleOwnPattern = createEmptyPattern({ lanes });
    visibleOppPattern = createEmptyPattern({ lanes });
    visibleOwnEnergy = 0;
    visibleOppEnergy = 0;
    visibleIsSuddenDeath = false;
    visibleAnnouncedTargetColumns = [];
    visibleLastResolution = null;
    lastError = null;
    editError = null;
  }

  function getWorkingPatternA() {
    const norm = normalizeEdits(ownPattern, draftEdits, ownEnergy, {
      gridSteps,
      lanes,
      maxNotesPerPlayer,
    });
    return norm.ok ? norm.nextPattern : ownPattern;
  }

  function getSnapshot() {
    return {
      active,
      speed,
      playWhenReady,
      phase: visiblePhase,
      clockPhase: clock?.phase ?? 'idle',
      turn: visibleTurn,
      scheduledTurn,
      isSuddenDeath: visibleIsSuddenDeath,
      step: visibleStep,
      countIn: visibleCountIn,
      locked: { ...visibleLocked },
      clockLocked: clock ? { ...clock.locked } : { A: false, B: false },
      ownPattern: clonePattern(visibleOwnPattern, { lanes }),
      oppPattern: clonePattern(visibleOppPattern, { lanes }),
      ownEnergy: visibleOwnEnergy,
      oppEnergy: visibleOppEnergy,
      draftEdits: draftEdits.slice(),
      announcedTargetColumns: visibleAnnouncedTargetColumns.slice(),
      lastResolution: visibleLastResolution,
      submissionInFlight: submissionInFlightTurn !== null,
      lastError,
      editError,
      resolvedTurnsCount: resolvedTurns.size,
      queuedVisualEvents: visualQueue.length,
    };
  }

  function emitState() {
    if (typeof onStateChange === 'function') {
      onStateChange(getSnapshot());
    }
  }

  function emitError(err) {
    lastError = err instanceof Error ? { code: err.code ?? 'error', message: err.message } : err;
    if (typeof onError === 'function') {
      onError(err);
    }
    emitState();
  }

  function emitEditError(err) {
    editError = err instanceof Error ? { code: err.code ?? 'error', message: err.message } : err;
    if (typeof onError === 'function') {
      onError(err);
    }
    emitState();
  }

  function pushVisualEvent(ev) {
    if (clock?.phase === 'match_over' && ev.type === 'step' && visualQueue.length >= 64) {
      return;
    }
    let idx = visualQueue.length;
    while (idx > 0 && visualQueue[idx - 1].time > ev.time) {
      idx -= 1;
    }
    visualQueue.splice(idx, 0, ev);
  }

  function submitTurnAsync(turn, editsToSend, playerLockStep, token) {
    if (submittedTurns.has(turn) || submissionInFlightTurn === turn) return;
    submittedTurns.add(turn);
    submitAttemptsByTurn.set(turn, (submitAttemptsByTurn.get(turn) ?? 0) + 1);
    submissionInFlightTurn = turn;

    const metaBefore = transport.getRoundMetadata?.();
    if (metaBefore && metaBefore.turn === turn && Number.isInteger(metaBefore.cpuDelaySteps)) {
      cpuDelayStepsByTurn.set(turn, metaBefore.cpuDelaySteps);
    }

    transport
      .submitTurn(turn, editsToSend, { playerLockStep })
      .then((resolution) => {
        if (token !== matchToken || !active) return;
        submissionInFlightTurn = null;
        lastError = null;
        editError = null;
        playerSucceededLockStepByTurn.set(turn, playerLockStep);
        resolvedTurns.set(resolution.turn, resolution);

        const nextMeta = transport.getRoundMetadata?.();
        if (nextMeta && Number.isInteger(nextMeta.turn) && Number.isInteger(nextMeta.cpuDelaySteps)) {
          cpuDelayStepsByTurn.set(nextMeta.turn, nextMeta.cpuDelaySteps);
        }

        if (resolution.matchOver && clock) {
          clock = setMatchOver(clock, true);
        }

        if (clock && clock.phase === 'planning' && scheduledTurn === turn) {
          if (!clock.locked.A) {
            clock = lockPlayer(clock, 'A');
            pushVisualEvent({
              type: 'playerLocked',
              player: 'A',
              turn,
              phaseStep: clock.phaseStep,
              time: getAudioTime(),
            });
          }
          const cpuDelay = cpuDelayStepsByTurn.get(turn);
          if (
            !clock.locked.B &&
            Number.isInteger(cpuDelay) &&
            clock.phaseStep >= Math.min(cpuDelay, playerLockStep)
          ) {
            clock = lockPlayer(clock, 'B');
            pushVisualEvent({
              type: 'playerLocked',
              player: 'B',
              turn,
              phaseStep: clock.phaseStep,
              time: getAudioTime(),
            });
          }
        } else if (
          clock &&
          (clock.phase === 'reveal' || clock.phase === 'match_over') &&
          scheduledTurn === resolution.turn
        ) {
          ownPattern = clonePattern(resolution.patterns.A, { lanes });
          oppPattern = clonePattern(resolution.patterns.B, { lanes });
          ownEnergy = resolution.energyNext.A;
          oppEnergy = resolution.energyNext.B;
          pushVisualEvent({
            type: 'revealUpdated',
            turn: resolution.turn,
            resolution,
            time: getAudioTime(),
          });
        } else if (clock && clock.phase === 'planning' && scheduledTurn === resolution.turn + 1) {
          if (resolution.matchOver) {
            disconnect();
            visiblePhase = 'match_over';
            visibleTurn = resolution.turn;
            visibleLastResolution = resolution;
            visibleOwnPattern = clonePattern(resolution.patterns.A, { lanes });
            visibleOppPattern = clonePattern(resolution.patterns.B, { lanes });
            visibleOwnEnergy = resolution.energyNext.A;
            visibleOppEnergy = resolution.energyNext.B;
            if (typeof onVisualEvent === 'function') {
              onVisualEvent({
                type: 'matchOver',
                turn: resolution.turn,
                stepIndex: 0,
                resolution,
                time: getAudioTime(),
              });
            }
            emitState();
            return;
          }
          ownPattern = clonePattern(resolution.patterns.A, { lanes });
          oppPattern = clonePattern(resolution.patterns.B, { lanes });
          ownEnergy = resolution.energyNext.A;
          oppEnergy = resolution.energyNext.B;
        }
        emitState();
      })
      .catch((err) => {
        if (token !== matchToken || !active) return;
        submissionInFlightTurn = null;
        const errCode = err?.code ?? 'error';
        const attempts = submitAttemptsByTurn.get(turn) ?? 1;
        if (NON_RETRYABLE_SUBMIT_CODES.has(errCode)) {
          nonRetryableFailedTurns.add(turn);
        } else if (attempts < 2) {
          submittedTurns.delete(turn);
        }
        emitError(err);
      });
  }

  async function startMatch(config = {}) {
    if (disposed) {
      throw new Error('Cannot startMatch on a disposed matchDriver');
    }
    matchToken += 1;
    const token = matchToken;

    scheduler.stop('restart');
    mixer?.stopAll?.();
    transport.disconnect();
    resetInternalState();

    lastConfig = { ...config };
    speed = config.speed ?? DEFAULT_SPEED_ID;
    playWhenReady = Boolean(config.playWhenReady);
    gridSteps = config.gridSteps ?? DEFAULT_GRID_STEPS;
    lanes = Array.isArray(config.lanes) ? config.lanes.slice() : SOUND_LANES.slice();
    maxNotesPerPlayer =
      config.maxNotesPerPlayer === undefined ? MAX_NOTES_PER_PLAYER : config.maxNotesPerPlayer;
    const turnsTotal = config.turnsTotal ?? DEFAULT_TURNS_TOTAL;

    scheduler.setSpeed(speed);
    scheduler.setLoop(true);
    scheduler.setProgram({ measures: 1, events: [] });

    connectingToken = token;
    let connectResult;
    try {
      connectResult = await transport.connect({
        ...config,
        speed,
        playWhenReady,
        gridSteps,
        lanes,
        turnsTotal,
        maxNotesPerPlayer,
      });
    } finally {
      if (connectingToken === token) {
        connectingToken = null;
      }
    }

    if (token !== matchToken || disposed) {
      return null;
    }

    const view = transport.getPlayerView?.() ?? null;
    openingPatternA = view
      ? clonePattern(view.ownPattern, { lanes })
      : resolveOpeningFallback(connectResult.openingA, { gridSteps, lanes });
    openingPatternB = view
      ? clonePattern(view.oppRevealedPattern, { lanes })
      : resolveOpeningFallback(connectResult.openingB, { gridSteps, lanes });

    ownPattern = clonePattern(openingPatternA, { lanes });
    oppPattern = clonePattern(openingPatternB, { lanes });
    ownEnergy = view?.ownEnergy ?? 6;
    oppEnergy = view?.oppEnergy ?? 6;

    const meta = transport.getRoundMetadata?.();
    if (meta && Number.isInteger(meta.turn) && Number.isInteger(meta.cpuDelaySteps)) {
      cpuDelayStepsByTurn.set(meta.turn, meta.cpuDelaySteps);
    }

    clock = createTurnClock({
      speed,
      measuresPerTurn: config.measuresPerTurn,
      gridSteps,
      playWhenReady,
    });

    active = true;
    visiblePhase = 'opening';
    visibleTurn = 0;
    visibleOwnPattern = clonePattern(openingPatternA, { lanes });
    visibleOppPattern = clonePattern(openingPatternB, { lanes });
    visibleOwnEnergy = ownEnergy;
    visibleOppEnergy = oppEnergy;

    mixer?.setPlanningFilter?.(false, getAudioTime());
    scheduler.start();
    emitState();

    return {
      matchId: connectResult.matchId,
      openingPatternA: clonePattern(openingPatternA, { lanes }),
      openingPatternB: clonePattern(openingPatternB, { lanes }),
    };
  }

  function onStepSchedule(stepInfo) {
    if (!active || !clock || !stepInfo) return;
    const {
      absoluteStep,
      wrappedStep,
      time,
      stepDurationSec,
      late = false,
    } = stepInfo;

    if (absoluteStep === 0) {
      if (clock.stepInMeasure !== wrappedStep) {
        const err = new Error(
          `turnClock stepInMeasure (${clock.stepInMeasure}) diverged from wrappedStep (${wrappedStep}) at step 0`,
        );
        disconnect();
        emitError(err);
        return;
      }
    } else {
      const ticked = tickClock(clock);
      clock = ticked.clock;
      if (clock.stepInMeasure !== wrappedStep) {
        const err = new Error(
          `turnClock stepInMeasure (${clock.stepInMeasure}) diverged from wrappedStep (${wrappedStep}) at step ${absoluteStep}`,
        );
        disconnect();
        emitError(err);
        return;
      }

      for (const ev of ticked.events) {
        if (ev.type === 'enterPlanning') {
          scheduledTurn += 1;
          draftEdits = [];
          editError = null;

          if (scheduledTurn > 1) {
            const prevTurn = scheduledTurn - 1;
            const prevRes = resolvedTurns.get(prevTurn);
            if (!prevRes && submissionInFlightTurn !== prevTurn) {
              const err = Object.assign(
                new Error(`Turn ${prevTurn} is unresolved before round ${scheduledTurn} planning`),
                { code: 'turn_unresolved' },
              );
              disconnect();
              emitError(err);
              return;
            }
            if (prevRes) {
              ownPattern = clonePattern(prevRes.patterns.A, { lanes });
              oppPattern = clonePattern(prevRes.patterns.B, { lanes });
              ownEnergy = prevRes.energyNext.A;
              oppEnergy = prevRes.energyNext.B;
            }
          }

          mixer?.setPlanningFilter?.(true, time);
          pushVisualEvent({
            type: 'enterPlanning',
            turn: scheduledTurn,
            stepIndex: ev.stepIndex,
            ownPattern: clonePattern(ownPattern, { lanes }),
            oppPattern: clonePattern(oppPattern, { lanes }),
            ownEnergy,
            oppEnergy,
            time,
          });
        } else if (ev.type === 'autoLock') {
          pushVisualEvent({
            type: 'autoLock',
            players: ev.players.slice(),
            turn: scheduledTurn,
            stepIndex: ev.stepIndex,
            time,
          });
          if (
            !resolvedTurns.has(scheduledTurn) &&
            submissionInFlightTurn !== scheduledTurn &&
            !nonRetryableFailedTurns.has(scheduledTurn)
          ) {
            submittedTurns.delete(scheduledTurn);
            const hadFailedAttempt = (submitAttemptsByTurn.get(scheduledTurn) ?? 0) > 0;
            const norm = normalizeEdits(ownPattern, draftEdits, ownEnergy, {
              gridSteps,
              lanes,
              maxNotesPerPlayer,
            });
            const editsToSend = !hadFailedAttempt && norm.ok ? norm.normalizedEdits : [];
            submitTurnAsync(scheduledTurn, editsToSend, clock.phaseStep, matchToken);
          }
        } else if (ev.type === 'enterReveal') {
          mixer?.setPlanningFilter?.(false, time);
          pushVisualEvent({
            type: 'enterReveal',
            turn: scheduledTurn,
            stepIndex: ev.stepIndex,
            time,
          });
        } else if (ev.type === 'matchOver') {
          mixer?.setPlanningFilter?.(false, time);
          if (!late) {
            mixer?.playStinger?.('match', time);
          }
          const finalRes = resolvedTurns.get(scheduledTurn) ?? null;
          pushVisualEvent({
            type: 'matchOver',
            turn: scheduledTurn,
            stepIndex: ev.stepIndex,
            resolution: finalRes,
            time,
          });
        }
      }
    }

    // Arm Round 1 planning transition during opening measure so Beat 1 (step 16) enters planning cleanly.
    if (clock.phase === 'opening' && !clock.pendingPlanning && absoluteStep >= 1) {
      clock = startPlanning(clock);
    }

    // Check CPU lock-in timing against getRoundMetadata().cpuDelaySteps.
    if (clock.phase === 'planning' && !clock.locked.B) {
      const meta = transport.getRoundMetadata?.();
      if (meta && meta.turn === scheduledTurn && Number.isInteger(meta.cpuDelaySteps)) {
        cpuDelayStepsByTurn.set(scheduledTurn, meta.cpuDelaySteps);
      }
      const cpuDelaySteps = cpuDelayStepsByTurn.get(scheduledTurn);
      if (Number.isInteger(cpuDelaySteps)) {
        const succeededLockStep = playerSucceededLockStepByTurn.get(scheduledTurn);
        const threshold =
          succeededLockStep !== undefined
            ? Math.min(cpuDelaySteps, succeededLockStep)
            : cpuDelaySteps;
        if (clock.phaseStep >= threshold) {
          clock = lockPlayer(clock, 'B');
          pushVisualEvent({
            type: 'playerLocked',
            player: 'B',
            turn: scheduledTurn,
            phaseStep: clock.phaseStep,
            time,
          });
        }
      }
    }

    // Proactive auto-submit leadSteps before planning timeout.
    const safeStepDur = Number.isFinite(stepDurationSec) && stepDurationSec > 0 ? stepDurationSec : 0.25;
    const leadSteps = Math.ceil(scheduleAheadSec / safeStepDur) + 1;
    if (
      clock.phase === 'planning' &&
      !clock.playWhenReady &&
      !clock.locked.A &&
      !submittedTurns.has(scheduledTurn) &&
      submissionInFlightTurn !== scheduledTurn &&
      clock.phaseStep >= clock.planningTotalSteps - leadSteps
    ) {
      const norm = normalizeEdits(ownPattern, draftEdits, ownEnergy, {
        gridSteps,
        lanes,
        maxNotesPerPlayer,
      });
      const editsToSend = norm.ok ? norm.normalizedEdits : [];
      submitTurnAsync(scheduledTurn, editsToSend, clock.phaseStep, matchToken);
    }

    // Schedule audio unless the lookahead step was overdue (late === true).
    if (!late) {
      let patA;
      let patB;
      if (clock.phase === 'opening') {
        patA = openingPatternA;
        patB = openingPatternB;
      } else if (clock.phase === 'planning') {
        patA = getWorkingPatternA();
        patB = oppPattern;
      } else {
        const res = resolvedTurns.get(scheduledTurn);
        patA = res ? res.patterns.A : getWorkingPatternA();
        patB = res ? res.patterns.B : oppPattern;
      }

      playPatternStep(kits.player, patA, wrappedStep, time, lanes);
      playPatternStep(kits.opponent, patB, wrappedStep, time, lanes);

      if (clock.phase === 'planning' && clock.countIn && wrappedStep % STEPS_PER_BEAT === 0) {
        mixer?.playStinger?.('countin', time, { accent: wrappedStep === 0 });
      }

      if (clock.phase === 'reveal') {
        const res = resolvedTurns.get(scheduledTurn);
        if (res) {
          const col = res.columns?.[wrappedStep];
          if (col?.netA > 0) {
            mixer?.playStinger?.('clash', time, { direction: 'up' });
          } else if (col?.netB > 0) {
            mixer?.playStinger?.('clash', time, { direction: 'down' });
          }
          const readForA = res.readEvents?.find(
            (r) => r.step === wrappedStep && r.player === 'A',
          );
          if (readForA && (readForA.type === 'read' || readForA.type === 'calledIt')) {
            mixer?.playStinger?.('read', time);
          } else if (readForA?.type === 'caught' && !(col?.netB > 0)) {
            mixer?.playStinger?.('counter', time);
          }
        }
      }
    }

    // Enqueue audio-timestamped visual events.
    if (clock.phase === 'planning' && clock.countIn && wrappedStep % STEPS_PER_BEAT === 0) {
      pushVisualEvent({
        type: 'countInDot',
        beatIndex: wrappedStep / STEPS_PER_BEAT,
        step: wrappedStep,
        turn: scheduledTurn,
        time,
      });
    }

    pushVisualEvent({
      type: 'step',
      absoluteStep,
      step: wrappedStep,
      phase: clock.phase,
      phaseStep: clock.phaseStep,
      turn: scheduledTurn,
      countIn: clock.countIn,
      locked: { ...clock.locked },
      time,
    });
  }

  function onFrame(nowOrFrame) {
    if (!active) return [];
    const nowTime =
      typeof nowOrFrame === 'number' && Number.isFinite(nowOrFrame)
        ? nowOrFrame
        : getAudioTime();

    const drained = [];
    while (visualQueue.length > 0 && visualQueue[0].time <= nowTime) {
      const ev = visualQueue.shift();
      drained.push(ev);

      if (ev.type === 'enterPlanning') {
        visiblePhase = 'planning';
        visibleTurn = ev.turn;
        visibleLocked = { A: false, B: false };
        visibleCountIn = false;
        editError = null;
        visibleOwnPattern = clonePattern(ev.ownPattern, { lanes });
        visibleOppPattern = clonePattern(ev.oppPattern, { lanes });
        visibleOwnEnergy = ev.ownEnergy;
        visibleOppEnergy = ev.oppEnergy;
        drainedEnterPlanningTurns.add(ev.turn);
        const buffered = pendingRoundStartedByTurn.get(ev.turn);
        if (buffered) {
          pendingRoundStartedByTurn.delete(ev.turn);
          applyRoundStartedToVisible(buffered);
        }
      } else if (ev.type === 'enterReveal' || ev.type === 'revealUpdated') {
        if (ev.type === 'enterReveal' || visiblePhase !== 'match_over') {
          visiblePhase = 'reveal';
        }
        visibleCountIn = false;
        const res = ev.resolution ?? resolvedTurns.get(ev.turn) ?? null;
        if (res) {
          visibleLastResolution = res;
          visibleOwnPattern = clonePattern(res.patterns.A, { lanes });
          visibleOppPattern = clonePattern(res.patterns.B, { lanes });
        }
      } else if (ev.type === 'matchOver') {
        visiblePhase = 'match_over';
        visibleCountIn = false;
        const res = ev.resolution ?? resolvedTurns.get(ev.turn) ?? null;
        if (res) {
          visibleLastResolution = res;
          visibleOwnPattern = clonePattern(res.patterns.A, { lanes });
          visibleOppPattern = clonePattern(res.patterns.B, { lanes });
        }
      } else if (ev.type === 'playerLocked') {
        if (ev.turn === visibleTurn) {
          visibleLocked = { ...visibleLocked, [ev.player]: true };
        }
      } else if (ev.type === 'step') {
        visibleStep = ev.step;
        visiblePhase = ev.phase;
        visibleCountIn = ev.countIn;
        if (ev.turn === visibleTurn) {
          visibleLocked = {
            A: visibleLocked.A || Boolean(ev.locked?.A),
            B: visibleLocked.B || Boolean(ev.locked?.B),
          };
        } else {
          visibleLocked = {
            A: Boolean(ev.locked?.A),
            B: Boolean(ev.locked?.B),
          };
        }
      }

      if (typeof onVisualEvent === 'function') {
        onVisualEvent(ev);
      }
    }

    if (drained.length > 0) {
      emitState();
    }
    return drained;
  }

  function canEditDraft() {
    return (
      active &&
      clock &&
      clock.phase === 'planning' &&
      !clock.locked.A &&
      submissionInFlightTurn === null
    );
  }

  function setDraftEdits(nextEdits) {
    if (!canEditDraft()) return { ok: false, error: { code: 'locked' } };
    const norm = normalizeEdits(ownPattern, nextEdits, ownEnergy, {
      gridSteps,
      lanes,
      maxNotesPerPlayer,
    });
    if (!norm.ok) {
      emitEditError(Object.assign(new Error(norm.error.message), { code: norm.error.code }));
      return { ok: false, error: norm.error };
    }
    draftEdits = norm.normalizedEdits;
    editError = null;
    emitState();
    return { ok: true, edits: draftEdits.slice(), normalized: norm };
  }

  function toggleCell(lane, step) {
    if (!canEditDraft()) return { ok: false, error: { code: 'locked' } };
    const prevWasOccupied = patternHasNote(getWorkingPatternA(), lane, step);
    const res = toggleGridCell({
      ownPattern,
      draftEdits,
      ownEnergy,
      lane,
      step,
      gridSteps,
      lanes,
      maxNotesPerPlayer,
    });
    if (!res.ok) {
      emitEditError(Object.assign(new Error(res.error.message), { code: res.error.code }));
      return res;
    }
    draftEdits = res.edits;
    editError = null;
    if (!prevWasOccupied && kits.player && typeof kits.player.playSound === 'function') {
      kits.player.playSound(lane, getAudioTime());
    }
    emitState();
    return res;
  }

  function slideNote(lane, fromStep, directionOrToStep) {
    if (!canEditDraft()) return { ok: false, error: { code: 'locked' } };
    const args =
      typeof directionOrToStep === 'string' || directionOrToStep === -1 || directionOrToStep === 1
        ? { direction: directionOrToStep }
        : { toStep: directionOrToStep };
    const res = slideGridNote({
      ownPattern,
      draftEdits,
      ownEnergy,
      lane,
      fromStep,
      ...args,
      gridSteps,
      lanes,
      maxNotesPerPlayer,
    });
    if (!res.ok) {
      emitEditError(Object.assign(new Error(res.error.message), { code: res.error.code }));
      return res;
    }
    draftEdits = res.edits;
    editError = null;
    emitState();
    return res;
  }

  function revertDraft() {
    if (!canEditDraft()) return { ok: false, error: { code: 'locked' } };
    draftEdits = [];
    editError = null;
    emitState();
    return { ok: true, edits: [] };
  }

  function lockIn() {
    if (!active || !clock || clock.phase !== 'planning') {
      return false;
    }
    if (clock.locked.A || submissionInFlightTurn === scheduledTurn || submittedTurns.has(scheduledTurn)) {
      return false;
    }
    submitTurnAsync(scheduledTurn, draftEdits.slice(), clock.phaseStep, matchToken);
    return true;
  }

  function getGridModel(cursor = null) {
    return buildGridModel({
      ownPattern: visiblePhase === 'planning' ? ownPattern : visibleOwnPattern,
      oppPattern: visibleOppPattern,
      draftEdits: visiblePhase === 'planning' ? draftEdits : [],
      ownEnergy: visibleOwnEnergy,
      lastResolution: visibleLastResolution,
      announcedTargetColumns: visibleAnnouncedTargetColumns,
      gridSteps,
      lanes,
      maxNotesPerPlayer,
      cursor,
    });
  }

  function disconnect() {
    matchToken += 1;
    scheduler.stop('disconnect');
    kits.player?.stopAll?.();
    kits.opponent?.stopAll?.();
    mixer?.stopAll?.();
    mixer?.setPlanningFilter?.(false, getAudioTime());
    transport.disconnect();
    resetInternalState();
    emitState();
  }

  async function rematch(overrideConfig = {}) {
    const nextConfig = { ...(lastConfig ?? {}), ...overrideConfig };
    return startMatch(nextConfig);
  }

  function dispose() {
    if (disposed) return;
    disconnect();
    disposed = true;
    unsubRoundStarted();
    unsubTurnResolved();
  }

  return {
    startMatch,
    rematch,
    disconnect,
    dispose,
    onStepSchedule,
    onFrame,
    setDraftEdits,
    toggleCell,
    slideNote,
    revertDraft,
    lockIn,
    getSnapshot,
    getGridModel,
    getClock: () => clock,
    getResolvedTurn: (turn) => resolvedTurns.get(turn) ?? null,
    getPendingRoundStarted: (turn) => pendingRoundStartedByTurn.get(turn) ?? null,
  };
}
