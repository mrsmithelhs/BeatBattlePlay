/**
 * Pure BeatBattle scoring engine: net column clash, uncontested, synergy (capped),
 * deterministic read events, and integer musicality.
 *
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock reads, plain JSON only.
 */

import {
  DEFAULT_GRID_STEPS,
  MAX_UNCONTESTED_COLUMNS,
  SOUND_LANES,
  SYNERGY_VALUES,
} from '../config.js';
import { countPatternNotes, patternHasNote } from './edits.js';

/**
 * Instrument triangle: kick > hat > snare > kick.
 * Returns true if `laneA` beats `laneB`.
 *
 * @param {string} laneA
 * @param {string} laneB
 * @returns {boolean}
 */
export function beats(laneA, laneB) {
  return (
    (laneA === 'kick' && laneB === 'hat') ||
    (laneA === 'hat' && laneB === 'snare') ||
    (laneA === 'snare' && laneB === 'kick')
  );
}

/**
 * Computes raw column synergy value for the instruments present in one column.
 * `kick+snare+hat => 3`, `kick+hat => 2`, `snare+hat => 1`, else `0` (`kick+snare => 0`).
 *
 * @param {readonly string[]} notes
 * @returns {number}
 */
export function synergyValue(notes) {
  if (!Array.isArray(notes) || notes.length < 2) return 0;
  const hasKick = notes.includes('kick');
  const hasSnare = notes.includes('snare');
  const hasHat = notes.includes('hat');

  if (hasKick && hasSnare && hasHat) return SYNERGY_VALUES.fullStack;
  if (hasKick && hasHat) return SYNERGY_VALUES.kickHat;
  if (hasSnare && hasHat) return SYNERGY_VALUES.snareHat;
  return 0;
}

/**
 * Selects top `maxColumns` synergy columns for one player.
 * Provisional tie-break: synergy value descending, then earliest step ascending.
 *
 * @param {Array<{ step: number, value: number }>} qualifying
 * @param {number} maxColumns
 * @returns {Record<number, number>}
 */
function selectCappedSynergy(qualifying, maxColumns) {
  const sorted = qualifying.slice().sort((a, b) => {
    if (b.value !== a.value) return b.value - a.value;
    return a.step - b.step;
  });
  const selected = {};
  const limit = Math.min(maxColumns, sorted.length);
  for (let i = 0; i < limit; i += 1) {
    selected[sorted[i].step] = sorted[i].value;
  }
  return selected;
}

function normalizeTokenSpec(tokens, lanes, gridSteps) {
  if (!tokens) return null;
  const list = Array.isArray(tokens) ? tokens : [tokens];
  let resolved = null;
  for (const t of list) {
    if (!t || typeof t !== 'object') continue;
    if (t.type !== 'accent' && t.type !== 'shield') continue;
    if (typeof t.lane !== 'string' || !lanes.includes(t.lane)) continue;
    if (!Number.isInteger(t.step) || t.step < 0 || t.step >= gridSteps) continue;
    resolved = { type: t.type, lane: t.lane, step: t.step };
  }
  return resolved;
}

/**
 * Scores all columns `[0..gridSteps-1]` for net clash, capped uncontested, capped synergy, and verdict.
 *
 * @param {Record<string, readonly number[]>} patternA
 * @param {Record<string, readonly number[]>} patternB
 * @param {{
 *   gridSteps?: number,
 *   lanes?: readonly string[],
 *   maxSynergyColumns?: number,
 *   maxUncontestedColumns?: number | null,
 *   tokensA?: object | Array<object> | null,
 *   tokensB?: object | Array<object> | null,
 * }} [options]
 */
