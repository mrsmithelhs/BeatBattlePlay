/**
 * BeatBattle HUD, Setup Drawer, Visual Opening Picker, Modals, Energy Pips,
 * Persona Emblems, Audio Activity Meters, Tug-of-War Lead & End Screen View.
 */

import {
  CPU_PERSONAS,
  CPU_PERSONA_ORDER,
} from '../ai/cpuEngine.js';
import {
  DEFAULT_GRID_STEPS,
  DEFAULT_RULESET_ID,
  DEFAULT_TURNS_TOTAL,
  EDIT_COSTS,
  ENERGY_SCHEDULE,
  RULESET_ORDER,
  RULESETS,
  SOUND_LANES,
  SPEED_ORDER,
  SPEED_PRESETS,
  STARTER_GROOVES,
  STARTER_GROOVE_ORDER,
  STEPS_PER_BEAT,
  TOKEN_COSTS,
} from '../config.js';
import { countPatternNotes, createEmptyPattern, patternHasNote } from '../engine/edits.js';
import { getRhythmCard } from '../engine/rhythmCards.js';
import { createRulesetEditCostFn, slideGridNote } from './gridModel.js';
import { formatString } from '../strings.js';
import { safeStorage } from '../ui/safeStorage.js';
import { createHelpMenu, createTutorialOverlay } from '../ui/tutorialOverlay.js';
import {
  CORE_LADDER_PERSONA_IDS,
  CPU_PROGRESSION_LADDER,
  CPU_PROGRESSION_ORDER,
  OPPONENT_STRATEGY_GUIDES,
  STRETCH_LADDER_PERSONA_IDS,
  getLadderSummary,
  getRecommendedNextPersona,
} from './onboarding.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const METER_THRESHOLDS = [0.03, 0.12, 0.28, 0.48, 0.72];

function getSpeedLabel(speedId, strings) {
  if (speedId === 'slow') return strings.speedSlow;
  if (speedId === 'medium') return strings.speedMedium;
  if (speedId === 'fast') return strings.speedFast;
  return speedId;
}

function getSpeedDesc(speedId, strings) {
  if (speedId === 'slow') return strings.battleSpeedDescSlow;
  if (speedId === 'medium') return strings.battleSpeedDescMedium;
  if (speedId === 'fast') return strings.battleSpeedDescFast;
  return '';
}

function getModeTag(rulesetId, strings) {
  if (rulesetId === 'classic') return strings.battleModeTagClassic;
  if (rulesetId === 'showtime') return strings.battleModeTagShowtime;
  if (rulesetId === 'showcase') return strings.battleModeTagShowcase;
  if (rulesetId === 'call_response') return strings.battleModeTagCallResponse;
  return '';
}

function getOpponentTip(personaId, strings) {
  if (personaId === 'metronome') return strings.battleEndTipMetronome;
  if (personaId === 'hunter_warmup') return strings.battleEndTipHunterWarmup;
  if (personaId === 'architect') return strings.battleEndTipArchitect;
  if (personaId === 'hunter') return strings.battleEndTipHunter;
  if (personaId === 'mirror') return strings.battleEndTipMirror;
  if (personaId === 'trickster') return strings.battleEndTipTrickster;
  return '';
}

export function computeNudgeButtonState({
  canEdit,
  cursor,
  model,
  snapshot,
  remainingEnergy,
  lanes = SOUND_LANES,
}) {
  const hasCursorNote = Boolean(
    canEdit &&
      cursor &&
      model?.cells?.[cursor.lane]?.[cursor.step]?.hasYours,
  );
  if (!hasCursorNote) {
    return { hasCursorNote: false, canNudgeLeft: false, canNudgeRight: false };
  }
  const slideCostFn = createRulesetEditCostFn(snapshot?.ruleView);
  const cursorCell = model.cells[cursor.lane][cursor.step];
  const nudgeOwnPattern = snapshot?.ownPattern ?? model?.ownPattern ?? null;
  const nudgeOwnEnergy = snapshot?.ownEnergy ?? model?.ownEnergy ?? remainingEnergy;
  const canAffordNudge = (targetStep) => {
    if (nudgeOwnPattern) {
      return slideGridNote({
        ownPattern: nudgeOwnPattern,
        draftEdits: snapshot?.draftEdits ?? [],
        ownEnergy: nudgeOwnEnergy,
        lane: cursor.lane,
        fromStep: cursor.step,
        toStep: targetStep,
        gridSteps: snapshot?.gridSteps ?? model?.gridSteps ?? DEFAULT_GRID_STEPS,
        lanes: snapshot?.lanes ?? lanes,
        tokensEnabled: snapshot?.tokensEnabled ?? true,
        ruleView: snapshot?.ruleView ?? null,
      }).ok;
    }
    if (cursorCell?.isDraftSlid && cursorCell.origStep === targetStep) {
      return true;
    }
    const stepCost = slideCostFn
      ? slideCostFn(
          {
            type: 'slide',
            lane: cursor.lane,
            fromStep: cursor.step,
            toStep: targetStep,
          },
          EDIT_COSTS.slide,
        )
      : EDIT_COSTS.slide;
    return remainingEnergy >= stepCost;
  };
  const gridSteps = model.gridSteps ?? DEFAULT_GRID_STEPS;
  return {
    hasCursorNote: true,
    canNudgeLeft: Boolean(
      cursor.step - 1 >= 0 &&
        !model.cells[cursor.lane][cursor.step - 1]?.hasYours &&
        canAffordNudge(cursor.step - 1),
    ),
    canNudgeRight: Boolean(
      cursor.step + 1 < gridSteps &&
        !model.cells[cursor.lane][cursor.step + 1]?.hasYours &&
        canAffordNudge(cursor.step + 1),
    ),
  };
}

function getPersonaCue(personaId, strings) {
  if (personaId === 'metronome') return strings.battlePersonaCueMetronome;
  if (personaId === 'hunter_warmup') return strings.battlePersonaCueHunterWarmup;
  if (personaId === 'architect') return strings.battlePersonaCueArchitect;
  if (personaId === 'hunter') return strings.battlePersonaCueHunter;
  if (personaId === 'mirror') return strings.battlePersonaCueMirror;
  if (personaId === 'trickster') return strings.battlePersonaCueTrickster;
  return '';
}

function getPhaseLabel(phase, strings) {
  if (phase === 'opening') return strings.battlePhaseOpening;
  if (phase === 'planning') return strings.battlePhasePlanning;
  if (phase === 'reveal') return strings.battlePhaseReveal;
  if (phase === 'match_over') return strings.battlePhaseMatchOver;
  return strings.battlePhaseIdle;
}

function formatErrorMessage(error, strings) {
  if (!error) return '';
  const code = error.code ?? '';
  if (code === 'over_budget') return strings.battleErrorOverBudget;
  if (code === 'density_cap_exceeded') return strings.battleErrorDensityCap;
  if (code === 'tokens_disabled') return strings.battleErrorTokensDisabled;
  if (code === 'bad_token_target') return strings.battleErrorBadTokenTarget;
  if (
    code === 'cell_empty' ||
    (error.message && error.message.includes('Cannot slide from empty cell'))
  ) {
    return strings.battleErrorNoNoteToSlide;
  }
  if (code === 'turn_unresolved') return strings.battleErrorTurnUnresolved;
  if (error.message && error.message.includes('diverged')) return strings.battleErrorDiverged;
  return strings.battleErrorGeneric;
}

function createPersonaEmblemSvg(personaId) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'bt-emblem-svg');

  if (personaId === 'metronome') {
    const body = document.createElementNS(SVG_NS, 'polygon');
    body.setAttribute('points', '12,3 19,20 5,20');
    body.setAttribute('fill', 'none');
    body.setAttribute('stroke', 'currentColor');
    body.setAttribute('stroke-width', '2');
    body.setAttribute('stroke-linejoin', 'round');
    const arm = document.createElementNS(SVG_NS, 'line');
    arm.setAttribute('x1', '12');
    arm.setAttribute('y1', '18');
    arm.setAttribute('x2', '16.5');
    arm.setAttribute('y2', '7');
    arm.setAttribute('stroke', 'currentColor');
    arm.setAttribute('stroke-width', '2');
    arm.setAttribute('stroke-linecap', 'round');
    const bob = document.createElementNS(SVG_NS, 'circle');
    bob.setAttribute('cx', '15.2');
    bob.setAttribute('cy', '10.2');
    bob.setAttribute('r', '1.8');
    bob.setAttribute('fill', 'currentColor');
    svg.appendChild(body);
    svg.appendChild(arm);
    svg.appendChild(bob);
  } else if (personaId === 'hunter_warmup') {
    const ring = document.createElementNS(SVG_NS, 'circle');
    ring.setAttribute('cx', '12');
    ring.setAttribute('cy', '12');
    ring.setAttribute('r', '7.5');
    ring.setAttribute('fill', 'none');
    ring.setAttribute('stroke', 'currentColor');
    ring.setAttribute('stroke-width', '2');
    const cross = document.createElementNS(SVG_NS, 'path');
    cross.setAttribute('d', 'M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4');
    cross.setAttribute('stroke', 'currentColor');
    cross.setAttribute('stroke-width', '2');
    cross.setAttribute('stroke-linecap', 'round');
    const dot = document.createElementNS(SVG_NS, 'circle');
    dot.setAttribute('cx', '12');
    dot.setAttribute('cy', '12');
    dot.setAttribute('r', '2');
    dot.setAttribute('fill', 'currentColor');
    svg.appendChild(ring);
    svg.appendChild(cross);
    svg.appendChild(dot);
  } else if (personaId === 'architect') {
    const col1 = document.createElementNS(SVG_NS, 'rect');
    col1.setAttribute('x', '4');
    col1.setAttribute('y', '12');
    col1.setAttribute('width', '4');
    col1.setAttribute('height', '8');
    col1.setAttribute('rx', '1');
    col1.setAttribute('fill', 'currentColor');
    const col2 = document.createElementNS(SVG_NS, 'rect');
    col2.setAttribute('x', '10');
    col2.setAttribute('y', '5');
    col2.setAttribute('width', '4');
    col2.setAttribute('height', '15');
    col2.setAttribute('rx', '1');
    col2.setAttribute('fill', 'currentColor');
    const col3 = document.createElementNS(SVG_NS, 'rect');
    col3.setAttribute('x', '16');
    col3.setAttribute('y', '9');
    col3.setAttribute('width', '4');
    col3.setAttribute('height', '11');
    col3.setAttribute('rx', '1');
    col3.setAttribute('fill', 'currentColor');
    svg.appendChild(col1);
    svg.appendChild(col2);
    svg.appendChild(col3);
  } else if (personaId === 'mirror') {
    const axis = document.createElementNS(SVG_NS, 'line');
    axis.setAttribute('x1', '12');
    axis.setAttribute('y1', '3');
    axis.setAttribute('x2', '12');
    axis.setAttribute('y2', '21');
    axis.setAttribute('stroke', 'currentColor');
    axis.setAttribute('stroke-width', '2');
    axis.setAttribute('stroke-linecap', 'round');
    const innerLeft = document.createElementNS(SVG_NS, 'path');
    innerLeft.setAttribute('d', 'M8.5 7.5A5.5 5.5 0 0 0 8.5 16.5');
    innerLeft.setAttribute('fill', 'none');
    innerLeft.setAttribute('stroke', 'currentColor');
    innerLeft.setAttribute('stroke-width', '2');
    innerLeft.setAttribute('stroke-linecap', 'round');
    const innerRight = document.createElementNS(SVG_NS, 'path');
    innerRight.setAttribute('d', 'M15.5 7.5A5.5 5.5 0 0 1 15.5 16.5');
    innerRight.setAttribute('fill', 'none');
    innerRight.setAttribute('stroke', 'currentColor');
    innerRight.setAttribute('stroke-width', '2');
    innerRight.setAttribute('stroke-linecap', 'round');
    const outerLeft = document.createElementNS(SVG_NS, 'path');
    outerLeft.setAttribute('d', 'M5.5 5A9 9 0 0 0 5.5 19');
    outerLeft.setAttribute('fill', 'none');
    outerLeft.setAttribute('stroke', 'currentColor');
    outerLeft.setAttribute('stroke-width', '1.8');
    outerLeft.setAttribute('stroke-linecap', 'round');
    const outerRight = document.createElementNS(SVG_NS, 'path');
    outerRight.setAttribute('d', 'M18.5 5A9 9 0 0 1 18.5 19');
    outerRight.setAttribute('fill', 'none');
    outerRight.setAttribute('stroke', 'currentColor');
    outerRight.setAttribute('stroke-width', '1.8');
    outerRight.setAttribute('stroke-linecap', 'round');
    svg.appendChild(axis);
    svg.appendChild(innerLeft);
    svg.appendChild(innerRight);
    svg.appendChild(outerLeft);
    svg.appendChild(outerRight);
  } else if (personaId === 'trickster') {
    const leftEye = document.createElementNS(SVG_NS, 'polygon');
    leftEye.setAttribute('points', '7.5,6.5 10.5,9.5 7.5,12.5 4.5,9.5');
    leftEye.setAttribute('fill', 'currentColor');
    const rightEye = document.createElementNS(SVG_NS, 'polygon');
    rightEye.setAttribute('points', '16.5,6.5 19.5,9.5 16.5,12.5 13.5,9.5');
    rightEye.setAttribute('fill', 'currentColor');
    const feintArc = document.createElementNS(SVG_NS, 'path');
    feintArc.setAttribute('d', 'M5 17c2.5-3.5 11.5-3.5 14 0');
    feintArc.setAttribute('fill', 'none');
    feintArc.setAttribute('stroke', 'currentColor');
    feintArc.setAttribute('stroke-width', '2');
    feintArc.setAttribute('stroke-linecap', 'round');
    const arrow = document.createElementNS(SVG_NS, 'polyline');
    arrow.setAttribute('points', '15.5,14.5 19,17 15.5,19.5');
    arrow.setAttribute('fill', 'none');
    arrow.setAttribute('stroke', 'currentColor');
    arrow.setAttribute('stroke-width', '2');
    arrow.setAttribute('stroke-linecap', 'round');
    arrow.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(leftEye);
    svg.appendChild(rightEye);
    svg.appendChild(feintArc);
    svg.appendChild(arrow);
  } else {
    // hunter
    const diamond = document.createElementNS(SVG_NS, 'polygon');
    diamond.setAttribute('points', '12,2.5 21.5,12 12,21.5 2.5,12');
    diamond.setAttribute('fill', 'none');
    diamond.setAttribute('stroke', 'currentColor');
    diamond.setAttribute('stroke-width', '2');
    diamond.setAttribute('stroke-linejoin', 'round');
    const inner = document.createElementNS(SVG_NS, 'polygon');
    inner.setAttribute('points', '12,7 17,12 12,17 7,12');
    inner.setAttribute('fill', 'currentColor');
    svg.appendChild(diamond);
    svg.appendChild(inner);
  }

  return svg;
}

function buildMiniGridElement(pattern, { isThumb = false } = {}) {
  const wrap = document.createElement('span');
  wrap.className = isThumb ? 'bt-mini-grid is-thumb' : 'bt-mini-grid';
  for (const lane of SOUND_LANES) {
    for (let step = 0; step < DEFAULT_GRID_STEPS; step += 1) {
      const cell = document.createElement('span');
      const active = patternHasNote(pattern, lane, step);
      cell.className = 'bt-mini-cell';
      if (step % STEPS_PER_BEAT === 0) cell.classList.add('is-beat-start');
      if (active) cell.classList.add('is-on', `is-${lane}`);
      wrap.appendChild(cell);
    }
  }
  return wrap;
}

export function getOpeningOptions(strings, customOpenings = []) {
  const opts = [];
  for (const custom of customOpenings) {
    if (!custom || !custom.id || !custom.pattern) continue;
    const noteCount = countPatternNotes(custom.pattern, SOUND_LANES);
    const label =
      custom.label ||
      (custom.id === 'beatblocks'
        ? formatString(strings.battleOpeningBeatBlocks, { count: noteCount })
        : custom.id);
    opts.push({
      id: custom.id,
      label,
      pattern: custom.pattern,
      noteCount,
    });
  }
  for (const starterId of STARTER_GROOVE_ORDER) {
    const groove = STARTER_GROOVES[starterId];
    opts.push({
      id: starterId,
      label: groove.label,
      pattern: groove.pattern,
      noteCount: countPatternNotes(groove.pattern, SOUND_LANES),
    });
  }
  const emptyPat = createEmptyPattern({ lanes: SOUND_LANES });
  opts.push({
    id: 'empty',
    label: strings.battleOpeningEmpty,
    pattern: emptyPat,
    noteCount: 0,
  });
  return opts;
}

function hydrateDataStrings(root, strings) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  for (const el of root.querySelectorAll('[data-string]')) {
    const key = el.dataset?.string;
    if (key && typeof strings[key] === 'string') {
      el.textContent = strings[key];
    }
  }
  for (const el of root.querySelectorAll('[data-string-aria]')) {
    const key = el.dataset?.stringAria;
    if (key && typeof strings[key] === 'string') {
      el.setAttribute('aria-label', strings[key]);
    }
  }
  for (const el of root.querySelectorAll('[data-string-title]')) {
    const key = el.dataset?.stringTitle;
    if (key && typeof strings[key] === 'string') {
      el.title = strings[key];
    }
  }
}

