/**
 * Pure DOM-free BeatBattle grid projection and edit-gesture model.
 *
 * Pure ES module: zero DOM, zero Web Audio, zero Math.random(), zero wall-clock reads.
 */

import {
  DEFAULT_GRID_STEPS,
  EDIT_COSTS,
  ENERGY_SCHEDULE,
  MAX_NOTES_PER_PLAYER,
  SOUND_LANES,
  TOKEN_COSTS,
} from '../config.js';
import {
  countPatternNotes,
  createEmptyPattern,
  normalizeEdits,
  normalizePattern,
  patternHasNote,
} from '../engine/edits.js';
import { createShowtimeEditCostFn } from '../engine/rulesets/showtime.js';
import {
  createCallResponseEditCostFn,
  isCallResponseAnswerEdit,
} from '../engine/rulesets/callResponse.js';
import { beats, synergyValue } from '../engine/scoring.js';
import { getStrings } from '../strings.js';

/**
 * Creates a fresh ruleset-aware `getEditCost` callback for `normalizeEdits`, or `null`
 * when no ruleset pricing modifier applies.
 */
export function createRulesetEditCostFn(ruleView) {
  if (!ruleView || typeof ruleView !== 'object') return null;
  if (ruleView.id === 'showtime') {
    return createShowtimeEditCostFn(ruleView);
  }
  if (ruleView.id === 'call_response') {
    return createCallResponseEditCostFn(ruleView);
  }
  return null;
}

/**
 * Shared Showtime Reveal callout formatter consumed identically by `gridModel.js` and `fxCanvas.js`.
 */
export function formatShowtimeRuleCallout(rev, strings = getStrings()) {
  if (!rev || typeof rev !== 'object') return null;
  if (rev.type === 'drop_cashed') {
    const pts = Number.isInteger(rev.points) && rev.points > 0 ? rev.points : 3;
    const tmpl = strings?.battleCalloutDrop ?? 'DROP +3';
    return pts === 3 ? tmpl : tmpl.replace(/\d+$/, String(pts));
  }
  if (rev.type === 'break_primed') {
    return strings?.battleCalloutBreakArmed ?? 'BREAK ARMED';
  }
  if (rev.type === 'fill_bonus') {
    return strings?.battleCalloutFillStep ?? 'FILL +1';
  }
  return null;
}

/**
 * Shared Groove Showcase Reveal callout formatter consumed identically by `gridModel.js` and `fxCanvas.js`.
 */
export function formatShowcaseRuleCallout(rev, strings = getStrings()) {
  if (!rev || typeof rev !== 'object') return null;
  if (rev.type === 'card_completed') {
    const pts = Number.isInteger(rev.points) && rev.points > 0 ? rev.points : 3;
    const tmpl = strings?.battleCalloutCard ?? 'CARD +3';
    return pts === 3 ? tmpl : tmpl.replace(/\d+$/, String(pts));
  }
  if (rev.type === 'hot_beat_bonus') {
    return strings?.battleCalloutHotBeat ?? 'HOT BEAT +1';
  }
  return null;
}

/**
 * Shared Call & Response Reveal callout formatter consumed identically by `gridModel.js` and `fxCanvas.js`.
 */
export function formatCallResponseRuleCallout(rev, strings = getStrings()) {
  if (!rev || typeof rev !== 'object' || rev.type !== 'answer_bonus') return null;
  if (rev.quality === 'answered') {
    const pts = Number.isInteger(rev.points) && rev.points > 0 ? rev.points : 3;
    const tmpl = strings?.battleCalloutAnswered ?? 'ANSWERED! +3';
    return pts === 3 ? tmpl : tmpl.replace(/\d+$/, String(pts));
  }
  const pts = Number.isInteger(rev.points) && rev.points > 0 ? rev.points : 1;
  const tmpl = strings?.battleCalloutParrot ?? 'PARROT +1';
  return pts === 1 ? tmpl : tmpl.replace(/\d+$/, String(pts));
}

export const COUNTER_LANE_FOR = Object.freeze({
  snare: 'hat',
  hat: 'kick',
  kick: 'snare',
});

export const READ_EVENT_LABELS = Object.freeze({
  read: 'Read!',
  dodged: 'Dodged!',
  caught: 'Caught',
  calledIt: 'Called it!',
  blocked: 'Blocked!',
});

export const VERDICT_GLYPHS = Object.freeze({
  A: '▲',
  B: '▼',
  even: '=',
});

/**
 * Returns threat sightline descriptors for opponent notes in `step`.
 * Deliberately exposes only `{ step, oppLane, counterLane, cost }` (never promised point deltas).
 *
 * @param {{
 *   oppPattern: Record<string, readonly number[]>,
 *   step: number,
 *   lanes?: readonly string[],
 * }} params
 * @returns {Array<{ step: number, oppLane: string, counterLane: string, cost: number }>}
 */
export function getThreatSightline({ oppPattern, step, lanes = SOUND_LANES }) {
  if (!Number.isInteger(step) || step < 0 || !oppPattern) return [];
  const sightlines = [];
  for (const oppLane of lanes) {
    if (!patternHasNote(oppPattern, oppLane, step)) continue;
    const counterLane = COUNTER_LANE_FOR[oppLane];
    if (!counterLane || !lanes.includes(counterLane)) continue;
    sightlines.push({
      step,
      oppLane,
      counterLane,
      cost: EDIT_COSTS.add[counterLane],
    });
  }
  return sightlines;
}

