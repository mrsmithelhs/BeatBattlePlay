/**
 * Pure Showtime curated ruleset (`ruleset: 'showtime'`).
 *
 * 8-round Song Form arc:
 *   R1–R2 Intro -> R3 Verse -> R4 Mid-Fill (-1⚡ Beat 4, +1 clash cap +3)
 *   -> R5 Break (clear standing Beat-4 notes -> Break Armed)
 *   -> R6 Build -> R7 Drop (Drop! +3 once on Beat-4 clash win or Beat-1 Kick win/uncontested)
 *   -> R8 Finale Fill (-1⚡ Beat 4, +1 clash cap +3) -> Sudden Death (no Fill discount)
 *
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock reads, zero external imports.
 */

export const SHOWTIME_FILL_ZONE_STEPS = Object.freeze([12, 13, 14, 15]);
export const SHOWTIME_MAX_FILL_BONUS = 3;
export const SHOWTIME_DROP_BONUS = 3;

const PHASE_TABLE = Object.freeze({
  1: Object.freeze({ phase: 'intro', phaseLabel: 'Intro', fill: false, brk: false }),
  2: Object.freeze({ phase: 'intro', phaseLabel: 'Intro', fill: false, brk: false }),
  3: Object.freeze({ phase: 'verse', phaseLabel: 'Verse', fill: false, brk: false }),
  4: Object.freeze({ phase: 'mid_fill', phaseLabel: 'Mid-Fill', fill: true, brk: false }),
  5: Object.freeze({ phase: 'break', phaseLabel: 'Break', fill: false, brk: true }),
  6: Object.freeze({ phase: 'build', phaseLabel: 'Build', fill: false, brk: false }),
  7: Object.freeze({ phase: 'drop', phaseLabel: 'Drop', fill: false, brk: false }),
  8: Object.freeze({ phase: 'finale_fill', phaseLabel: 'Finale Fill', fill: true, brk: false }),
});

/**
 * Maps `(turn, isSuddenDeath)` to the Showtime Song Form phase metadata.
 *
 * @param {number} turn
 * @param {boolean} [isSuddenDeath=false]
 */
export function getShowtimePhase(turn, isSuddenDeath = false) {
  if (Boolean(isSuddenDeath) || !Number.isInteger(turn) || turn < 1 || turn > 8) {
    return {
      id: 'sudden_death',
      phase: 'sudden_death',
      phaseLabel: 'Sudden Death',
      fillZoneSteps: [],
      breakZoneSteps: [],
    };
  }
  const entry = PHASE_TABLE[turn];
  return {
    id: entry.phase,
    phase: entry.phase,
    phaseLabel: entry.phaseLabel,
    fillZoneSteps: entry.fill ? SHOWTIME_FILL_ZONE_STEPS.slice() : [],
    breakZoneSteps: entry.brk ? SHOWTIME_FILL_ZONE_STEPS.slice() : [],
  };
}

/**
 * Computes the effective edit cost under Showtime Fill Zone rules.
 *
 * @param {{ type?: string, lane?: string, step?: number, toStep?: number }} edit
 * @param {number} baseCost
 * @param {object | number | null | undefined} ruleViewOrTurn
 * @param {boolean} [isSuddenDeath=false]
 * @returns {number}
 */
export function getShowtimeEditCost(edit, baseCost, ruleViewOrTurn, isSuddenDeath = false) {
  if (!edit || typeof baseCost !== 'number' || !Number.isFinite(baseCost)) {
    return baseCost;
  }

  let fillSteps = null;
  if (ruleViewOrTurn && typeof ruleViewOrTurn === 'object') {
    if (ruleViewOrTurn.id !== undefined && ruleViewOrTurn.id !== 'showtime') {
      return baseCost;
    }
    fillSteps = Array.isArray(ruleViewOrTurn.fillZoneSteps) ? ruleViewOrTurn.fillZoneSteps : null;
  } else if (Number.isInteger(ruleViewOrTurn)) {
    fillSteps = getShowtimePhase(ruleViewOrTurn, isSuddenDeath).fillZoneSteps;
  }

  if (!fillSteps || fillSteps.length === 0) {
    return baseCost;
  }

  if (edit.type === 'add' && fillSteps.includes(edit.step)) {
    return Math.max(0, baseCost - 1);
  }
  if (edit.type === 'slide' && fillSteps.includes(edit.toStep)) {
    return Math.max(0, baseCost - 1);
  }
  return baseCost;
}

