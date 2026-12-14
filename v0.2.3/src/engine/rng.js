/**
 * Pure deterministic seeded PRNG (Mulberry32).
 *
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock or ambient entropy.
 */

const UINT32_MOD = 0x100000000; // 2^32

// Mulberry32 empirical Weyl increment constant (odd 32-bit step; distinct from 2^32 / phi = 0x9e3779b9).
const MULBERRY_INCREMENT = 0x6d2b79f5;

// Mulberry32 mixing shift/OR constants from Tommy Ettinger's public-domain Mulberry32.
const MIX_SHIFT_1 = 15;
const MIX_SHIFT_2 = 7;
const MIX_SHIFT_3 = 14;
const MIX_OR_2 = 61;

/**
 * Creates a deterministic Mulberry32 PRNG instance.
 *
 * @param {number} [seed=1]
 */
export function createRng(seed = 1) {
  if (typeof seed !== 'number' || !Number.isInteger(seed)) {
    throw new TypeError(`RNG seed must be an integer; got ${String(seed)}`);
  }

  let state = seed >>> 0;

  /**
   * Advances state and returns a uniformly distributed unsigned 32-bit integer.
   * @returns {number}
   */
  function nextUint32() {
    state = (state + MULBERRY_INCREMENT) | 0;
    // `state | 1` guarantees an odd multiplier in the Mix step to preserve full 32-bit bijectivity.
    let t = Math.imul(state ^ (state >>> MIX_SHIFT_1), state | 1);
    t ^= t + Math.imul(t ^ (t >>> MIX_SHIFT_2), t | MIX_OR_2);
    return (t ^ (t >>> MIX_SHIFT_3)) >>> 0;
  }

  /**
   * Returns a uniform float in [0, 1).
   * @returns {number}
   */
  function nextFloat() {
    return nextUint32() / UINT32_MOD;
  }

  /**
   * Returns an unbiased integer in [min, maxInclusive] using rejection sampling.
   *
   * @param {number} min
   * @param {number} maxInclusive
   * @returns {number}
   */
  function nextInt(min, maxInclusive) {
    if (!Number.isInteger(min) || !Number.isInteger(maxInclusive)) {
      throw new TypeError(`nextInt bounds must be integers; got [${String(min)}, ${String(maxInclusive)}]`);
    }
    if (min > maxInclusive) {
      throw new RangeError(`nextInt min (${min}) must be <= maxInclusive (${maxInclusive})`);
    }
    const span = maxInclusive - min + 1;
    if (span > UINT32_MOD) {
      throw new RangeError(`nextInt range span (${span}) exceeds 32-bit capacity`);
    }
    // Reject values >= floor(2^32 / span) * span to eliminate modulo bias.
    const limit = UINT32_MOD - (UINT32_MOD % span);
    let r = nextUint32();
    while (r >= limit) {
      r = nextUint32();
    }
    return min + (r % span);
  }

  /**
   * Picks a uniformly random element from a non-empty array.
   *
   * @template T
   * @param {readonly T[]} arr
   * @returns {T}
   */
  function pick(arr) {
    if (!Array.isArray(arr) || arr.length === 0) {
      throw new RangeError('rng.pick requires a non-empty array');
    }
    return arr[nextInt(0, arr.length - 1)];
  }

  /**
   * Returns the current internal 32-bit state for deterministic inspection.
   * @returns {number}
   */
  function getState() {
    return state >>> 0;
  }

  return {
    nextUint32,
    nextFloat,
    nextInt,
    pick,
    getState,
  };
}