/**
 * Returns the recommended counter lanes for a step column based on opponent notes.
 * Aligned strictly with `getThreatSightline()`.
 *
 * @param {{
 *   oppPattern: Record<string, readonly number[]>,
 *   step: number,
 *   lanes?: readonly string[],
 * }} params
 * @returns {string[]}
 */
export function getCounterHintLanesForStep({ oppPattern, step, lanes = SOUND_LANES }) {
  const sightlines = getThreatSightline({ oppPattern, step, lanes });
  const counterLanes = [];
  for (const s of sightlines) {
    if (!counterLanes.includes(s.counterLane)) {
      counterLanes.push(s.counterLane);
    }
  }
  return counterLanes;
}

function synergyName(value) {
  if (value >= 3) return 'Full Stack';
  if (value === 2) return 'Kick+Hat';
  if (value === 1) return 'Snare+Hat';
  return '';
}

function buildColumnCallouts(col, playerReadEvents, hasResolution, playerRuleEvents = []) {
  if (!hasResolution || !col) {
    return {
      colPtsA: 0,
      colPtsB: 0,
      netDelta: 0,
      shimmyTone: null,
      calloutTags: [],
      floatingCalloutText: '',
    };
  }
  const colPtsA = (col.netA ?? 0) + (col.uncontestedA ?? 0) + (col.synergyA ?? 0);
  const colPtsB = (col.netB ?? 0) + (col.uncontestedB ?? 0) + (col.synergyB ?? 0);
  const netDelta = colPtsA - colPtsB;
  const hasCaught = playerReadEvents.some((ev) => ev.type === 'caught');

  let shimmyTone = null;
  if (colPtsB > colPtsA || (hasCaught && colPtsA <= colPtsB)) {
    shimmyTone = 'negative';
  } else if (
    colPtsA > colPtsB ||
    (colPtsA > 0 && colPtsB === 0) ||
    Boolean(col.blockedA) ||
    playerRuleEvents.length > 0
  ) {
    shimmyTone = 'positive';
  }

  const calloutTags = [];
  let hasBlockedTag = false;
  for (const ev of playerReadEvents) {
    if (ev.type === 'blocked') hasBlockedTag = true;
    calloutTags.push({
      kind: ev.type === 'blocked' ? 'blocked' : 'read',
      text: ev.type === 'blocked' ? 'BLOCKED!' : (READ_EVENT_LABELS[ev.type] ?? ev.label),
      tone: ev.type === 'caught' ? 'negative' : 'positive',
    });
  }
  if (col.blockedA && !hasBlockedTag) {
    calloutTags.push({ kind: 'blocked', text: 'BLOCKED!', tone: 'positive' });
  }
  if ((col.accentA ?? 0) > 0) {
    calloutTags.push({ kind: 'accent', text: '+1 ACCENT', tone: 'positive' });
  }
  for (const rev of playerRuleEvents) {
    calloutTags.push({
      kind: rev.kind,
      text: rev.text,
      tone: rev.tone,
    });
  }
  if ((col.netA ?? 0) > 0) {
    calloutTags.push({ kind: 'clash', text: `+${col.netA} Clash`, tone: 'positive' });
  } else if ((col.netB ?? 0) > 0) {
    calloutTags.push({ kind: 'clash', text: `-${col.netB} Clash`, tone: 'negative' });
  }
  if ((col.uncontestedA ?? 0) > 0) {
    calloutTags.push({ kind: 'open', text: `+${col.uncontestedA} Open`, tone: 'positive' });
  } else if ((col.uncontestedB ?? 0) > 0) {
    calloutTags.push({ kind: 'open', text: `-${col.uncontestedB} Open`, tone: 'negative' });
  }
  if ((col.synergyA ?? 0) > 0) {
    calloutTags.push({
      kind: 'synergy',
      text: `★ +${col.synergyA} ${synergyName(col.synergyA)}`.trim(),
      tone: 'synergy',
    });
  } else if ((col.synergyB ?? 0) > 0) {
    calloutTags.push({
      kind: 'synergy',
      text: `CPU ★ +${col.synergyB}`,
      tone: 'negative',
    });
  }

  const floatingCalloutText = calloutTags
    .slice(0, 2)
    .map((t) => t.text)
    .join(' · ');

  return {
    colPtsA,
    colPtsB,
    netDelta,
    shimmyTone,
    calloutTags,
    floatingCalloutText,
  };
}

export function formatEnergyOverlayState({
  remainingEnergy = 0,
  totalEnergy = 0,
  delta = 0,
  errorCode = null,
  maxCap = ENERGY_SCHEDULE.capEarly,
} = {}) {
  const safeTotal = Math.max(0, Number.isFinite(totalEnergy) ? Math.floor(totalEnergy) : 0);
  const safeRem = Math.max(
    0,
    Math.min(safeTotal, Number.isFinite(remainingEnergy) ? Math.floor(remainingEnergy) : 0),
  );
  const safeDelta = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  const isError = errorCode === 'over_budget' || errorCode === 'density_cap_exceeded';
  const tone = isError ? 'error' : safeDelta > 0 ? 'refund' : safeDelta < 0 ? 'spend' : 'neutral';
  const deltaText =
    errorCode === 'over_budget'
      ? 'Not enough ⚡'
      : errorCode === 'density_cap_exceeded'
        ? '12-note cap'
        : safeDelta > 0
          ? `+${safeDelta}⚡`
          : safeDelta < 0
            ? `${safeDelta}⚡`
            : '0⚡';
  const segCount = Math.max(safeTotal, maxCap);
  const segments = Array.from({ length: segCount }, (_, index) => ({
    index,
    active: index < safeTotal,
    filled: index < safeRem,
    spent: index >= safeRem && index < safeTotal,
  }));

  return {
    remainingEnergy: safeRem,
    totalEnergy: safeTotal,
    delta: safeDelta,
    deltaText,
    valueText: `${safeRem} / ${safeTotal}⚡`,
    errorCode: errorCode ?? null,
    isError,
    tone,
    segments,
  };
}

