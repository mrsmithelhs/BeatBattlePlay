/**
 * Pluggable BeatBattle MatchTransport boundary contract.
 *
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock timers.
 * `onRoundStarted` is part of the accepted MatchTransport contract (`DECISION-017`),
 * delivering pre-reveal intent (energy pips + Hunter warm-up target columns)
 * at planning start rather than after reveal.
 */

export const MATCH_TRANSPORT_METHODS = Object.freeze([
  'connect',
  'onRoundStarted',
  'submitTurn',
  'onTurnResolved',
  'disconnect',
]);

/**
 * Abstract base class defining the MatchTransport contract.
 */
export class MatchTransport {
  /**
   * Starts a match session with the provided MatchConfig.
   * @param {object} _config
   */
  connect(_config) {
    throw new Error('MatchTransport.connect(config) must be implemented by subclass');
  }

  /**
   * Registers a callback invoked asynchronously at the start of round planning:
   * `({ turn, isSuddenDeath: boolean, energy: { A, B }, opponentIntent?: { targetColumns: number[] } }) => void`.
   * Listeners remain registered across `disconnect()` -> `connect()` unless unsubscribed or `disconnect({ clearListeners: true })`.
   * @param {Function} _callback
   */
  onRoundStarted(_callback) {
    throw new Error('MatchTransport.onRoundStarted(callback) must be implemented by subclass');
  }

  /**
   * Submits player A's canonical `edits[]` for `turn` and resolves asynchronously.
   * Must never invoke `onTurnResolved` synchronously.
   * @param {number} _turn
   * @param {Array<object>} _edits
   * @param {object} [_options]
   * @returns {Promise<object>}
   */
  submitTurn(_turn, _edits, _options) {
    throw new Error('MatchTransport.submitTurn(turn, edits) must be implemented by subclass');
  }

  /**
   * Registers a callback invoked asynchronously when a round resolves:
   * `(turnResolution) => void`.
   * @param {Function} _callback
   */
  onTurnResolved(_callback) {
    throw new Error('MatchTransport.onTurnResolved(callback) must be implemented by subclass');
  }

  /**
   * Disconnects the transport and invalidates in-flight callbacks.
   * @param {{ clearListeners?: boolean }} [_options]
   */
  disconnect(_options) {
    throw new Error('MatchTransport.disconnect() must be implemented by subclass');
  }
}

/**
 * Validates that an object implements all required `MatchTransport` methods.
 *
 * @param {unknown} transport
 * @returns {{ ok: true } | { ok: false, missing: string[] }}
 */
export function validateMatchTransport(transport) {
  if (!transport || typeof transport !== 'object') {
    return { ok: false, missing: MATCH_TRANSPORT_METHODS.slice() };
  }
  const missing = [];
  for (const method of MATCH_TRANSPORT_METHODS) {
    if (typeof transport[method] !== 'function') {
      missing.push(method);
    }
  }
  return missing.length === 0 ? { ok: true } : { ok: false, missing };
}

/**
 * Asserts that `transport` implements the `MatchTransport` contract.
 *
 * @param {unknown} transport
 * @returns {object}
 */
export function assertMatchTransport(transport) {
  const result = validateMatchTransport(transport);
  if (!result.ok) {
    throw new TypeError(
      `Invalid MatchTransport; missing required method(s): ${result.missing.join(', ')}`,
    );
  }
  return transport;
}