export function scoreColumns(
  patternA,
  patternB,
  {
    gridSteps = DEFAULT_GRID_STEPS,
    lanes = SOUND_LANES,
    maxSynergyColumns = SYNERGY_VALUES.maxColumns,
    maxUncontestedColumns = MAX_UNCONTESTED_COLUMNS,
    tokensA = null,
    tokensB = null,
  } = {},
) {
  const tokenA = normalizeTokenSpec(tokensA, lanes, gridSteps);
  const tokenB = normalizeTokenSpec(tokensB, lanes, gridSteps);
  const includeTokenMeta = tokensA != null || tokensB != null;

  const rawCols = [];
  const qualA = [];
  const qualB = [];
  const unconCap =
    maxUncontestedColumns === null || maxUncontestedColumns === undefined
      ? Infinity
      : maxUncontestedColumns;
  let unconCountA = 0;
  let unconCountB = 0;

  for (let step = 0; step < gridSteps; step += 1) {
    const notesA = [];
    const notesB = [];
    for (const lane of lanes) {
      if (patternHasNote(patternA, lane, step)) notesA.push(lane);
      if (patternHasNote(patternB, lane, step)) notesB.push(lane);
    }

    const shieldLaneA =
      tokenA?.type === 'shield' && tokenA.step === step && notesA.includes(tokenA.lane)
        ? tokenA.lane
        : null;
    const shieldLaneB =
      tokenB?.type === 'shield' && tokenB.step === step && notesB.includes(tokenB.lane)
        ? tokenB.lane
        : null;

    let clashA = 0;
    let clashB = 0;
    let blockedA = false;
    let blockedB = false;
    for (const la of notesA) {
      for (const lb of notesB) {
        if (beats(la, lb)) {
          if (shieldLaneB === lb) {
            blockedB = true;
          } else {
            clashA += 2;
          }
        } else if (beats(lb, la)) {
          if (shieldLaneA === la) {
            blockedA = true;
          } else {
            clashB += 2;
          }
        }
      }
    }

    const baseNetA = Math.max(0, clashA - clashB);
    const baseNetB = Math.max(0, clashB - clashA);
    let accentA = 0;
    let accentB = 0;
    if (notesA.length > 0 && notesB.length > 0) {
      if (
        tokenA?.type === 'accent' &&
        tokenA.step === step &&
        notesA.includes(tokenA.lane) &&
        baseNetB === 0 &&
        !notesB.some((lb) => beats(lb, tokenA.lane))
      ) {
        accentA = 1;
      }
      if (
        tokenB?.type === 'accent' &&
        tokenB.step === step &&
        notesB.includes(tokenB.lane) &&
        baseNetA === 0 &&
        !notesA.some((la) => beats(la, tokenB.lane))
      ) {
        accentB = 1;
      }
    }
    clashA += accentA;
    clashB += accentB;

    const netA = Math.max(0, clashA - clashB);
    const netB = Math.max(0, clashB - clashA);
    let uncontestedA = 0;
    if (notesA.length > 0 && notesB.length === 0 && unconCountA < unconCap) {
      uncontestedA = 1;
      unconCountA += 1;
    }
    let uncontestedB = 0;
    if (notesB.length > 0 && notesA.length === 0 && unconCountB < unconCap) {
      uncontestedB = 1;
      unconCountB += 1;
    }

    const synValA = netB === 0 ? synergyValue(notesA) : 0;
    const synValB = netA === 0 ? synergyValue(notesB) : 0;

    if (synValA > 0) qualA.push({ step, value: synValA });
    if (synValB > 0) qualB.push({ step, value: synValB });

    rawCols.push({
      step,
      clashA,
      clashB,
      netA,
      netB,
      uncontestedA,
      uncontestedB,
      blockedA,
      blockedB,
      accentA,
      accentB,
    });
  }

  const cappedSynA = selectCappedSynergy(qualA, maxSynergyColumns);
  const cappedSynB = selectCappedSynergy(qualB, maxSynergyColumns);

  return rawCols.map((col) => {
    const synergyA = cappedSynA[col.step] ?? 0;
    const synergyB = cappedSynB[col.step] ?? 0;
    const totA = col.netA + col.uncontestedA + synergyA;
    const totB = col.netB + col.uncontestedB + synergyB;
    const verdict = totA > totB ? 'A' : totB > totA ? 'B' : 'even';
    const out = {
      step: col.step,
      clashA: col.clashA,
      clashB: col.clashB,
      netA: col.netA,
      netB: col.netB,
      uncontestedA: col.uncontestedA,
      uncontestedB: col.uncontestedB,
      synergyA,
      synergyB,
      verdict,
    };
    if (includeTokenMeta) {
      out.blockedA = col.blockedA;
      out.blockedB = col.blockedB;
      out.accentA = col.accentA;
      out.accentB = col.accentB;
    }
    return out;
  });
}