function formatSideParts(net, uncontested, synergy) {
  const parts = [];
  if (net > 0) parts.push(`⚔+${net}`);
  if (uncontested > 0) parts.push(`◦+${uncontested}`);
  if (synergy > 0) parts.push(`★+${synergy}`);
  return parts;
}

function formatColumnProvenance(col) {
  if (!col) {
    return {
      verdict: null,
      glyph: '',
      provenanceLabel: '',
      clashDelta: 0,
      uncontestedBonus: 0,
      synergyBonus: 0,
    };
  }
  if (col.verdict === 'A') {
    const glyph = VERDICT_GLYPHS.A;
    const parts = formatSideParts(col.netA, col.uncontestedA, col.synergyA);
    return {
      verdict: 'A',
      glyph,
      provenanceLabel: parts.length > 0 ? `${glyph}${parts.join(' ')}` : glyph,
      clashDelta: col.netA,
      uncontestedBonus: col.uncontestedA,
      synergyBonus: col.synergyA,
    };
  }
  if (col.verdict === 'B') {
    const glyph = VERDICT_GLYPHS.B;
    const parts = formatSideParts(col.netB, col.uncontestedB, col.synergyB);
    return {
      verdict: 'B',
      glyph,
      provenanceLabel: parts.length > 0 ? `${glyph}${parts.join(' ')}` : glyph,
      clashDelta: col.netB,
      uncontestedBonus: col.uncontestedB,
      synergyBonus: col.synergyB,
    };
  }
  const partsA = formatSideParts(col.netA, col.uncontestedA, col.synergyA);
  const partsB = formatSideParts(col.netB, col.uncontestedB, col.synergyB);
  const hasTieParts = partsA.length > 0 || partsB.length > 0;
  return {
    verdict: 'even',
    glyph: VERDICT_GLYPHS.even,
    provenanceLabel: hasTieParts
      ? `${VERDICT_GLYPHS.even}${partsA.join(' ') || '0'}/${partsB.join(' ') || '0'}`
      : VERDICT_GLYPHS.even,
    clashDelta: col.netA || col.netB || 0,
    uncontestedBonus: col.uncontestedA || col.uncontestedB || 0,
    synergyBonus: col.synergyA || col.synergyB || 0,
  };
}

/**
 * Builds a pure renderable snapshot of the 3 x 16 BeatBattle grid, draft costs/mutes,
 * 12-note cap feedback, column verdict provenance, read badges, and threat sightlines.
 *
 * @param {{
 *   ownPattern?: Record<string, readonly number[]>,
 *   oppPattern?: Record<string, readonly number[]>,
 *   draftEdits?: Array<object>,
 *   ownEnergy?: number,
 *   lastResolution?: object | null,
 *   announcedTargetColumns?: readonly number[],
 *   gridSteps?: number,
 *   lanes?: readonly string[],
 *   maxNotesPerPlayer?: number | null,
 *   tokensEnabled?: boolean,
 *   cursor?: { lane: string, step: number } | null,
 * }} [params]
 */
