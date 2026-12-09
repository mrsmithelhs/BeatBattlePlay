/**
 * Local in-process MatchTransport backed by `/engine/gameState.js` and `/ai/cpuEngine.js`.
 *
 * Pure ES module: zero DOM, zero Web Audio, zero Math.random(), zero wall-clock timers.
 * Uses `Promise` + `queueMicrotask` so `onRoundStarted` and `onTurnResolved` never
 * fire synchronously inside `connect` or `submitTurn`.
 */

import {
  applyOpenings,
  createMatch,
  lockInTurn,
  resolveTurn,
  submitDraft,
  viewFor,
} from '../engine/gameState.js';
import {
  chooseOpening,
  computeCpuEdits,
  lockDelaySteps,
} from '../ai/cpuEngine.js';
import { MatchTransport } from './transportBase.js';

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

export class LocalCpuTransport extends MatchTransport {
  #connected = false;
  #sessionToken = 0;
  #personaId = 'metronome';
  #seed = 1;
  #match = null;
  #roundPlan = null;
  #inFlightTurn = null;
  #lastCpuLockStep = null;
  #roundStartedListeners = new Set();
  #turnResolvedListeners = new Set();

  /**
   * Registers an async round-start listener (`onRoundStarted`).
   * Returns an unsubscribe function.
   *
   * @param {(payload: { turn: number, isSuddenDeath: boolean, energy: { A: number, B: number }, opponentIntent: { targetColumns: number[] } }) => void} callback
   * @returns {() => void}
   */
  onRoundStarted(callback) {
    if (typeof callback !== 'function') {
      throw new TypeError('onRoundStarted requires a function callback');
    }
    this.#roundStartedListeners.add(callback);
    return () => {
      this.#roundStartedListeners.delete(callback);
    };
  }

  /**
   * Registers an async turn-resolution listener (`onTurnResolved`).
   * Returns an unsubscribe function.
   *
   * @param {(resolution: object) => void} callback
   * @returns {() => void}
   */
  onTurnResolved(callback) {
    if (typeof callback !== 'function') {
      throw new TypeError('onTurnResolved requires a function callback');
    }
    this.#turnResolvedListeners.add(callback);
    return () => {
      this.#turnResolvedListeners.delete(callback);
    };
  }

  /**
   * Starts a local human-vs-CPU match and pre-computes Round 1 CPU edits at planning start.
   * Always settles asynchronously (rejects cleanly on invalid config or openings without leaving
   * prior sessions connected).
   *
   * @param {object} [config]
   * @returns {Promise<{ matchId: string, openingA: object, openingB: object, turn: number }>}
   */
  connect(config = {}) {
    this.#sessionToken += 1;
    const token = this.#sessionToken;
    this.#connected = false;
    this.#match = null;
    this.#roundPlan = null;
    this.#inFlightTurn = null;
    this.#lastCpuLockStep = null;

    try {
      if (!config || typeof config !== 'object' || Array.isArray(config)) {
        throw new TypeError('bad_config: connect(config) requires a plain object');
      }
      const personaId = config.personaId ?? 'metronome';
      const seed = config.seed ?? 1;
      const openingA = config.openingA ?? config.playerOpening ?? { start: 'empty' };

      const match = createMatch({
        ...config,
        personaId,
        mode: 'cpu',
        seed,
      });
      const { opening: openingB } = chooseOpening(personaId, seed);
      const opened = applyOpenings(match, openingA, openingB);
      if (!opened.ok) {
        return Promise.reject(new Error(`${opened.error.code}: ${opened.error.message}`));
      }

      this.#personaId = personaId;
      this.#seed = seed;
      this.#match = opened.match;
      this.#connected = true;

      const roundPayload = this.#prepareCpuRoundPlan();
      this.#scheduleRoundStartedEvent(token, roundPayload, { afterConnectAwait: true });

      const playerView = viewFor(this.#match, 'A');
      return Promise.resolve({
        matchId: this.#match.config.matchId,
        tokensEnabled: Boolean(this.#match.tokensEnabled),
        ruleset: this.#match.ruleset,
        ruleView: cloneJson(playerView.ruleView),
        openingA: cloneJson(openingA),
        openingB: cloneJson(openingB),
        turn: this.#match.turn,
      });
    } catch (err) {
      this.#connected = false;
      this.#match = null;
      this.#roundPlan = null;
      return Promise.reject(err);
    }
  }

  #prepareCpuRoundPlan(targetMatch = this.#match) {
    // Compute and lock CPU's round plan strictly at round planning start from viewFor(state, 'B').
    const cpuView = viewFor(targetMatch, 'B');
    const cpuPlan = computeCpuEdits(cpuView, this.#personaId, {
      maxNotesPerPlayer: targetMatch.config.maxNotesPerPlayer,
      maxUncontestedColumns: targetMatch.config.maxUncontestedColumns,
    });
    const cpuDelaySteps = lockDelaySteps(
      this.#personaId,
      this.#seed,
      targetMatch.turn,
      targetMatch.config.speed,
    );

    const draftB = submitDraft(targetMatch, 'B', cpuPlan.edits);
    if (!draftB.ok) {
      throw new Error(
        `CPU draft failed for persona "${this.#personaId}" on turn ${targetMatch.turn}: ${draftB.error.code}: ${draftB.error.message}`,
      );
    }
    const lockedB = lockInTurn(draftB.match, 'B');
    if (!lockedB.ok) {
      throw new Error(
        `CPU lockIn failed for persona "${this.#personaId}" on turn ${targetMatch.turn}: ${lockedB.error.code}: ${lockedB.error.message}`,
      );
    }

    this.#match = lockedB.match;
    this.#lastCpuLockStep = null;
    this.#roundPlan = {
      turn: this.#match.turn,
      announcedTargetColumns: cpuPlan.announcedTargetColumns.slice(),
      cpuDelaySteps,
    };