/**
 * Returns a `getEditCost` callback for `normalizeEdits` when a Beat-4 Fill Zone is active,
 * or `null` when no discount applies.
 *
 * @param {object | number | null | undefined} ruleViewOrTurn
 * @param {boolean} [isSuddenDeath=false]
 */
export function createShowtimeEditCostFn(ruleViewOrTurn, isSuddenDeath = false) {
  let fillSteps = null;
  if (ruleViewOrTurn && typeof ruleViewOrTurn === 'object') {
    if (ruleViewOrTurn.id !== undefined && ruleViewOrTurn.id !== 'showtime') {
      return null;
    }
    fillSteps = Array.isArray(ruleViewOrTurn.fillZoneSteps) ? ruleViewOrTurn.fillZoneSteps : null;
  } else if (Number.isInteger(ruleViewOrTurn)) {
    fillSteps = getShowtimePhase(ruleViewOrTurn, isSuddenDeath).fillZoneSteps;
  }

  if (!fillSteps || fillSteps.length === 0) {
    return null;
  }

  const fillSet = Object.create(null);
  for (let i = 0; i < fillSteps.length; i += 1) {
    fillSet[fillSteps[i]] = true;
  }

  return (edit, baseCost) => {
    if (!edit || typeof baseCost !== 'number' || !Number.isFinite(baseCost)) {
      return baseCost;
    }
    if (edit.type === 'add' && fillSet[edit.step] === true) {
      return Math.max(0, baseCost - 1);
    }
    if (edit.type === 'slide' && fillSet[edit.toStep] === true) {
      return Math.max(0, baseCost - 1);
    }
    return baseCost;
  };
}

/**
 * Counts notes in `pattern` that fall on any step in `steps`.
 *
 * @param {Record<string, readonly number[]>} pattern
 * @param {readonly number[]} [steps=SHOWTIME_FILL_ZONE_STEPS]
 * @returns {number}
 */
export function countNotesInSteps(pattern, steps = SHOWTIME_FILL_ZONE_STEPS) {
  if (!pattern || typeof pattern !== 'object') return 0;
  let count = 0;
  for (const lane of Object.keys(pattern)) {
    const laneSteps = pattern[lane];
    if (!Array.isArray(laneSteps)) continue;
    for (let i = 0; i < laneSteps.length; i += 1) {
      if (steps.includes(laneSteps[i])) {
        count += 1;
      }
    }
  }
  return count;
}

function buildShowtimeStateEnvelope({ turn = 1, isSuddenDeath = false, breakPrimed, dropAwarded }) {
  const phaseInfo = getShowtimePhase(turn, isSuddenDeath);
  const bpA = Boolean(breakPrimed?.A);
  const bpB = Boolean(breakPrimed?.B);
  const daA = Boolean(dropAwarded?.A);
  const daB = Boolean(dropAwarded?.B);
  return {
    id: 'showtime',
    phase: phaseInfo.phase,
    phaseLabel: phaseInfo.phaseLabel,
    fillZoneSteps: phaseInfo.fillZoneSteps.slice(),
    breakZoneSteps: phaseInfo.breakZoneSteps.slice(),
    A: { breakPrimed: bpA, dropAwarded: daA },
    B: { breakPrimed: bpB, dropAwarded: daB },
    breakPrimed: { A: bpA, B: bpB },
    dropAwarded: { A: daA, B: daB },
  };
}