export function buildGridModel({
  ownPattern,
  oppPattern,
  draftEdits = [],
  ownEnergy = 0,
  lastResolution = null,
  announcedTargetColumns = [],
  gridSteps = DEFAULT_GRID_STEPS,
  lanes = SOUND_LANES,
  maxNotesPerPlayer = MAX_NOTES_PER_PLAYER,
  tokensEnabled = true,
  ruleView = null,
  highlightedCardSteps = [],
  showAnswerDots = true,
  cursor = null,
} = {}) {
  const safeOwn = ownPattern
    ? normalizePattern(ownPattern, { gridSteps, lanes })
    : createEmptyPattern({ lanes });
  const safeOpp = oppPattern
    ? normalizePattern(oppPattern, { gridSteps, lanes })
    : createEmptyPattern({ lanes });

  const fillZoneSet = new Set(Array.isArray(ruleView?.fillZoneSteps) ? ruleView.fillZoneSteps : []);
  const breakZoneSet = new Set(Array.isArray(ruleView?.breakZoneSteps) ? ruleView.breakZoneSteps : []);
  const hotBeatSteps = ruleView?.id === 'showcase' && Array.isArray(ruleView.hotBeatSteps) ? ruleView.hotBeatSteps : [];
  const hotBeatSet = new Set(hotBeatSteps);
  const hotBeatStart = hotBeatSteps.length > 0 ? hotBeatSteps[0] : -1;
  const hotBeatEnd = hotBeatSteps.length > 0 ? hotBeatSteps[hotBeatSteps.length - 1] : -1;
  const cardTargetSet = new Set(Array.isArray(highlightedCardSteps) ? highlightedCardSteps : []);

  const isCallResponse = ruleView?.id === 'call_response';
  const isAnswerRound = Boolean(isCallResponse && ruleView?.isAnswerRound && !ruleView?.isSuddenDeath);
  const answerTargetSteps = isAnswerRound
    ? (Array.isArray(ruleView.selfTargetSteps)
        ? ruleView.selfTargetSteps
        : Array.isArray(ruleView.A?.targetSteps)
          ? ruleView.A.targetSteps
          : [])
    : [];
  const answerTargetLanesByStep = isAnswerRound
    ? (ruleView.selfTargetLanesByStep ?? ruleView.A?.targetLanesByStep ?? {})
    : {};
  const answerTargetSet = new Set(answerTargetSteps);

  const norm = normalizeEdits(safeOwn, draftEdits, ownEnergy, {
    gridSteps,
    lanes,
    maxNotesPerPlayer,
    tokensEnabled,
    getEditCost: createRulesetEditCostFn(ruleView),
  });
  const fallbackNorm = norm.ok
    ? norm
    : normalizeEdits(safeOwn, [], ownEnergy, {
        gridSteps,
        lanes,
        maxNotesPerPlayer,
        tokensEnabled,
        getEditCost: createRulesetEditCostFn(ruleView),
      });

  const activeNorm = norm.ok ? norm : fallbackNorm;
  const draftToken = activeNorm.activeToken ?? null;
  const effectivePattern = activeNorm.nextPattern;
  const ownNoteCount = countPatternNotes(effectivePattern, lanes);
  const startNoteCount = countPatternNotes(safeOwn, lanes);
  const hasCap = maxNotesPerPlayer !== null && Number.isFinite(maxNotesPerPlayer);
  const atDensityCap = hasCap && ownNoteCount >= maxNotesPerPlayer && ownNoteCount >= startNoteCount;
  const remainingEnergy = Math.max(0, ownEnergy - activeNorm.cost);

  const answerDiscountAvailable =
    isAnswerRound && !activeNorm.normalizedEdits.some(isCallResponseAnswerEdit);
  const draftAddCostByCell = new Map();
  const pricingFn = createRulesetEditCostFn(ruleView);
  for (const ne of activeNorm.normalizedEdits) {
    if (ne.type === 'add') {
      const baseC = EDIT_COSTS.add[ne.lane];
      const c = pricingFn ? pricingFn(ne, baseC) : baseC;
      draftAddCostByCell.set(`${ne.lane}:${ne.step}`, c);
    } else if (ne.type === 'slide' && pricingFn) {
      pricingFn(ne, EDIT_COSTS.slide);
    }
  }

  const targetSet = new Set(Array.isArray(announcedTargetColumns) ? announcedTargetColumns : []);
  const mutedLookup = {};
  const slidAwayLookup = {};
  for (const lane of lanes) {
    mutedLookup[lane] = new Set();
    slidAwayLookup[lane] = new Map();
    const laneEntries = activeNorm.originMap.byLane?.[lane];
    if (laneEntries) {
      for (const [destStepKey, entry] of Object.entries(laneEntries)) {
        if (entry && entry.kind === 'slid' && Number.isInteger(entry.origStep)) {
          const destStep = Number(destStepKey);
          if (Number.isInteger(destStep)) {
            slidAwayLookup[lane].set(entry.origStep, destStep);
          }
        }
      }
    }
  }
  for (const mutedEntry of activeNorm.originMap.muted) {
    if (mutedLookup[mutedEntry.lane]) {
      mutedLookup[mutedEntry.lane].add(mutedEntry.origStep);
    }
  }

  const rawReadEvents = Array.isArray(lastResolution?.readEvents) ? lastResolution.readEvents : [];
  const readBadges = rawReadEvents.map((ev) => ({
    step: ev.step,
    player: ev.player,
    type: ev.type,
    label: READ_EVENT_LABELS[ev.type] ?? ev.type,
  }));

  const readEventsByStep = Array.from({ length: gridSteps }, () => []);
  for (const badge of readBadges) {
    if (badge.step >= 0 && badge.step < gridSteps) {
      readEventsByStep[badge.step].push(badge);
    }
  }

  const hasResolution = Boolean(lastResolution);
  const ruleEventsByStep = Array.from({ length: gridSteps }, () => []);
  const resRuleEvents = hasResolution && Array.isArray(lastResolution?.ruleView?.ruleEvents)
    ? lastResolution.ruleView.ruleEvents
    : [];
  for (const rev of resRuleEvents) {
    if (!rev || rev.player !== 'A') continue;
    const showtimeText = formatShowtimeRuleCallout(rev);
    if (showtimeText) {
      if (rev.type === 'drop_cashed') {
        const s = Array.isArray(rev.steps) && Number.isInteger(rev.steps[0]) ? rev.steps[0] : 0;
        if (s >= 0 && s < gridSteps) {
          ruleEventsByStep[s].push({
            kind: 'showtime',
            text: showtimeText,
            tone: 'synergy',
          });
        }
      } else if (rev.type === 'break_primed') {
        const s = Number.isInteger(rev.step) ? rev.step : 12;
        if (s >= 0 && s < gridSteps) {
          ruleEventsByStep[s].push({
            kind: 'showtime',
            text: showtimeText,
            tone: 'synergy',
          });
        }
      } else if (rev.type === 'fill_bonus' && Array.isArray(rev.steps)) {
        for (const s of rev.steps) {
          if (Number.isInteger(s) && s >= 0 && s < gridSteps) {
            ruleEventsByStep[s].push({
              kind: 'showtime',
              text: showtimeText,
              tone: 'positive',
            });
          }
        }
      }
      continue;
    }

    const showcaseText = formatShowcaseRuleCallout(rev);
    if (showcaseText) {
      if (rev.type === 'card_completed') {
        const s = Array.isArray(rev.steps) && Number.isInteger(rev.steps[0]) ? rev.steps[0] : 0;
        if (s >= 0 && s < gridSteps) {
          ruleEventsByStep[s].push({
            kind: 'showcase',
            text: showcaseText,
            tone: 'synergy',
          });
        }
      } else if (rev.type === 'hot_beat_bonus' && Array.isArray(rev.steps)) {
        for (const s of rev.steps) {
          if (Number.isInteger(s) && s >= 0 && s < gridSteps) {
            ruleEventsByStep[s].push({
              kind: 'showcase',
              text: showcaseText,
              tone: 'positive',
            });
          }
        }
      }
      continue;
    }

    const crText = formatCallResponseRuleCallout(rev);
    if (crText) {
      const s =
        (Array.isArray(rev.variedSteps) && Number.isInteger(rev.variedSteps[0])
          ? rev.variedSteps[0]
          : null) ??
        (Array.isArray(rev.matchedSteps) && Number.isInteger(rev.matchedSteps[0])
          ? rev.matchedSteps[0]
          : 8);
      if (s >= 0 && s < gridSteps) {
        ruleEventsByStep[s].push({
          kind: 'call_response',
          text: crText,
          tone: rev.quality === 'answered' ? 'synergy' : 'positive',
        });
      }
    }
  }

  const resPatternA = hasResolution ? (lastResolution?.patterns?.A ?? safeOwn) : null;
  const resPatternB = hasResolution ? (lastResolution?.patterns?.B ?? safeOpp) : null;
  const resTokenA = hasResolution ? (lastResolution?.tokens?.A ?? null) : null;
  const resTokenB = hasResolution ? (lastResolution?.tokens?.B ?? null) : null;

  const stepSightlines = [];
  const stepCounterLaneSets = [];
  const stepOwnSynergy = [];
  const stepBeatingPairs = [];
  const stepResNotesA = [];
  const stepResNotesB = [];
  const columns = [];

  for (let step = 0; step < gridSteps; step += 1) {
    const col = lastResolution?.columns?.[step] ?? null;
    const prov = formatColumnProvenance(col);
    const threatSightlines = getThreatSightline({ oppPattern: safeOpp, step, lanes });
    const counterSet = new Set(threatSightlines.map((s) => s.counterLane));
    stepSightlines.push(threatSightlines);
    stepCounterLaneSets.push(counterSet);

    const ownNotesInStep = [];
    for (const lane of lanes) {
      if (patternHasNote(effectivePattern, lane, step)) ownNotesInStep.push(lane);
    }
    const ownSyn = synergyValue(ownNotesInStep);
    stepOwnSynergy.push(ownSyn);

    const resNotesA = [];
    const resNotesB = [];
    const beatingPairs = [];
    if (hasResolution) {
      for (const lane of lanes) {
        if (patternHasNote(resPatternA, lane, step)) resNotesA.push(lane);
        if (patternHasNote(resPatternB, lane, step)) resNotesB.push(lane);
      }
      for (const la of resNotesA) {
        for (const lb of resNotesB) {
          if (beats(la, lb)) {
            beatingPairs.push({ winnerPlayer: 'A', winLane: la, loseLane: lb });
          } else if (beats(lb, la)) {
            beatingPairs.push({ winnerPlayer: 'B', winLane: lb, loseLane: la });
          }
        }
      }
    }
    stepResNotesA.push(resNotesA);
    stepResNotesB.push(resNotesB);
    stepBeatingPairs.push(beatingPairs);

    const playerReadEvents = readEventsByStep[step].filter((ev) => ev.player === 'A');
    const calloutInfo = buildColumnCallouts(col, playerReadEvents, hasResolution, ruleEventsByStep[step]);

    columns.push({
      step,
      ...prov,
      ...calloutInfo,
      netA: col?.netA ?? 0,
      netB: col?.netB ?? 0,
      uncontestedA: col?.uncontestedA ?? 0,
      uncontestedB: col?.uncontestedB ?? 0,
      synergyA: col?.synergyA ?? 0,
      synergyB: col?.synergyB ?? 0,
      blockedA: Boolean(col?.blockedA),
      blockedB: Boolean(col?.blockedB),
      accentA: col?.accentA ?? 0,
      accentB: col?.accentB ?? 0,
      ownSynergyValue: ownSyn,
      beatingPairs,
      readEvents: readEventsByStep[step],
      isTargetColumn: targetSet.has(step),
      isFillZone: fillZoneSet.has(step),
      isBreakZone: breakZoneSet.has(step),
      isHotBeat: hotBeatSet.has(step),
      isHotBeatStart: hotBeatStart === step,
      isHotBeatEnd: hotBeatEnd === step,
      isCardTarget: cardTargetSet.has(step),
      isAnswerTarget: answerTargetSet.has(step),
      threatSightlines,
    });
  }

  const cells = {};
  const previewCostFn = createShowtimeEditCostFn(ruleView);
  for (const lane of lanes) {
    cells[lane] = [];
    for (let step = 0; step < gridSteps; step += 1) {
      const baseAddCost = EDIT_COSTS.add[lane];
      const addCost = previewCostFn
        ? previewCostFn({ type: 'add', lane, step }, baseAddCost)
        : answerDiscountAvailable && step >= 8 && step <= 15
          ? Math.max(0, baseAddCost - 1)
          : baseAddCost;
      const hasYours = patternHasNote(effectivePattern, lane, step);
      const hasTheirs = patternHasNote(safeOpp, lane, step);
      const state =
        hasYours && hasTheirs
          ? 'both'
          : hasYours
            ? 'yours'
            : hasTheirs
              ? 'theirs'
              : 'empty';

      const originEntry = activeNorm.originMap.byLane?.[lane]?.[step] ?? null;
      const isDraftMuted = !hasYours && mutedLookup[lane].has(step);
      const origin = originEntry ? originEntry.kind : isDraftMuted ? 'muted' : null;
      const isDraftAdded = origin === 'added';
      const isDraftSlid = origin === 'slid';

      const slidFromStep =
        isDraftSlid && Number.isInteger(originEntry?.origStep) ? originEntry.origStep : null;
      const slidFromDir =
        slidFromStep !== null
          ? slidFromStep < step
            ? -1
            : slidFromStep > step
              ? 1
              : null
          : null;

      const slidToStep = !hasYours && slidAwayLookup[lane].has(step) ? slidAwayLookup[lane].get(step) : null;
      const slidAwayDir =
        slidToStep !== null
          ? slidToStep > step
            ? 1
            : slidToStep < step
              ? -1
              : null
          : null;

      const canAffordAdd =
        !hasYours && !isDraftMuted && remainingEnergy >= addCost && !atDensityCap;
      const isCounterHintTarget = stepCounterLaneSets[step].has(lane);

      let revealClashRole = null;
      let revealClashA = null;
      let revealClashB = null;
      const cellDraftToken =
        draftToken && draftToken.lane === lane && draftToken.step === step ? draftToken.type : null;
      const revealTokenA =
        hasResolution && resTokenA && resTokenA.lane === lane && resTokenA.step === step
          ? resTokenA.type
          : null;
      const revealTokenB =
        hasResolution && resTokenB && resTokenB.lane === lane && resTokenB.step === step
          ? resTokenB.type
          : null;
      const col = lastResolution?.columns?.[step] ?? null;
      const revealBlockedA = Boolean(hasResolution && col?.blockedA && revealTokenA === 'shield');
      const revealBlockedB = Boolean(hasResolution && col?.blockedB && revealTokenB === 'shield');

      if (hasResolution) {
        const resNotesA = stepResNotesA[step];
        const resNotesB = stepResNotesB[step];
        const hasResA = resNotesA.includes(lane);
        const hasResB = resNotesB.includes(lane);
        const aShielded = revealTokenA === 'shield';
        const bShielded = revealTokenB === 'shield';
        const isNoteBShielded = (lb) =>
          Boolean(resTokenB && resTokenB.type === 'shield' && resTokenB.step === step && lb === resTokenB.lane);
        const isNoteAShielded = (la) =>
          Boolean(resTokenA && resTokenA.type === 'shield' && resTokenA.step === step && la === resTokenA.lane);
        const aWins = hasResA && resNotesB.some((lb) => beats(lane, lb) && !isNoteBShielded(lb));
        const aLoses = hasResA && !aShielded && resNotesB.some((lb) => beats(lb, lane));
        const bWins = hasResB && resNotesA.some((la) => beats(lane, la) && !isNoteAShielded(la));
        const bLoses = hasResB && !bShielded && resNotesA.some((la) => beats(la, lane));

        if (hasResA) {
          revealClashA = aWins && !aLoses ? 'win' : aLoses && !aWins ? 'loss' : null;
        }
        if (hasResB) {
          revealClashB = bWins && !bLoses ? 'win' : bLoses && !bWins ? 'loss' : null;
        }

        if (hasResA && !hasResB) {
          revealClashRole = revealClashA;
        } else if (hasResB && !hasResA) {
          revealClashRole = revealClashB;
        } else if (hasResA && hasResB) {
          if ((aWins || bWins) && !(aLoses || bLoses)) revealClashRole = 'win';
          else if ((aLoses || bLoses) && !(aWins || bWins)) revealClashRole = 'loss';
        }
      }

      const draftAddCost = isDraftAdded
        ? (draftAddCostByCell.get(`${lane}:${step}`) ?? addCost)
        : isDraftMuted
          ? 0
          : null;
      const isColAnswerTarget = answerTargetSet.has(step);
      const callLanesAtStep = isColAnswerTarget ? (answerTargetLanesByStep[step] ?? []) : [];
      const isAnswerVariedLane = isColAnswerTarget && !callLanesAtStep.includes(lane);

      cells[lane].push({
        lane,
        step,
        state,
        hasYours,
        hasTheirs,
        origin,
        isDraftAdded,
        isDraftMuted,
        isDraftSlid,
        draftToken: cellDraftToken,
        draftTokenCost: cellDraftToken ? TOKEN_COSTS[cellDraftToken] : 0,
        origStep: originEntry?.origStep ?? (isDraftMuted ? step : null),
        slidFromDir,
        slidFromStep,
        slidAwayDir,
        slidToStep,
        draftCost: draftAddCost,
        addCost,
        canAffordAdd,
        isCounterHintTarget,
        revealClashRole,
        revealClashA,
        revealClashB,
        revealTokenA,
        revealTokenB,
        revealBlockedA,
        revealBlockedB,
        isTargetColumn: targetSet.has(step),
        isFillZone: fillZoneSet.has(step),
        isBreakZone: breakZoneSet.has(step),
        isHotBeat: hotBeatSet.has(step),
        isCardTarget: cardTargetSet.has(step),
        isAnswerTarget: Boolean(showAnswerDots && isColAnswerTarget),
        isAnswerVariedLane: Boolean(showAnswerDots && isAnswerVariedLane),
      });
    }
  }

  const validCursor =
    cursor &&
    typeof cursor.lane === 'string' &&
    lanes.includes(cursor.lane) &&
    Number.isInteger(cursor.step) &&
    cursor.step >= 0 &&
    cursor.step < gridSteps
      ? { lane: cursor.lane, step: cursor.step }
      : null;

  const musA = hasResolution ? lastResolution?.musicality?.A ?? null : null;
  const musicalitySummary = musA
    ? {
        variety: musA.variety ?? 0,
        syncopation: musA.syncopation ?? 0,
        consistency: musA.consistency ?? 0,
        total: (musA.variety ?? 0) + (musA.syncopation ?? 0) + (musA.consistency ?? 0),
      }
    : null;

  return {
    gridSteps,
    lanes: lanes.slice(),
    ownPattern: safeOwn,
    oppPattern: safeOpp,
    effectivePattern,
    ownNoteCount,
    startNoteCount,
    maxNotesPerPlayer,
    atDensityCap,
    canAddNote: !atDensityCap,
    capFeedback: atDensityCap
      ? {
          code: 'density_cap_exceeded',
          count: ownNoteCount,
          max: maxNotesPerPlayer,
        }
      : null,
    draftCost: activeNorm.cost,
    remainingEnergy,
    tokensEnabled: Boolean(tokensEnabled),
    draftToken,
    normalizedEdits: activeNorm.normalizedEdits,
    draftValid: norm.ok,
    draftError: norm.ok ? null : norm.error,
    ruleView: ruleView ?? null,
    fillZoneSteps: Array.from(fillZoneSet),
    breakZoneSteps: Array.from(breakZoneSet),
    hotBeatSteps: hotBeatSteps.slice(),
    highlightedCardSteps: Array.from(cardTargetSet),
    isCallResponse,
    isAnswerRound,
    showAnswerDots: Boolean(showAnswerDots),
    answerTargetSteps: answerTargetSteps.slice(),
    cells,
    columns,
    readBadges,
    musicalitySummary,
    cursor: validCursor,
    cursorThreatSightlines: validCursor
      ? columns[validCursor.step].threatSightlines
      : [],
  };
}