function isNewNote(nowPattern, prevPattern, lane, step) {
  return patternHasNote(nowPattern, lane, step) && !patternHasNote(prevPattern, lane, step);
}

function isKeptUnmoved(originMap, lane, step) {
  return originMap?.byLane?.[lane]?.[step]?.kind === 'kept';
}

function slidAwayFromStep(originMap, nowPattern, lane, step) {
  if (patternHasNote(nowPattern, lane, step)) return false;
  const laneEntries = originMap?.byLane?.[lane];
  if (!laneEntries) return false;
  for (const key of Object.keys(laneEntries)) {
    const entry = laneEntries[key];
    if (entry && entry.kind === 'slid' && entry.origStep === step) {
      return true;
    }
  }
  return false;
}

function detectDirectReadEvent({
  netSelf,
  blockedSelf = false,
  prevSelf,
  nowSelf,
  originMapSelf,
  prevOpp,
  nowOpp,
  step,
  lanes,
}) {
  // Priority 1: calledIt — kept note (L, s) beats opponent's new note (M, s), and netSelf(s) > 0.
  if (netSelf > 0) {
    for (const laneSelf of lanes) {
      if (!patternHasNote(nowSelf, laneSelf, step) || !isKeptUnmoved(originMapSelf, laneSelf, step)) {
        continue;
      }
      for (const laneOpp of lanes) {
        if (isNewNote(nowOpp, prevOpp, laneOpp, step) && beats(laneSelf, laneOpp)) {
          return 'calledIt';
        }
      }
    }
  }

  // Priority 2: read — new note (L, s) beats opponent's standing/present note (M, s) in both prev & now, and netSelf(s) > 0.
  if (netSelf > 0) {
    for (const laneSelf of lanes) {
      if (!isNewNote(nowSelf, prevSelf, laneSelf, step)) continue;
      for (const laneOpp of lanes) {
        if (
          patternHasNote(prevOpp, laneOpp, step) &&
          patternHasNote(nowOpp, laneOpp, step) &&
          beats(laneSelf, laneOpp)
        ) {
          return 'read';
        }
      }
    }
  }

  // Priority 3: blocked — Shield negated direct counter damage on this column.
  if (blockedSelf) {
    return 'blocked';
  }

  // Priority 4: dodged — standing note (L, s) slid away (L absent at s in nowSelf, ended elsewhere on L),
  // AND opponent has a new note (M, s) that beats L.
  for (const laneSelf of lanes) {
    if (!slidAwayFromStep(originMapSelf, nowSelf, laneSelf, step)) continue;
    for (const laneOpp of lanes) {
      if (isNewNote(nowOpp, prevOpp, laneOpp, step) && beats(laneOpp, laneSelf)) {
        return 'dodged';
      }
    }
  }

  return null;
}

/**
 * Computes deterministic read events sorted by `step` ascending, then `player` (`'A'` before `'B'`).
 * Priority per `(player, step)` is at most one event: `calledIt > read > blocked > dodged > caught`.
 *
 * @param {{
 *   prevA: Record<string, readonly number[]>,
 *   prevB: Record<string, readonly number[]>,
 *   nowA: Record<string, readonly number[]>,
 *   nowB: Record<string, readonly number[]>,
 *   originMapA: object,
 *   originMapB: object,
 *   columns: Array<{ step: number, netA: number, netB: number, blockedA?: boolean, blockedB?: boolean }>,
 *   gridSteps?: number,
 *   lanes?: readonly string[],
 * }} params
 * @returns {Array<{ step: number, player: 'A' | 'B', type: 'calledIt' | 'read' | 'blocked' | 'dodged' | 'caught' }>}
 */