export function createHudView(elements, strings, callbacks = {}) {
  const {
    appEl,
    homeLinkEl,
    logoEl,
    setupBtnEl,
    pauseBtnEl,
    themeBtnEl,
    setupStripEl,
    pwrBadgeEl,
    opponentLabelEl,
    opponentBtnEl,
    opponentBtnEmblemEl,
    opponentBtnNameEl,
    opponentPopoverEl,
    speedLabelEl,
    speedBtnEl,
    speedBtnPulseEl,
    speedBtnNameEl,
    speedBtnBpmEl,
    speedPopoverEl,
    openingLabelEl,
    openingBtnEl,
    openingBtnNameEl,
    openingBtnMiniEl,
    openingPopoverEl,
    modeLabelEl,
    modeBtnEl,
    modeBtnIconEl,
    modeBtnNameEl,
    modeBtnTokensEl,
    modePopoverEl,
    playWhenReadyBtnEl,
    playWhenReadyDescEl,
    reducedMotionBtnEl,
    reducedMotionDescEl,
    startBtnEl,
    muteBtnEl,
    helpBtnEl,
    settingsBtnEl,
    monoBtnEl,
    gainALabelEl,
    gainBLabelEl,
    gainFxLabelEl,
    noticeBannerEl,
    oppInfoBtnEl,
    oppInfoPopoverEl,
    oppEmblemEl,
    oppPopoverEmblemEl,
    oppNameEl,
    oppInfoTitleEl,
    oppStyleEl,
    oppDefeatedBadgeEl,
    oppBestEl,
    oppTellEl,
    oppStrategyBtnEl,
    welcomeOverlayEl,
    welcomeStartBtnEl,
    welcomeSkipBtnEl,
    scoutingOverlayEl,
    scoutEmblemEl,
    scoutTitleEl,
    scoutRungPillEl,
    scoutTierPillEl,
    scoutTellEl,
    scoutBullet1El,
    scoutBullet2El,
    scoutCloseBtnEl,
    scoutGuideBtnEl,
    scoutFightBtnEl,
    roundTextEl,
    songFormBadgeEl,
    phaseBadgeEl,
    finalRoundsBannerEl,
    finalRoundsTitleEl,
    finalRoundsEnergyEl,
    clockStripEl,
    clockTextEl,
    measureMeterEl,
    beatPulseEl,
    countInGroupEl,
    countInLabelEl,
    countInDotsEl,
    scoreAEl,
    scoreBEl,
    leadFillEl,
    youEnergyLabelEl,
    cpuEnergyLabelEl,
    pipsAEl,
    pipsBEl,
    energyTextAEl,
    energyCarryAEl,
    breakArmedAEl,
    modeGuideRowAEl,
    showcaseCardsEl,
    answerDotsToggleEl,
    energyTextBEl,
    breakArmedBEl,
    modeGuideRowBEl,
    showcaseOppCardsEl,
    lockAEl,
    lockBEl,
    meterAEl,
    meterBEl,
    errorBannerEl,
    nudgeLeftBtnEl,
    nudgeRightBtnEl,
    tokenGroupEl,
    accentBtnEl,
    shieldBtnEl,
    noteCountEl,
    showEndBtnEl,
    revertBtnEl,
    roundProgressEl,
    roundProgressTextEl,
    roundSegmentsEl,
    lockInBtnEl,
    verdictLabelEl,
    energyOverlayEl,
    energyOverlayLabelEl,
    energyOverlayValEl,
    energyOverlayDeltaEl,
    energyOverlaySegsEl,
    pauseOverlayEl,
    pauseTitleEl,
    pauseHintEl,
    resumeBtnEl,
    gridRowsEl,
    verdictStripEl,
    settingsOverlayEl,
    settingsTitleEl,
    settingsCloseBtnEl,
    colorModeHeadingEl,
    colorModeOwnerBtnEl,
    colorModeOwnerLabelEl,
    colorModeOwnerDescEl,
    colorModeLaneBtnEl,
    colorModeLaneLabelEl,
    colorModeLaneDescEl,
    audioMixHeadingEl,
    gameplayHeadingEl,
    usageHeadingEl,
    exportUsageBtnEl,
    clearUsageBtnEl,
    usageStatusEl,
    helpOverlayEl,
    helpTitleEl,
    helpSubtitleEl,
    helpCloseBtnEl,
    helpSplitHeadingEl,
    helpSplitDescEl,
    helpDraftHeadingEl,
    helpDraftDescEl,
    helpRpsHeadingEl,
    helpRpsDescEl,
    helpKeysHeadingEl,
    helpKeysDescEl,
    endOverlayEl,
    endTitleEl,
    endSubtitleEl,
    endDefeatedBadgeEl,
    endLadderBadgeEl,
    endCoreCompleteBadgeEl,
    endBestBadgeEl,
    endFinalScoresEl,
    endColCategoryEl,
    endColAEl,
    endColBEl,
    endBreakdownBodyEl,
    endDecisiveEl,
    endTipEl,
    endStrategyBtnEl,
    rematchBtnEl,
    nextOpponentBtnEl,
    inspectGridBtnEl,
  } = elements;

  // Populate static localized text from data-string* attributes first, then dynamic/compound bindings
  hydrateDataStrings(typeof document !== 'undefined' ? document : null, strings);
  document.title = strings.battleTitle;
  if (homeLinkEl) homeLinkEl.textContent = strings.homeLinkLabel;
  if (logoEl) logoEl.textContent = strings.battleLogoText;
  if (setupBtnEl) {
    setupBtnEl.textContent = strings.battleSetupDrawerLabel;
    setupBtnEl.title = strings.battleSetupLabel;
  }
  if (helpBtnEl) {
    helpBtnEl.setAttribute('aria-label', strings.battleHelpLabel);
    helpBtnEl.title = strings.battleHelpLabel;
  }
  if (settingsBtnEl) {
    settingsBtnEl.setAttribute('aria-label', strings.battleSettingsLabel);
    settingsBtnEl.title = strings.battleSettingsLabel;
  }
  if (opponentLabelEl) opponentLabelEl.textContent = strings.battleOpponentLabel;
  if (speedLabelEl) speedLabelEl.textContent = strings.battleSpeedLabel;
  if (openingLabelEl) openingLabelEl.textContent = strings.battleOpeningLabel;
  if (modeLabelEl) modeLabelEl.textContent = strings.battleModeLabel;
  if (pwrBadgeEl) pwrBadgeEl.textContent = strings.battlePlayWhenReady;
  if (playWhenReadyBtnEl) playWhenReadyBtnEl.textContent = strings.battlePlayWhenReady;
  if (playWhenReadyDescEl) playWhenReadyDescEl.textContent = strings.battlePlayWhenReadyDesc;
  if (gainALabelEl) gainALabelEl.textContent = strings.battleGainPlayer;
  if (gainBLabelEl) gainBLabelEl.textContent = strings.battleGainCpu;
  if (gainFxLabelEl) gainFxLabelEl.textContent = strings.battleGainFx;
  if (countInLabelEl) countInLabelEl.textContent = strings.battleCountInLabel;
  if (youEnergyLabelEl) youEnergyLabelEl.textContent = strings.battleYouLabel;
  if (cpuEnergyLabelEl) cpuEnergyLabelEl.textContent = strings.battleCpuLabel;
  if (nudgeLeftBtnEl) {
    nudgeLeftBtnEl.setAttribute('aria-label', strings.battleSlideLeft);
    nudgeLeftBtnEl.title = `${strings.battleSlideLeft} (Shift+Left)`;
  }
  if (nudgeRightBtnEl) {
    nudgeRightBtnEl.setAttribute('aria-label', strings.battleSlideRight);
    nudgeRightBtnEl.title = `${strings.battleSlideRight} (Shift+Right)`;
  }
  if (showEndBtnEl) showEndBtnEl.textContent = strings.battleEndShowSummary;
  if (revertBtnEl) revertBtnEl.textContent = strings.battleRevert;
  if (lockInBtnEl) {
    lockInBtnEl.textContent = `🔒 ${strings.battleLockIn}`;
    lockInBtnEl.title = strings.battleLockInTitle;
    lockInBtnEl.setAttribute('aria-keyshortcuts', 'Enter');
  }
  if (roundProgressEl) {
    roundProgressEl.setAttribute('aria-label', strings.battleRoundProgressAria);
  }
  if (pauseBtnEl) {
    pauseBtnEl.textContent = `⏸ ${strings.battlePauseBtn}`;
    pauseBtnEl.title = strings.battlePauseTitle;
  }
  if (pauseTitleEl) pauseTitleEl.textContent = strings.battlePauseOverlayTitle;
  if (pauseHintEl) pauseHintEl.textContent = strings.battlePauseOverlayHint;
  if (resumeBtnEl) {
    resumeBtnEl.textContent = `▶ ${strings.battleResumeBtn} (P)`;
    resumeBtnEl.title = strings.battleResumeTitle;
  }
  if (themeBtnEl) {
    themeBtnEl.title = strings.pgThemeToggleTitle;
  }
  if (energyOverlayLabelEl) energyOverlayLabelEl.textContent = strings.battleEnergyLabel;
  if (verdictLabelEl) verdictLabelEl.textContent = strings.battleVerdictLabel;
  if (settingsTitleEl) settingsTitleEl.textContent = strings.battleSettingsLabel;
  if (settingsCloseBtnEl) settingsCloseBtnEl.setAttribute('aria-label', strings.battleCloseLabel);
  if (colorModeHeadingEl) colorModeHeadingEl.textContent = strings.battleColorModeLabel;
  if (colorModeOwnerLabelEl) colorModeOwnerLabelEl.textContent = strings.battleColorModeOwner;
  if (colorModeOwnerDescEl) colorModeOwnerDescEl.textContent = strings.battleColorModeOwnerDesc;
  if (colorModeLaneLabelEl) colorModeLaneLabelEl.textContent = strings.battleColorModeLane;
  if (colorModeLaneDescEl) colorModeLaneDescEl.textContent = strings.battleColorModeLaneDesc;
  if (audioMixHeadingEl) audioMixHeadingEl.textContent = strings.battleAudioMixLabel;
  if (gameplayHeadingEl) gameplayHeadingEl.textContent = strings.battleGameplayLabel;
  if (usageHeadingEl) usageHeadingEl.textContent = strings.usageSectionHeading;
  if (exportUsageBtnEl) {
    exportUsageBtnEl.textContent = strings.usageExportButton;
    exportUsageBtnEl.title = strings.usageExportTitle;
  }
  if (clearUsageBtnEl) {
    clearUsageBtnEl.textContent = strings.usageClearButton;
    clearUsageBtnEl.title = strings.usageClearTitle;
  }
  if (usageStatusEl) {
    usageStatusEl.textContent = strings.usageSectionDesc;
  }
  if (helpTitleEl) helpTitleEl.textContent = strings.battleHelpTitle;
  if (helpSubtitleEl) {
    helpSubtitleEl.textContent = formatString(strings.battleRoundsTotalLabel, {
      base: strings.battleStepsSubheading,
      total: DEFAULT_TURNS_TOTAL,
    });
  }
  if (helpCloseBtnEl) helpCloseBtnEl.setAttribute('aria-label', strings.battleCloseLabel);
  if (helpSplitHeadingEl) helpSplitHeadingEl.textContent = strings.battleHelpSplitTitle;
  if (helpSplitDescEl) helpSplitDescEl.textContent = strings.battleHelpSplitDesc;
  if (helpDraftHeadingEl) helpDraftHeadingEl.textContent = strings.battleHelpDraftTitle;
  if (helpDraftDescEl) helpDraftDescEl.textContent = strings.battleHelpDraftDesc;
  if (helpRpsHeadingEl) helpRpsHeadingEl.textContent = strings.battleHelpRpsTitle;
  if (helpRpsDescEl) helpRpsDescEl.textContent = strings.battleHelpRpsDesc;
  if (helpKeysHeadingEl) helpKeysHeadingEl.textContent = strings.battleHelpKeysTitle;
  if (helpKeysDescEl) helpKeysDescEl.textContent = strings.battleHelpKeysDesc;
  if (endSubtitleEl) endSubtitleEl.textContent = strings.battleEndLoopingNote;
  if (endColCategoryEl) endColCategoryEl.textContent = strings.battleEndColCategory;
  if (endColAEl) endColAEl.textContent = strings.battleYouLabel;
  if (endColBEl) endColBEl.textContent = strings.battleCpuLabel;
  if (rematchBtnEl) rematchBtnEl.textContent = strings.battleEndRematch;
  if (nextOpponentBtnEl) nextOpponentBtnEl.textContent = strings.battleEndNextOpponent;
  if (inspectGridBtnEl) inspectGridBtnEl.textContent = strings.battleEndInspectGrid;

  let lastShowcaseCardsKeyA = '';
  let lastShowcaseCardsKeyB = '';

  function renderShowcaseCardChips(container, cardIds, completedIds, { interactive }) {
    if (!container) return;
    container.innerHTML = '';
    const doneSet = new Set(Array.isArray(completedIds) ? completedIds : []);
    for (const cardId of Array.isArray(cardIds) ? cardIds : []) {
      const card = getRhythmCard(cardId);
      if (!card) continue;
      const isDone = doneSet.has(card.id);
      const el = document.createElement(interactive ? 'button' : 'span');
      if (interactive) {
        el.type = 'button';
      }
      el.className = 'bt-card-chip';
      if (!interactive) el.classList.add('is-opp');
      if (isDone) el.classList.add('is-completed');
      el.dataset.cardId = card.id;
      const stepsUi = card.steps.map((s) => s + 1).join(',');
      el.textContent = isDone ? `${card.label} ✓` : `${card.label} (${stepsUi})`;
      el.title = isDone
        ? formatString(strings.battleShowcaseCardDoneTitle, { label: card.label })
        : formatString(strings.battleShowcaseCardTitle, {
            label: card.label,
            desc: card.description,
            steps: stepsUi,
          });
      container.appendChild(el);
    }
  }

  if (showcaseCardsEl) {
    showcaseCardsEl.addEventListener('pointerover', (e) => {
      const chip = e.target?.closest?.('[data-card-id]');
      if (chip) callbacks.onShowcaseCardHover?.(chip.dataset.cardId);
    });
    showcaseCardsEl.addEventListener('pointerout', (e) => {
      const related = e.relatedTarget;
      if (!related || !showcaseCardsEl.contains(related)) {
        callbacks.onShowcaseCardHover?.(null);
      }
    });
    showcaseCardsEl.addEventListener('focusin', (e) => {
      const chip = e.target?.closest?.('[data-card-id]');
      if (chip) callbacks.onShowcaseCardHover?.(chip.dataset.cardId);
    });
    showcaseCardsEl.addEventListener('focusout', (e) => {
      const related = e.relatedTarget;
      if (!related || !showcaseCardsEl.contains(related)) {
        callbacks.onShowcaseCardHover?.(null);
      }
    });
    showcaseCardsEl.addEventListener('click', (e) => {
      const chip = e.target?.closest?.('[data-card-id]');
      if (chip) callbacks.onShowcaseCardSelect?.(chip.dataset.cardId);
    });
  }

  if (answerDotsToggleEl) {
    answerDotsToggleEl.addEventListener('click', () => {
      callbacks.onAnswerDotsToggle?.();
    });
  }

  // Build Opponent Progression Ladder Dropdown Popover
  const opponentCards = new Map();
  let opponentCardList = [];
  let isOpponentOpen = false;
  let lastOpponentBtnPersonaId = '';
  let ladderGoalTextEl = null;
  let ladderStretchTextEl = null;
  let ladderPipEls = [];

  function appendOpponentTierCards(listEl, personaIds) {
    for (const personaId of personaIds) {
      const persona = CPU_PERSONAS[personaId];
      const ladderMeta = CPU_PROGRESSION_LADDER[personaId];
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'bt-opponent-card';
      card.setAttribute('role', 'option');
      card.setAttribute('aria-selected', 'false');
      card.dataset.personaId = personaId;

      const head = document.createElement('div');
      head.className = 'bt-opponent-card-head';

      const rungEl = document.createElement('span');
      rungEl.className = 'bt-rung-pill';
      rungEl.textContent = formatString(strings.battleLadderRungPill, {
        rung: ladderMeta?.rung ?? 1,
      });

      const emblem = document.createElement('span');
      emblem.className = 'bt-opp-emblem';
      emblem.setAttribute('aria-hidden', 'true');
      emblem.appendChild(createPersonaEmblemSvg(personaId));

      const nameEl = document.createElement('strong');
      nameEl.className = 'bt-opponent-card-name';
      nameEl.textContent = persona.name;

      const styleEl = document.createElement('span');
      styleEl.className = 'bt-style-pill';
      styleEl.textContent = persona.styleLabel;

      const cueEl = document.createElement('span');
      cueEl.className = 'bt-cue-pill';
      cueEl.textContent = getPersonaCue(personaId, strings);

      const nextUpEl = document.createElement('span');
      nextUpEl.className = 'bt-next-up-pill';
      nextUpEl.textContent = strings.battleLadderNextUpBadge;
      nextUpEl.hidden = true;

      head.appendChild(rungEl);
      head.appendChild(emblem);
      head.appendChild(nameEl);
      head.appendChild(styleEl);
      head.appendChild(cueEl);
      head.appendChild(nextUpEl);

      const metaRow = document.createElement('div');
      metaRow.className = 'bt-opponent-card-meta';

      const defeatedEl = document.createElement('span');
      defeatedEl.className = 'bt-defeated-pill';
      defeatedEl.textContent = `✓ ${strings.battleDefeatedBadge}`;
      defeatedEl.hidden = true;

      const bestEl = document.createElement('span');
      bestEl.className = 'bt-best-pill';
      bestEl.textContent = `${strings.battlePersonalBestLabel}: ${strings.battleNoBestYet}`;

      metaRow.appendChild(defeatedEl);
      metaRow.appendChild(bestEl);

      const descEl = document.createElement('p');
      descEl.className = 'bt-opponent-card-desc';
      descEl.textContent = persona.oneLineTell;

      card.appendChild(head);
      card.appendChild(metaRow);
      card.appendChild(descEl);

      card.addEventListener('click', () => {
        closeOpponentPopover({ restoreFocus: false });
        callbacks.onSelectPersona?.(personaId);
        if (!isScoutingOpen && !isWelcomeOpen) {
          opponentBtnEl?.focus();
        }
      });

      listEl.appendChild(card);
      opponentCards.set(personaId, { card, defeatedEl, bestEl, nextUpEl });
      opponentCardList.push(card);
    }
  }

  function renderOpponentCards() {
    if (!opponentPopoverEl) return;
    opponentPopoverEl.innerHTML = '';
    opponentCards.clear();
    opponentCardList = [];
    ladderPipEls = [];

    const headerEl = document.createElement('div');
    headerEl.className = 'bt-ladder-header';

    const goalWrap = document.createElement('div');
    goalWrap.className = 'bt-ladder-goal-wrap';

    ladderGoalTextEl = document.createElement('span');
    ladderGoalTextEl.className = 'bt-ladder-goal-text';
    ladderGoalTextEl.textContent = formatString(strings.battleLadderCoreGoal, {
      done: 0,
      total: CORE_LADDER_PERSONA_IDS.length,
    });

    const pipsWrap = document.createElement('div');
    pipsWrap.className = 'bt-ladder-pips';
    pipsWrap.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < CORE_LADDER_PERSONA_IDS.length; i += 1) {
      const pip = document.createElement('span');
      pip.className = 'bt-ladder-pip';
      pipsWrap.appendChild(pip);
      ladderPipEls.push(pip);
    }

    goalWrap.appendChild(ladderGoalTextEl);
    goalWrap.appendChild(pipsWrap);

    ladderStretchTextEl = document.createElement('span');
    ladderStretchTextEl.className = 'bt-ladder-stretch-text';
    ladderStretchTextEl.textContent = formatString(strings.battleLadderStretchCount, {
      done: 0,
      total: STRETCH_LADDER_PERSONA_IDS.length,
    });

    headerEl.appendChild(goalWrap);
    headerEl.appendChild(ladderStretchTextEl);
    opponentPopoverEl.appendChild(headerEl);

    const hintEl = document.createElement('div');
    hintEl.className = 'bt-opening-popover-hint';
    hintEl.textContent = strings.battleOpponentPickerHint;
    opponentPopoverEl.appendChild(hintEl);

    const listboxEl = document.createElement('div');
    listboxEl.className = 'bt-opponent-listbox';
    listboxEl.setAttribute('role', 'listbox');
    listboxEl.setAttribute('aria-labelledby', 'btOpponentLabel');

    const coreTitleEl = document.createElement('div');
    coreTitleEl.className = 'bt-ladder-section-title';
    coreTitleEl.setAttribute('aria-hidden', 'true');
    coreTitleEl.textContent = strings.battleLadderTierCore;
    listboxEl.appendChild(coreTitleEl);

    const coreListEl = document.createElement('div');
    coreListEl.className = 'bt-opponent-cards';
    coreListEl.setAttribute('role', 'group');
    coreListEl.setAttribute('aria-label', strings.battleLadderTierCore);
    appendOpponentTierCards(coreListEl, CORE_LADDER_PERSONA_IDS);
    listboxEl.appendChild(coreListEl);

    const stretchTitleEl = document.createElement('div');
    stretchTitleEl.className = 'bt-ladder-section-title is-stretch';
    stretchTitleEl.setAttribute('aria-hidden', 'true');
    stretchTitleEl.textContent = strings.battleLadderTierStretch;
    listboxEl.appendChild(stretchTitleEl);

    const stretchListEl = document.createElement('div');
    stretchListEl.className = 'bt-opponent-cards';
    stretchListEl.setAttribute('role', 'group');
    stretchListEl.setAttribute('aria-label', strings.battleLadderTierStretch);
    appendOpponentTierCards(stretchListEl, STRETCH_LADDER_PERSONA_IDS);
    listboxEl.appendChild(stretchListEl);

    opponentPopoverEl.appendChild(listboxEl);
  }
  renderOpponentCards();

  // Build Visual Speed Dropdown Popover
  const speedCards = new Map();
  let speedCardList = [];
  let isSpeedOpen = false;

  function createSpeedPulseTrack(bpm) {
    const track = document.createElement('div');
    track.className = 'bt-speed-pulse-track';
    track.setAttribute('aria-hidden', 'true');
    const safeBpm = Number.isFinite(bpm) && bpm > 0 ? bpm : 60;
    const beatDurSec = 60 / safeBpm;
    const measureDurSec = beatDurSec * 4;
    track.style.setProperty('--bt-beat-dur', `${beatDurSec.toFixed(4)}s`);
    track.style.setProperty('--bt-measure-dur', `${measureDurSec.toFixed(4)}s`);
    for (let i = 0; i < 4; i += 1) {
      const dot = document.createElement('span');
      dot.className = i === 0 ? 'bt-speed-pulse-dot is-downbeat' : 'bt-speed-pulse-dot';
      dot.style.setProperty('--bt-dot-idx', String(i));
      track.appendChild(dot);
    }
    return track;
  }

  function renderSpeedCards() {
    if (!speedPopoverEl) return;
    speedPopoverEl.innerHTML = '';
    speedCards.clear();
    speedCardList = [];

    const hintEl = document.createElement('div');
    hintEl.className = 'bt-opening-popover-hint';
    hintEl.textContent = strings.battleSpeedPickerHint;
    speedPopoverEl.appendChild(hintEl);

    const listEl = document.createElement('div');
    listEl.className = 'bt-speed-cards';
    listEl.setAttribute('role', 'listbox');
    listEl.setAttribute('aria-labelledby', 'btSpeedLabel');

    for (const speedId of SPEED_ORDER) {
      const preset = SPEED_PRESETS[speedId];
      if (!preset) continue;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'bt-speed-card';
      card.setAttribute('role', 'option');
      card.setAttribute('aria-selected', 'false');
      card.dataset.speedId = speedId;

      const copy = document.createElement('div');
      copy.className = 'bt-speed-card-copy';

      const head = document.createElement('div');
      head.className = 'bt-speed-card-head';

      const nameEl = document.createElement('strong');
      nameEl.className = 'bt-speed-card-name';
      nameEl.textContent = getSpeedLabel(speedId, strings);

      const bpmPill = document.createElement('span');
      bpmPill.className = 'bt-speed-bpm-pill';
      bpmPill.textContent = formatString(strings.speedBpmSecondary, { bpm: preset.bpm });

      const metaEl = document.createElement('span');
      metaEl.className = 'bt-speed-measures-meta';
      metaEl.textContent = formatString(strings.battleSpeedMeasuresMeta, {
        measures: preset.measuresPerTurn,
      });

      head.appendChild(nameEl);
      head.appendChild(bpmPill);
      head.appendChild(metaEl);

      const descEl = document.createElement('p');
      descEl.className = 'bt-speed-card-desc';
      descEl.textContent = getSpeedDesc(speedId, strings);

      copy.appendChild(head);
      copy.appendChild(descEl);

      const pulseWrap = document.createElement('div');
      pulseWrap.className = 'bt-speed-card-pulse';
      pulseWrap.appendChild(createSpeedPulseTrack(preset.bpm));

      card.appendChild(copy);
      card.appendChild(pulseWrap);
      card.addEventListener('click', () => {
        callbacks.onSelectSpeed?.(speedId);
        closeSpeedPopover({ restoreFocus: true });
      });

      listEl.appendChild(card);
      speedCards.set(speedId, card);
      speedCardList.push(card);
    }

    speedPopoverEl.appendChild(listEl);
  }
  renderSpeedCards();

  // Build Visual Mode (Ruleset + Tokens Modifier) Dropdown Popover
  const modeCards = new Map();
  let modeCardList = [];
  let isModeOpen = false;
  let tokensSwitchEl = null;
  let tokensSwitchStateEl = null;
  let lastModeBtnIconId = '';

  function createModeIconSvg(rulesetId) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 20 20');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'bt-mode-svg');

    if (rulesetId === 'showtime') {
      for (const [x, y, h] of [
        [2.5, 12, 5],
        [6.5, 9, 8],
        [10.5, 5, 12],
        [14.5, 3, 14],
      ]) {
        const rect = document.createElementNS(SVG_NS, 'rect');
        rect.setAttribute('x', String(x));
        rect.setAttribute('y', String(y));
        rect.setAttribute('width', '2.6');
        rect.setAttribute('height', String(h));
        rect.setAttribute('rx', '1');
        rect.setAttribute('fill', 'currentColor');
        svg.appendChild(rect);
      }
    } else if (rulesetId === 'showcase') {
      const back = document.createElementNS(SVG_NS, 'rect');
      back.setAttribute('x', '5.5');
      back.setAttribute('y', '3');
      back.setAttribute('width', '11');
      back.setAttribute('height', '13');
      back.setAttribute('rx', '2');
      back.setAttribute('fill', 'none');
      back.setAttribute('stroke', 'currentColor');
      back.setAttribute('stroke-width', '1.6');
      const front = document.createElementNS(SVG_NS, 'rect');
      front.setAttribute('x', '3.5');
      front.setAttribute('y', '5.5');
      front.setAttribute('width', '10.5');
      front.setAttribute('height', '11.5');
      front.setAttribute('rx', '2');
      front.setAttribute('fill', 'currentColor');
      front.setAttribute('opacity', '0.28');
      const pip = document.createElementNS(SVG_NS, 'circle');
      pip.setAttribute('cx', '11');
      pip.setAttribute('cy', '9.5');
      pip.setAttribute('r', '2');
      pip.setAttribute('fill', 'currentColor');
      svg.appendChild(back);
      svg.appendChild(front);
      svg.appendChild(pip);
    } else if (rulesetId === 'call_response') {
      const callArc = document.createElementNS(SVG_NS, 'path');
      callArc.setAttribute('d', 'M3 8.5h9.5l-2.3-2.5M12.5 8.5l-2.3 2.5');
      callArc.setAttribute('fill', 'none');
      callArc.setAttribute('stroke', 'currentColor');
      callArc.setAttribute('stroke-width', '1.8');
      callArc.setAttribute('stroke-linecap', 'round');
      callArc.setAttribute('stroke-linejoin', 'round');
      const respArc = document.createElementNS(SVG_NS, 'path');
      respArc.setAttribute('d', 'M17 13.5H7.5l2.3-2.5M7.5 13.5l2.3 2.5');
      respArc.setAttribute('fill', 'none');
      respArc.setAttribute('stroke', 'currentColor');
      respArc.setAttribute('stroke-width', '1.8');
      respArc.setAttribute('stroke-linecap', 'round');
      respArc.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(callArc);
      svg.appendChild(respArc);
    } else {
      const diamond = document.createElementNS(SVG_NS, 'polygon');
      diamond.setAttribute('points', '10,2.5 17.5,10 10,17.5 2.5,10');
      diamond.setAttribute('fill', 'none');
      diamond.setAttribute('stroke', 'currentColor');
      diamond.setAttribute('stroke-width', '1.8');
      diamond.setAttribute('stroke-linejoin', 'round');
      const dot = document.createElementNS(SVG_NS, 'circle');
      dot.setAttribute('cx', '10');
      dot.setAttribute('cy', '10');
      dot.setAttribute('r', '2.5');
      dot.setAttribute('fill', 'currentColor');
      svg.appendChild(diamond);
      svg.appendChild(dot);
    }
    return svg;
  }

  function buildModeVisualStrip(rulesetId) {
    const strip = document.createElement('div');
    strip.className = 'bt-mode-visual';
    strip.setAttribute('aria-hidden', 'true');

    if (rulesetId === 'showtime') {
      for (const [text, cls] of [
        ['In', ''],
        ['V', ''],
        ['Fill', 'is-accent'],
        ['Brk', ''],
        ['Bld', ''],
        ['Drop +3', 'is-accent'],
        ['Fin', 'is-accent'],
      ]) {
        const chip = document.createElement('span');
        chip.className = cls ? `bt-mode-vis-chip ${cls}` : 'bt-mode-vis-chip';
        chip.textContent = text;
        strip.appendChild(chip);
      }
    } else if (rulesetId === 'showcase') {
      for (const [text, cls] of [
        ['Card +3', 'is-accent'],
        ['Card +3', 'is-accent'],
        ['Hot Beat B1–B4', ''],
      ]) {
        const chip = document.createElement('span');
        chip.className = cls ? `bt-mode-vis-chip ${cls}` : 'bt-mode-vis-chip';
        chip.textContent = text;
        strip.appendChild(chip);
      }
    } else if (rulesetId === 'call_response') {
      const callChip = document.createElement('span');
      callChip.className = 'bt-mode-vis-chip is-half';
      callChip.textContent = '1–8 Call';
      const ansChip = document.createElement('span');
      ansChip.className = 'bt-mode-vis-chip is-half is-accent';
      ansChip.textContent = '9–16 Answer -1⚡';
      strip.appendChild(callChip);
      strip.appendChild(ansChip);
    } else {
      for (const text of ['⚔ Clash', '★ Synergy', '♪ Groove']) {
        const chip = document.createElement('span');
        chip.className = 'bt-mode-vis-chip';
        chip.textContent = text;
        strip.appendChild(chip);
      }
    }
    return strip;
  }

  function renderModePopover() {
    if (!modePopoverEl) return;
    modePopoverEl.innerHTML = '';
    modeCards.clear();
    modeCardList = [];

    const hintEl = document.createElement('div');
    hintEl.className = 'bt-opening-popover-hint';
    hintEl.textContent = strings.battleModePickerHint;
    modePopoverEl.appendChild(hintEl);

    const listEl = document.createElement('div');
    listEl.className = 'bt-mode-cards';
    listEl.setAttribute('role', 'listbox');
    listEl.setAttribute('aria-labelledby', 'btModeLabel');

    for (const rulesetId of RULESET_ORDER) {
      const ruleset = RULESETS[rulesetId];
      if (!ruleset) continue;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'bt-mode-opt-card';
      card.setAttribute('role', 'option');
      card.setAttribute('aria-selected', 'false');
      card.dataset.rulesetId = rulesetId;
      card.disabled = RULESET_ORDER.length <= 1;

      const head = document.createElement('div');
      head.className = 'bt-mode-opt-head';

      const icon = document.createElement('span');
      icon.className = 'bt-mode-btn-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.appendChild(createModeIconSvg(rulesetId));

      const nameEl = document.createElement('strong');
      nameEl.className = 'bt-mode-opt-name';
      nameEl.textContent = ruleset.label;

      const tagEl = document.createElement('span');
      tagEl.className = 'bt-mode-opt-tag';
      tagEl.textContent = getModeTag(rulesetId, strings);

      head.appendChild(icon);
      head.appendChild(nameEl);
      head.appendChild(tagEl);

      const descEl = document.createElement('p');
      descEl.className = 'bt-mode-opt-desc';
      descEl.textContent = ruleset.description;

      card.appendChild(head);
      card.appendChild(descEl);
      card.appendChild(buildModeVisualStrip(rulesetId));

      card.addEventListener('click', () => {
        if (RULESET_ORDER.length > 1) {
          callbacks.onSelectRuleset?.(rulesetId);
        }
        closeModePopover({ restoreFocus: true });
      });

      listEl.appendChild(card);
      modeCards.set(rulesetId, card);
      modeCardList.push(card);
    }

    const tokensBar = document.createElement('div');
    tokensBar.className = 'bt-mode-tokens-bar';

    const tokensCopy = document.createElement('div');
    tokensCopy.className = 'bt-mode-tokens-copy';

    const tokensHeadRow = document.createElement('div');
    tokensHeadRow.className = 'bt-mode-tokens-head';

    const tokensTitle = document.createElement('strong');
    tokensTitle.className = 'bt-mode-tokens-title';
    tokensTitle.textContent = strings.battleModeTokensHeading;

    const tokensAutoHint = document.createElement('span');
    tokensAutoHint.className = 'bt-mode-tokens-hint';
    tokensAutoHint.textContent = strings.battleModeTokensAutoHint;

    tokensHeadRow.appendChild(tokensTitle);
    tokensHeadRow.appendChild(tokensAutoHint);

    const tokensDesc = document.createElement('p');
    tokensDesc.className = 'bt-mode-opt-desc';
    tokensDesc.textContent = strings.battleModeTokensDesc;

    tokensCopy.appendChild(tokensHeadRow);
    tokensCopy.appendChild(tokensDesc);

    const switchBtn = document.createElement('button');
    switchBtn.id = 'btTokensToggleBtn';
    switchBtn.type = 'button';
    switchBtn.className = 'bt-switch-btn';
    switchBtn.setAttribute('role', 'switch');
    switchBtn.setAttribute('aria-checked', 'false');
    switchBtn.setAttribute('aria-pressed', 'false');
    switchBtn.title = strings.battleTokensToggleTitle;
    switchBtn.setAttribute('aria-label', strings.battleModeTokensHeading);

    const switchTrack = document.createElement('span');
    switchTrack.className = 'bt-switch-track';
    switchTrack.setAttribute('aria-hidden', 'true');
    const switchThumb = document.createElement('span');
    switchThumb.className = 'bt-switch-thumb';
    switchTrack.appendChild(switchThumb);

    const switchState = document.createElement('span');
    switchState.className = 'bt-switch-state';
    switchState.textContent = strings.battleTokensOff;

    switchBtn.appendChild(switchTrack);
    switchBtn.appendChild(switchState);
    switchBtn.addEventListener('click', () => {
      callbacks.onToggleTokensEnabled?.();
    });

    tokensBar.appendChild(tokensCopy);
    tokensBar.appendChild(switchBtn);

    tokensSwitchEl = switchBtn;
    tokensSwitchStateEl = switchState;

    modePopoverEl.appendChild(listEl);
    modePopoverEl.appendChild(tokensBar);
  }
  renderModePopover();

  // Build Visual 48-Cell Opening Picker Popover
  let openingOptions = getOpeningOptions(strings);
  let openingOptionById = new Map(openingOptions.map((o) => [o.id, o]));
  const openingCards = new Map();
  let openingCardList = [];
  let openingHintEl = null;
  let lastCustomOpeningsKey = '';
  let isOpeningOpen = false;
  let isOppInfoOpen = false;
  let isSettingsOpen = false;
  let isHelpOpen = false;
  let isWelcomeOpen = false;
  let isScoutingOpen = false;
  let activeScoutingPersonaId = 'metronome';
  let scoutReturnFocusEl = null;
  let setupDrawerOpen = false;
  let latestPhase = 'idle';
  let wasEndOpen = false;

  function renderOpeningCards(customOpenings = []) {
    if (!openingPopoverEl) return;
    openingOptions = getOpeningOptions(strings, customOpenings);
    openingOptionById = new Map(openingOptions.map((o) => [o.id, o]));
    openingPopoverEl.innerHTML = '';
    openingCards.clear();
    openingCardList = [];

    openingHintEl = document.createElement('div');
    openingHintEl.className = 'bt-opening-popover-hint';
    openingHintEl.textContent =
      latestPhase === 'idle' ? strings.battleOpeningPreviewHint : strings.battleOpeningNextMatchHint;
    openingPopoverEl.appendChild(openingHintEl);

    const gridWrap = document.createElement('div');
    gridWrap.className = 'bt-opening-cards';
    gridWrap.setAttribute('role', 'listbox');
    gridWrap.setAttribute('aria-labelledby', 'btOpeningLabel');

    for (const opt of openingOptions) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'bt-opening-card';
      card.setAttribute('role', 'option');
      card.setAttribute('aria-selected', 'false');
      card.dataset.openingId = opt.id;

      const head = document.createElement('div');
      head.className = 'bt-opening-card-head';
      const title = document.createElement('span');
      title.className = 'bt-opening-card-title';
      title.textContent = opt.label;
      const badge = document.createElement('span');
      badge.className = 'bt-opening-card-count';
      badge.textContent = formatString(strings.battleNotesCountBadge, { count: opt.noteCount });
      if (opt.id === 'beatblocks') {
        badge.hidden = true;
      }
      head.appendChild(title);
      head.appendChild(badge);

      const mini = buildMiniGridElement(opt.pattern, { isThumb: false });
      card.appendChild(head);
      card.appendChild(mini);

      card.addEventListener('mouseenter', () => {
        callbacks.onPreviewOpening?.(opt.id);
      });
      card.addEventListener('focus', () => {
        callbacks.onPreviewOpening?.(opt.id);
      });
      card.addEventListener('click', () => {
        callbacks.onSelectOpening?.(opt.id);
        closeOpeningPopover({ restoreFocus: true });
      });

      gridWrap.appendChild(card);
      openingCards.set(opt.id, card);
      openingCardList.push(card);
    }

    openingPopoverEl.appendChild(gridWrap);
  }
  renderOpeningCards();

  const tutorialOverlay = createTutorialOverlay({
    surfaceId: 'battle',
    storage: safeStorage,
    strings,
    bottomOffset: '54px',
    focusRestoreEl: helpBtnEl,
    onPrevStep() {
      callbacks.onCoachPrev?.();
    },
    onNextStep() {
      callbacks.onCoachNext?.();
    },
    onDismiss({ mode, hadFocus }) {
      if (mode === 'tip') {
        callbacks.onDismissPrompt?.({ restoreFocus: hadFocus });
      } else {
        callbacks.onSkipTips?.({ restoreFocus: hadFocus });
      }
    },
  });

  const helpMenu = createHelpMenu({
    triggerEl: helpBtnEl,
    strings,
    quickGuideLabel: strings.helpMenuQuickGuide,
    howToPlayLabel: strings.helpMenuHowToPlay,
    strategyLabel: formatString(strings.battleHelpMenuStrategy, {
      name: CPU_PERSONAS.metronome.name,
    }),
    onQuickGuide() {
      openHelpModal();
    },
    onHowToPlay() {
      callbacks.onHowToPlay?.();
    },
    onStrategyGuide() {
      callbacks.onOpenStrategyBriefing?.(currentPersonaId);
    },
  });

  function syncOverlayInertState(showEnd = wasEndOpen) {
    const activeModal = isSettingsOpen
      ? settingsOverlayEl
      : isHelpOpen
        ? helpOverlayEl
        : isWelcomeOpen
          ? welcomeOverlayEl
          : isScoutingOpen
            ? scoutingOverlayEl
            : showEnd
              ? endOverlayEl
              : null;

    const isAnyModalOpen = Boolean(activeModal);
    const isAnyPopoverOpen = Boolean(
      isOpponentOpen || isSpeedOpen || isOpeningOpen || isModeOpen || isOppInfoOpen,
    );
    if (appEl) {
      appEl.inert = isAnyModalOpen;
    }
    tutorialOverlay.setSuspended(isAnyModalOpen || isAnyPopoverOpen);
    for (const overlay of [settingsOverlayEl, helpOverlayEl, welcomeOverlayEl, scoutingOverlayEl, endOverlayEl]) {
      if (!overlay) continue;
      overlay.inert = Boolean(activeModal && overlay !== activeModal);
    }
  }

  function closeOpponentPopover({ restoreFocus = false } = {}) {
    if (!isOpponentOpen) return;
    isOpponentOpen = false;
    if (opponentPopoverEl) opponentPopoverEl.hidden = true;
    opponentBtnEl?.setAttribute('aria-expanded', 'false');
    syncOverlayInertState(wasEndOpen);
    if (restoreFocus) opponentBtnEl?.focus();
  }

  function closeSpeedPopover({ restoreFocus = false } = {}) {
    if (!isSpeedOpen) return;
    isSpeedOpen = false;
    if (speedPopoverEl) speedPopoverEl.hidden = true;
    speedBtnEl?.setAttribute('aria-expanded', 'false');
    syncOverlayInertState(wasEndOpen);
    if (restoreFocus) speedBtnEl?.focus();
  }

  function openSpeedPopover(speedId) {
    closeOpponentPopover();
    closeOpeningPopover();
    closeModePopover();
    closeOppInfoPopover();
    isSpeedOpen = true;
    if (speedPopoverEl) speedPopoverEl.hidden = false;
    speedBtnEl?.setAttribute('aria-expanded', 'true');
    syncOverlayInertState(wasEndOpen);
    const selectedCard = speedCards.get(speedId) ?? speedCardList[0];
    selectedCard?.focus();
  }

  function closeModePopover({ restoreFocus = false } = {}) {
    if (!isModeOpen) return;
    isModeOpen = false;
    if (modePopoverEl) modePopoverEl.hidden = true;
    modeBtnEl?.setAttribute('aria-expanded', 'false');
    syncOverlayInertState(wasEndOpen);
    if (restoreFocus) modeBtnEl?.focus();
  }

  function openModePopover(rulesetId) {
    closeOpponentPopover();
    closeSpeedPopover();
    closeOpeningPopover();
    closeOppInfoPopover();
    isModeOpen = true;
    if (modePopoverEl) modePopoverEl.hidden = false;
    modeBtnEl?.setAttribute('aria-expanded', 'true');
    syncOverlayInertState(wasEndOpen);
    const selectedCard = modeCards.get(rulesetId) ?? modeCardList[0];
    selectedCard?.focus();
  }

  function openOpponentPopover(personaId) {
    closeSpeedPopover();
    closeOpeningPopover();
    closeModePopover();
    closeOppInfoPopover();
    isOpponentOpen = true;
    if (opponentPopoverEl) opponentPopoverEl.hidden = false;
    opponentBtnEl?.setAttribute('aria-expanded', 'true');
    syncOverlayInertState(wasEndOpen);
    const selectedCard = opponentCards.get(personaId)?.card ?? opponentCardList[0];
    selectedCard?.focus();
  }

  function closeOpeningPopover({ restoreFocus = false, skipPreviewCallback = false } = {}) {
    if (!isOpeningOpen) return;
    isOpeningOpen = false;
    if (openingPopoverEl) openingPopoverEl.hidden = true;
    openingBtnEl?.setAttribute('aria-expanded', 'false');
    if (!skipPreviewCallback) {
      callbacks.onPreviewOpening?.(null);
    }
    syncOverlayInertState(wasEndOpen);
    if (restoreFocus) openingBtnEl?.focus();
  }

  function openOpeningPopover(selectedOpeningId) {
    closeOpponentPopover();
    closeSpeedPopover();
    closeModePopover();
    closeOppInfoPopover();
    isOpeningOpen = true;
    if (openingPopoverEl) openingPopoverEl.hidden = false;
    openingBtnEl?.setAttribute('aria-expanded', 'true');
    syncOverlayInertState(wasEndOpen);
    const selectedCard = openingCards.get(selectedOpeningId) ?? openingCardList[0];
    selectedCard?.focus();
  }

  function closeOppInfoPopover({ restoreFocus = false } = {}) {
    if (!isOppInfoOpen) return;
    isOppInfoOpen = false;
    if (oppInfoPopoverEl) oppInfoPopoverEl.hidden = true;
    oppInfoBtnEl?.setAttribute('aria-expanded', 'false');
    syncOverlayInertState(wasEndOpen);
    if (restoreFocus) oppInfoBtnEl?.focus();
  }

  function openOppInfoPopover() {
    closeOpeningPopover();
    closeOpponentPopover();
    closeSpeedPopover();
    closeModePopover();
    isOppInfoOpen = true;
    if (oppInfoPopoverEl) oppInfoPopoverEl.hidden = false;
    oppInfoBtnEl?.setAttribute('aria-expanded', 'true');
    syncOverlayInertState(wasEndOpen);
  }

  function closeSetupDrawer({ restoreFocus = false, skipPreviewCallback = false } = {}) {
    if (!setupDrawerOpen) return;
    setupDrawerOpen = false;
    closeOpponentPopover();
    closeSpeedPopover();
    closeOpeningPopover({ skipPreviewCallback });
    closeModePopover();
    if (latestPhase !== 'idle') {
      if (setupStripEl) setupStripEl.hidden = true;
      setupBtnEl?.setAttribute('aria-expanded', 'false');
    }
    if (restoreFocus) setupBtnEl?.focus();
  }

  let clearUsageArmed = false;
  let clearUsageConfirmTimer = null;

  function disarmClearUsageConfirm() {
    if (clearUsageConfirmTimer !== null) {
      clearTimeout(clearUsageConfirmTimer);
      clearUsageConfirmTimer = null;
    }
    if (clearUsageArmed) {
      clearUsageArmed = false;
      if (clearUsageBtnEl) {
        clearUsageBtnEl.textContent = strings.usageClearButton;
        clearUsageBtnEl.classList.remove('is-confirming');
      }
    }
  }

  function closeSettingsModal({ restoreFocus = false } = {}) {
    if (!isSettingsOpen) return;
    disarmClearUsageConfirm();
    isSettingsOpen = false;
    if (settingsOverlayEl) settingsOverlayEl.hidden = true;
    settingsBtnEl?.setAttribute('aria-expanded', 'false');
    syncOverlayInertState(wasEndOpen);
    if (restoreFocus) settingsBtnEl?.focus();
  }

  function openSettingsModal() {
    helpMenu.close();
    closeHelpModal();
    closeOpponentPopover();
    closeOpeningPopover();
    closeOppInfoPopover();
    closeSetupDrawer();
    isSettingsOpen = true;
    closeSpeedPopover();
    closeModePopover();
    if (settingsOverlayEl) settingsOverlayEl.hidden = false;
    settingsBtnEl?.setAttribute('aria-expanded', 'true');
    syncOverlayInertState(wasEndOpen);
    (colorModeOwnerBtnEl ?? settingsCloseBtnEl)?.focus();
  }

  function closeHelpModal({ restoreFocus = false } = {}) {
    if (!isHelpOpen) return;
    isHelpOpen = false;
    if (helpOverlayEl) helpOverlayEl.hidden = true;
    syncOverlayInertState(wasEndOpen);
    if (restoreFocus) helpBtnEl?.focus();
  }

  function openHelpModal() {
    helpMenu.close();
    closeSettingsModal();
    closeWelcomeModal();
    closeScoutingModal();
    closeOpponentPopover();
    closeOpeningPopover();
    closeOppInfoPopover();
    closeSetupDrawer();
    isHelpOpen = true;
    closeSpeedPopover();
    closeModePopover();
    if (helpOverlayEl) helpOverlayEl.hidden = false;
    syncOverlayInertState(wasEndOpen);
    helpCloseBtnEl?.focus();
  }

  function closeWelcomeModal({ restoreFocus = false } = {}) {
    if (!isWelcomeOpen) return;
    isWelcomeOpen = false;
    if (welcomeOverlayEl) welcomeOverlayEl.hidden = true;
    syncOverlayInertState(wasEndOpen);
    if (restoreFocus) helpBtnEl?.focus();
  }

  function openWelcomeModal() {
    helpMenu.close();
    closeSettingsModal();
    closeHelpModal();
    closeScoutingModal();
    closeOpponentPopover();
    closeOpeningPopover();
    closeOppInfoPopover();
    closeSetupDrawer();
    closeSpeedPopover();
    closeModePopover();
    isWelcomeOpen = true;
    if (welcomeOverlayEl) welcomeOverlayEl.hidden = false;
    syncOverlayInertState(wasEndOpen);
    welcomeStartBtnEl?.focus();
  }

  function resolveFallbackFocusTarget(preferredEl = null) {
    const candidates = [
      preferredEl,
      setupStripEl && !setupStripEl.hidden ? opponentBtnEl : null,
      latestPhase === 'match_over' && showEndBtnEl && !showEndBtnEl.hidden ? showEndBtnEl : null,
      oppInfoBtnEl,
      startBtnEl,
      helpBtnEl,
    ];
    for (const el of candidates) {
      if (el && !el.hidden && !el.disabled && !el.closest?.('[hidden]')) {
        return el;
      }
    }
    return null;
  }

  function closeScoutingModal({ restoreFocus = false, notifyClosed = false } = {}) {
    if (!isScoutingOpen) return;
    isScoutingOpen = false;
    if (scoutingOverlayEl) scoutingOverlayEl.hidden = true;
    const returnEl = scoutReturnFocusEl;
    scoutReturnFocusEl = null;
    syncOverlayInertState(wasEndOpen);
    if (notifyClosed) {
      callbacks.onScoutingClosed?.();
    }
    if (restoreFocus && !isScoutingOpen) {
      resolveFallbackFocusTarget(returnEl)?.focus();
    }
  }

  function openScoutingModal(personaId = currentPersonaId, options = {}) {
    const safeId = Object.hasOwn(CPU_PERSONAS, personaId) ? personaId : 'metronome';
    const persona = CPU_PERSONAS[safeId];
    const ladderMeta = CPU_PROGRESSION_LADDER[safeId];
    const guide = OPPONENT_STRATEGY_GUIDES[safeId] ?? OPPONENT_STRATEGY_GUIDES.metronome;
    activeScoutingPersonaId = safeId;
    scoutReturnFocusEl = options.returnFocusEl ?? null;

    helpMenu.close();
    closeSettingsModal();
    closeHelpModal();
    closeWelcomeModal();
    closeOpponentPopover();
    closeOpeningPopover();
    closeOppInfoPopover();
    closeSetupDrawer();
    closeSpeedPopover();
    closeModePopover();

    if (scoutEmblemEl) {
      scoutEmblemEl.innerHTML = '';
      scoutEmblemEl.appendChild(createPersonaEmblemSvg(safeId));
    }
    if (scoutTitleEl) scoutTitleEl.textContent = persona.name;
    if (scoutRungPillEl) {
      scoutRungPillEl.textContent = formatString(strings.battleLadderRungPill, {
        rung: ladderMeta?.rung ?? 1,
      });
    }
    if (scoutTierPillEl) {
      scoutTierPillEl.textContent =
        strings[guide.tierLabelKey] ?? (ladderMeta?.tier === 'stretch' ? 'Stretch' : 'Core');
    }
    if (scoutTellEl) scoutTellEl.textContent = persona.oneLineTell;
    if (scoutBullet1El) scoutBullet1El.textContent = strings[guide.tactic1Key] ?? '';
    if (scoutBullet2El) scoutBullet2El.textContent = strings[guide.tactic2Key] ?? '';
    if (scoutGuideBtnEl) {
      scoutGuideBtnEl.textContent = formatString(strings.battleScoutingGuideBtn, {
        name: persona.name,
      });
    }

    isScoutingOpen = true;
    if (scoutingOverlayEl) scoutingOverlayEl.hidden = false;
    syncOverlayInertState(wasEndOpen);
    scoutGuideBtnEl?.focus();
  }

  let currentOpeningId = STARTER_GROOVE_ORDER[0];
  let currentPersonaId = CPU_PERSONA_ORDER[0];
  let currentSpeedId = SPEED_ORDER[0];
  let currentRulesetId = DEFAULT_RULESET_ID;

  speedBtnEl?.addEventListener('click', () => {
    if (isSpeedOpen) closeSpeedPopover();
    else openSpeedPopover(currentSpeedId);
  });

  speedPopoverEl?.addEventListener('focusout', (e) => {
    if (!isSpeedOpen) return;
    const next = e.relatedTarget;
    if (next && (speedPopoverEl.contains(next) || speedBtnEl?.contains(next))) return;
    if (!next && speedPopoverEl.matches?.(':hover')) return;
    closeSpeedPopover();
  });

  speedPopoverEl?.addEventListener('keydown', (e) => {
    if (!isSpeedOpen || speedCardList.length === 0) return;
    const activeIndex = speedCardList.indexOf(document.activeElement);
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      const next = (activeIndex + 1) % speedCardList.length;
      speedCardList[next]?.focus();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = activeIndex <= 0 ? speedCardList.length - 1 : activeIndex - 1;
      speedCardList[prev]?.focus();
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (activeIndex >= 0) {
        e.preventDefault();
        const card = speedCardList[activeIndex];
        const id = card?.dataset?.speedId;
        if (id) callbacks.onSelectSpeed?.(id);
        closeSpeedPopover();
        setTimeout(() => speedBtnEl?.focus(), 0);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeSpeedPopover({ restoreFocus: true });
    }
  });

  modeBtnEl?.addEventListener('click', () => {
    if (isModeOpen) closeModePopover();
    else openModePopover(currentRulesetId);
  });

  modePopoverEl?.addEventListener('focusout', (e) => {
    if (!isModeOpen) return;
    const next = e.relatedTarget;
    if (next && (modePopoverEl.contains(next) || modeBtnEl?.contains(next))) return;
    if (!next && modePopoverEl.matches?.(':hover')) return;
    closeModePopover();
  });

  modePopoverEl?.addEventListener('keydown', (e) => {
    if (!isModeOpen) return;
    const focusables = tokensSwitchEl ? [...modeCardList, tokensSwitchEl] : modeCardList;
    if (focusables.length === 0) return;
    const activeIndex = focusables.indexOf(document.activeElement);
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      const next = (activeIndex + 1) % focusables.length;
      focusables[next]?.focus();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = activeIndex <= 0 ? focusables.length - 1 : activeIndex - 1;
      focusables[prev]?.focus();
    } else if ((e.key === 'Enter' || e.key === ' ') && document.activeElement !== tokensSwitchEl) {
      const cardIndex = modeCardList.indexOf(document.activeElement);
      if (cardIndex >= 0) {
        e.preventDefault();
        const card = modeCardList[cardIndex];
        const id = card?.dataset?.rulesetId;
        if (id && RULESET_ORDER.length > 1) callbacks.onSelectRuleset?.(id);
        closeModePopover();
        setTimeout(() => modeBtnEl?.focus(), 0);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeModePopover({ restoreFocus: true });
    }
  });

  opponentBtnEl?.addEventListener('click', () => {
    if (isOpponentOpen) closeOpponentPopover();
    else openOpponentPopover(currentPersonaId);
  });

  opponentPopoverEl?.addEventListener('focusout', (e) => {
    if (!isOpponentOpen) return;
    const next = e.relatedTarget;
    if (next && (opponentPopoverEl.contains(next) || opponentBtnEl?.contains(next))) return;
    if (!next && opponentPopoverEl.matches?.(':hover')) return;
    closeOpponentPopover();
  });

  opponentPopoverEl?.addEventListener('keydown', (e) => {
    if (!isOpponentOpen || opponentCardList.length === 0) return;
    const activeIndex = opponentCardList.indexOf(document.activeElement);
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      const next = (activeIndex + 1) % opponentCardList.length;
      opponentCardList[next]?.focus();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = activeIndex <= 0 ? opponentCardList.length - 1 : activeIndex - 1;
      opponentCardList[prev]?.focus();
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (activeIndex >= 0) {
        e.preventDefault();
        const card = opponentCardList[activeIndex];
        const id = card?.dataset?.personaId;
        closeOpponentPopover({ restoreFocus: false });
        if (id) callbacks.onSelectPersona?.(id);
        if (!isScoutingOpen && !isWelcomeOpen) {
          setTimeout(() => opponentBtnEl?.focus(), 0);
        }
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeOpponentPopover({ restoreFocus: true });
    }
  });

  openingBtnEl?.addEventListener('click', () => {
    if (isOpeningOpen) closeOpeningPopover();
    else openOpeningPopover(currentOpeningId);
  });

  openingPopoverEl?.addEventListener('mouseleave', () => {
    callbacks.onPreviewOpening?.(null);
  });

  openingPopoverEl?.addEventListener('focusout', (e) => {
    if (!isOpeningOpen) return;
    const next = e.relatedTarget;
    if (next && (openingPopoverEl.contains(next) || openingBtnEl?.contains(next))) return;
    if (!next && openingPopoverEl.matches?.(':hover')) return;
    closeOpeningPopover();
  });

  openingPopoverEl?.addEventListener('keydown', (e) => {
    if (!isOpeningOpen || openingCardList.length === 0) return;
    const activeIndex = openingCardList.indexOf(document.activeElement);
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      const next = (activeIndex + 1) % openingCardList.length;
      openingCardList[next]?.focus();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = activeIndex <= 0 ? openingCardList.length - 1 : activeIndex - 1;
      openingCardList[prev]?.focus();
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (activeIndex >= 0) {
        e.preventDefault();
        const card = openingCardList[activeIndex];
        const id = card?.dataset?.openingId;
        if (id) callbacks.onSelectOpening?.(id);
        closeOpeningPopover();
        setTimeout(() => openingBtnEl?.focus(), 0);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeOpeningPopover({ restoreFocus: true });
    }
  });

  oppInfoBtnEl?.addEventListener('click', () => {
    if (isOppInfoOpen) closeOppInfoPopover();
    else openOppInfoPopover();
  });

  setupBtnEl?.addEventListener('click', () => {
    if (latestPhase === 'idle') return;
    setupDrawerOpen = !setupDrawerOpen;
    if (!setupDrawerOpen) {
      closeOpponentPopover();
      closeOpeningPopover();
    }
    if (setupStripEl) setupStripEl.hidden = !setupDrawerOpen;
    setupBtnEl.setAttribute('aria-expanded', setupDrawerOpen ? 'true' : 'false');
    if (setupDrawerOpen) {
      setupStripEl?.querySelector('button:not(:disabled)')?.focus();
    }
  });

  settingsBtnEl?.addEventListener('click', () => {
    if (isSettingsOpen) closeSettingsModal({ restoreFocus: true });
    else openSettingsModal();
  });
  settingsCloseBtnEl?.addEventListener('click', () => closeSettingsModal({ restoreFocus: true }));
  settingsOverlayEl?.addEventListener('click', (e) => {
    if (e.target === settingsOverlayEl) {
      closeSettingsModal({ restoreFocus: true });
    }
  });

  helpCloseBtnEl?.addEventListener('click', () => closeHelpModal({ restoreFocus: true }));
  helpOverlayEl?.addEventListener('click', (e) => {
    if (e.target === helpOverlayEl) {
      closeHelpModal({ restoreFocus: true });
    }
  });

  welcomeStartBtnEl?.addEventListener('click', () => {
    closeWelcomeModal({ restoreFocus: false });
    callbacks.onWelcomeStart?.();
  });
  welcomeSkipBtnEl?.addEventListener('click', () => {
    closeWelcomeModal({ restoreFocus: false });
    callbacks.onWelcomeSkip?.();
  });
  welcomeOverlayEl?.addEventListener('click', (e) => {
    if (e.target === welcomeOverlayEl) {
      closeWelcomeModal({ restoreFocus: false });
      callbacks.onWelcomeSkip?.();
    }
  });

  scoutGuideBtnEl?.addEventListener('click', () => {
    const pid = activeScoutingPersonaId;
    closeScoutingModal({ restoreFocus: false });
    callbacks.onScoutingStartGuide?.(pid);
  });
  scoutFightBtnEl?.addEventListener('click', () =>
    closeScoutingModal({ restoreFocus: true, notifyClosed: true }),
  );
  scoutCloseBtnEl?.addEventListener('click', () =>
    closeScoutingModal({ restoreFocus: true, notifyClosed: true }),
  );
  scoutingOverlayEl?.addEventListener('click', (e) => {
    if (e.target === scoutingOverlayEl) {
      closeScoutingModal({ restoreFocus: true, notifyClosed: true });
    }
  });
  oppStrategyBtnEl?.addEventListener('click', () => {
    closeOppInfoPopover({ restoreFocus: false });
    callbacks.onOpenStrategyBriefing?.(currentPersonaId, { returnFocusEl: oppInfoBtnEl });
  });
  endStrategyBtnEl?.addEventListener('click', () => {
    callbacks.onOpenStrategyBriefing?.(displayPersonaIdGlobal || currentPersonaId, {
      returnFocusEl: showEndBtnEl,
    });
  });

  colorModeOwnerBtnEl?.addEventListener('click', () => callbacks.onSetColorMode?.('owner'));
  colorModeLaneBtnEl?.addEventListener('click', () => callbacks.onSetColorMode?.('lane'));

  accentBtnEl?.addEventListener('click', () => callbacks.onArmToken?.('accent'));
  shieldBtnEl?.addEventListener('click', () => callbacks.onArmToken?.('shield'));
  playWhenReadyBtnEl?.addEventListener('click', () => {
    callbacks.onTogglePlayWhenReady?.();
  });
  reducedMotionBtnEl?.addEventListener('click', () => {
    callbacks.onToggleReducedMotion?.();
  });
  exportUsageBtnEl?.addEventListener('click', () => {
    disarmClearUsageConfirm();
    const res = callbacks.onExportUsage?.();
    if (usageStatusEl) {
      usageStatusEl.textContent =
        res && res.ok === false ? strings.usageExportFailedNotice : strings.usageExportedNotice;
    }
  });
  clearUsageBtnEl?.addEventListener('blur', disarmClearUsageConfirm);
  clearUsageBtnEl?.addEventListener('click', () => {
    if (!clearUsageArmed) {
      clearUsageArmed = true;
      clearUsageBtnEl.textContent = strings.usageClearConfirmButton;
      clearUsageBtnEl.classList.add('is-confirming');
      clearUsageConfirmTimer = setTimeout(disarmClearUsageConfirm, 4000);
      return;
    }
    disarmClearUsageConfirm();
    const res = callbacks.onClearUsage?.();
    if (usageStatusEl) {
      usageStatusEl.textContent =
        res && res.persisted === false
          ? strings.usageClearedMemoryOnlyNotice
          : strings.usageClearedNotice;
    }
  });
  startBtnEl?.addEventListener('click', () => {
    closeOpponentPopover();
    closeSpeedPopover();
    closeOpeningPopover();
    closeModePopover();
    closeOppInfoPopover();
    closeSetupDrawer();
    callbacks.onStartMatch?.();
  });
  pauseBtnEl?.addEventListener('click', () => callbacks.onTogglePause?.());
  resumeBtnEl?.addEventListener('click', () => callbacks.onTogglePause?.());
  themeBtnEl?.addEventListener('click', () => callbacks.onToggleTheme?.());
  muteBtnEl?.addEventListener('click', () => callbacks.onToggleMute?.());
  monoBtnEl?.addEventListener('click', () => callbacks.onToggleMono?.());
  revertBtnEl?.addEventListener('click', () => callbacks.onRevert?.());
  lockInBtnEl?.addEventListener('click', () => callbacks.onLockIn?.());
  rematchBtnEl?.addEventListener('click', () => callbacks.onRematch?.());
  nextOpponentBtnEl?.addEventListener('click', () => callbacks.onNextOpponent?.());
  inspectGridBtnEl?.addEventListener('click', () => callbacks.onToggleInspectEnd?.(true));
  showEndBtnEl?.addEventListener('click', () => callbacks.onToggleInspectEnd?.(false));

  function handleDocPointerDown(e) {
    const target = e.target;
    if (
      isOpponentOpen &&
      !opponentPopoverEl?.contains(target) &&
      !opponentBtnEl?.contains(target)
    ) {
      closeOpponentPopover();
    }
    if (
      isSpeedOpen &&
      !speedPopoverEl?.contains(target) &&
      !speedBtnEl?.contains(target)
    ) {
      closeSpeedPopover();
    }
    if (
      isOpeningOpen &&
      !openingPopoverEl?.contains(target) &&
      !openingBtnEl?.contains(target)
    ) {
      closeOpeningPopover();
    }
    if (
      isModeOpen &&
      !modePopoverEl?.contains(target) &&
      !modeBtnEl?.contains(target)
    ) {
      closeModePopover();
    }
    if (
      isOppInfoOpen &&
      !oppInfoPopoverEl?.contains(target) &&
      !oppInfoBtnEl?.contains(target)
    ) {
      closeOppInfoPopover();
    }
    if (
      setupDrawerOpen &&
      latestPhase !== 'idle' &&
      !setupStripEl?.contains(target) &&
      !setupBtnEl?.contains(target) &&
      !isSettingsOpen &&
      !isHelpOpen
    ) {
      closeSetupDrawer();
    }
  }

  function handleDocKeyDown(e) {
    if (e.key !== 'Escape') return;
    if (isSettingsOpen) {
      e.preventDefault();
      closeSettingsModal({ restoreFocus: true });
      return;
    }
    if (isHelpOpen) {
      e.preventDefault();
      closeHelpModal({ restoreFocus: true });
      return;
    }
    if (isWelcomeOpen) {
      e.preventDefault();
      closeWelcomeModal({ restoreFocus: false });
      callbacks.onWelcomeSkip?.();
      return;
    }
    if (isScoutingOpen) {
      e.preventDefault();
      closeScoutingModal({ restoreFocus: true, notifyClosed: true });
      return;
    }
    if (isOpponentOpen) {
      e.preventDefault();
      closeOpponentPopover({ restoreFocus: true });
      return;
    }
    if (isSpeedOpen) {
      e.preventDefault();
      closeSpeedPopover({ restoreFocus: true });
      return;
    }
    if (isOpeningOpen) {
      e.preventDefault();
      closeOpeningPopover({ restoreFocus: true });
      return;
    }
    if (isModeOpen) {
      e.preventDefault();
      closeModePopover({ restoreFocus: true });
      return;
    }
    if (isOppInfoOpen) {
      e.preventDefault();
      closeOppInfoPopover({ restoreFocus: true });
      return;
    }
    if (setupDrawerOpen && latestPhase !== 'idle') {
      e.preventDefault();
      closeSetupDrawer({ restoreFocus: true });
      return;
    }
    if (callbacks.onEscapeCoachOrPrompt?.({
      restoreFocus:
        typeof document !== 'undefined' &&
        Boolean(tutorialOverlay.elements?.rootEl?.contains(document.activeElement)),
    })) {
      e.preventDefault();
    }
  }

  document.addEventListener('pointerdown', handleDocPointerDown);
  document.addEventListener('keydown', handleDocKeyDown);

  const countInDotEls = Array.from(countInDotsEl?.querySelectorAll('.bt-countin-dot') ?? []);
  const beatPulseDotEls = Array.from(beatPulseEl?.querySelectorAll('.bt-beat-dot') ?? []);
  let lastBeatPulseIndex = -1;
  let lastBeatPulseVisible = false;
  let lastCoachRenderKey = '';
  const roundSegEls = Array.from(roundSegmentsEl?.querySelectorAll('.bt-round-seg') ?? []);
  const meterASegs = Array.from(meterAEl?.querySelectorAll('.bt-meter-seg') ?? []);
  const meterBSegs = Array.from(meterBEl?.querySelectorAll('.bt-meter-seg') ?? []);
  let lastErrorRenderKey = '__init__';
  let lastEndRenderKey = '';
  let lastEmblemPersonaId = '';
  let lastThumbOpeningId = '';
  let lastMeterActive = false;
  let wasPauseOpen = false;
  let displayPersonaIdGlobal = CPU_PERSONA_ORDER[0];
  let energyFadeTimerId = null;
  let energyHideTimerId = null;

  function hideEnergyOverlay() {
    if (energyFadeTimerId !== null) {
      clearTimeout(energyFadeTimerId);
      energyFadeTimerId = null;
    }
    if (energyHideTimerId !== null) {
      clearTimeout(energyHideTimerId);
      energyHideTimerId = null;
    }
    if (energyOverlayEl) {
      energyOverlayEl.hidden = true;
      energyOverlayEl.classList.remove('is-fading');
    }
  }

  function showEnergyOverlay(overlayState) {
    if (!energyOverlayEl || !overlayState) return;
    if (energyFadeTimerId !== null) {
      clearTimeout(energyFadeTimerId);
      energyFadeTimerId = null;
    }
    if (energyHideTimerId !== null) {
      clearTimeout(energyHideTimerId);
      energyHideTimerId = null;
    }

    energyOverlayEl.dataset.tone = overlayState.tone ?? 'neutral';
    if (energyOverlayValEl) {
      energyOverlayValEl.textContent = overlayState.valueText ?? '';
    }
    if (energyOverlayDeltaEl) {
      if (overlayState.errorCode === 'over_budget') {
        energyOverlayDeltaEl.textContent = strings.battleEnergyOverlayOverBudget;
      } else if (overlayState.errorCode === 'density_cap_exceeded') {
        energyOverlayDeltaEl.textContent = strings.battleEnergyOverlayCap;
      } else {
        energyOverlayDeltaEl.textContent = overlayState.deltaText ?? '';
      }
    }
    if (energyOverlaySegsEl && Array.isArray(overlayState.segments)) {
      while (energyOverlaySegsEl.children.length < overlayState.segments.length) {
        const seg = document.createElement('span');
        seg.className = 'bt-energy-ov-seg';
        energyOverlaySegsEl.appendChild(seg);
      }
      for (let i = 0; i < energyOverlaySegsEl.children.length; i += 1) {
        const segEl = energyOverlaySegsEl.children[i];
        const segData = overlayState.segments[i];
        segEl.hidden = !segData || !segData.active;
        segEl.classList.toggle('is-filled', Boolean(segData?.filled));
        segEl.classList.toggle('is-spent', Boolean(segData?.spent));
      }
    }

    energyOverlayEl.classList.remove('is-fading');
    energyOverlayEl.hidden = false;
    void energyOverlayEl.offsetWidth;

    energyFadeTimerId = setTimeout(() => {
      energyFadeTimerId = null;
      energyOverlayEl.classList.add('is-fading');
      energyHideTimerId = setTimeout(() => {
        energyHideTimerId = null;
        energyOverlayEl.hidden = true;
        energyOverlayEl.classList.remove('is-fading');
      }, 220);
    }, 900);
  }

  function renderPips(container, total, remaining, kind, maxCap = ENERGY_SCHEDULE.capEarly) {
    if (!container) return;
    const cap = Math.max(total, maxCap);
    while (container.children.length < cap) {
      const pip = document.createElement('span');
      pip.className = 'bt-pip';
      container.appendChild(pip);
    }
    for (let i = 0; i < container.children.length; i += 1) {
      const pip = container.children[i];
      pip.hidden = i >= cap;
      pip.classList.remove('is-filled-a', 'is-draft-a', 'is-filled-b');
      if (i < remaining) {
        pip.classList.add(kind === 'A' ? 'is-filled-a' : 'is-filled-b');
      } else if (kind === 'A' && i < total) {
        pip.classList.add('is-draft-a');
      }
    }
  }

  function formatDecisiveCallout(endSummary) {
    const dc = endSummary?.decisiveColumn;
    if (!dc) return strings.battleEndDecisiveEven;
    const uiStep = dc.step + 1;
    if (dc.winner === 'A') {
      return formatString(strings.battleEndDecisiveColumn, {
        step: uiStep,
        round: dc.turn,
        detail: dc.detail,
      });
    }
    return formatString(strings.battleEndDecisiveCpu, {
      step: uiStep,
      round: dc.turn,
      margin: dc.margin,
    });
  }

  function setAudioLevels(levels, { muted = false, phase = latestPhase } = {}) {
    if (muted || phase === 'idle' || !levels) {
      if (lastMeterActive) {
        for (const seg of meterASegs) seg.classList.remove('is-lit');
        for (const seg of meterBSegs) seg.classList.remove('is-lit');
        lastMeterActive = false;
      }
      return;
    }
    const lvlA = Number.isFinite(levels.A) ? levels.A : 0;
    const lvlB = Number.isFinite(levels.B) ? levels.B : 0;
    let anyLit = false;
    for (let i = 0; i < meterASegs.length; i += 1) {
      const lit = lvlA > METER_THRESHOLDS[i];
      if (lit) anyLit = true;
      meterASegs[i].classList.toggle('is-lit', lit);
    }
    for (let i = 0; i < meterBSegs.length; i += 1) {
      const lit = lvlB > METER_THRESHOLDS[i];
      if (lit) anyLit = true;
      meterBSegs[i].classList.toggle('is-lit', lit);
    }
    lastMeterActive = anyLit;
  }

  function setBeatPulse(stepFloat, phase = latestPhase) {
    if (!beatPulseEl) return;
    const showPulse = phase === 'opening' || phase === 'planning' || phase === 'reveal';
    if (showPulse !== lastBeatPulseVisible) {
      lastBeatPulseVisible = showPulse;
      beatPulseEl.hidden = !showPulse;
    }
    if (!showPulse) {
      if (lastBeatPulseIndex !== -1) {
        lastBeatPulseIndex = -1;
        for (const dot of beatPulseDotEls) dot.classList.remove('is-active');
      }
      return;
    }
    const activeBeat =
      Number.isFinite(stepFloat) && stepFloat >= 0
        ? Math.floor(stepFloat / STEPS_PER_BEAT) % 4
        : -1;
    if (activeBeat !== lastBeatPulseIndex) {
      lastBeatPulseIndex = activeBeat;
      for (let i = 0; i < beatPulseDotEls.length; i += 1) {
        beatPulseDotEls[i].classList.toggle('is-active', i === activeBeat);
      }
    }
  }

  function update({
    matchToken = 0,
    snapshot,
    model,
    cursor,
    selectedPersonaId,
    displayPersonaId,
    selectedSpeedId,
    selectedOpeningId,
    selectedRulesetId = DEFAULT_RULESET_ID,
    selectedTokensEnabled = false,
    armedTokenType = null,
    customOpenings = [],
    colorMode = 'owner',
    theme = 'dark',
    playWhenReady,
    reducedMotion = false,
    userReducedMotion = reducedMotion,
    osReducedMotion = false,
    onboardingState = null,
    audioPrefs,
    progress,
    noticeText,
    endSummary,
    endDismissed,
    highlightedCardId = null,
    showAnswerDots = true,
  }) {
    const phase = snapshot?.phase ?? 'idle';
    const isPaused = Boolean(snapshot?.paused);
    latestPhase = phase;
    currentOpeningId = selectedOpeningId;
    currentPersonaId = selectedPersonaId;
    currentSpeedId = selectedSpeedId;
    currentRulesetId = selectedRulesetId;

    if (phase !== 'planning') {
      hideEnergyOverlay();
    }

    if (appEl) {
      appEl.dataset.paused = isPaused ? 'true' : 'false';
    }

    if (themeBtnEl) {
      themeBtnEl.textContent = theme === 'light' ? strings.pgThemeToDark : strings.pgThemeToLight;
      themeBtnEl.setAttribute('aria-pressed', theme === 'light' ? 'true' : 'false');
    }

    const canPauseMatch =
      Boolean(snapshot?.active) &&
      (phase === 'opening' || phase === 'planning' || phase === 'reveal');
    if (pauseBtnEl) {
      pauseBtnEl.hidden = !canPauseMatch;
      pauseBtnEl.disabled = !canPauseMatch;
      pauseBtnEl.setAttribute('aria-pressed', isPaused ? 'true' : 'false');
      pauseBtnEl.textContent = isPaused ? `▶ ${strings.battleResumeBtn}` : `⏸ ${strings.battlePauseBtn}`;
      pauseBtnEl.title = isPaused ? strings.battleResumeTitle : strings.battlePauseTitle;
    }
    const showPause = Boolean(canPauseMatch && isPaused);
    if (pauseOverlayEl) {
      pauseOverlayEl.hidden = !showPause;
    }
    if (gridRowsEl) gridRowsEl.inert = showPause;
    if (verdictStripEl) verdictStripEl.inert = showPause;
    if (showPause && !wasPauseOpen && !isSettingsOpen && !isHelpOpen && !wasEndOpen) {
      resumeBtnEl?.focus();
    } else if (!showPause && wasPauseOpen && document.activeElement === resumeBtnEl) {
      pauseBtnEl?.focus();
    }
    wasPauseOpen = showPause;

    const customKey = Array.isArray(customOpenings)
      ? customOpenings
          .map((o) => `${o?.id ?? ''}:${o?.label ?? ''}:${JSON.stringify(o?.pattern ?? null)}`)
          .join('|')
      : '';
    if (customKey !== lastCustomOpeningsKey) {
      lastCustomOpeningsKey = customKey;
      lastThumbOpeningId = '';
      renderOpeningCards(customOpenings);
    }
    if (openingHintEl) {
      openingHintEl.textContent =
        phase === 'idle' ? strings.battleOpeningPreviewHint : strings.battleOpeningNextMatchHint;
    }

    const defeatedSet = new Set(progress?.defeatedPersonas ?? []);
    const ladderSummary = getLadderSummary(defeatedSet);
    const cardPersonaId = displayPersonaId || selectedPersonaId;
    displayPersonaIdGlobal = cardPersonaId;
    const setupPersona = CPU_PERSONAS[selectedPersonaId] ?? CPU_PERSONAS.metronome;
    const setupBest = progress?.bestScoreByPersona?.[setupPersona.id];

    // Setup collapse (#1): lobby visible when idle, collapsed into drawer toggle during match
    if (phase === 'idle') {
      setupDrawerOpen = false;
      if (setupStripEl) {
        setupStripEl.hidden = false;
        setupStripEl.classList.remove('is-drawer');
      }
      if (setupBtnEl) {
        setupBtnEl.hidden = true;
        setupBtnEl.setAttribute('aria-expanded', 'false');
      }
    } else {
      if (setupBtnEl) {
        setupBtnEl.hidden = false;
        setupBtnEl.setAttribute('aria-expanded', setupDrawerOpen ? 'true' : 'false');
      }
      if (setupStripEl) {
        setupStripEl.classList.add('is-drawer');
        setupStripEl.hidden = !setupDrawerOpen;
      }
    }

    // Setup controls (Dropdown Pickers: Opponent, Speed, Opening, Mode + Tokens)
    if (lastOpponentBtnPersonaId !== setupPersona.id) {
      lastOpponentBtnPersonaId = setupPersona.id;
      if (opponentBtnEmblemEl) {
        opponentBtnEmblemEl.innerHTML = '';
        opponentBtnEmblemEl.appendChild(createPersonaEmblemSvg(setupPersona.id));
      }
    }
    if (opponentBtnNameEl) opponentBtnNameEl.textContent = setupPersona.name;

    if (ladderGoalTextEl) {
      ladderGoalTextEl.textContent = formatString(strings.battleLadderCoreGoal, {
        done: ladderSummary.coreDefeated,
        total: ladderSummary.coreTotal,
      });
    }
    for (let i = 0; i < ladderPipEls.length; i += 1) {
      ladderPipEls[i].classList.toggle('is-done', i < ladderSummary.coreDefeated);
    }
    if (ladderStretchTextEl) {
      ladderStretchTextEl.textContent = formatString(strings.battleLadderStretchCount, {
        done: ladderSummary.stretchDefeated,
        total: ladderSummary.stretchTotal,
      });
    }

    for (const [id, refs] of opponentCards.entries()) {
      const isSel = id === selectedPersonaId;
      const isCardDefeated = defeatedSet.has(id);
      const isNextUp = ladderSummary.nextRecommendedId === id;
      const cardBest = progress?.bestScoreByPersona?.[id];
      refs.card.setAttribute('aria-selected', isSel ? 'true' : 'false');
      refs.card.classList.toggle('is-next-up', isNextUp);
      if (refs.nextUpEl) refs.nextUpEl.hidden = !isNextUp;
      refs.defeatedEl.hidden = !isCardDefeated;
      refs.bestEl.textContent = `${strings.battlePersonalBestLabel}: ${
        Number.isFinite(cardBest) ? cardBest : strings.battleNoBestYet
      }`;
    }

    const activePreset = SPEED_PRESETS[selectedSpeedId] ?? SPEED_PRESETS[SPEED_ORDER[0]];
    if (speedBtnNameEl) speedBtnNameEl.textContent = getSpeedLabel(selectedSpeedId, strings);
    if (speedBtnBpmEl && activePreset) {
      speedBtnBpmEl.textContent = formatString(strings.speedBpmSecondary, { bpm: activePreset.bpm });
    }
    if (speedBtnPulseEl && activePreset?.bpm) {
      speedBtnPulseEl.style.setProperty('--bt-beat-dur', `${(60 / activePreset.bpm).toFixed(4)}s`);
    }
    for (const [id, card] of speedCards.entries()) {
      card.setAttribute('aria-selected', id === selectedSpeedId ? 'true' : 'false');
    }

    const activeRuleset = RULESETS[selectedRulesetId] ?? RULESETS[DEFAULT_RULESET_ID];
    if (lastModeBtnIconId !== selectedRulesetId) {
      lastModeBtnIconId = selectedRulesetId;
      if (modeBtnIconEl) {
        modeBtnIconEl.innerHTML = '';
        modeBtnIconEl.appendChild(createModeIconSvg(selectedRulesetId));
      }
    }
    if (modeBtnNameEl && activeRuleset) {
      modeBtnNameEl.textContent = activeRuleset.shortLabel ?? activeRuleset.label;
    }
    if (modeBtnTokensEl) {
      modeBtnTokensEl.hidden = !selectedTokensEnabled;
      modeBtnTokensEl.textContent = strings.battleModeTokensBadge;
    }
    if (modeBtnEl && activeRuleset) {
      modeBtnEl.title = formatString(strings.battleModeSummaryTitle, {
        mode: activeRuleset.label,
        tokens: selectedTokensEnabled ? strings.battleTokensOn : strings.battleTokensOff,
      });
    }
    for (const [id, card] of modeCards.entries()) {
      card.setAttribute('aria-selected', id === selectedRulesetId ? 'true' : 'false');
    }
    if (tokensSwitchEl) {
      tokensSwitchEl.setAttribute('aria-checked', selectedTokensEnabled ? 'true' : 'false');
      tokensSwitchEl.setAttribute('aria-pressed', selectedTokensEnabled ? 'true' : 'false');
    }
    if (tokensSwitchStateEl) {
      tokensSwitchStateEl.textContent = selectedTokensEnabled
        ? strings.battleTokensOn
        : strings.battleTokensOff;
    }

    const activeOpening = openingOptionById.get(selectedOpeningId) ?? openingOptions[0];
    if (openingBtnNameEl && activeOpening) {
      openingBtnNameEl.textContent = activeOpening.label;
    }
    const thumbKey = activeOpening ? `${activeOpening.id}:${customKey}` : '';
    if (openingBtnMiniEl && activeOpening && lastThumbOpeningId !== thumbKey) {
      lastThumbOpeningId = thumbKey;
      openingBtnMiniEl.innerHTML = '';
      openingBtnMiniEl.appendChild(buildMiniGridElement(activeOpening.pattern, { isThumb: true }));
    }
    for (const [id, card] of openingCards.entries()) {
      card.setAttribute('aria-selected', id === selectedOpeningId ? 'true' : 'false');
    }

    if (pwrBadgeEl) {
      pwrBadgeEl.hidden = !playWhenReady;
    }

    if (playWhenReadyBtnEl) {
      playWhenReadyBtnEl.setAttribute('aria-pressed', playWhenReady ? 'true' : 'false');
      playWhenReadyBtnEl.disabled = phase !== 'idle';
    }
    if (reducedMotionBtnEl) {
      reducedMotionBtnEl.setAttribute('aria-pressed', userReducedMotion ? 'true' : 'false');
    }
    if (reducedMotionDescEl) {
      reducedMotionDescEl.textContent = osReducedMotion
        ? strings.battleReducedMotionOsDesc
        : strings.battleReducedMotionDesc;
    }
    if (startBtnEl) {
      startBtnEl.textContent =
        phase === 'idle' ? strings.battleStartMatch : strings.battleRestartMatch;
    }

    // Settings color mode
    colorModeOwnerBtnEl?.setAttribute('aria-pressed', colorMode === 'owner' ? 'true' : 'false');
    colorModeLaneBtnEl?.setAttribute('aria-pressed', colorMode === 'lane' ? 'true' : 'false');

    // Audio controls
    if (muteBtnEl) {
      muteBtnEl.setAttribute('aria-pressed', audioPrefs.muted ? 'true' : 'false');
      muteBtnEl.textContent = audioPrefs.muted ? '🔇' : '🔊';
      const muteLabel = audioPrefs.muted ? strings.battleMuted : strings.battleMute;
      muteBtnEl.setAttribute('aria-label', muteLabel);
      muteBtnEl.title = muteLabel;
    }
    if (monoBtnEl) {
      monoBtnEl.setAttribute('aria-pressed', audioPrefs.isMono ? 'true' : 'false');
      monoBtnEl.textContent = audioPrefs.isMono ? strings.battleMono : strings.battleStereo;
    }

    if (noticeBannerEl) {
      if (noticeText) {
        noticeBannerEl.hidden = false;
        noticeBannerEl.textContent = noticeText;
        noticeBannerEl.title = noticeText;
      } else {
        noticeBannerEl.hidden = true;
        noticeBannerEl.textContent = '';
        noticeBannerEl.title = '';
      }
    }

    // Opponent Badge + Info Popover
    const persona = CPU_PERSONAS[cardPersonaId] ?? CPU_PERSONAS.metronome;
    const isDefeated = defeatedSet.has(persona.id);
    const bestScore = progress?.bestScoreByPersona?.[persona.id];
    if (lastEmblemPersonaId !== persona.id) {
      lastEmblemPersonaId = persona.id;
      if (oppEmblemEl) {
        oppEmblemEl.innerHTML = '';
        oppEmblemEl.appendChild(createPersonaEmblemSvg(persona.id));
      }
      if (oppPopoverEmblemEl) {
        oppPopoverEmblemEl.innerHTML = '';
        oppPopoverEmblemEl.appendChild(createPersonaEmblemSvg(persona.id));
      }
    }
    if (oppNameEl) oppNameEl.textContent = persona.name;
    helpMenu.setStrategyLabel(formatString(strings.battleHelpMenuStrategy, { name: setupPersona.name }));
    if (oppInfoTitleEl) oppInfoTitleEl.textContent = persona.name;
    if (oppStyleEl) oppStyleEl.textContent = persona.styleLabel;
    if (oppTellEl) oppTellEl.textContent = persona.oneLineTell;
    if (oppDefeatedBadgeEl) {
      oppDefeatedBadgeEl.hidden = !isDefeated;
      oppDefeatedBadgeEl.textContent = `✓ ${strings.battleDefeatedBadge}`;
    }
    if (oppBestEl) {
      oppBestEl.textContent = `${strings.battlePersonalBestLabel}: ${
        Number.isFinite(bestScore) ? bestScore : strings.battleNoBestYet
      }`;
    }

    // Round counter + Phase + 4-dot Count-In (quiet/hidden until countIn runs)
    if (roundTextEl) {
      if (phase === 'idle') {
        roundTextEl.textContent = strings.battleRoundReady;
      } else if (phase === 'opening') {
        roundTextEl.textContent = strings.battlePhaseOpening;
      } else if (snapshot.isSuddenDeath) {
        roundTextEl.textContent = strings.battleRoundSuddenDeath;
      } else {
        roundTextEl.textContent = formatString(strings.battleRoundShort, {
          turn: Math.max(1, snapshot.turn || 1),
          total: DEFAULT_TURNS_TOTAL,
        });
      }
    }
    if (songFormBadgeEl) {
      const activeRuleset =
        phase === 'idle' ? selectedRulesetId : (snapshot?.ruleView?.id ?? snapshot?.ruleset ?? selectedRulesetId);
      const isShowtime = activeRuleset === 'showtime';
      const isShowcase = activeRuleset === 'showcase';
      const isCallResponse = activeRuleset === 'call_response';
      songFormBadgeEl.hidden = !isShowtime && !isShowcase && !isCallResponse;
      songFormBadgeEl.classList.remove(
        'is-fill-phase',
        'is-break-phase',
        'is-drop-phase',
        'is-showcase-phase',
        'is-call-phase',
        'is-answer-phase',
      );
      if (isShowtime) {
        const showtimePhase = snapshot?.ruleView?.phase;
        const phaseLabelMap = {
          intro: strings.battleShowtimePhaseIntro,
          verse: strings.battleShowtimePhaseVerse,
          mid_fill: strings.battleShowtimePhaseMidFill,
          break: strings.battleShowtimePhaseBreak,
          build: strings.battleShowtimePhaseBuild,
          drop: strings.battleShowtimePhaseDrop,
          finale_fill: strings.battleShowtimePhaseFinaleFill,
          sudden_death: strings.battleShowtimePhaseSuddenDeath,
        };
        const badgeText =
          phase === 'idle' || phase === 'opening'
            ? (RULESETS.showtime?.shortLabel ?? RULESETS.showtime?.label ?? 'Showtime')
            : (phaseLabelMap[showtimePhase] ?? snapshot?.ruleView?.phaseLabel ?? 'Showtime');
        songFormBadgeEl.textContent = badgeText;
        songFormBadgeEl.classList.toggle(
          'is-fill-phase',
          showtimePhase === 'mid_fill' || showtimePhase === 'finale_fill',
        );
        songFormBadgeEl.classList.toggle('is-break-phase', showtimePhase === 'break');
        songFormBadgeEl.classList.toggle(
          'is-drop-phase',
          showtimePhase === 'build' || showtimePhase === 'drop',
        );
      } else if (isShowcase) {
        const hotBeat = snapshot?.ruleView?.hotBeat;
        const badgeText =
          phase === 'idle' || phase === 'opening'
            ? (RULESETS.showcase?.shortLabel ?? strings.battleShowcaseBadge)
            : snapshot?.isSuddenDeath
              ? strings.battleShowtimePhaseSuddenDeath
              : Number.isInteger(hotBeat)
                ? formatString(strings.battleShowcaseHotBeatBadge, { n: hotBeat + 1 })
                : strings.battleShowcaseBadge;
        songFormBadgeEl.textContent = badgeText;
        songFormBadgeEl.classList.add('is-showcase-phase');
      } else if (isCallResponse) {
        const isAnswer = Boolean(snapshot?.ruleView?.isAnswerRound);
        const badgeText =
          phase === 'idle' || phase === 'opening'
            ? (RULESETS.call_response?.shortLabel ?? strings.battleCallResponseBadge)
            : snapshot?.isSuddenDeath
              ? strings.battleShowtimePhaseSuddenDeath
              : isAnswer
                ? strings.battleCallResponseAnswerPhase
                : strings.battleCallResponseCallPhase;
        songFormBadgeEl.textContent = badgeText;
        songFormBadgeEl.classList.add(isAnswer ? 'is-answer-phase' : 'is-call-phase');
      }
    }
    if (phaseBadgeEl) {
      phaseBadgeEl.textContent = getPhaseLabel(phase, strings);
      phaseBadgeEl.classList.toggle('is-planning', phase === 'planning');
      phaseBadgeEl.classList.toggle('is-reveal', phase === 'reveal');
      phaseBadgeEl.classList.toggle('is-sudden-death', Boolean(snapshot?.isSuddenDeath));
    }

    const totalTurnsForMatch = snapshot?.turnsTotal ?? DEFAULT_TURNS_TOTAL;
    const lateStartTurn = totalTurnsForMatch - ENERGY_SCHEDULE.lateTurnsCount + 1;
    const isFinalRounds =
      (phase === 'planning' || phase === 'reveal') &&
      !snapshot?.isSuddenDeath &&
      (snapshot?.turn ?? 0) >= lateStartTurn;
    if (finalRoundsBannerEl) {
      finalRoundsBannerEl.hidden = !isFinalRounds;
      if (isFinalRounds) {
        if (finalRoundsTitleEl) {
          finalRoundsTitleEl.textContent = strings.battleFinalRoundsBanner;
        }
        if (finalRoundsEnergyEl) {
          const roundEnergy = Number.isFinite(snapshot?.ownEnergy)
            ? snapshot.ownEnergy
            : ENERGY_SCHEDULE.baseLate;
          finalRoundsEnergyEl.textContent = formatString(strings.battleFinalRoundsEnergy, {
            energy: roundEnergy,
            base: ENERGY_SCHEDULE.baseLate,
            cap: ENERGY_SCHEDULE.capLate,
          });
        }
      }
    }

    let nextCoachKey = 'hidden';
    const guidePersonaId = onboardingState?.activeGuidePersonaId || 'metronome';
    const isBasicsGuide = onboardingState?.isBasicsGuide !== false;
    if (onboardingState?.coachActive && onboardingState.currentStepMeta) {
      nextCoachKey = `coach:${guidePersonaId}:${onboardingState.coachStep}:${phase}:${playWhenReady ? 'pwr' : 'timed'}`;
    } else if (onboardingState?.activePrompt) {
      nextCoachKey = `prompt:${onboardingState.activePrompt.id}`;
    }

    if (nextCoachKey !== lastCoachRenderKey) {
      lastCoachRenderKey = nextCoachKey;
      if (onboardingState?.coachActive && onboardingState.currentStepMeta) {
        const meta = onboardingState.currentStepMeta;
        const stepNum = onboardingState.coachStep;
        const totalSteps = onboardingState.totalSteps;
        const bodyKey =
          isBasicsGuide && phase === 'idle' && meta.idleHintKey
            ? playWhenReady
              ? meta.idleHintKey
              : 'battleCoachStep1IdleTimedHint'
            : meta.bodyKey;

        let targetSelector = meta.targetSelector || '#btGridRows';
        let interactive = meta.interactive !== false;
        if (isBasicsGuide) {
          if (stepNum === 1) {
            targetSelector = phase === 'idle' ? '#btStartBtn' : '#btGridRows';
          } else if (stepNum === 2) {
            targetSelector = '#btGridRows';
          } else if (stepNum === 3) {
            if (phase === 'reveal') {
              targetSelector = '#btVerdictRow';
              interactive = false;
            } else {
              targetSelector = '#btLockInBtn';
              interactive = true;
            }
          } else if (stepNum === 4) {
            targetSelector = '#btGridRows';
          }
        }

        const chips =
          isBasicsGuide && stepNum === 2
            ? [strings.battleHelpRpsChip3, strings.battleHelpRpsChip2, strings.battleHelpRpsChip1]
            : [];

        const badgePattern = isBasicsGuide
          ? strings.battleCoachStepBadge
          : strings.battleStrategyStepBadge;

        tutorialOverlay.renderExternalStep({
          id: meta.id,
          stepNumber: stepNum,
          totalSteps,
          badge: formatString(badgePattern, {
            step: stepNum,
            total: totalSteps,
          }),
          title: strings[meta.titleKey] ?? '',
          body: strings[bodyKey] ?? '',
          targetSelector,
          interactive,
          chips,
          canBack: stepNum > 1,
          isLastStep: stepNum >= totalSteps,
        });
      } else if (onboardingState?.activePrompt) {
        const prompt = onboardingState.activePrompt;
        const tipTargetSelector =
          prompt.id === 'carryover' ? '#btPipsA' : '#btGridRows';
        tutorialOverlay.renderExternalTip({
          id: prompt.id,
          badge: strings[prompt.badgeKey] ?? '',
          title: strings[prompt.titleKey] ?? '',
          body: strings[prompt.bodyKey] ?? '',
          targetSelector: tipTargetSelector,
          interactive: true,
          dismissLabel: strings.battleDismissTip,
        });
      } else {
        tutorialOverlay.hide();
      }
    } else if (nextCoachKey !== 'hidden') {
      tutorialOverlay.scheduleSpotlightRefresh?.();
    }

    setBeatPulse(snapshot?.step ?? -1, phase);

    const showCountIn = phase === 'planning' && Boolean(snapshot?.countIn);
    if (countInGroupEl) {
      countInGroupEl.hidden = !showCountIn;
    }
    const activeBeatDot =
      showCountIn && snapshot.step >= 0
        ? Math.floor(snapshot.step / STEPS_PER_BEAT)
        : -1;
    countInDotEls.forEach((dot, idx) => {
      dot.classList.toggle('is-lit', activeBeatDot >= 0 && idx <= activeBeatDot);
    });

    // Totals (used by clock strip in match_over and Scores & Tug-of-War Lead Meter)
    const totalA = snapshot?.lastResolution?.totalScore?.A ?? 0;
    const totalB = snapshot?.lastResolution?.totalScore?.B ?? 0;

    // Constant-height phase & countdown strip across all phases (never hidden)
    if (clockStripEl) {
      clockStripEl.hidden = false;
      let clockText = '';
      let urgency = 'idle';

      if (phase === 'planning') {
        const lockedA = Boolean(snapshot?.locked?.A);
        const lockedB = Boolean(snapshot?.locked?.B);
        const isUntimed = Boolean(snapshot?.playWhenReady);
        const measuresTotal = Math.max(0, snapshot?.measuresPerTurn ?? 0);
        const remMeasures = Math.max(0, snapshot?.measuresRemaining ?? 0);

        if (lockedA && lockedB) {
          clockText = strings.battleNextBeatOne;
          urgency = 'critical';
        } else if (lockedA) {
          clockText = strings.battleLockedWaitingCpu;
          urgency = 'locked';
        } else if (isUntimed) {
          clockText = strings.battlePlayWhenReady;
          urgency = 'untimed';
        } else {
          clockText =
            remMeasures === 1
              ? strings.battleMeasureLeftSingular
              : formatString(strings.battleMeasuresLeftPlural, { n: remMeasures });
          urgency =
            remMeasures <= 1 || snapshot?.countIn
              ? 'critical'
              : remMeasures <= 2
                ? 'warn'
                : 'normal';
        }

        if (measureMeterEl) {
          const hideSegs = isUntimed || measuresTotal <= 0;
          measureMeterEl.hidden = hideSegs;
          if (!hideSegs) {
            while (measureMeterEl.children.length < measuresTotal) {
              const seg = document.createElement('span');
              seg.className = 'bt-measure-seg';
              measureMeterEl.appendChild(seg);
            }
            const activeLit = lockedA ? 0 : Math.min(measuresTotal, remMeasures);
            for (let i = 0; i < measureMeterEl.children.length; i += 1) {
              const seg = measureMeterEl.children[i];
              seg.hidden = i >= measuresTotal;
              seg.classList.toggle('is-filled', i < activeLit);
              seg.classList.toggle('is-current', activeLit > 0 && i === activeLit - 1);
            }
          }
        }
      } else if (phase === 'reveal' || phase === 'opening') {
        if (phase === 'reveal') {
          urgency = 'reveal';
          const roundTurnScore = snapshot?.lastResolution?.turnScore;
          if (
            roundTurnScore &&
            Number.isFinite(roundTurnScore.A) &&
            Number.isFinite(roundTurnScore.B)
          ) {
            clockText = formatString(strings.battleClockRevealScore, {
              a: roundTurnScore.A,
              b: roundTurnScore.B,
            });
          } else {
            clockText = strings.battleClockRevealListening;
          }
        } else {
          urgency = 'opening';
          clockText = strings.battleClockOpening;
        }

        if (measureMeterEl) {
          const segCount = 4;
          measureMeterEl.hidden = false;
          while (measureMeterEl.children.length < segCount) {
            const seg = document.createElement('span');
            seg.className = 'bt-measure-seg';
            measureMeterEl.appendChild(seg);
          }
          const activeBeat =
            typeof snapshot?.step === 'number' && snapshot.step >= 0
              ? Math.min(3, Math.floor(snapshot.step / STEPS_PER_BEAT))
              : -1;
          for (let i = 0; i < measureMeterEl.children.length; i += 1) {
            const seg = measureMeterEl.children[i];
            seg.hidden = i >= segCount;
            seg.classList.toggle('is-filled', activeBeat >= 0 && i <= activeBeat);
            seg.classList.toggle('is-current', activeBeat >= 0 && i === activeBeat);
          }
        }
      } else if (phase === 'idle') {
        urgency = 'idle';
        clockText = strings.battleClockIdle;
        if (measureMeterEl) measureMeterEl.hidden = true;
      } else {
        urgency = 'match_over';
        clockText = formatString(strings.battleClockMatchOver, {
          a: totalA,
          b: totalB,
        });
        if (measureMeterEl) measureMeterEl.hidden = true;
      }

      clockStripEl.dataset.urgency = urgency;
      if (clockTextEl) clockTextEl.textContent = clockText;
    }

    // Scores & Tug-of-War Lead Meter
    if (scoreAEl) scoreAEl.textContent = `${strings.battleYouLabel} ${totalA}`;
    if (scoreBEl) scoreBEl.textContent = `${strings.battleCpuLabel} ${totalB}`;
    if (leadFillEl) {
      const diff = totalA - totalB;
      const clampedRatio = Math.max(-1, Math.min(1, diff / 30));
      const pct = Math.abs(clampedRatio) * 50;
      leadFillEl.classList.toggle('is-behind', diff < 0);
      if (diff >= 0) {
        leadFillEl.style.left = '50%';
        leadFillEl.style.width = `${pct.toFixed(1)}%`;
      } else {
        leadFillEl.style.left = `${(50 - pct).toFixed(1)}%`;
        leadFillEl.style.width = `${pct.toFixed(1)}%`;
      }
    }

    // 3-State Energy Pips, Carryover & Lock indicators
    const ownEnergy = snapshot?.ownEnergy ?? 0;
    const remainingEnergy = model?.remainingEnergy ?? ownEnergy;
    const oppEnergy = snapshot?.oppEnergy ?? 0;
    const energyCap =
      isFinalRounds || Boolean(snapshot?.isSuddenDeath)
        ? ENERGY_SCHEDULE.capLate
        : ENERGY_SCHEDULE.capEarly;
    renderPips(pipsAEl, ownEnergy, remainingEnergy, 'A', energyCap);
    renderPips(pipsBEl, oppEnergy, oppEnergy, 'B', energyCap);
    if (energyTextAEl) {
      energyTextAEl.textContent = `${formatString(strings.battleEnergyValue, {
        remaining: remainingEnergy,
        total: ownEnergy,
      })}⚡`;
    }
    if (energyCarryAEl) {
      const hasNextRound =
        Boolean(snapshot?.isSuddenDeath) || (snapshot?.turn ?? 1) < DEFAULT_TURNS_TOTAL;
      const carry =
        phase === 'planning' && hasNextRound && remainingEnergy > 0
          ? Math.min(remainingEnergy, ENERGY_SCHEDULE.maxCarryover)
          : 0;
      energyCarryAEl.hidden = carry <= 0;
      if (carry > 0) {
        energyCarryAEl.textContent = formatString(strings.battleCarryoverHint, { carry });
      }
    }
    if (energyTextBEl) energyTextBEl.textContent = `${oppEnergy}⚡`;
    const showtimeBreakPrimed =
      (phase === 'planning' || phase === 'reveal') && snapshot?.ruleView?.id === 'showtime'
        ? snapshot.ruleView.breakPrimed
        : null;
    if (breakArmedAEl) {
      breakArmedAEl.hidden = !showtimeBreakPrimed?.A;
      breakArmedAEl.textContent = strings.battleShowtimeBreakArmed;
    }
    if (breakArmedBEl) {
      breakArmedBEl.hidden = !showtimeBreakPrimed?.B;
      breakArmedBEl.textContent = strings.battleShowtimeBreakArmed;
    }

    const activeRuleView = (phase !== 'idle' ? snapshot?.ruleView : null) ?? null;
    const isActiveShowcase = activeRuleView?.id === 'showcase';
    const isActiveCallResponse = activeRuleView?.id === 'call_response';
    if (showcaseCardsEl) {
      const cardsA = isActiveShowcase ? (activeRuleView.selfCards ?? activeRuleView.cards?.A ?? []) : [];
      const doneA = isActiveShowcase
        ? (activeRuleView.selfCompletedCards ?? activeRuleView.completedCards?.A ?? [])
        : [];
      const showA = isActiveShowcase && cardsA.length > 0;
      showcaseCardsEl.hidden = !showA;
      if (showA) {
        const keyA = `${cardsA.join(',')}|${doneA.join(',')}`;
        if (keyA !== lastShowcaseCardsKeyA) {
          lastShowcaseCardsKeyA = keyA;
          renderShowcaseCardChips(showcaseCardsEl, cardsA, doneA, { interactive: true });
        }
        for (const chip of showcaseCardsEl.children) {
          chip.classList.toggle('is-active', chip.dataset?.cardId === highlightedCardId);
          chip.setAttribute('aria-pressed', chip.dataset?.cardId === highlightedCardId ? 'true' : 'false');
        }
      } else if (lastShowcaseCardsKeyA !== '') {
        lastShowcaseCardsKeyA = '';
        showcaseCardsEl.innerHTML = '';
      }
    }
    if (showcaseOppCardsEl) {
      const cardsB = isActiveShowcase ? (activeRuleView.oppCards ?? activeRuleView.cards?.B ?? []) : [];
      const doneB = isActiveShowcase
        ? (activeRuleView.oppCompletedCards ?? activeRuleView.completedCards?.B ?? [])
        : [];
      const showB = isActiveShowcase && cardsB.length > 0;
      showcaseOppCardsEl.hidden = !showB;
      if (showB) {
        const keyB = `${cardsB.join(',')}|${doneB.join(',')}`;
        if (keyB !== lastShowcaseCardsKeyB) {
          lastShowcaseCardsKeyB = keyB;
          renderShowcaseCardChips(showcaseOppCardsEl, cardsB, doneB, { interactive: false });
        }
      } else if (lastShowcaseCardsKeyB !== '') {
        lastShowcaseCardsKeyB = '';
        showcaseOppCardsEl.innerHTML = '';
      }
    }
    if (answerDotsToggleEl) {
      const showToggle = isActiveCallResponse && !snapshot?.isSuddenDeath;
      answerDotsToggleEl.hidden = !showToggle;
      if (showToggle) {
        answerDotsToggleEl.setAttribute('aria-pressed', showAnswerDots ? 'true' : 'false');
        answerDotsToggleEl.textContent = showAnswerDots
          ? strings.battleAnswerDotsToggleOn
          : strings.battleAnswerDotsToggleOff;
        answerDotsToggleEl.title = strings.battleAnswerDotsToggleTitle;
      }
    }
    if (modeGuideRowAEl) {
      const anyVisibleA =
        (showcaseCardsEl && !showcaseCardsEl.hidden) ||
        (answerDotsToggleEl && !answerDotsToggleEl.hidden);
      modeGuideRowAEl.hidden = !anyVisibleA;
    }
    if (modeGuideRowBEl) {
      const anyVisibleB = Boolean(showcaseOppCardsEl && !showcaseOppCardsEl.hidden);
      modeGuideRowBEl.hidden = !anyVisibleB;
    }

    const lockedA = Boolean(snapshot?.locked?.A);
    const lockedB = Boolean(snapshot?.locked?.B);
    if (lockAEl) {
      lockAEl.textContent = lockedA ? strings.battleLockedLabel : strings.battleEditingLabel;
      lockAEl.classList.toggle('is-locked', lockedA);
    }
    if (lockBEl) {
      lockBEl.textContent = lockedB ? strings.battleLockedLabel : strings.battleEditingLabel;
      lockBEl.classList.toggle('is-locked', lockedB);
    }

    if (audioPrefs.muted || phase === 'idle' || isPaused) {
      setAudioLevels(null, { muted: true, phase });
    }

    // Action dock, 8-round progress strip & nudge buttons
    const canEdit =
      phase === 'planning' && !lockedA && !snapshot?.submissionInFlight && !isPaused;
    if (roundProgressEl) {
      const turnNum = snapshot?.turn ?? 0;
      const isSD = Boolean(snapshot?.isSuddenDeath);
      roundProgressEl.classList.toggle('is-sudden-death', isSD);
      if (roundProgressTextEl) {
        roundProgressTextEl.textContent = isSD
          ? 'SD'
          : formatString(strings.battleRoundShort, {
              turn: phase === 'idle' || phase === 'opening' ? 0 : Math.max(1, turnNum),
              total: DEFAULT_TURNS_TOTAL,
            });
      }
      roundSegEls.forEach((seg, idx) => {
        if (isSD) {
          seg.classList.add('is-done');
          seg.classList.remove('is-current', 'is-reveal');
        } else if (phase === 'idle' || phase === 'opening' || turnNum <= 0) {
          seg.classList.remove('is-done', 'is-current', 'is-reveal');
        } else if (phase === 'match_over') {
          seg.classList.toggle('is-done', idx < Math.min(DEFAULT_TURNS_TOTAL, turnNum));
          seg.classList.remove('is-current', 'is-reveal');
        } else {
          seg.classList.toggle('is-done', idx < turnNum - 1);
          seg.classList.toggle('is-current', idx === turnNum - 1);
          seg.classList.toggle('is-reveal', idx === turnNum - 1 && phase === 'reveal');
        }
      });
    }
    const { hasCursorNote, canNudgeLeft, canNudgeRight } = computeNudgeButtonState({
      canEdit,
      cursor,
      model,
      snapshot,
      remainingEnergy,
      lanes: snapshot?.lanes ?? SOUND_LANES,
    });
    if (nudgeLeftBtnEl) nudgeLeftBtnEl.disabled = !canNudgeLeft;
    if (nudgeRightBtnEl) nudgeRightBtnEl.disabled = !canNudgeRight;

    const matchTokensEnabled =
      phase === 'idle' ? Boolean(selectedTokensEnabled) : Boolean(snapshot?.tokensEnabled);
    if (tokenGroupEl) {
      tokenGroupEl.hidden = !matchTokensEnabled;
    }
    const activeDraftTokenType = model?.draftToken?.type ?? null;
    const effectiveEnergyForTokens =
      remainingEnergy + (activeDraftTokenType ? TOKEN_COSTS[activeDraftTokenType] ?? 0 : 0);
    if (accentBtnEl) {
      accentBtnEl.disabled = !canEdit || !matchTokensEnabled;
      accentBtnEl.setAttribute('aria-pressed', armedTokenType === 'accent' ? 'true' : 'false');
      accentBtnEl.classList.toggle('is-armed', armedTokenType === 'accent');
      accentBtnEl.classList.toggle('is-placed', activeDraftTokenType === 'accent');
      accentBtnEl.classList.toggle(
        'is-unaffordable',
        Boolean(canEdit && matchTokensEnabled && effectiveEnergyForTokens < TOKEN_COSTS.accent),
      );
    }
    if (shieldBtnEl) {
      shieldBtnEl.disabled = !canEdit || !matchTokensEnabled;
      shieldBtnEl.setAttribute('aria-pressed', armedTokenType === 'shield' ? 'true' : 'false');
      shieldBtnEl.classList.toggle('is-armed', armedTokenType === 'shield');
      shieldBtnEl.classList.toggle('is-placed', activeDraftTokenType === 'shield');
      shieldBtnEl.classList.toggle(
        'is-unaffordable',
        Boolean(canEdit && matchTokensEnabled && effectiveEnergyForTokens < TOKEN_COSTS.shield),
      );
    }

    if (noteCountEl) {
      const ownCount = model?.ownNoteCount ?? 0;
      const showNoteCount = ownCount >= 9 || Boolean(model?.atDensityCap);
      noteCountEl.hidden = !showNoteCount;
      noteCountEl.textContent = formatString(strings.battleNoteCount, {
        count: ownCount,
        max: model?.maxNotesPerPlayer ?? 12,
      });
      noteCountEl.classList.toggle('is-cap', Boolean(model?.atDensityCap));
    }
    if (revertBtnEl) {
      revertBtnEl.disabled = !canEdit || (snapshot?.draftEdits?.length ?? 0) === 0;
    }
    if (lockInBtnEl) {
      lockInBtnEl.disabled = !canEdit;
    }
    if (showEndBtnEl) {
      showEndBtnEl.hidden = !(phase === 'match_over' && endDismissed);
    }

    // Error / 12-note cap banner
    if (errorBannerEl) {
      const activeError = snapshot?.lastError ?? snapshot?.editError ?? model?.draftError ?? null;
      let nextErrorHidden = true;
      let nextErrorText = '';
      if (activeError) {
        nextErrorHidden = false;
        nextErrorText = formatErrorMessage(activeError, strings);
      } else if (model?.atDensityCap && phase === 'planning') {
        nextErrorHidden = false;
        nextErrorText = strings.battleErrorDensityCap;
      }
      const nextErrorKey = `${nextErrorHidden ? 'H' : 'V'}:${nextErrorText}`;
      if (nextErrorKey !== lastErrorRenderKey) {
        lastErrorRenderKey = nextErrorKey;
        errorBannerEl.hidden = nextErrorHidden;
        errorBannerEl.textContent = nextErrorText;
      }
    }

    // End Screen Overlay
    const showEnd =
      phase === 'match_over' && !endDismissed && Boolean(snapshot?.lastResolution?.matchOver);
    if (endOverlayEl) {
      endOverlayEl.hidden = !showEnd;
      if (showEnd !== wasEndOpen) {
        if (showEnd) {
          helpMenu.close();
          closeSettingsModal();
          closeHelpModal();
          closeOpponentPopover();
          closeOpeningPopover({ skipPreviewCallback: true });
          closeOppInfoPopover();
          closeSetupDrawer({ skipPreviewCallback: true });
        }
        syncOverlayInertState(showEnd);
      }
      if (showEnd && endSummary) {
        const winner = snapshot.lastResolution.winner;
        const isTieBreak = winner !== 'draw' && endSummary.totals.A === endSummary.totals.B;
        const nextRecId = getRecommendedNextPersona(defeatedSet, persona.id);
        const nextRecPersona = CPU_PERSONAS[nextRecId];
        const nextEndKey = `${matchToken}:${snapshot.lastResolution.turn}:${winner}:${isDefeated}:${bestScore ?? ''}:${isTieBreak}:${ladderSummary.coreDefeated}:${ladderSummary.coreComplete}:${nextRecId}`;
        if (nextEndKey !== lastEndRenderKey) {
          lastEndRenderKey = nextEndKey;
          if (endTitleEl) {
            endTitleEl.textContent =
              winner === 'A'
                ? strings.battleEndWin
                : winner === 'B'
                  ? strings.battleEndLoss
                  : strings.battleEndDraw;
          }
          if (endFinalScoresEl) {
            endFinalScoresEl.textContent = isTieBreak
              ? `${strings.battleYouLabel} ${endSummary.totals.A} — ${persona.name} ${endSummary.totals.B} · ${strings.battleEndTieBreak}`
              : `${strings.battleYouLabel} ${endSummary.totals.A} — ${persona.name} ${endSummary.totals.B}`;
          }
          if (endCoreCompleteBadgeEl) {
            endCoreCompleteBadgeEl.hidden = !(ladderSummary.coreComplete && winner === 'A');
            endCoreCompleteBadgeEl.textContent = strings.battleLadderCoreCompleteBadge;
          }
          if (endLadderBadgeEl) {
            endLadderBadgeEl.hidden = false;
            endLadderBadgeEl.textContent = formatString(strings.battleLadderCoreGoal, {
              done: ladderSummary.coreDefeated,
              total: ladderSummary.coreTotal,
            });
          }
          if (endDefeatedBadgeEl) {
            endDefeatedBadgeEl.hidden = !isDefeated;
            endDefeatedBadgeEl.textContent = `✓ ${strings.battleDefeatedBadge}`;
          }
          if (endBestBadgeEl) {
            endBestBadgeEl.textContent = `${strings.battlePersonalBestLabel}: ${
              Number.isFinite(bestScore) ? bestScore : endSummary.totals.A
            }`;
          }
          if (nextOpponentBtnEl && nextRecPersona) {
            nextOpponentBtnEl.textContent = formatString(strings.battleEndNextRecommended, {
              name: nextRecPersona.name,
            });
          }
          if (endStrategyBtnEl) {
            endStrategyBtnEl.hidden = winner === 'A';
          }
          if (endBreakdownBodyEl) {
            endBreakdownBodyEl.innerHTML = '';
            const rows = [
              [strings.battleEndPartClash, endSummary.parts.clash.A, endSummary.parts.clash.B],
              [strings.battleEndPartUncontested, endSummary.parts.uncontested.A, endSummary.parts.uncontested.B],
              [strings.battleEndPartSynergy, endSummary.parts.synergy.A, endSummary.parts.synergy.B],
              [strings.battleEndPartVariety, endSummary.parts.variety.A, endSummary.parts.variety.B],
              [strings.battleEndPartSyncopation, endSummary.parts.syncopation.A, endSummary.parts.syncopation.B],
              [strings.battleEndPartConsistency, endSummary.parts.consistency.A, endSummary.parts.consistency.B],
              ...(endSummary.parts.showtime
                ? [[strings.battleEndPartShowtime, endSummary.parts.showtime.A, endSummary.parts.showtime.B]]
                : []),
              ...(endSummary.parts.showcase
                ? [[strings.battleEndPartShowcase, endSummary.parts.showcase.A, endSummary.parts.showcase.B]]
                : []),
              ...(endSummary.parts.call_response
                ? [[strings.battleEndPartCallResponse, endSummary.parts.call_response.A, endSummary.parts.call_response.B]]
                : []),
              [strings.battleEndTotal, endSummary.totals.A, endSummary.totals.B, true],
            ];
            for (const [label, valA, valB, isTotal] of rows) {
              const tr = document.createElement('tr');
              if (isTotal) tr.className = 'is-total';
              const tdLabel = document.createElement('td');
              tdLabel.textContent = label;
              const tdA = document.createElement('td');
              tdA.textContent = String(valA);
              const tdB = document.createElement('td');
              tdB.textContent = String(valB);
              tr.appendChild(tdLabel);
              tr.appendChild(tdA);
              tr.appendChild(tdB);
              endBreakdownBodyEl.appendChild(tr);
            }
          }
          if (endDecisiveEl) endDecisiveEl.textContent = formatDecisiveCallout(endSummary);
          if (endTipEl) endTipEl.textContent = getOpponentTip(persona.id, strings);
        }

        if (!wasEndOpen && rematchBtnEl) {
          rematchBtnEl.focus();
        }
      } else if (wasEndOpen && !showEnd && phase === 'match_over' && endDismissed && showEndBtnEl) {
        showEndBtnEl.focus();
      }
      wasEndOpen = showEnd;
    }
  }

  function destroy() {
    disarmClearUsageConfirm();
    hideEnergyOverlay();
    helpMenu.destroy();
    tutorialOverlay.destroy();
    document.removeEventListener('pointerdown', handleDocPointerDown);
    document.removeEventListener('keydown', handleDocKeyDown);
  }

  return {
    update,
    setAudioLevels,
    setBeatPulse,
    showEnergyOverlay,
    hideEnergyOverlay,
    openWelcomeModal,
    closeWelcomeModal,
    openScoutingModal,
    closeScoutingModal,
    isWelcomeOpen: () => isWelcomeOpen,
    forceExpandTutorial: () => tutorialOverlay.forceExpand({ focusCard: true }),
    hasTutorialFocus: () => tutorialOverlay.hasFocus(),
    restoreHelpTriggerFocus: () => tutorialOverlay.restoreFocus(),
    destroy,
  };
}