/**
 * Moves the keyboard cursor across the 3 x 16 grid, clamping at grid bounds.
 *
 * @param {{ lane: string, step: number } | null} cursor
 * @param {'up' | 'down' | 'left' | 'right'} direction
 * @param {{ lanes?: readonly string[], gridSteps?: number }} [options]
 */
export function moveGridCursor(
  cursor,
  direction,
  { lanes = SOUND_LANES, gridSteps = DEFAULT_GRID_STEPS } = {},
) {
  const currentLaneIdx =
    cursor && typeof cursor.lane === 'string' && lanes.includes(cursor.lane)
      ? lanes.indexOf(cursor.lane)
      : 0;
  const currentStep =
    cursor && Number.isInteger(cursor.step)
      ? Math.max(0, Math.min(gridSteps - 1, cursor.step))
      : 0;

  let nextLaneIdx = currentLaneIdx;
  let nextStep = currentStep;

  if (direction === 'up') nextLaneIdx = Math.max(0, currentLaneIdx - 1);
  else if (direction === 'down') nextLaneIdx = Math.min(lanes.length - 1, currentLaneIdx + 1);
  else if (direction === 'left') nextStep = Math.max(0, currentStep - 1);
  else if (direction === 'right') nextStep = Math.min(gridSteps - 1, currentStep + 1);

  return {
    lane: lanes[nextLaneIdx],
    step: nextStep,
  };
}