export function computeReadEvents({
  prevA,
  prevB,
  nowA,
  nowB,
  originMapA,
  originMapB,
  columns,
  gridSteps = DEFAULT_GRID_STEPS,
  lanes = SOUND_LANES,
}) {
  const events = [];

  for (let step = 0; step < gridSteps; step += 1) {
    const col = columns[step];
    let evA = detectDirectReadEvent({
      netSelf: col.netA,
      blockedSelf: Boolean(col.blockedA),
      prevSelf: prevA,
      nowSelf: nowA,
      originMapSelf: originMapA,
      prevOpp: prevB,
      nowOpp: nowB,
      step,
      lanes,
    });
    let evB = detectDirectReadEvent({
      netSelf: col.netB,
      blockedSelf: Boolean(col.blockedB),
      prevSelf: prevB,
      nowSelf: nowB,
      originMapSelf: originMapB,
      prevOpp: prevA,
      nowOpp: nowA,
      step,
      lanes,
    });

    if ((evA === 'calledIt' || evA === 'read') && evB === null) {
      evB = 'caught';
    }
    if ((evB === 'calledIt' || evB === 'read') && evA === null) {
      evA = 'caught';
    }

    if (evA !== null) {
      events.push({ step, player: 'A', type: evA });
    }
    if (evB !== null) {
      events.push({ step, player: 'B', type: evB });
    }
  }

  return events;
}

/**
 * Computes Musicality Variety (0-3) using pure integer arithmetic.
 *
 * @param {Record<string, readonly number[]>} pattern
 * @param {readonly string[]} [lanes]
 * @returns {number}
 */
export function computeVariety(pattern, lanes = SOUND_LANES) {
  let usedLanes = 0;
  let totalNotes = 0;
  let maxLaneNoteCount = 0;

  for (const lane of lanes) {
    const count = Array.isArray(pattern?.[lane]) ? pattern[lane].length : 0;
    if (count > 0) {
      usedLanes += 1;
      totalNotes += count;
      if (count > maxLaneNoteCount) {
        maxLaneNoteCount = count;
      }
    }
  }

  if (totalNotes === 0 || usedLanes < 2) return 0;
  if (usedLanes === 2) return 1;
  // 3+ lanes used; 3 points iff maxLaneNoteCount <= 60% of totalNotes (5 * max <= 3 * total).
  if (maxLaneNoteCount * 5 <= totalNotes * 3) return 3;
  return 2;
}

/**
 * Computes Musicality Syncopation (0-3) with integer pulse gate.
 *
 * @param {Record<string, readonly number[]>} pattern
 * @param {readonly string[]} [lanes]
 * @returns {number}
 */
export function computeSyncopation(pattern, lanes = SOUND_LANES) {
  let strongCount = 0;
  let nonStrongCount = 0;
  let oddCount = 0;
  let nonStrongLanes = 0;

  for (const lane of lanes) {
    const steps = Array.isArray(pattern?.[lane]) ? pattern[lane] : [];
    let laneHasNonStrong = false;
    for (const step of steps) {
      if (step % 4 === 0) {
        strongCount += 1;
      } else {
        nonStrongCount += 1;
        laneHasNonStrong = true;
        if (step % 2 === 1) {
          oddCount += 1;
        }
      }
    }
    if (laneHasNonStrong) {
      nonStrongLanes += 1;
    }
  }

  // Pulse gate: >= 2 strong notes AND strongCount >= nonStrongCount / 3.
  if (strongCount < 2 || strongCount * 3 < nonStrongCount) {
    return 0;
  }

  if (nonStrongCount >= 4 && nonStrongLanes >= 2) return 3;
  if (nonStrongCount >= 3 && oddCount >= 1) return 2;
  if (nonStrongCount >= 2) return 1;
  return 0;
}

/**
 * Computes Musicality Consistency (0-3) using pure integer arithmetic.
 *
 * @param {{
 *   turn: number,
 *   totalNotes: number,
 *   prevTotalNotes: number,
 *   keptCount: number,
 *   m: number,
 * }} params
 * @returns {number}
 */
export function computeConsistency({ turn, totalNotes, prevTotalNotes, keptCount, m }) {
  if (turn === 1) {
    return totalNotes >= 3 ? 2 : 0;
  }
  if (prevTotalNotes === 0) return 0;
  if (m === 0 || keptCount * 4 < prevTotalNotes) return 0;
  if (keptCount * 2 >= prevTotalNotes) {
    return m >= 2 && m <= 5 ? 3 : 2;
  }
  return 1;
}

/**
 * Computes all three Musicality parts (0-3 each, max 9) for one player.
 *
 * @param {{
 *   turn: number,
 *   pattern: Record<string, readonly number[]>,
 *   prevPattern: Record<string, readonly number[]>,
 *   keptCount: number,
 *   m: number,
 *   lanes?: readonly string[],
 * }} params
 * @returns {{ variety: number, syncopation: number, consistency: number }}
 */