    const playerView = viewFor(this.#match, 'A');
    return {
      turn: this.#match.turn,
      isSuddenDeath: this.#match.isSuddenDeath,
      tokensEnabled: Boolean(this.#match.tokensEnabled),
      ruleset: this.#match.ruleset,
      ruleView: cloneJson(playerView.ruleView),
      energy: {
        A: this.#match.players.A.energy,
        B: this.#match.players.B.energy,
      },
      opponentIntent: {
        targetColumns: this.#roundPlan.announcedTargetColumns.slice(),
      },
    };
  }

  #scheduleRoundStartedEvent(token, roundPayload, { afterConnectAwait = false } = {}) {
    const emit = () => {
      if (!this.#connected || this.#sessionToken !== token) return;
      if (!this.#roundPlan || this.#roundPlan.turn !== roundPayload.turn) return;
      for (const listener of [...this.#roundStartedListeners]) {
        try {
          listener(cloneJson(roundPayload));
        } catch {
          // Isolate subscriber errors so remaining listeners and transport state stay healthy.
        }
      }
    };
    if (afterConnectAwait) {
      Promise.resolve().then(() => {
        if (!this.#connected || this.#sessionToken !== token) return;
        queueMicrotask(emit);
      });
    } else {
      queueMicrotask(emit);
    }
  }

  #resolvePlayerTurnSync(turn, edits, options = {}) {
    if (!this.#connected || !this.#match) {
      throw Object.assign(new Error('not_connected: Transport is not connected'), {
        code: 'not_connected',
      });
    }
    if (this.#match.phase !== 'planning') {
      throw Object.assign(
        new Error(`bad_phase: Cannot submit turn in phase "${this.#match.phase}"`),
        { code: 'bad_phase' },
      );
    }
    if (turn !== this.#match.turn) {
      throw Object.assign(
        new Error(`stale_turn: Expected turn ${this.#match.turn}, got ${String(turn)}`),
        { code: 'stale_turn' },
      );
    }
    if (this.#match.players.A.locked) {
      throw Object.assign(new Error('already_locked: Player A has already locked in'), {
        code: 'already_locked',
      });
    }

    const draftA = submitDraft(this.#match, 'A', edits);
    if (!draftA.ok) {
      throw Object.assign(new Error(`${draftA.error.code}: ${draftA.error.message}`), {
        code: draftA.error.code,
      });
    }

    const lockedA = lockInTurn(draftA.match, 'A');
    if (!lockedA.ok) {
      throw Object.assign(new Error(`${lockedA.error.code}: ${lockedA.error.message}`), {
        code: lockedA.error.code,
      });
    }

    let effectiveCpuLockStep;
    const playerLockStep = options?.playerLockStep;
    if (playerLockStep !== undefined) {
      if (!Number.isInteger(playerLockStep) || playerLockStep < 0) {
        throw Object.assign(
          new RangeError(
            `bad_lock_step: playerLockStep must be a non-negative integer; got ${String(playerLockStep)}`,
          ),
          { code: 'bad_lock_step' },
        );
      }
      effectiveCpuLockStep = Math.min(this.#roundPlan.cpuDelaySteps, playerLockStep);
    } else {
      effectiveCpuLockStep = this.#roundPlan.cpuDelaySteps;
    }

    const resolved = resolveTurn(lockedA.match);
    if (!resolved.ok) {
      throw Object.assign(new Error(`${resolved.error.code}: ${resolved.error.message}`), {
        code: resolved.error.code,
      });
    }

    let nextRoundPayload = null;
    if (!resolved.resolution.matchOver) {
      nextRoundPayload = this.#prepareCpuRoundPlan(resolved.match);
    } else {
      this.#match = resolved.match;
      this.#roundPlan = null;
    }
    this.#lastCpuLockStep = effectiveCpuLockStep;
    return {
      resolution: resolved.resolution,
      nextRoundPayload,
    };
  }

  /**
   * Submits player A's canonical `edits[]` for `turn` and resolves asynchronously.
   * Never invokes `onTurnResolved` synchronously.
   *
   * @param {number} turn
   * @param {Array<object>} edits
   * @param {{ playerLockStep?: number }} [options]
   * @returns {Promise<object>}
   */
  submitTurn(turn, edits, options = {}) {
    if (!this.#connected || !this.#match) {
      return Promise.reject(
        Object.assign(new Error('not_connected: Transport is not connected'), {
          code: 'not_connected',
        }),
      );
    }
    if (this.#match.phase !== 'planning') {
      return Promise.reject(
        Object.assign(new Error(`bad_phase: Cannot submit turn in phase "${this.#match.phase}"`), {
          code: 'bad_phase',
        }),
      );
    }
    if (turn !== this.#match.turn) {
      return Promise.reject(
        Object.assign(new Error(`stale_turn: Expected turn ${this.#match.turn}, got ${String(turn)}`), {
          code: 'stale_turn',
        }),
      );
    }
    if (this.#inFlightTurn === turn || this.#match.players.A.locked) {
      return Promise.reject(
        Object.assign(new Error(`duplicate_turn: Turn ${turn} has already been submitted`), {
          code: 'duplicate_turn',
        }),
      );
    }

    const token = this.#sessionToken;
    this.#inFlightTurn = turn;

    return new Promise((resolve, reject) => {
      queueMicrotask(() => {
        if (!this.#connected || this.#sessionToken !== token) {
          this.#inFlightTurn = null;
          reject(new Error('disconnected: Transport disconnected before turn resolution'));
          return;
        }

        let outcome;
        try {
          outcome = this.#resolvePlayerTurnSync(turn, edits, options);
        } catch (err) {
          this.#inFlightTurn = null;
          reject(err);
          return;
        }

        this.#inFlightTurn = null;

        const resolutionPayload = cloneJson(outcome.resolution);
        for (const listener of [...this.#turnResolvedListeners]) {
          try {
            listener(cloneJson(resolutionPayload));
          } catch {
            // Isolate subscriber exceptions so turn promise and next round remain intact.
          }
        }

        if (outcome.nextRoundPayload !== null) {
          this.#scheduleRoundStartedEvent(token, outcome.nextRoundPayload);
        }

        resolve(resolutionPayload);
      });
    });
  }

  /**
   * Fast synchronous round-step helper for headless simulation/harness use.
   * Does not emit async callbacks; returns the exact `TurnResolution`.
   *
   * @param {number} turn
   * @param {Array<object>} edits
   * @param {{ playerLockStep?: number }} [options]
   * @returns {object}
   */
  stepTurnSync(turn, edits, options = {}) {
    if (this.#inFlightTurn !== null) {
      throw Object.assign(
        new Error(`turn_in_flight: Cannot call stepTurnSync while turn ${this.#inFlightTurn} is pending`),
        { code: 'turn_in_flight' },
      );
    }
    const outcome = this.#resolvePlayerTurnSync(turn, edits, options);
    return cloneJson(outcome.resolution);
  }

  /**
   * Returns the strict blind player view (`viewFor(match, 'A')`).
   */
  getPlayerView() {
    if (!this.#match) return null;
    return viewFor(this.#match, 'A');
  }

  /**
   * Returns current planning metadata (intended target columns + CPU lock delay steps).
   */
  getRoundMetadata() {
    if (!this.#roundPlan || !this.#match) return null;
    const playerView = viewFor(this.#match, 'A');
    return {
      turn: this.#roundPlan.turn,
      isSuddenDeath: this.#match.isSuddenDeath,
      tokensEnabled: Boolean(this.#match.tokensEnabled),
      ruleset: this.#match.ruleset,
      ruleView: cloneJson(playerView.ruleView),
      energy: {
        A: this.#match.players.A.energy,
        B: this.#match.players.B.energy,
      },
      cpuDelaySteps: this.#roundPlan.cpuDelaySteps,
      lastCpuLockStep: this.#lastCpuLockStep,
      opponentIntent: {
        targetColumns: this.#roundPlan.announcedTargetColumns.slice(),
      },
    };
  }

  /**
   * Disconnects the transport and invalidates pending microtasks.
   * Registered listeners are preserved across reconnects unless `clearListeners: true`.
   *
   * @param {{ clearListeners?: boolean }} [options]
   */
  disconnect({ clearListeners = false } = {}) {
    this.#connected = false;
    this.#sessionToken += 1;
    this.#match = null;
    this.#inFlightTurn = null;
    this.#roundPlan = null;
    this.#lastCpuLockStep = null;
    if (clearListeners) {
      this.#roundStartedListeners.clear();
      this.#turnResolvedListeners.clear();
    }
  }
}

export function createLocalCpuTransport() {
  return new LocalCpuTransport();
}