/**
 * Toggles a cell (`add` if empty in current working pattern; `mute`/cancel if occupied),
 * returning validated canonical edits via `normalizeEdits`.
 *
 * @param {{
 *   ownPattern: Record<string, readonly number[]>,
 *   draftEdits?: Array<object>,
 *   ownEnergy: number,
 *   lane: string,
 *   step: number,
 *   gridSteps?: number,
 *   lanes?: readonly string[],
 *   maxNotesPerPlayer?: number | null,
 * }} params
 */
export function toggleGridCell({
  ownPattern,
  draftEdits = [],
  ownEnergy,
  lane,
  step,
  gridSteps = DEFAULT_GRID_STEPS,
  lanes = SOUND_LANES,
  maxNotesPerPlayer = MAX_NOTES_PER_PLAYER,
  tokensEnabled = true,
  ruleView = null,
}) {
  const baseNorm = normalizeEdits(ownPattern, draftEdits, ownEnergy, {
    gridSteps,
    lanes,
    maxNotesPerPlayer,
    tokensEnabled,
    getEditCost: createRulesetEditCostFn(ruleView),
  });
  if (!baseNorm.ok) {
    return { ok: false, edits: draftEdits.slice(), normalized: null, error: baseNorm.error };
  }

  const isOccupied = patternHasNote(baseNorm.nextPattern, lane, step);
  const candidate = isOccupied
    ? { type: 'mute', lane, step }
    : { type: 'add', lane, step };

  const nextEdits = baseNorm.normalizedEdits.concat(candidate);
  const nextNorm = normalizeEdits(ownPattern, nextEdits, ownEnergy, {
    gridSteps,
    lanes,
    maxNotesPerPlayer,
    tokensEnabled,
    getEditCost: createRulesetEditCostFn(ruleView),
  });

  if (!nextNorm.ok) {
    return {
      ok: false,
      edits: baseNorm.normalizedEdits,
      normalized: baseNorm,
      error: nextNorm.error,
    };
  }

  return {
    ok: true,
    edits: nextNorm.normalizedEdits,
    normalized: nextNorm,
    error: null,
  };
}