function readPlayerFlag(rs, key, player) {
  return Boolean(rs?.[player]?.[key] ?? rs?.[key]?.[player]);
}

export function createShowtimeRuleState(config = {}) {
  const turn = Number.isInteger(config?.turn) ? config.turn : 1;
  const isSuddenDeath = Boolean(config?.isSuddenDeath);
  return buildShowtimeStateEnvelope({
    turn,
    isSuddenDeath,
    breakPrimed: { A: false, B: false },
    dropAwarded: { A: false, B: false },
  });
}

export function syncShowtimeRuleStateForTurn(ruleState, turn, isSuddenDeath = false) {
  return buildShowtimeStateEnvelope({
    turn,
    isSuddenDeath,
    breakPrimed: {
      A: readPlayerFlag(ruleState, 'breakPrimed', 'A'),
      B: readPlayerFlag(ruleState, 'breakPrimed', 'B'),
    },
    dropAwarded: {
      A: readPlayerFlag(ruleState, 'dropAwarded', 'A'),
      B: readPlayerFlag(ruleState, 'dropAwarded', 'B'),
    },
  });
}

export function projectShowtimeRuleView(match, playerId = null) {
  const rs = match?.ruleState ?? createShowtimeRuleState();
  const view = buildShowtimeStateEnvelope({
    turn: match?.turn ?? 1,
    isSuddenDeath: Boolean(match?.isSuddenDeath),
    breakPrimed: {
      A: readPlayerFlag(rs, 'breakPrimed', 'A'),
      B: readPlayerFlag(rs, 'breakPrimed', 'B'),
    },
    dropAwarded: {
      A: readPlayerFlag(rs, 'dropAwarded', 'A'),
      B: readPlayerFlag(rs, 'dropAwarded', 'B'),
    },
  });
  if (playerId === 'A' || playerId === 'B') {
    view.selfBreakPrimed = view[playerId].breakPrimed;
    view.selfDropAwarded = view[playerId].dropAwarded;
  }
  return view;
}

/**
 * Evaluates Showtime Fill Clash (`R4`/`R8`), Break Priming (`R5`), and Drop Cash-out (`R6`/`R7`)
 * for a resolving turn and returns updated `ruleState`, `ruleView`, `bonusByPlayer`, and `ruleEvents`.
 *
 * @param {object} match
 * @param {{
 *   columns: Array<object>,
 *   prevA: Record<string, readonly number[]>,
 *   prevB: Record<string, readonly number[]>,
 *   nowA: Record<string, readonly number[]>,
 *   nowB: Record<string, readonly number[]>,
 * }} params
 */
