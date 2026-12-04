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
  DEFAULT_TURNS_TOTAL,
  ENERGY_SCHEDULE,
  SOUND_LANES,
  SPEED_ORDER,
  SPEED_PRESETS,
  STARTER_GROOVES,
  STARTER_GROOVE_ORDER,
  STEPS_PER_BEAT,
} from '../config.js';
import { countPatternNotes, createEmptyPattern, patternHasNote } from '../engine/edits.js';
import { formatString } from '../strings.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const METER_THRESHOLDS = [0.03, 0.12, 0.28, 0.48, 0.72];

function getSpeedLabel(speedId, strings) {
  if (speedId === 'slow') return strings.speedSlow;
  if (speedId === 'medium') return strings.speedMedium;
  if (speedId === 'fast') return strings.speedFast;
  return speedId;
}

function getOpponentTip(personaId, strings) {
  if (personaId === 'metronome') return strings.battleEndTipMetronome;
  if (personaId === 'hunter_warmup') return strings.battleEndTipHunterWarmup;
  if (personaId === 'architect') return strings.battleEndTipArchitect;
  if (personaId === 'hunter') return strings.battleEndTipHunter;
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
    opts.push({
      id: custom.id,
      label: custom.label,
      pattern: custom.pattern,
      noteCount: countPatternNotes(custom.pattern, SOUND_LANES),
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

export function createHudView(elements, strings, callbacks = {}) {
  const {
    appEl,
    homeLinkEl,
    blocksLinkEl,
    playgroundLinkEl,
    logoEl,
    setupBtnEl,
    setupStripEl,
    setupTellPreviewEl,
    pwrBadgeEl,
    opponentLabelEl,
    personaGroupEl,
    speedLabelEl,
    speedGroupEl,
    openingLabelEl,
    openingBtnEl,
    openingBtnNameEl,
    openingBtnMiniEl,
    openingPopoverEl,
    playWhenReadyBtnEl,
    playWhenReadyDescEl,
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
    roundTextEl,
    phaseBadgeEl,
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
    energyTextBEl,
    lockAEl,
    lockBEl,
    meterAEl,
    meterBEl,
    errorBannerEl,
    nudgeLeftBtnEl,
    nudgeRightBtnEl,
    noteCountEl,
    showEndBtnEl,
    revertBtnEl,
    lockInBtnEl,
    verdictLabelEl,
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
    endBestBadgeEl,
    endFinalScoresEl,
    endColCategoryEl,
    endColAEl,
    endColBEl,
    endBreakdownBodyEl,
    endDecisiveEl,
    endTipEl,
    rematchBtnEl,
    nextOpponentBtnEl,
    inspectGridBtnEl,
  } = elements;

  // Populate static localized text
  document.title = strings.battleTitle;
  if (homeLinkEl) homeLinkEl.textContent = strings.homeLinkLabel;
  if (blocksLinkEl) blocksLinkEl.textContent = strings.beatblocksLinkLabel;
  if (playgroundLinkEl) playgroundLinkEl.textContent = strings.playgroundLinkLabel;
  if (logoEl) logoEl.textContent = 'BEAT BATTLE';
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
  if (lockInBtnEl) lockInBtnEl.textContent = `🔒 ${strings.battleLockIn}`;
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

  // Build Persona selector buttons
  const personaButtons = new Map();
  personaGroupEl.innerHTML = '';
  for (const personaId of CPU_PERSONA_ORDER) {
    const persona = CPU_PERSONAS[personaId];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bt-pill-btn';
    btn.dataset.personaId = personaId;
    btn.setAttribute('aria-pressed', 'false');

    const nameSpan = document.createElement('span');
    nameSpan.textContent = persona.name.replace(/^The\s+/, '');
    const checkSpan = document.createElement('span');
    checkSpan.className = 'bt-check-mark';
    checkSpan.textContent = '✓';
    checkSpan.hidden = true;

    btn.appendChild(nameSpan);
    btn.appendChild(checkSpan);
    btn.addEventListener('click', () => callbacks.onSelectPersona?.(personaId));
    personaGroupEl.appendChild(btn);
    personaButtons.set(personaId, { btn, checkSpan });
  }

  // Build Speed selector buttons
  const speedButtons = new Map();
  speedGroupEl.innerHTML = '';
  for (const speedId of SPEED_ORDER) {
    const preset = SPEED_PRESETS[speedId];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bt-pill-btn';
    btn.dataset.speedId = speedId;
    btn.setAttribute('aria-pressed', 'false');

    const labelSpan = document.createElement('span');
    labelSpan.textContent = getSpeedLabel(speedId, strings);
    const bpmSpan = document.createElement('span');
    bpmSpan.className = 'bt-bpm-sub';
    bpmSpan.textContent = formatString(strings.speedBpmSecondary, { bpm: preset.bpm });

    btn.appendChild(labelSpan);
    btn.appendChild(bpmSpan);
    btn.addEventListener('click', () => callbacks.onSelectSpeed?.(speedId));
    speedGroupEl.appendChild(btn);
    speedButtons.set(speedId, btn);
  }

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

  function syncOverlayInertState(showEnd = wasEndOpen) {
    const activeModal = isSettingsOpen
      ? settingsOverlayEl
      : isHelpOpen
        ? helpOverlayEl
        : showEnd
          ? endOverlayEl
          : null;

    const isAnyModalOpen = Boolean(activeModal);
    if (appEl) {
      appEl.inert = isAnyModalOpen;
    }
    for (const overlay of [settingsOverlayEl, helpOverlayEl, endOverlayEl]) {
      if (!overlay) continue;
      overlay.inert = Boolean(activeModal && overlay !== activeModal);
    }
  }

  function closeOpeningPopover({ restoreFocus = false, skipPreviewCallback = false } = {}) {
    if (!isOpeningOpen) return;
    isOpeningOpen = false;
    if (openingPopoverEl) openingPopoverEl.hidden = true;
    openingBtnEl?.setAttribute('aria-expanded', 'false');
    if (!skipPreviewCallback) {
      callbacks.onPreviewOpening?.(null);
    }
    if (restoreFocus) openingBtnEl?.focus();
  }

  function openOpeningPopover(selectedOpeningId) {
    closeOppInfoPopover();
    isOpeningOpen = true;
    if (openingPopoverEl) openingPopoverEl.hidden = false;
    openingBtnEl?.setAttribute('aria-expanded', 'true');
    const selectedCard = openingCards.get(selectedOpeningId) ?? openingCardList[0];
    selectedCard?.focus();
  }

  function closeOppInfoPopover({ restoreFocus = false } = {}) {
    if (!isOppInfoOpen) return;
    isOppInfoOpen = false;
    if (oppInfoPopoverEl) oppInfoPopoverEl.hidden = true;
    oppInfoBtnEl?.setAttribute('aria-expanded', 'false');
    if (restoreFocus) oppInfoBtnEl?.focus();
  }

  function openOppInfoPopover() {
    closeOpeningPopover();
    isOppInfoOpen = true;
    if (oppInfoPopoverEl) oppInfoPopoverEl.hidden = false;
    oppInfoBtnEl?.setAttribute('aria-expanded', 'true');
  }

  function closeSetupDrawer({ restoreFocus = false, skipPreviewCallback = false } = {}) {
    if (!setupDrawerOpen) return;
    setupDrawerOpen = false;
    closeOpeningPopover({ skipPreviewCallback });
    if (latestPhase !== 'idle') {
      if (setupStripEl) setupStripEl.hidden = true;
      setupBtnEl?.setAttribute('aria-expanded', 'false');
    }
    if (restoreFocus) setupBtnEl?.focus();
  }

  function closeSettingsModal({ restoreFocus = false } = {}) {
    if (!isSettingsOpen) return;
    isSettingsOpen = false;
    if (settingsOverlayEl) settingsOverlayEl.hidden = true;
    settingsBtnEl?.setAttribute('aria-expanded', 'false');
    syncOverlayInertState(wasEndOpen);
    if (restoreFocus) settingsBtnEl?.focus();
  }

  function openSettingsModal() {
    closeHelpModal();
    closeOpeningPopover();
    closeOppInfoPopover();
    closeSetupDrawer();
    isSettingsOpen = true;
    if (settingsOverlayEl) settingsOverlayEl.hidden = false;
    settingsBtnEl?.setAttribute('aria-expanded', 'true');
    syncOverlayInertState(wasEndOpen);
    (colorModeOwnerBtnEl ?? settingsCloseBtnEl)?.focus();
  }

  function closeHelpModal({ restoreFocus = false } = {}) {
    if (!isHelpOpen) return;
    isHelpOpen = false;
    if (helpOverlayEl) helpOverlayEl.hidden = true;
    helpBtnEl?.setAttribute('aria-expanded', 'false');
    syncOverlayInertState(wasEndOpen);
    if (restoreFocus) helpBtnEl?.focus();
  }

  function openHelpModal() {
    closeSettingsModal();
    closeOpeningPopover();
    closeOppInfoPopover();
    closeSetupDrawer();
    isHelpOpen = true;
    if (helpOverlayEl) helpOverlayEl.hidden = false;
    helpBtnEl?.setAttribute('aria-expanded', 'true');
    syncOverlayInertState(wasEndOpen);
    helpCloseBtnEl?.focus();
  }

  let currentOpeningId = STARTER_GROOVE_ORDER[0];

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
      const prev = (activeIndex - 1 + openingCardList.length) % openingCardList.length;
      openingCardList[prev]?.focus();
    } else if (e.key === 'Enter' || e.key === ' ') {
      if (activeIndex >= 0) {
        e.preventDefault();
        const card = openingCardList[activeIndex];
        const id = card?.dataset?.openingId;
        if (id) callbacks.onSelectOpening?.(id);
        closeOpeningPopover({ restoreFocus: true });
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
    if (!setupDrawerOpen) closeOpeningPopover();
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

  helpBtnEl?.addEventListener('click', () => {
    if (isHelpOpen) closeHelpModal({ restoreFocus: true });
    else openHelpModal();
  });
  helpCloseBtnEl?.addEventListener('click', () => closeHelpModal({ restoreFocus: true }));
  helpOverlayEl?.addEventListener('click', (e) => {
    if (e.target === helpOverlayEl) {
      closeHelpModal({ restoreFocus: true });
    }
  });

  colorModeOwnerBtnEl?.addEventListener('click', () => callbacks.onSetColorMode?.('owner'));
  colorModeLaneBtnEl?.addEventListener('click', () => callbacks.onSetColorMode?.('lane'));

  playWhenReadyBtnEl?.addEventListener('click', () => {
    callbacks.onTogglePlayWhenReady?.();
  });
  startBtnEl?.addEventListener('click', () => {
    closeOpeningPopover();
    closeOppInfoPopover();
    closeSetupDrawer();
    callbacks.onStartMatch?.();
  });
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
      isOpeningOpen &&
      !openingPopoverEl?.contains(target) &&
      !openingBtnEl?.contains(target)
    ) {
      closeOpeningPopover();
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
    if (isOpeningOpen) {
      e.preventDefault();
      closeOpeningPopover({ restoreFocus: true });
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
    }
  }

  document.addEventListener('pointerdown', handleDocPointerDown);
  document.addEventListener('keydown', handleDocKeyDown);

  const countInDotEls = Array.from(countInDotsEl?.querySelectorAll('.bt-countin-dot') ?? []);
  const meterASegs = Array.from(meterAEl?.querySelectorAll('.bt-meter-seg') ?? []);
  const meterBSegs = Array.from(meterBEl?.querySelectorAll('.bt-meter-seg') ?? []);
  let lastErrorRenderKey = '__init__';
  let lastEndRenderKey = '';
  let lastEmblemPersonaId = '';
  let lastThumbOpeningId = '';
  let lastMeterActive = false;

  function renderPips(container, total, remaining, kind) {
    if (!container) return;
    const cap = Math.max(total, ENERGY_SCHEDULE.capEarly);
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

  function update({
    matchToken = 0,
    snapshot,
    model,
    cursor,
    selectedPersonaId,
    displayPersonaId,
    selectedSpeedId,
    selectedOpeningId,
    customOpenings = [],
    colorMode = 'owner',
    playWhenReady,
    audioPrefs,
    progress,
    noticeText,
    endSummary,
    endDismissed,
  }) {
    const phase = snapshot?.phase ?? 'idle';
    latestPhase = phase;
    currentOpeningId = selectedOpeningId;

    const customKey = Array.isArray(customOpenings)
      ? customOpenings.map((o) => `${o?.id ?? ''}:${o?.label ?? ''}`).join('|')
      : '';
    if (customKey !== lastCustomOpeningsKey) {
      lastCustomOpeningsKey = customKey;
      renderOpeningCards(customOpenings);
    }
    if (openingHintEl) {
      openingHintEl.textContent =
        phase === 'idle' ? strings.battleOpeningPreviewHint : strings.battleOpeningNextMatchHint;
    }

    const defeatedSet = new Set(progress?.defeatedPersonas ?? []);
    const cardPersonaId = displayPersonaId || selectedPersonaId;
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

    // Setup controls
    for (const [id, { btn, checkSpan }] of personaButtons.entries()) {
      btn.setAttribute('aria-pressed', id === selectedPersonaId ? 'true' : 'false');
      checkSpan.hidden = !defeatedSet.has(id);
    }
    for (const [id, btn] of speedButtons.entries()) {
      btn.setAttribute('aria-pressed', id === selectedSpeedId ? 'true' : 'false');
    }

    const activeOpening = openingOptionById.get(selectedOpeningId) ?? openingOptions[0];
    if (openingBtnNameEl && activeOpening) {
      openingBtnNameEl.textContent = activeOpening.label;
    }
    if (openingBtnMiniEl && activeOpening && lastThumbOpeningId !== activeOpening.id) {
      lastThumbOpeningId = activeOpening.id;
      openingBtnMiniEl.innerHTML = '';
      openingBtnMiniEl.appendChild(buildMiniGridElement(activeOpening.pattern, { isThumb: true }));
    }
    for (const [id, card] of openingCards.entries()) {
      card.setAttribute('aria-selected', id === selectedOpeningId ? 'true' : 'false');
    }

    if (setupTellPreviewEl) {
      const bestLabel = Number.isFinite(setupBest) ? setupBest : strings.battleNoBestYet;
      setupTellPreviewEl.textContent = `${setupPersona.oneLineTell} · ${strings.battlePersonalBestLabel}: ${bestLabel}`;
      setupTellPreviewEl.title = setupTellPreviewEl.textContent;
    }
    if (pwrBadgeEl) {
      pwrBadgeEl.hidden = !playWhenReady;
    }

    if (playWhenReadyBtnEl) {
      playWhenReadyBtnEl.setAttribute('aria-pressed', playWhenReady ? 'true' : 'false');
      playWhenReadyBtnEl.disabled = phase !== 'idle';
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
    if (phaseBadgeEl) {
      phaseBadgeEl.textContent = getPhaseLabel(phase, strings);
      phaseBadgeEl.classList.toggle('is-planning', phase === 'planning');
      phaseBadgeEl.classList.toggle('is-reveal', phase === 'reveal');
      phaseBadgeEl.classList.toggle('is-sudden-death', Boolean(snapshot?.isSuddenDeath));
    }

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

    // Scores & Tug-of-War Lead Meter
    const totalA = snapshot?.lastResolution?.totalScore?.A ?? 0;
    const totalB = snapshot?.lastResolution?.totalScore?.B ?? 0;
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
    renderPips(pipsAEl, ownEnergy, remainingEnergy, 'A');
    renderPips(pipsBEl, oppEnergy, oppEnergy, 'B');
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

    if (audioPrefs.muted || phase === 'idle') {
      setAudioLevels(null, { muted: true, phase });
    }

    // Action dock & nudge buttons
    const canEdit = phase === 'planning' && !lockedA && !snapshot?.submissionInFlight;
    const hasCursorNote = Boolean(
      canEdit &&
        cursor &&
        model?.cells?.[cursor.lane]?.[cursor.step]?.hasYours,
    );
    const canNudgeLeft = Boolean(
      hasCursorNote &&
        cursor.step - 1 >= 0 &&
        !model.cells[cursor.lane][cursor.step - 1]?.hasYours &&
        remainingEnergy >= 1,
    );
    const canNudgeRight = Boolean(
      hasCursorNote &&
        cursor.step + 1 < model.gridSteps &&
        !model.cells[cursor.lane][cursor.step + 1]?.hasYours &&
        remainingEnergy >= 1,
    );
    if (nudgeLeftBtnEl) nudgeLeftBtnEl.disabled = !canNudgeLeft;
    if (nudgeRightBtnEl) nudgeRightBtnEl.disabled = !canNudgeRight;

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
          closeSettingsModal();
          closeHelpModal();
          closeOpeningPopover({ skipPreviewCallback: true });
          closeOppInfoPopover();
          closeSetupDrawer({ skipPreviewCallback: true });
        }
        syncOverlayInertState(showEnd);
      }
      if (showEnd && endSummary) {
        const winner = snapshot.lastResolution.winner;
        const isTieBreak = winner !== 'draw' && endSummary.totals.A === endSummary.totals.B;
        const nextEndKey = `${matchToken}:${snapshot.lastResolution.turn}:${winner}:${isDefeated}:${bestScore ?? ''}:${isTieBreak}`;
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
          if (endDefeatedBadgeEl) {
            endDefeatedBadgeEl.hidden = !isDefeated;
            endDefeatedBadgeEl.textContent = `✓ ${strings.battleDefeatedBadge}`;
          }
          if (endBestBadgeEl) {
            endBestBadgeEl.textContent = `${strings.battlePersonalBestLabel}: ${
              Number.isFinite(bestScore) ? bestScore : endSummary.totals.A
            }`;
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
    document.removeEventListener('pointerdown', handleDocPointerDown);
    document.removeEventListener('keydown', handleDocKeyDown);
  }

  return {
    update,
    setAudioLevels,
    destroy,
  };
}