export function toggleGridToken({
  ownPattern,
  draftEdits = [],
  ownEnergy,
  type,
  lane,
  step,
  gridSteps = DEFAULT_GRID_STEPS,
  lanes = SOUND_LANES,
  maxNotesPerPlayer = MAX_NOTES_PER_PLAYER,
  tokensEnabled = true,
  ruleView = null,
}) {
  if (!tokensEnabled) {
    return {
      ok: false,
      edits: draftEdits.slice(),
      normalized: null,
      error: { code: 'tokens_disabled', index: null, message: 'Tactical tokens are disabled for this match' },
    };
  }
  const baseNorm = normalizeEdits(ownPattern, draftEdits, ownEnergy, {
    gridSteps,
    lanes,
    maxNotesPerPlayer,
    tokensEnabled,
    getEditCost: createRulesetEditCostFn(ruleView),
  });
  if (!baseNorm.ok) {
    return { ok: false, edits: draftEdits.slice(), normalized: null, error: baseNorm.error };
  }

  const isSameActive =
    baseNorm.activeToken &&
    baseNorm.activeToken.type === type &&
    baseNorm.activeToken.lane === lane &&
    baseNorm.activeToken.step === step;

  const baseWithoutToken = baseNorm.normalizedEdits.filter(
    (e) => e.type !== 'accent' && e.type !== 'shield',
  );
  const nextEdits = isSameActive
    ? baseWithoutToken
    : baseWithoutToken.concat({ type, lane, step });

  const nextNorm = normalizeEdits(ownPattern, nextEdits, ownEnergy, {
    gridSteps,
    lanes,
    maxNotesPerPlayer,
    tokensEnabled,
    getEditCost: createRulesetEditCostFn(ruleView),
  });

  if (!nextNorm.ok) {
    return {
      ok: false,
      edits: baseNorm.normalizedEdits,
      normalized: baseNorm,
      error: nextNorm.error,
    };
  }

  return {
    ok: true,
    edits: nextNorm.normalizedEdits,
    normalized: nextNorm,
    error: null,
  };
}