export function computeMusicality({
  turn,
  pattern,
  prevPattern,
  keptCount,
  m,
  lanes = SOUND_LANES,
}) {
  const totalNotes = countPatternNotes(pattern, lanes);
  const prevTotalNotes = countPatternNotes(prevPattern, lanes);

  return {
    variety: computeVariety(pattern, lanes),
    syncopation: computeSyncopation(pattern, lanes),
    consistency: computeConsistency({
      turn,
      totalNotes,
      prevTotalNotes,
      keptCount,
      m,
    }),
  };
}

/**
 * Scores a complete turn for both players.
 *
 * @param {{
 *   turn: number,
 *   prevA: Record<string, readonly number[]>,
 *   prevB: Record<string, readonly number[]>,
 *   nowA: Record<string, readonly number[]>,
 *   nowB: Record<string, readonly number[]>,
 *   originMapA: object,
 *   originMapB: object,
 *   mA: number,
 *   mB: number,
 *   keptCountA: number,
 *   keptCountB: number,
 *   gridSteps?: number,
 *   lanes?: readonly string[],
 *   maxUncontestedColumns?: number | null,
 *   tokensA?: object | Array<object> | null,
 *   tokensB?: object | Array<object> | null,
 * }} params
 */
export function scoreTurn({
  turn,
  prevA,
  prevB,
  nowA,
  nowB,
  originMapA,
  originMapB,
  mA,
  mB,
  keptCountA,
  keptCountB,
  gridSteps = DEFAULT_GRID_STEPS,
  lanes = SOUND_LANES,
  maxUncontestedColumns = MAX_UNCONTESTED_COLUMNS,
  tokensA = null,
  tokensB = null,
}) {
  const columns = scoreColumns(nowA, nowB, {
    gridSteps,
    lanes,
    maxUncontestedColumns,
    tokensA,
    tokensB,
  });
  const readEvents = computeReadEvents({
    prevA,
    prevB,
    nowA,
    nowB,
    originMapA,
    originMapB,
    columns,
    gridSteps,
    lanes,
  });

  const musA = computeMusicality({
    turn,
    pattern: nowA,
    prevPattern: prevA,
    keptCount: keptCountA,
    m: mA,
    lanes,
  });
  const musB = computeMusicality({
    turn,
    pattern: nowB,
    prevPattern: prevB,
    keptCount: keptCountB,
    m: mB,
    lanes,
  });

  let colPointsA = 0;
  let colPointsB = 0;
  let columnsWonA = 0;
  let columnsWonB = 0;

  for (const col of columns) {
    colPointsA += col.netA + col.uncontestedA + col.synergyA;
    colPointsB += col.netB + col.uncontestedB + col.synergyB;
    if (col.verdict === 'A') columnsWonA += 1;
    else if (col.verdict === 'B') columnsWonB += 1;
  }

  const musicalityTotalA = musA.variety + musA.syncopation + musA.consistency;
  const musicalityTotalB = musB.variety + musB.syncopation + musB.consistency;

  return {
    columns,
    readEvents,
    musicality: {
      A: musA,
      B: musB,
    },
    columnsWon: {
      A: columnsWonA,
      B: columnsWonB,
    },
    musicalityTotal: {
      A: musicalityTotalA,
      B: musicalityTotalB,
    },
    turnScore: {
      A: colPointsA + musicalityTotalA,
      B: colPointsB + musicalityTotalB,
    },
  };
}

/**
 * Adds integer ruleset bonus points (e.g., Showtime Fill/Drop) to a turn score pair.
 *
 * @param {{ A: number, B: number }} turnScore
 * @param {{ A?: number, B?: number } | null | undefined} bonusByPlayer
 * @returns {{ A: number, B: number }}
 */
export function applyTurnBonus(turnScore, bonusByPlayer) {
  const bonusA = Number.isInteger(bonusByPlayer?.A) ? bonusByPlayer.A : 0;
  const bonusB = Number.isInteger(bonusByPlayer?.B) ? bonusByPlayer.B : 0;
  return {
    A: (turnScore?.A ?? 0) + bonusA,
    B: (turnScore?.B ?? 0) + bonusB,
  };
}