export function resolveShowtimeTurn(match, { columns, prevA, prevB, nowA, nowB }) {
  const phaseInfo = getShowtimePhase(match?.turn ?? 1, Boolean(match?.isSuddenDeath));
  const prevState = match?.ruleState ?? createShowtimeRuleState();
  const breakPrimed = {
    A: readPlayerFlag(prevState, 'breakPrimed', 'A'),
    B: readPlayerFlag(prevState, 'breakPrimed', 'B'),
  };
  const dropAwarded = {
    A: readPlayerFlag(prevState, 'dropAwarded', 'A'),
    B: readPlayerFlag(prevState, 'dropAwarded', 'B'),
  };

  const bonusByPlayer = { A: 0, B: 0 };
  const ruleEvents = [];

  // 1. R4 & R8 Beat-4 Fill Clash: +1 per won Beat-4 column (netSelf > 0), capped at +3 per player.
  if (phaseInfo.fillZoneSteps.length > 0 && Array.isArray(columns)) {
    for (const player of ['A', 'B']) {
      const wonSteps = [];
      for (let i = 0; i < phaseInfo.fillZoneSteps.length; i += 1) {
        const step = phaseInfo.fillZoneSteps[i];
        const col = columns[step];
        const netSelf = col ? (player === 'A' ? col.netA : col.netB) : 0;
        if (netSelf > 0) {
          wonSteps.push(step);
        }
      }
      const awardedSteps = wonSteps.slice(0, SHOWTIME_MAX_FILL_BONUS);
      const pts = awardedSteps.length;
      if (pts > 0) {
        bonusByPlayer[player] += pts;
        ruleEvents.push({
          type: 'fill_bonus',
          player,
          points: pts,
          steps: awardedSteps,
        });
      }
    }
  }

  // 2. R5 Break: started R5 with >= 1 standing note in [12..15] AND ends R5 with 0 notes in [12..15].
  if (phaseInfo.phase === 'break') {
    for (const player of ['A', 'B']) {
      const prevPat = player === 'A' ? prevA : prevB;
      const nowPat = player === 'A' ? nowA : nowB;
      const startBeat4 = countNotesInSteps(prevPat, SHOWTIME_FILL_ZONE_STEPS);
      const endBeat4 = countNotesInSteps(nowPat, SHOWTIME_FILL_ZONE_STEPS);
      if (startBeat4 >= 1 && endBeat4 === 0) {
        breakPrimed[player] = true;
        ruleEvents.push({
          type: 'break_primed',
          player,
          step: 12,
        });
      }
    }
  }

  // 3. R6 Build / R7 Drop: primed player cashes +3 once via winning Beat-4 clash OR winning/uncontested Beat-1 Kick.
  if (phaseInfo.phase === 'build' || phaseInfo.phase === 'drop') {
    for (const player of ['A', 'B']) {
      if (!breakPrimed[player] || dropAwarded[player]) continue;
      const nowPat = player === 'A' ? nowA : nowB;
      const beat4WonSteps = [];
      if (Array.isArray(columns)) {
        for (let i = 0; i < SHOWTIME_FILL_ZONE_STEPS.length; i += 1) {
          const step = SHOWTIME_FILL_ZONE_STEPS[i];
          const col = columns[step];
          const netSelf = col ? (player === 'A' ? col.netA : col.netB) : 0;
          if (netSelf > 0) beat4WonSteps.push(step);
        }
      }
      const col0 = Array.isArray(columns) ? columns[0] : null;
      const hasBeat1Kick = Array.isArray(nowPat?.kick) && nowPat.kick.includes(0);
      const beat1KickWonOrOpen = Boolean(
        hasBeat1Kick &&
          col0 &&
          (player === 'A'
            ? col0.netA > 0 || col0.uncontestedA > 0
            : col0.netB > 0 || col0.uncontestedB > 0),
      );

      if (beat4WonSteps.length > 0 || beat1KickWonOrOpen) {
        bonusByPlayer[player] += SHOWTIME_DROP_BONUS;
        dropAwarded[player] = true;
        breakPrimed[player] = false;
        const trigger = beat4WonSteps.length > 0 ? 'beat4_clash' : 'beat1_kick';
        const steps = beat4WonSteps.length > 0 ? [beat4WonSteps[0]] : [0];
        ruleEvents.push({
          type: 'drop_cashed',
          player,
          points: SHOWTIME_DROP_BONUS,
          trigger,
          steps,
        });
      }
    }

    // Clear unused breakPrimed after R7 resolves so it never leaks into R8 or sudden death.
    if (phaseInfo.phase === 'drop') {
      breakPrimed.A = false;
      breakPrimed.B = false;
    }
  } else if (phaseInfo.phase === 'sudden_death') {
    breakPrimed.A = false;
    breakPrimed.B = false;
  }

  const nextRuleState = buildShowtimeStateEnvelope({
    turn: match?.turn ?? 1,
    isSuddenDeath: Boolean(match?.isSuddenDeath),
    breakPrimed,
    dropAwarded,
  });

  const ruleView = {
    ...buildShowtimeStateEnvelope({
      turn: match?.turn ?? 1,
      isSuddenDeath: Boolean(match?.isSuddenDeath),
      breakPrimed,
      dropAwarded,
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