/**
 * Slides a note 1 step left/right (`direction: -1 | 1 | 'left' | 'right'`) or to an adjacent `toStep`,
 * returning validated canonical edits via `normalizeEdits`.
 *
 * @param {{
 *   ownPattern: Record<string, readonly number[]>,
 *   draftEdits?: Array<object>,
 *   ownEnergy: number,
 *   lane: string,
 *   fromStep: number,
 *   direction?: -1 | 1 | 'left' | 'right',
 *   toStep?: number,
 *   gridSteps?: number,
 *   lanes?: readonly string[],
 *   maxNotesPerPlayer?: number | null,
 *   tokensEnabled?: boolean,
 * }} params
 */
export function slideGridNote({
  ownPattern,
  draftEdits = [],
  ownEnergy,
  lane,
  fromStep,
  direction,
  toStep,
  gridSteps = DEFAULT_GRID_STEPS,
  lanes = SOUND_LANES,
  maxNotesPerPlayer = MAX_NOTES_PER_PLAYER,
  tokensEnabled = true,
  ruleView = null,
}) {
  const baseNorm = normalizeEdits(ownPattern, draftEdits, ownEnergy, {
    gridSteps,
    lanes,
    maxNotesPerPlayer,
    tokensEnabled,
    getEditCost: createRulesetEditCostFn(ruleView),
  });
  if (!baseNorm.ok) {
    return { ok: false, edits: draftEdits.slice(), normalized: null, error: baseNorm.error };
  }

  const delta =
    direction === 'left' || direction === -1
      ? -1
      : direction === 'right' || direction === 1
        ? 1
        : 0;
  const resolvedToStep = Number.isInteger(toStep) ? toStep : fromStep + delta;

  const candidate = { type: 'slide', lane, fromStep, toStep: resolvedToStep };
  const nextEdits = baseNorm.normalizedEdits.concat(candidate);
  const nextNorm = normalizeEdits(ownPattern, nextEdits, ownEnergy, {
    gridSteps,
    lanes,
    maxNotesPerPlayer,
    tokensEnabled,
    getEditCost: createRulesetEditCostFn(ruleView),
  });

  if (!nextNorm.ok) {
    return {
      ok: false,
      edits: baseNorm.normalizedEdits,
      normalized: baseNorm,
      error: nextNorm.error,
    };
  }

  return {
    ok: true,
    edits: nextNorm.normalizedEdits,
    normalized: nextNorm,
    error: null,
  };
}

export const nudgeGridNote = slideGridNote;
