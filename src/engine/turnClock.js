/**
 * Pure tick-driven BeatBattle musical clock state machine.
 *
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock reads, plain JSON only.
 * One `tick(clock)` call advances exactly 1 engine step.
 */

import {
  DEFAULT_GRID_STEPS,
  DEFAULT_SPEED_ID,
  getSpeedPreset,
} from '../config.js';

function cloneClock(clock) {
  return {
    phase: clock.phase,
    stepIndex: clock.stepIndex,
    stepInMeasure: clock.stepInMeasure,
    phaseStep: clock.phaseStep,
    planningTotalSteps: clock.planningTotalSteps,
    revealTotalSteps: clock.revealTotalSteps,
    gridSteps: clock.gridSteps,
    measuresPerTurn: clock.measuresPerTurn,
    playWhenReady: clock.playWhenReady,
    locked: {
      A: clock.locked.A,
      B: clock.locked.B,
    },
    pendingReveal: clock.pendingReveal,
    pendingPlanning: Boolean(clock.pendingPlanning),
    matchOverPending: clock.matchOverPending,
    countIn: clock.countIn,
  };
}

/**
 * Creates a pure step-driven `turnClock` starting in `'opening'`.
 *
 * @param {{
 *   speed?: string,
 *   measuresPerTurn?: number,
 *   gridSteps?: number,
 *   playWhenReady?: boolean,
 * }} [options]
 */
export function createTurnClock({
  speed = DEFAULT_SPEED_ID,
  measuresPerTurn,
  gridSteps = DEFAULT_GRID_STEPS,
  playWhenReady = false,
} = {}) {
  const preset = getSpeedPreset(speed);
  const resolvedMeasures = measuresPerTurn ?? preset.measuresPerTurn;
  if (!Number.isInteger(gridSteps) || gridSteps <= 0) {
    throw new RangeError(`gridSteps must be a positive integer; got ${String(gridSteps)}`);
  }
  if (!Number.isInteger(resolvedMeasures) || resolvedMeasures <= 0) {
    throw new RangeError(
      `measuresPerTurn must be a positive integer; got ${String(resolvedMeasures)}`,
    );
  }

  return {
    phase: 'opening',
    stepIndex: 0,
    stepInMeasure: 0,
    phaseStep: 0,
    planningTotalSteps: resolvedMeasures * gridSteps,
    revealTotalSteps: gridSteps,
    gridSteps,
    measuresPerTurn: resolvedMeasures,
    playWhenReady: Boolean(playWhenReady),
    locked: { A: false, B: false },
    pendingReveal: false,
    pendingPlanning: false,
    matchOverPending: false,
    countIn: false,
  };
}

/**
 * Transitions from `'opening'` into Round 1 `'planning'`.
 * Aligns planning start to beat 1 (`stepInMeasure === 0`); if called mid-measure,
 * holds in `'opening'` with `pendingPlanning: true` until the next beat 1 tick.
 * @param {object} clock
 */
export function startPlanning(clock) {
  if (!clock || clock.phase !== 'opening') {
    throw new Error(`startPlanning requires 'opening' phase; got '${String(clock?.phase)}'`);
  }
  const next = cloneClock(clock);
  next.locked = { A: false, B: false };
  next.pendingReveal = false;
  next.countIn = false;
  if (next.stepInMeasure === 0) {
    next.phase = 'planning';
    next.phaseStep = 0;
    next.pendingPlanning = false;
  } else {
    next.pendingPlanning = true;
  }
  return next;
}

/**
 * Marks a player as locked in during `'planning'`.
 * When both players lock in, sets `pendingReveal = true` and `countIn = true`
 * until the next beat 1 (`stepIndex % gridSteps === 0`).
 *
 * @param {object} clock
 * @param {'A' | 'B'} playerId
 */
export function lockPlayer(clock, playerId) {
  if (!clock || clock.phase !== 'planning') {
    throw new Error(`lockPlayer requires 'planning' phase; got '${String(clock?.phase)}'`);
  }
  if (playerId !== 'A' && playerId !== 'B') {
    throw new RangeError(`Invalid playerId '${String(playerId)}'`);
  }
  const next = cloneClock(clock);
  next.locked[playerId] = true;
  if (next.locked.A && next.locked.B) {
    next.pendingReveal = true;
    next.countIn = true;
  }
  return next;
}

/**
 * Flags whether the current/upcoming reveal ends the match (`'match_over'`).
 * @param {object} clock
 * @param {boolean} [isMatchOver=true]
 */
export function setMatchOver(clock, isMatchOver = true) {
  const next = cloneClock(clock);
  next.matchOverPending = Boolean(isMatchOver);
  return next;
}

/**
 * Advances the clock by exactly 1 engine step and returns `{ clock, events }`.
 *
 * @param {object} clock
 * @returns {{ clock: object, events: Array<object> }}
 */
export function tick(clock) {
  const next = cloneClock(clock);
  const events = [];

  next.stepIndex += 1;
  next.stepInMeasure = next.stepIndex % next.gridSteps;
  next.phaseStep += 1;

  if (next.phase === 'opening') {
    if (next.pendingPlanning && next.stepInMeasure === 0) {
      next.phase = 'planning';
      next.phaseStep = 0;
      next.pendingPlanning = false;
      next.countIn = false;
      events.push({
        type: 'enterPlanning',
        stepIndex: next.stepIndex,
      });
    }
  } else if (next.phase === 'planning') {
    if (!next.pendingReveal && !next.playWhenReady && next.phaseStep >= next.planningTotalSteps) {
      const unlocked = [];
      if (!next.locked.A) unlocked.push('A');
      if (!next.locked.B) unlocked.push('B');
      if (unlocked.length > 0) {
        events.push({
          type: 'autoLock',
          players: unlocked,
          stepIndex: next.stepIndex,
        });
      }
      next.locked.A = true;
      next.locked.B = true;
      next.pendingReveal = true;
    }

    if (next.pendingReveal && next.stepInMeasure === 0) {
      next.phase = 'reveal';
      next.phaseStep = 0;
      next.pendingReveal = false;
      next.countIn = false;
      events.push({
        type: 'enterReveal',
        stepIndex: next.stepIndex,
      });
    } else if (next.pendingReveal) {
      next.countIn = true;
    } else if (next.playWhenReady) {
      next.countIn = false;
    } else {
      const remainingSteps = next.planningTotalSteps - next.phaseStep;
      next.countIn = remainingSteps <= next.gridSteps;
    }
  } else if (next.phase === 'reveal') {
    if (next.phaseStep >= next.revealTotalSteps && next.stepInMeasure === 0) {
      if (next.matchOverPending) {
        next.phase = 'match_over';
        next.phaseStep = 0;
        next.countIn = false;
        events.push({
          type: 'matchOver',
          stepIndex: next.stepIndex,
        });
      } else {
        next.phase = 'planning';
        next.phaseStep = 0;
        next.locked = { A: false, B: false };
        next.pendingReveal = false;
        next.countIn = false;
        events.push({
          type: 'enterPlanning',
          stepIndex: next.stepIndex,
        });
      }
    }
  }

  return { clock: next, events };
}
