/**
 * BeatBlocks Slice 1 Application Controller.
 * Zero-build native ES module bootstrapping vendored Blockly 12,
 * shared Web Audio 25 ms lookahead scheduler, synthesized kit, safeStorage,
 * starter versioning, timeline renderer, and focus-scoped keyboard shortcuts.
 */

import {
  BEATBLOCKS_FEATURES,
  BLOCKLY_CONFIG,
  DEFAULT_SPEED_ID,
  MAX_BEATBLOCKS_OPENING_NOTES,
  MAX_MEASURES,
  SPEED_ORDER,
  SPEED_PRESETS,
  TRIGGER_IDS,
} from '../../config.js';
import { formatString, getStrings } from '../../strings.js';
import { safeStorage } from '../../ui/safeStorage.js';
import { createHelpMenu, createTutorialOverlay } from '../../ui/tutorialOverlay.js';
import { createScheduler } from '../../audio/scheduler.js';
import { createAudioMixer } from '../../audio/mixer.js';
import { createSampleKit, prefetchKitBuffers } from '../../audio/kits.js';
import { ACCOMPANIMENT_CATALOG, getAccompanimentPieceById } from '../../audio/accompanimentCatalog.js';
import { createAccompanimentSynth } from '../../audio/accompanimentSynth.js';
import { populateAccompanimentSelect } from '../../ui/accompanimentSelect.js';
import {
  ACCOMPANIMENT_CHALLENGES,
  EFFECTS_CHALLENGES,
  I2_CHALLENGES,
  I3_CHALLENGES,
  OPEN_STUDIO_CHALLENGE,
  TRIGGERS_CHALLENGES,
  getChallengeById,
} from '../challenges.js';
import { FROZEN_BLOCK_IDS } from '../converter.js';
import { prepareBeatBattleLaunch } from '../battleBridge.js';
import {
  WORKSPACE_JSON_MAX_BYTES,
  exportBeatBlocksWorkspaceJson,
  importBeatBlocksWorkspaceJson,
  suggestWorkspaceExportFilename,
} from '../workspaceJson.js';
import {
  buildFlatFlyoutToolbox,
  ensureWhenRunBlock,
  normalizeWorkspaceForBlockly,
  registerBeatBlocks,
  syncAttachedBlockStates,
} from './blocks.js';
import {
  ACTIVE_CHALLENGE_KEY,
  LOOP_PREF_KEY,
  SPEED_PREF_KEY,
  acknowledgeStarterUpdate,
  clampOpenStudioMeasures,
  evaluateWorkspaceSafely,
  isLoopShortcutMatch,
  loadChallengeWorkspace,
  loadOpenStudioMeta,
  normalizeOpenStudioMeta,
  readSingleKeyLoopPref,
  recordBeatBlocksStagePassed,
  resetChallengeToStarter,
  saveChallengeWorkspace,
  saveOpenStudioMeta,
  writeSingleKeyLoopPref,
} from './starterState.js';
import { createTimelineView } from './timelineView.js';
import { createPatternView } from './patternView.js';
import { loadThemeFromStorage, saveThemeToStorage } from '../../playground/patternModel.js';
import { loadReducedMotionPref } from '../../battle/fxCanvas.js';
import { createUsageLogger } from '../../usage/eventLog.js';
import { buildUsageDocument, downloadUsageDocument } from '../../usage/usageExport.js';
import {
  bootHostBridge,
  mountHostChrome,
  navigateViaHost,
  notifyHostMilestone,
} from '../../integration/hostBridge.js';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  bootHostBridge();
}

const strings = getStrings('en');

// Extensible map for structural requirement mismatches (shown only after rhythm matches).
const STRUCTURAL_REQUIREMENT_STRINGS = Object.freeze({
  repeat_required: strings.statusRequirementRepeat,
  nested_repeat_required: strings.statusRequirementNestedRepeat,
  sequential_required: strings.statusRequirementSequential,
  effects_mismatch: strings.statusRequirementEffects,
  triggers_mismatch: strings.statusRequirementTriggers,
  trigger_mode_mismatch: strings.statusRequirementTriggerMode,
  trigger_events_mismatch: strings.statusRequirementTriggerEvents,
  trigger_effects_mismatch: strings.statusRequirementTriggerEffects,
});

function isTextOrSelectControl(target) {
  if (!target || typeof target.closest !== 'function') return false;
  if (
    target.isContentEditable ||
    target.closest('input, textarea, select, [contenteditable="true"], .blocklyHtmlInput, .blocklyDropDownDiv, .blocklyWidgetDiv')
  ) {
    return true;
  }
  return false;
}

function isInteractiveButtonOrLink(target) {
  if (!target || typeof target.closest !== 'function') return false;
  return Boolean(target.closest('button, a, [role="button"]'));
}

function isI3StageEnabled() {
  if (BEATBLOCKS_FEATURES.showI3InProduction) return true;
  if (typeof globalThis.location === 'object' && globalThis.location) {
    const host = globalThis.location.hostname;
    if (host === '127.0.0.1' || host === 'localhost' || host === '::1') {
      return true;
    }
    const params = new URLSearchParams(globalThis.location.search || '');
    if (params.get('stage') === 'i3') {
      return true;
    }
  }
  return false;
}

const blocklyThemesByLib = new WeakMap();

function getBlocklyTheme(Blockly, themeName) {
  let cache = blocklyThemesByLib.get(Blockly);
  if (!cache) {
    const baseTheme = Blockly.Themes?.Zelos;
    const baseStartHats = baseTheme?.startHats ?? false;
    const define = (name, componentStyles) =>
      Blockly.Theme.defineTheme(name, {
        ...(baseTheme ? { base: baseTheme } : {}),
        startHats: baseStartHats,
        componentStyles,
      });
    cache = {
      dark: define('beatblocksDark', {
        workspaceBackgroundColour: '#090d16',
        flyoutBackgroundColour: '#0c1220',
        flyoutOpacity: 1,
        flyoutForegroundColour: '#f1f5f9',
        scrollbarColour: '#374a70',
        scrollbarOpacity: 0.75,
        insertionMarkerColour: '#22d3ee',
        insertionMarkerOpacity: 0.85,
      }),
      light: define('beatblocksLight', {
        workspaceBackgroundColour: '#f8fafc',
        flyoutBackgroundColour: '#e2e8f0',
        flyoutOpacity: 1,
        flyoutForegroundColour: '#0f172a',
        scrollbarColour: '#94a3b8',
        scrollbarOpacity: 0.75,
        insertionMarkerColour: '#0369a1',
        insertionMarkerOpacity: 0.85,
      }),
    };
    blocklyThemesByLib.set(Blockly, cache);
  }
  return themeName === 'light' ? cache.light : cache.dark;
}

function getChallengeTitle(challenge) {
  if (challenge.kind === 'sandbox') {
    return challenge.title;
  }
  if (challenge.required) {
    return `${challenge.title} (${strings.requiredBadge})`;
  }
  if (challenge.title.startsWith('Stretch:')) {
    return challenge.title;
  }
  return `${challenge.title} (${strings.stretchBadge})`;
}

function downloadJsonText(jsonText, filename) {
  const blob = new Blob([jsonText], { type: 'application/json' });
  const objectUrl = URL.createObjectURL(blob);
  let link = null;
  try {
    link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body?.appendChild?.(link);
    link.click?.();
  } finally {
    if (link && link.parentNode) {
      link.parentNode.removeChild(link);
    }
    const timer = setTimeout(() => {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // Ignore already-revoked object URL
      }
    }, 1000);
    timer?.unref?.();
  }
}

export function initBeatBlocksApp() {
  const Blockly = globalThis.Blockly;
  if (!Blockly) {
    throw new Error('Vendored Blockly failed to load.');
  }

  registerBeatBlocks(Blockly, strings);

  // DOM refs
  const dom = {
    app: document.querySelector('.bb-app'),
    homeLink: document.getElementById('bbHomeLink'),
    logo: document.getElementById('bbLogo'),
    challengeLabel: document.getElementById('bbChallengeLabel'),
    challengeSelect: document.getElementById('bbChallengeSelect'),
    challengeBadge: document.getElementById('bbChallengeBadge'),
    runBtn: document.getElementById('bbRunBtn'),
    loopBtn: document.getElementById('bbLoopBtn'),
    speedLabel: document.getElementById('bbSpeedLabel'),
    speedBtn: document.getElementById('bbSpeedBtn'),
    speedBtnPulse: document.getElementById('bbSpeedBtnPulse'),
    speedBtnName: document.getElementById('bbSpeedBtnName'),
    speedBtnBpm: document.getElementById('bbSpeedBtnBpm'),
    speedPopover: document.getElementById('bbSpeedPopover'),
    measuresGroup: document.getElementById('bbMeasuresGroup'),
    measuresLabel: document.getElementById('bbMeasuresLabel'),
    measuresBtns: document.getElementById('bbMeasuresBtns'),
    deleteBtn: document.getElementById('bbDeleteBtn'),
    resetBtn: document.getElementById('bbResetBtn'),
    themeBtn: document.getElementById('bbThemeBtn'),
    muteBtn: document.getElementById('bbMuteBtn'),
    helpBtn: document.getElementById('bbHelpBtn'),
    helpOverlay: document.getElementById('bbHelpOverlay'),
    helpTitle: document.getElementById('bbHelpTitle'),
    helpSubtitle: document.getElementById('bbHelpSubtitle'),
    helpCloseBtn: document.getElementById('bbHelpCloseBtn'),
    helpBlocksHeading: document.getElementById('bbHelpBlocksHeading'),
    helpBlocksDesc: document.getElementById('bbHelpBlocksDesc'),
    helpPlaybackHeading: document.getElementById('bbHelpPlaybackHeading'),
    helpPlaybackDesc: document.getElementById('bbHelpPlaybackDesc'),
    helpTimelineHeading: document.getElementById('bbHelpTimelineHeading'),
    helpTimelineDesc: document.getElementById('bbHelpTimelineDesc'),
    helpBridgeHeading: document.getElementById('bbHelpBridgeHeading'),
    helpBridgeDesc: document.getElementById('bbHelpBridgeDesc'),
    promptText: document.getElementById('bbPromptText'),
    statusPill: document.getElementById('bbStatusPill'),
    storageNotice: document.getElementById('bbStorageNotice'),
    storageNoticeText: document.getElementById('bbStorageNoticeText'),
    workspaceNotice: document.getElementById('bbWorkspaceNotice'),
    workspaceNoticeText: document.getElementById('bbWorkspaceNoticeText'),
    undoLoadBtn: document.getElementById('bbUndoLoadBtn'),
    starterNotice: document.getElementById('bbStarterNotice'),
    starterNoticeText: document.getElementById('bbStarterNoticeText'),
    starterResetBtn: document.getElementById('bbStarterResetBtn'),
    starterDismissBtn: document.getElementById('bbStarterDismissBtn'),
    blocklyDiv: document.getElementById('blocklyDiv'),
    timelinePanel: document.getElementById('bbTimelinePanel'),
    viewToggleGroup: document.getElementById('bbViewToggleGroup'),
    viewTimelineBtn: document.getElementById('bbViewTimelineBtn'),
    viewPatternBtn: document.getElementById('bbViewPatternBtn'),
    workspaceIoGroup: document.getElementById('bbWorkspaceIoGroup'),
    saveJsonBtn: document.getElementById('bbSaveJsonBtn'),
    loadJsonBtn: document.getElementById('bbLoadJsonBtn'),
    workspaceFileInput: document.getElementById('bbWorkspaceFileInput'),
    playBattleBtn: document.getElementById('bbPlayBattleBtn'),
    accompLabel: document.getElementById('bbAccompLabel'),
    accompSelect: document.getElementById('bbAccompSelect'),
    accompSuggestedBtn: document.getElementById('bbAccompSuggestedBtn'),
    accompVolLabel: document.getElementById('bbAccompVolLabel'),
    accompVolInput: document.getElementById('bbAccompVolInput'),
    accompMeasureBadge: document.getElementById('bbAccompMeasureBadge'),
    triggerPadsStrip: document.getElementById('bbTriggerPads'),
    triggerPadsLabel: document.getElementById('bbTriggerPadsLabel'),
    triggerPadBtns: new Map(
      TRIGGER_IDS.map((id) => {
        const btn = document.getElementById(`bbTriggerPad${id}`);
        return [
          id,
          {
            btn,
            stateEl: btn?.querySelector('.bb-trigger-pad-state') ?? null,
            modeEl: btn?.querySelector('.bb-trigger-pad-mode') ?? null,
          },
        ];
      }),
    ),
    timelineMount: document.getElementById('bbTimelineMount'),
    patternMount: document.getElementById('bbPatternMount'),
    shortcutsHint: document.getElementById('bbShortcutsHint'),
    usageNotice: document.getElementById('bbUsageNotice'),
    exportUsageBtn: document.getElementById('bbExportUsageBtn'),
    clearUsageBtn: document.getElementById('bbClearUsageBtn'),
    singleKeyLoopBtn: document.getElementById('bbSingleKeyLoopBtn'),
  };

  let hostChrome = null;

  const usageLogger = createUsageLogger({
    mode: 'beatblocks',
    storage: safeStorage,
  });

  let clearUsageConfirmTimer = null;
  let clearUsageArmed = false;
  let usageNoticeTimer = null;

  function showUsageNotice(message) {
    if (!dom.usageNotice) return;
    if (usageNoticeTimer !== null) {
      clearTimeout(usageNoticeTimer);
      usageNoticeTimer = null;
    }
    dom.usageNotice.textContent = message;
    dom.usageNotice.hidden = false;
    usageNoticeTimer = setTimeout(() => {
      usageNoticeTimer = null;
      if (dom.usageNotice) {
        dom.usageNotice.hidden = true;
        dom.usageNotice.textContent = '';
      }
    }, 3500);
  }

  function disarmClearUsageConfirm() {
    if (clearUsageConfirmTimer !== null) {
      clearTimeout(clearUsageConfirmTimer);
      clearUsageConfirmTimer = null;
    }
    if (clearUsageArmed) {
      clearUsageArmed = false;
      if (dom.clearUsageBtn) {
        dom.clearUsageBtn.textContent = strings.usageClearButton;
        dom.clearUsageBtn.classList.remove('is-confirming');
      }
    }
  }

  let singleKeyLoopEnabled = readSingleKeyLoopPref(safeStorage);

  function syncSingleKeyLoopUi() {
    if (dom.shortcutsHint) {
      const hintText = singleKeyLoopEnabled
        ? strings.shortcutsHint
        : strings.shortcutsHintNoSingleL;
      dom.shortcutsHint.textContent = hintText;
      dom.shortcutsHint.title = hintText;
    }
    if (dom.singleKeyLoopBtn) {
      dom.singleKeyLoopBtn.setAttribute('aria-pressed', String(singleKeyLoopEnabled));
      dom.singleKeyLoopBtn.textContent = singleKeyLoopEnabled
        ? strings.singleKeyLoopOn
        : strings.singleKeyLoopOff;
      dom.singleKeyLoopBtn.title = strings.singleKeyLoopTitle;
    }
  }

  // Populate static localized text from strings.js
  document.title = strings.beatblocksTitle;
  dom.homeLink.textContent = strings.homeLinkLabel;
  dom.logo.textContent = strings.bbLogoText;
  dom.challengeLabel.textContent = strings.challengeLabel;
  dom.speedLabel.textContent = strings.speedLabel;
  if (dom.measuresLabel) {
    dom.measuresLabel.textContent = strings.measuresLabel;
  }
  dom.deleteBtn.textContent = strings.deleteButton;
  dom.deleteBtn.title = strings.deleteButtonTitle;
  dom.resetBtn.textContent = strings.resetButton;
  dom.storageNoticeText.textContent = strings.storageBlockedNotice;
  dom.starterNoticeText.textContent = strings.starterUpdatedNotice;
  dom.starterResetBtn.textContent = strings.resetUpdatedButton;
  dom.starterDismissBtn.textContent = strings.dismissButton;
  syncSingleKeyLoopUi();
  dom.blocklyDiv?.parentElement?.setAttribute('aria-label', strings.editorAriaLabel);
  dom.timelinePanel?.setAttribute('aria-label', strings.timelineAriaLabel);
  dom.viewToggleGroup?.setAttribute('aria-label', strings.viewToggleAriaLabel);
  if (dom.viewTimelineBtn) {
    dom.viewTimelineBtn.textContent = strings.viewTimelineLabel;
  }
  if (dom.viewPatternBtn) {
    dom.viewPatternBtn.textContent = strings.viewPatternGridLabel;
  }
  if (dom.saveJsonBtn) {
    dom.saveJsonBtn.textContent = strings.saveWorkspaceJsonButton;
    dom.saveJsonBtn.title = strings.saveWorkspaceJsonTitle;
  }
  if (dom.loadJsonBtn) {
    dom.loadJsonBtn.textContent = strings.loadWorkspaceJsonButton;
    dom.loadJsonBtn.title = strings.loadWorkspaceJsonTitle;
  }
  if (dom.undoLoadBtn) {
    dom.undoLoadBtn.textContent = strings.undoLoadWorkspaceButton;
  }
  if (dom.playBattleBtn) {
    dom.playBattleBtn.textContent = strings.playInBeatBattleButton;
    dom.playBattleBtn.title = strings.playInBeatBattleTitle;
  }
  if (dom.accompLabel) {
    dom.accompLabel.textContent = strings.bbAccompLabel;
  }
  if (dom.accompVolLabel) {
    dom.accompVolLabel.textContent = strings.bbAccompVolLabel;
  }
  if (dom.accompVolInput) {
    dom.accompVolInput.setAttribute('aria-label', strings.bbAccompVolAria);
  }
  if (dom.accompSuggestedBtn) {
    dom.accompSuggestedBtn.textContent = strings.bbAccompSuggestedBtn;
  }
  if (dom.triggerPadsStrip) {
    dom.triggerPadsStrip.setAttribute('aria-label', strings.triggerPadsAriaLabel);
  }
  if (dom.triggerPadsLabel) {
    dom.triggerPadsLabel.textContent = strings.triggerPadsLabel;
  }
  if (dom.accompSelect) {
    dom.accompSelect.setAttribute('aria-label', strings.bbAccompSelectLabel);
    populateAccompanimentSelect(dom.accompSelect, {
      catalog: ACCOMPANIMENT_CATALOG,
      offLabel: strings.bbAccompOffOption,
      categoryLabels: strings.accompCategoryLabels,
      formatOptionLabel: (piece) => `${piece.title} (${piece.measures}m)`,
    });
  }
  if (dom.exportUsageBtn) {
    dom.exportUsageBtn.textContent = strings.usageExportButton;
    dom.exportUsageBtn.title = strings.usageExportTitle;
  }
  if (dom.clearUsageBtn) {
    dom.clearUsageBtn.textContent = strings.usageClearButton;
    dom.clearUsageBtn.title = strings.usageClearTitle;
  }
  if (dom.helpBtn) {
    dom.helpBtn.setAttribute('aria-label', strings.helpButtonLabel);
    dom.helpBtn.title = strings.helpButtonLabel;
  }
  if (dom.helpTitle) dom.helpTitle.textContent = strings.bbHelpTitle;
  if (dom.helpSubtitle) dom.helpSubtitle.textContent = strings.bbHelpSubtitle;
  if (dom.helpCloseBtn) dom.helpCloseBtn.setAttribute('aria-label', strings.battleCloseLabel);
  if (dom.helpBlocksHeading) dom.helpBlocksHeading.textContent = strings.bbHelpBlocksHeading;
  if (dom.helpBlocksDesc) dom.helpBlocksDesc.textContent = strings.bbHelpBlocksDesc;
  if (dom.helpPlaybackHeading) dom.helpPlaybackHeading.textContent = strings.bbHelpPlaybackHeading;
  if (dom.helpPlaybackDesc) dom.helpPlaybackDesc.textContent = strings.bbHelpPlaybackDesc;
  if (dom.helpTimelineHeading) dom.helpTimelineHeading.textContent = strings.bbHelpTimelineHeading;
  if (dom.helpTimelineDesc) dom.helpTimelineDesc.textContent = strings.bbHelpTimelineDesc;
  if (dom.helpBridgeHeading) dom.helpBridgeHeading.textContent = strings.bbHelpBridgeHeading;
  if (dom.helpBridgeDesc) dom.helpBridgeDesc.textContent = strings.bbHelpBridgeDesc;

  const beatBlocksTourSteps = [
    {
      id: 'bb-challenge',
      title: strings.bbTourStep1Title,
      body: strings.bbTourStep1Body,
      targetSelector: '#bbChallengeSelect',
      interactive: true,
    },
    {
      id: 'bb-blocks',
      title: strings.bbTourStep2Title,
      body: strings.bbTourStep2Body,
      targetSelector: '#blocklyDiv',
      interactive: true,
    },
    {
      id: 'bb-run',
      title: strings.bbTourStep3Title,
      body: strings.bbTourStep3Body,
      targetSelector: '#bbRunBtn',
      interactive: true,
    },
    {
      id: 'bb-timeline',
      title: strings.bbTourStep4Title,
      body: strings.bbTourStep4Body,
      targetSelector: '#bbTimelinePanel',
      interactive: false,
    },
    {
      id: 'bb-bridge',
      title: strings.bbTourStep5Title,
      body: strings.bbTourStep5Body,
      targetSelector: ['#bbWorkspaceIoGroup', '#bbPlayBattleBtn'],
      interactive: false,
    },
  ];

  const tutorialOverlay = createTutorialOverlay({
    surfaceId: 'beatblocks',
    storage: safeStorage,
    strings,
    steps: beatBlocksTourSteps,
    bottomOffset: '12px',
    focusRestoreEl: dom.helpBtn,
    autoOpen: true,
  });

  let isHelpModalOpen = false;

  function closeHelpModal({ restoreFocus = false } = {}) {
    if (!isHelpModalOpen) return;
    isHelpModalOpen = false;
    if (dom.helpOverlay) dom.helpOverlay.hidden = true;
    if (dom.app) dom.app.inert = false;
    tutorialOverlay.setSuspended(false);
    if (restoreFocus) dom.helpBtn?.focus();
  }

  function openHelpModal() {
    closeSpeedPopover();
    isHelpModalOpen = true;
    if (dom.helpOverlay) dom.helpOverlay.hidden = false;
    if (dom.app) dom.app.inert = true;
    tutorialOverlay.setSuspended(true);
    dom.helpCloseBtn?.focus();
  }

  const helpMenu = createHelpMenu({
    triggerEl: dom.helpBtn,
    strings,
    quickGuideLabel: strings.helpMenuQuickGuide,
    howToPlayLabel: strings.helpMenuHowToPlay,
    diagnosticsLabel: strings.hostDiagMenuLabel,
    onQuickGuide() {
      openHelpModal();
    },
    onHowToPlay() {
      closeHelpModal();
      tutorialOverlay.open({ stepIndex: 0, forceExpand: true });
    },
    onDiagnostics() {
      hostChrome?.openDiagnostics();
    },
  });

  hostChrome = mountHostChrome({
    onDiagnosticsVisibilityChange: (visible) => {
      helpMenu.setDiagnosticsVisible(visible);
    },
    safeStorage,
    strings,
  });

  dom.helpCloseBtn?.addEventListener('click', () => closeHelpModal({ restoreFocus: true }));
  dom.helpOverlay?.addEventListener('click', (e) => {
    if (e.target === dom.helpOverlay) {
      closeHelpModal({ restoreFocus: true });
    }
  });

  // Populate challenge selector grouped cleanly by lesson stage (I2, optional I3, Lesson 4 Effects, Accompany stretch, and Open Studio)
  const i3Enabled = isI3StageEnabled();
  const challengeGroups = [{ label: strings.challengeGroupI2, items: I2_CHALLENGES }];
  if (i3Enabled) {
    challengeGroups.push({ label: strings.challengeGroupI3, items: I3_CHALLENGES });
  }
  challengeGroups.push({ label: strings.challengeGroupEffects, items: EFFECTS_CHALLENGES });
  challengeGroups.push({ label: strings.challengeGroupTriggers, items: TRIGGERS_CHALLENGES });
  challengeGroups.push({ label: strings.challengeGroupAccompany, items: ACCOMPANIMENT_CHALLENGES });
  challengeGroups.push({ label: strings.challengeGroupOpenStudio, items: [OPEN_STUDIO_CHALLENGE] });
  const visibleChallenges = challengeGroups.flatMap((g) => g.items);
  for (const group of challengeGroups) {
    const optgroup = document.createElement('optgroup');
    optgroup.label = group.label;
    for (const ch of group.items) {
      const opt = document.createElement('option');
      opt.value = ch.id;
      opt.textContent = getChallengeTitle(ch);
      optgroup.appendChild(opt);
    }
    dom.challengeSelect.appendChild(optgroup);
  }

  // Build Visual BPM-Pulse Speed Dropdown Popover
  const speedCards = new Map();
  const speedCardList = [];
  let isSpeedOpen = false;
  const speedNameById = {
    slow: strings.speedSlow,
    medium: strings.speedMedium,
    fast: strings.speedFast,
  };
  const speedDescById = {
    slow: strings.bbSpeedDescSlow,
    medium: strings.bbSpeedDescMedium,
    fast: strings.bbSpeedDescFast,
  };

  function createSpeedPulseTrack(bpm) {
    const track = document.createElement('div');
    track.className = 'bb-speed-pulse-track';
    track.setAttribute('aria-hidden', 'true');
    const safeBpm = Number.isFinite(bpm) && bpm > 0 ? bpm : 60;
    const beatDurSec = 60 / safeBpm;
    const measureDurSec = beatDurSec * 4;
    track.style.setProperty('--bb-beat-dur', `${beatDurSec.toFixed(4)}s`);
    track.style.setProperty('--bb-measure-dur', `${measureDurSec.toFixed(4)}s`);
    for (let i = 0; i < 4; i += 1) {
      const dot = document.createElement('span');
      dot.className = i === 0 ? 'bb-speed-pulse-dot is-downbeat' : 'bb-speed-pulse-dot';
      dot.style.setProperty('--bb-dot-idx', String(i));
      track.appendChild(dot);
    }
    return track;
  }

  function closeSpeedPopover({ restoreFocus = false } = {}) {
    if (!isSpeedOpen) return;
    isSpeedOpen = false;
    if (dom.speedPopover) dom.speedPopover.hidden = true;
    dom.speedBtn?.setAttribute('aria-expanded', 'false');
    tutorialOverlay.setSuspended(isHelpModalOpen);
    if (restoreFocus) dom.speedBtn?.focus();
  }

  function openSpeedPopover() {
    if (!dom.speedPopover || !dom.speedBtn) return;
    isSpeedOpen = true;
    dom.speedPopover.hidden = false;
    dom.speedBtn.setAttribute('aria-expanded', 'true');
    tutorialOverlay.setSuspended(true);
    const activeId = scheduler?.getSpeedId?.() ?? DEFAULT_SPEED_ID;
    const targetCard = speedCards.get(activeId) ?? speedCardList[0];
    targetCard?.focus?.();
  }

  if (dom.speedPopover) {
    dom.speedPopover.innerHTML = '';
    const hintEl = document.createElement('div');
    hintEl.className = 'bb-speed-popover-hint';
    hintEl.textContent = strings.bbSpeedPickerHint;
    dom.speedPopover.appendChild(hintEl);

    const listEl = document.createElement('div');
    listEl.className = 'bb-speed-cards';
    listEl.setAttribute('role', 'listbox');
    listEl.setAttribute('aria-labelledby', 'bbSpeedLabel');

    for (const id of SPEED_ORDER) {
      const preset = SPEED_PRESETS[id];
      if (!preset) continue;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'bb-speed-card';
      card.setAttribute('role', 'option');
      card.setAttribute('aria-selected', 'false');
      card.dataset.speedId = id;

      const copy = document.createElement('div');
      copy.className = 'bb-speed-card-copy';

      const head = document.createElement('div');
      head.className = 'bb-speed-card-head';

      const nameEl = document.createElement('strong');
      nameEl.className = 'bb-speed-card-name';
      nameEl.textContent = speedNameById[id] ?? id;

      const bpmPill = document.createElement('span');
      bpmPill.className = 'bb-speed-bpm-pill';
      bpmPill.textContent = formatString(strings.speedBpmSecondary, { bpm: preset.bpm });

      head.appendChild(nameEl);
      head.appendChild(bpmPill);

      const descEl = document.createElement('p');
      descEl.className = 'bb-speed-card-desc';
      descEl.textContent = speedDescById[id] ?? '';

      copy.appendChild(head);
      copy.appendChild(descEl);

      const pulseWrap = document.createElement('div');
      pulseWrap.className = 'bb-speed-card-pulse';
      pulseWrap.appendChild(createSpeedPulseTrack(preset.bpm));

      card.appendChild(copy);
      card.appendChild(pulseWrap);
      card.addEventListener('click', () => {
        disarmResetConfirm();
        scheduler.setSpeed(id);
        safeStorage.setItem(SPEED_PREF_KEY, id);
        closeSpeedPopover({ restoreFocus: true });
      });

      listEl.appendChild(card);
      speedCards.set(id, card);
      speedCardList.push(card);
    }

    dom.speedPopover.appendChild(listEl);

    dom.speedPopover.addEventListener('keydown', (e) => {
      if (!isSpeedOpen) return;
      const idx = speedCardList.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        e.preventDefault();
        const next = speedCardList[(idx + 1 + speedCardList.length) % speedCardList.length];
        next?.focus();
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const prev = speedCardList[(idx - 1 + speedCardList.length) % speedCardList.length];
        prev?.focus();
      } else if (e.key === 'Home') {
        e.preventDefault();
        speedCardList[0]?.focus();
      } else if (e.key === 'End') {
        e.preventDefault();
        speedCardList[speedCardList.length - 1]?.focus();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeSpeedPopover({ restoreFocus: true });
      }
    });

    const speedBlockEl = dom.speedBtn?.closest?.('.bb-speed-block') ?? dom.speedPopover;
    let speedPointerDownInside = false;
    speedBlockEl?.addEventListener('pointerdown', () => {
      speedPointerDownInside = true;
    });
    const clearSpeedPointerDown = () => {
      speedPointerDownInside = false;
    };
    window.addEventListener('pointerup', clearSpeedPointerDown);
    window.addEventListener('pointercancel', clearSpeedPointerDown);
    speedBlockEl?.addEventListener('focusout', () => {
      if (!isSpeedOpen) return;
      setTimeout(() => {
        if (!isSpeedOpen || speedPointerDownInside) return;
        const active = document.activeElement;
        if (active && (dom.speedPopover.contains(active) || dom.speedBtn?.contains(active))) {
          return;
        }
        closeSpeedPopover();
      }, 0);
    });
    window.addEventListener('blur', () => {
      speedPointerDownInside = false;
      if (isSpeedOpen) closeSpeedPopover();
    });
  }

  function syncSpeedUi(speedId = DEFAULT_SPEED_ID) {
    const activePreset = SPEED_PRESETS[speedId] ?? SPEED_PRESETS[DEFAULT_SPEED_ID];
    if (dom.speedBtnName) {
      dom.speedBtnName.textContent = speedNameById[speedId] ?? speedId;
    }
    if (dom.speedBtnBpm && activePreset) {
      dom.speedBtnBpm.textContent = formatString(strings.speedBpmSecondary, { bpm: activePreset.bpm });
    }
    if (dom.speedBtnPulse && activePreset?.bpm) {
      dom.speedBtnPulse.style.setProperty('--bb-beat-dur', `${(60 / activePreset.bpm).toFixed(4)}s`);
    }
    for (const [id, card] of speedCards.entries()) {
      card.setAttribute('aria-selected', String(id === speedId));
    }
  }

  // Populate Open Studio 1..4 measure buttons
  const measureButtons = new Map();
  if (dom.measuresBtns) {
    for (let m = 1; m <= MAX_MEASURES; m += 1) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bb-measure-btn';
      btn.dataset.measures = String(m);
      btn.textContent = String(m);
      btn.setAttribute('aria-pressed', 'false');
      btn.setAttribute(
        'aria-label',
        m === 1
          ? formatString(strings.measureOptionAria, { n: m })
          : formatString(strings.measureOptionAriaPlural, { n: m }),
      );
      dom.measuresBtns.appendChild(btn);
      measureButtons.set(m, btn);
    }
  }

  // Storage notice binding
  function syncStorageNotice(isPersistent) {
    dom.storageNotice.hidden = Boolean(isPersistent);
  }
  syncStorageNotice(safeStorage.isPersistent());
  safeStorage.subscribe(syncStorageNotice);

  // Timeline view
  let workspace = null;
  let keyboardNav = null;
  let currentChallenge = null;
  let openStudioMeta = loadOpenStudioMeta(safeStorage);
  let lastEvaluation = null;
  let suppressWorkspaceEvents = false;
  let activeHighlightedBlockIds = new Set();
  let overflowHighlightedBlockId = null;
  let selectedBlockId = null;

  let activeRightView = 'timeline';
  let lastStepFloat = -1;
  let workspaceNoticeTimer = null;
  let preImportRestoreSnapshot = null;
  let hasDuplicateTriggerNotice = false;
  let pendingBattleNavTimer = null;

  function showWorkspaceNotice(message, tone = 'info', autoClearMs = 4500, { allowUndo = false } = {}) {
    if (!dom.workspaceNotice || !dom.workspaceNoticeText) return;
    if (workspaceNoticeTimer !== null) {
      clearTimeout(workspaceNoticeTimer);
      workspaceNoticeTimer = null;
    }
    dom.workspaceNotice.classList.remove('is-info', 'is-error');
    if (!message) {
      dom.workspaceNotice.setAttribute('role', 'status');
      dom.workspaceNotice.hidden = true;
      dom.workspaceNoticeText.textContent = '';
      if (dom.undoLoadBtn) dom.undoLoadBtn.hidden = true;
      return;
    }
    dom.workspaceNotice.setAttribute('role', tone === 'error' ? 'alert' : 'status');
    dom.workspaceNotice.classList.add(tone === 'error' ? 'is-error' : 'is-info');
    dom.workspaceNoticeText.textContent = message;
    if (dom.undoLoadBtn) {
      dom.undoLoadBtn.hidden = !(allowUndo && preImportRestoreSnapshot);
    }
    dom.workspaceNotice.hidden = false;
    if (autoClearMs > 0) {
      workspaceNoticeTimer = setTimeout(() => {
        workspaceNoticeTimer = null;
        if (dom.workspaceNotice && dom.workspaceNoticeText) {
          dom.workspaceNotice.hidden = true;
          dom.workspaceNoticeText.textContent = '';
          dom.workspaceNotice.classList.remove('is-info', 'is-error');
          if (dom.undoLoadBtn) dom.undoLoadBtn.hidden = true;
        }
      }, autoClearMs);
    }
  }

  function isSandboxChallengeActive(ch = currentChallenge) {
    return Boolean(ch && ch.kind === 'sandbox');
  }

  function getEffectiveMeasures(evalResult) {
    if (isSandboxChallengeActive()) {
      return Math.min(MAX_MEASURES, Math.max(1, evalResult?.measures ?? 1, openStudioMeta.measures));
    }
    return Math.max(1, evalResult?.measures ?? 1);
  }

  function syncOpenStudioControls() {
    const sandbox = isSandboxChallengeActive();
    if (dom.measuresGroup) {
      dom.measuresGroup.hidden = !sandbox;
    }
    if (dom.workspaceIoGroup) {
      dom.workspaceIoGroup.hidden = !sandbox;
    }
    for (const [m, btn] of measureButtons.entries()) {
      btn.setAttribute('aria-pressed', String(m === openStudioMeta.measures));
    }
  }

  function selectWorkspaceBlockById(blockId) {
    const block = workspace?.getBlockById(blockId);
    if (!block) return;
    if (typeof Blockly.common?.setSelected === 'function') {
      Blockly.common.setSelected(block);
    } else {
      block.select?.();
    }
  }

  const timeline = createTimelineView(dom.timelineMount ?? dom.timelinePanel, strings, {
    onSpanSelect: selectWorkspaceBlockById,
    onPinSelect: selectWorkspaceBlockById,
  });
  const patternView = dom.patternMount ? createPatternView(dom.patternMount, strings) : null;

  function setActiveRightView(mode) {
    activeRightView = mode === 'pattern' && patternView ? 'pattern' : 'timeline';
    const isPattern = activeRightView === 'pattern';
    if (dom.timelineMount) dom.timelineMount.hidden = isPattern;
    if (dom.patternMount) dom.patternMount.hidden = !isPattern;
    if (dom.viewTimelineBtn) dom.viewTimelineBtn.setAttribute('aria-pressed', String(!isPattern));
    if (dom.viewPatternBtn) dom.viewPatternBtn.setAttribute('aria-pressed', String(isPattern));

    if (isPattern) {
      timeline.setPlayhead(-1);
      patternView?.setPlayhead(scheduler?.isPlaying() ? lastStepFloat : -1);
    } else {
      patternView?.setPlayhead(-1);
      timeline.setPlayhead(scheduler?.isPlaying() ? lastStepFloat : -1);
    }
  }

  // Prefetch Kit A WAV bytes in background without creating an AudioContext pre-gesture
  let prefetchedKitA = null;
  const prefetchKitAPromise = prefetchKitBuffers('kitA')
    .then((buffers) => {
      prefetchedKitA = buffers;
      return buffers;
    })
    .catch(() => null);

  // Audio context (created/resumed lazily on user gesture) + 25 ms scheduler
  let audioCtx = null;
  let mixer = null;
  let kit = null;
  let accompSynth = null;
  let selectedAccompId = '';
  let bbAccompVolume = 0.7;
  let muted = false;
  let currentTheme = loadThemeFromStorage(safeStorage);
  const reducedMotion = loadReducedMotionPref(safeStorage);
  document.documentElement.dataset.reducedMotion = reducedMotion ? 'true' : 'false';
  if (dom.app) {
    dom.app.dataset.reducedMotion = reducedMotion ? 'true' : 'false';
  }

  function syncMuteUi() {
    if (!dom.muteBtn) return;
    dom.muteBtn.textContent = muted ? '🔇' : '🔊';
    dom.muteBtn.setAttribute('aria-pressed', String(muted));
    dom.muteBtn.setAttribute('aria-label', strings.bbMute);
    dom.muteBtn.title = muted ? strings.bbMuted : strings.bbMute;
  }

  function applyTheme(nextTheme) {
    currentTheme = nextTheme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = currentTheme;
    if (document.body) document.body.dataset.theme = currentTheme;
    if (dom.app) dom.app.dataset.theme = currentTheme;
    if (dom.themeBtn) {
      dom.themeBtn.textContent =
        currentTheme === 'light' ? strings.pgThemeToDark : strings.pgThemeToLight;
      dom.themeBtn.title = strings.pgThemeToggleTitle;
      dom.themeBtn.setAttribute('aria-pressed', String(currentTheme === 'light'));
    }
    if (workspace && typeof workspace.setTheme === 'function') {
      workspace.setTheme(getBlocklyTheme(Blockly, currentTheme));
    }
  }

  applyTheme(currentTheme);
  syncMuteUi();

  function ensureKitAndMixer(ctx) {
    if (!mixer) {
      mixer = createAudioMixer(ctx, { stereoSpread: 0 });
      mixer.setMuted(muted);
    }
    if (!kit) {
      kit = createSampleKit(ctx, {
        kitId: 'kitA',
        destination: mixer.getChannelInput('A'),
        prefetchedBuffers: prefetchedKitA ?? prefetchKitAPromise,
      });
    }
    return kit;
  }

  function ensureAccompSynth(ctx) {
    if (!accompSynth && ctx) {
      accompSynth = createAccompanimentSynth(ctx, { volume: bbAccompVolume, muted });
    }
    return accompSynth;
  }

  function ensureAudioContext() {
    if (!audioCtx) {
      const AudioContextCtor = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AudioContextCtor) {
        throw new Error('Web Audio API is unavailable in this browser.');
      }
      audioCtx = new AudioContextCtor();
      ensureKitAndMixer(audioCtx);
    }
    if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function applyBlockClass(blockId, className, active) {
    const block = workspace?.getBlockById(blockId);
    const svgRoot = block?.getSvgRoot?.();
    if (svgRoot && svgRoot.classList) {
      svgRoot.classList.toggle(className, active);
    }
  }

  function clearPlaybackBlockHighlights() {
    for (const id of activeHighlightedBlockIds) {
      applyBlockClass(id, 'bb-block-playing', false);
    }
    activeHighlightedBlockIds.clear();
  }

  function setPlaybackBlockHighlights(nextIds) {
    const nextSet = new Set(nextIds);
    for (const oldId of activeHighlightedBlockIds) {
      if (!nextSet.has(oldId)) {
        applyBlockClass(oldId, 'bb-block-playing', false);
      }
    }
    for (const newId of nextSet) {
      if (!activeHighlightedBlockIds.has(newId)) {
        applyBlockClass(newId, 'bb-block-playing', true);
      }
    }
    activeHighlightedBlockIds = nextSet;
  }

  function setOverflowHighlight(blockId) {
    if (overflowHighlightedBlockId && overflowHighlightedBlockId !== blockId) {
      applyBlockClass(overflowHighlightedBlockId, 'bb-block-overflow', false);
    }
    overflowHighlightedBlockId = blockId ?? null;
    if (overflowHighlightedBlockId) {
      applyBlockClass(overflowHighlightedBlockId, 'bb-block-overflow', true);
    }
  }

  const scheduler = createScheduler({
    getAudioContext: ensureAudioContext,
    getKit: (ctx) => (ctx ? ensureKitAndMixer(ctx) : kit),
    getAccompanimentSynth: ensureAccompSynth,
    resumeAnchor: 'absolute',
    onFrame({ stepFloat, activeBlockIds, activeTriggers, accompMeasure, accompTotalMeasures }) {
      lastStepFloat = stepFloat;
      if (activeRightView === 'pattern' && patternView) {
        patternView.setPlayhead(stepFloat);
      } else {
        timeline.setPlayhead(stepFloat);
        timeline.setTriggerPlayheads(activeTriggers);
      }
      setPlaybackBlockHighlights(activeBlockIds);
      syncAccompMeasureBadge(accompMeasure, accompTotalMeasures);
    },
    onStateChange(state) {
      if (state.reason === 'visibility_hidden') {
        mixer?.stopAll?.();
        accompSynth?.stopAll?.();
      }
      dom.runBtn.textContent = state.playing ? strings.stopButton : strings.runButton;
      dom.runBtn.classList.toggle('is-playing', state.playing);
      dom.runBtn.setAttribute('aria-pressed', String(state.playing));

      dom.loopBtn.setAttribute('aria-pressed', String(state.loop));
      dom.loopBtn.textContent = `${strings.loopLabel}: ${state.loop ? strings.loopRepeatState : strings.loopOnceState}`;

      syncSpeedUi(state.speedId);
      syncTriggerPadsUi(scheduler.getTriggerStates());
    },
    onTriggerStateChange(triggerStates) {
      syncTriggerPadsUi(triggerStates);
      timeline.setTriggerStates(triggerStates);
    },
    onStop(reason) {
      if (reason !== 'ended') {
        mixer?.stopAll?.();
        accompSynth?.stopAll?.();
      }
      lastStepFloat = -1;
      timeline.setPlayhead(-1);
      timeline.setTriggerPlayheads(null);
      timeline.setTriggerStates(scheduler.getTriggerStates());
      patternView?.setPlayhead(-1);
      clearPlaybackBlockHighlights();
      syncAccompMeasureBadge(0, 0);
      syncTriggerPadsUi(scheduler.getTriggerStates());
      if (reason === 'audio_blocked') {
        dom.statusPill.classList.remove('is-match', 'is-not-yet', 'is-overflow');
        dom.statusPill.classList.add('is-overflow');
        dom.statusPill.textContent = strings.audioBlockedNotice;
      }
    },
  });

  function challengeSupportsTriggers(challenge = currentChallenge) {
    return Boolean(challenge?.toolboxBlocks?.includes?.(FROZEN_BLOCK_IDS.WHEN_TRIGGERED));
  }

  function syncTriggerPadsUi(triggerStates = scheduler.getTriggerStates()) {
    const supported = challengeSupportsTriggers();
    if (dom.triggerPadsStrip) {
      dom.triggerPadsStrip.hidden = !supported;
    }
    if (!supported) return;

    const activeTriggers = lastEvaluation?.ok ? (lastEvaluation.evalResult?.triggers ?? []) : [];
    const byId = new Map(activeTriggers.map((t) => [String(t.id), t]));

    for (const id of TRIGGER_IDS) {
      const ref = dom.triggerPadBtns.get(id);
      if (!ref?.btn) continue;
      const trig = byId.get(id) ?? null;
      const schedState = triggerStates?.[id]?.state ?? 'idle';

      if (!trig) {
        ref.btn.disabled = true;
        ref.btn.setAttribute('aria-pressed', 'false');
        ref.btn.dataset.state = 'empty';
        ref.btn.classList.remove('is-available', 'is-armed', 'is-playing');
        if (ref.stateEl) ref.stateEl.textContent = strings.triggerPadStateEmpty;
        if (ref.modeEl) {
          ref.modeEl.hidden = true;
          ref.modeEl.textContent = '';
        }
        const emptyLabel = formatString(strings.triggerPadEmptyAriaLabel, { id });
        ref.btn.setAttribute('aria-label', emptyLabel);
        ref.btn.title = emptyLabel;
      } else {
        ref.btn.disabled = false;
        const isPressed = schedState === 'armed' || schedState === 'playing';
        ref.btn.setAttribute('aria-pressed', String(isPressed));
        ref.btn.dataset.state = schedState === 'idle' ? 'ready' : schedState;
        ref.btn.classList.add('is-available');
        ref.btn.classList.toggle('is-armed', schedState === 'armed');
        ref.btn.classList.toggle('is-playing', schedState === 'playing');

        const stateText =
          schedState === 'armed'
            ? strings.triggerPadStateArmed
            : schedState === 'playing'
              ? strings.triggerPadStatePlaying
              : strings.triggerPadStateReady;
        const modeShort =
          trig.startMode === 'immediately'
            ? strings.triggerPadModeShortImmediate
            : strings.triggerPadModeShortNextMeasure;
        const modeFull =
          trig.startMode === 'immediately'
            ? strings.triggerPadModeImmediate
            : strings.triggerPadModeNextMeasure;

        if (ref.stateEl) ref.stateEl.textContent = stateText;
        if (ref.modeEl) {
          ref.modeEl.hidden = false;
          ref.modeEl.textContent = modeShort;
        }
        const aria = formatString(strings.triggerPadAriaLabel, {
          id,
          mode: modeFull,
          state: stateText,
        });
        ref.btn.setAttribute('aria-label', aria);
        ref.btn.title = aria;
      }
    }
  }

  function fireTriggerPad(triggerId, { allowStart = true } = {}) {
    const id = String(triggerId ?? '');
    if (!challengeSupportsTriggers()) return false;
    if (pendingEvalRafId !== null) {
      cancelPendingEvalRaf();
      evaluateAndRender();
    }
    const triggers = lastEvaluation?.ok ? (lastEvaluation.evalResult?.triggers ?? []) : [];
    const trig = triggers.find((t) => String(t.id) === id);
    if (!trig || trig.overflow || trig.length <= 0) {
      return false;
    }

    if (!scheduler.isPlaying()) {
      if (!allowStart) {
        return false;
      }
      toggleRun();
      if (!scheduler.isPlaying()) {
        return false;
      }
      if (
        trig.startMode === 'next_measure' &&
        !scheduler.getLoop() &&
        scheduler.getTotalSteps() <= 16
      ) {
        showWorkspaceNotice(strings.triggerPressRunNotice, 'info', 3500);
        return true;
      }
    }

    const ok = scheduler.triggerPattern(id, trig, { startMode: trig.startMode });
    if (ok) {
      syncTriggerPadsUi(scheduler.getTriggerStates());
      timeline.setTriggerStates(scheduler.getTriggerStates());
    } else if (trig.startMode === 'next_measure' && !scheduler.getLoop()) {
      showWorkspaceNotice(strings.triggerPressRunNotice, 'info', 3500);
    }
    return ok;
  }

  function syncAccompMeasureBadge(currentMeasure = 0, totalMeasures = 0) {
    if (!dom.accompMeasureBadge) return;
    const piece = getAccompanimentPieceById(selectedAccompId);
    let nextText;
    if (!piece) {
      nextText = strings.bbAccompMeasureOff;
    } else if (scheduler.isPlaying() && currentMeasure > 0 && totalMeasures > 0) {
      nextText = formatString(strings.bbAccompMeasureLive, {
        current: currentMeasure,
        total: totalMeasures,
      });
    } else {
      nextText = formatString(strings.bbAccompMeasureReady, {
        total: piece.measures,
      });
    }
    if (dom.accompMeasureBadge.textContent !== nextText) {
      dom.accompMeasureBadge.textContent = nextText;
    }
  }

  function syncBeatBlocksAccompUi() {
    const piece = getAccompanimentPieceById(selectedAccompId);
    if (dom.accompSelect) {
      dom.accompSelect.value = piece ? piece.id : '';
    }
    if (dom.accompVolInput) {
      dom.accompVolInput.disabled = !piece;
      dom.accompVolInput.value = String(Math.round(bbAccompVolume * 100));
    }
    const suggested = currentChallenge?.suggestedAccompanimentId
      ? getAccompanimentPieceById(currentChallenge.suggestedAccompanimentId)
      : null;
    if (dom.accompSuggestedBtn) {
      const showSuggested = Boolean(suggested && selectedAccompId !== suggested.id);
      dom.accompSuggestedBtn.hidden = !showSuggested;
      if (suggested) {
        dom.accompSuggestedBtn.title = formatString(strings.bbAccompSuggestedTitle, {
          title: suggested.title,
        });
      }
    }
    syncAccompMeasureBadge(0, piece?.measures ?? 0);
  }

  function getEffectiveBeatBlocksSwing(programEval = lastEvaluation) {
    if (programEval?.swing !== undefined && programEval?.swing !== null) {
      return programEval.swing;
    }
    const piece = getAccompanimentPieceById(selectedAccompId);
    return piece?.recommendedSwing ?? 'straight';
  }

  function setBeatBlocksAccompaniment(pieceId) {
    const piece = getAccompanimentPieceById(pieceId);
    selectedAccompId = piece ? piece.id : '';
    scheduler.setAccompaniment(piece);
    scheduler.setSwing(getEffectiveBeatBlocksSwing());
    syncBeatBlocksAccompUi();
  }

  // Load saved speed & loop prefs
  const savedSpeed = safeStorage.getItem(SPEED_PREF_KEY);
  scheduler.setSpeed(
    savedSpeed && Object.hasOwn(SPEED_PRESETS, savedSpeed) ? savedSpeed : DEFAULT_SPEED_ID,
  );
  scheduler.setLoop(safeStorage.getItem(LOOP_PREF_KEY) === 'true');

  // Remove "Delete N Blocks" bulk workspace context item so students don't accidentally wipe everything
  try {
    if (Blockly.ContextMenuRegistry?.registry?.getItem?.('workspaceDelete')) {
      Blockly.ContextMenuRegistry.registry.unregister('workspaceDelete');
    }
  } catch {
    // Ignore if optional registry entry is unavailable.
  }

  // Register optional @blockly/keyboard-navigation styles & flyout cursor BEFORE Blockly.inject()
  let keyboardPluginReady = false;
  if (globalThis.KeyboardNavigation) {
    try {
      globalThis.KeyboardNavigation.registerKeyboardNavigationStyles?.();
      globalThis.KeyboardNavigation.registerFlyoutCursor?.();
      keyboardPluginReady = true;
    } catch (err) {
      console.warn('KeyboardNavigation pre-inject registration failed; using page-level shortcuts.', err);
      keyboardPluginReady = false;
    }
  }

  // Inject Blockly workspace (flat flyout, sounds: false); defer Blockly WorkspaceAudio AudioContext before user gesture
  const savedChallenge = getChallengeById(safeStorage.getItem(ACTIVE_CHALLENGE_KEY));
  const initialChallenge =
    (savedChallenge && visibleChallenges.includes(savedChallenge) ? savedChallenge : null) ??
    I2_CHALLENGES[0];

  const hadOwnAudioCtx = Object.prototype.hasOwnProperty.call(globalThis, 'AudioContext');
  const origAudioCtx = globalThis.AudioContext;
  let maskedAudioCtx = false;
  if (!BLOCKLY_CONFIG.sounds && typeof origAudioCtx === 'function') {
    try {
      globalThis.AudioContext = undefined;
      maskedAudioCtx = globalThis.AudioContext === undefined;
    } catch {
      maskedAudioCtx = false;
    }
  }
  try {
    workspace = Blockly.inject(dom.blocklyDiv, {
      toolbox: buildFlatFlyoutToolbox(initialChallenge.toolboxBlocks),
      media: new URL(BLOCKLY_CONFIG.mediaPath, new URL('../../config.js', import.meta.url)).href,
      sounds: BLOCKLY_CONFIG.sounds,
      renderer: 'zelos',
      theme: getBlocklyTheme(Blockly, currentTheme),
      trashcan: true,
      maxInstances: {
        [FROZEN_BLOCK_IDS.WHEN_RUN]: 1,
      },
      scrollbars: true,
      move: {
        scrollbars: true,
        drag: true,
        wheel: true,
      },
      zoom: {
        controls: true,
        wheel: false,
        startScale: 0.95,
        maxScale: 1.4,
        minScale: 0.6,
      },
    });
  } finally {
    if (maskedAudioCtx) {
      if (hadOwnAudioCtx) {
        globalThis.AudioContext = origAudioCtx;
      } else {
        delete globalThis.AudioContext;
      }
    }
  }

  // Optional zero-build @blockly/keyboard-navigation plugin (time-boxed verification)
  let keyboardPluginActive = false;
  if (keyboardPluginReady && globalThis.KeyboardNavigation) {
    try {
      keyboardNav = new globalThis.KeyboardNavigation(workspace);
      keyboardPluginActive = true;
    } catch (err) {
      console.warn('KeyboardNavigation plugin failed to initialize; using page-level shortcuts.', err);
      keyboardNav?.dispose?.();
      keyboardNav = null;
      keyboardPluginActive = false;
    }
  }

  function getDeletableSelectedBlock() {
    const direct = Blockly.common?.getSelected?.();
    if (direct && typeof direct.isDeletable === 'function' && direct.isDeletable() && !direct.isInFlyout) {
      return direct;
    }
    if (selectedBlockId && workspace) {
      const remembered = workspace.getBlockById(selectedBlockId);
      if (remembered && typeof remembered.isDeletable === 'function' && remembered.isDeletable() && !remembered.isInFlyout) {
        return remembered;
      }
    }
    return null;
  }

  function updateDeleteButtonState() {
    const direct = Blockly.common?.getSelected?.();
    if (direct && !direct.isInFlyout) {
      selectedBlockId = direct.id;
    }
    dom.deleteBtn.disabled = !getDeletableSelectedBlock();
  }

  function syncSchedulerProgram(evalResult) {
    const fallbackSwing = getEffectiveBeatBlocksSwing(evalResult);
    if (!evalResult) {
      const fallbackMeasures = isSandboxChallengeActive()
        ? openStudioMeta.measures
        : (currentChallenge?.target?.measures ?? 1);
      scheduler.setProgram({ events: [], spans: [], measures: fallbackMeasures, swing: fallbackSwing });
      return;
    }
    const effectiveMeasures = isSandboxChallengeActive()
      ? getEffectiveMeasures(evalResult)
      : evalResult.measures;
    scheduler.setProgram(
      effectiveMeasures === evalResult.measures && evalResult.swing === fallbackSwing
        ? evalResult
        : { ...evalResult, measures: effectiveMeasures, swing: fallbackSwing },
    );
  }

  function renderStatusBanner(evaluation) {
    const pill = dom.statusPill;
    pill.classList.remove('is-match', 'is-not-yet', 'is-overflow');

    if (!evaluation.ok) {
      pill.textContent = strings.programErrorNotice;
      pill.classList.add('is-overflow');
      setOverflowHighlight(null);
      return;
    }

    if (evaluation.overflow) {
      pill.textContent =
        evaluation.overflow.reason === 'visit_budget'
          ? strings.overflowVisitBudget
          : strings.overflowMaxSteps;
      pill.classList.add('is-overflow');
      setOverflowHighlight(evaluation.overflow.blockId);
      return;
    }

    const trigOverflow = evaluation.evalResult?.triggers?.find((t) => Boolean(t?.overflow));
    if (trigOverflow) {
      pill.textContent = formatString(
        trigOverflow.overflow.reason === 'visit_budget'
          ? strings.triggerOverflowVisitBudget
          : strings.triggerOverflowMaxSteps,
        { id: trigOverflow.id },
      );
      pill.classList.add('is-overflow');
      setOverflowHighlight(trigOverflow.overflow.blockId);
      return;
    }

    setOverflowHighlight(null);

    const { evalResult, matchResult } = evaluation;
    if (isSandboxChallengeActive()) {
      const noteCount = Array.isArray(evalResult?.events) ? evalResult.events.length : 0;
      const evalMeasures = Math.max(1, evalResult?.measures ?? 1);
      const displayMeasures = getEffectiveMeasures(evalResult);
      const measuresText =
        displayMeasures === 1
          ? strings.sandboxMeasureSingular
          : formatString(strings.sandboxMeasurePlural, { n: displayMeasures });
      const notesText =
        noteCount === 1
          ? strings.sandboxNoteSingular
          : formatString(strings.sandboxNotePlural, { n: noteCount });
      const template =
        evalMeasures > openStudioMeta.measures
          ? strings.sandboxStatusExpandedSummary
          : strings.sandboxStatusSummary;
      pill.textContent = formatString(template, {
        measuresText,
        notesText,
      });
      return;
    }

    if (
      !evalResult ||
      (evalResult.spans.length === 0 &&
        evalResult.length === 0 &&
        (evalResult.triggers?.length ?? 0) === 0)
    ) {
      pill.textContent = strings.statusIdle;
      return;
    }

    if (matchResult?.matched) {
      pill.textContent = strings.statusMatch;
      pill.classList.add('is-match');
      return;
    }

    pill.classList.add('is-not-yet');
    const reason = matchResult?.reason;
    pill.textContent =
      reason && Object.hasOwn(STRUCTURAL_REQUIREMENT_STRINGS, reason)
        ? STRUCTURAL_REQUIREMENT_STRINGS[reason]
        : strings.statusNotYet;
  }

  let pendingLoadCount = 0;
  let pendingEvalRafId = null;
  let pendingPersistTimerId = null;
  let resetConfirmTimer = null;
  let resetArmed = false;
  let lastLoggedMatchKey = '';
  let wasMatchedVisual = false;

  function disarmResetConfirm() {
    if (resetConfirmTimer !== null) {
      clearTimeout(resetConfirmTimer);
      resetConfirmTimer = null;
    }
    if (resetArmed) {
      resetArmed = false;
      dom.resetBtn.textContent = strings.resetButton;
      dom.resetBtn.classList.remove('is-confirming');
    }
  }

  function cancelPendingEvalRaf() {
    if (pendingEvalRafId !== null && typeof globalThis.cancelAnimationFrame === 'function') {
      globalThis.cancelAnimationFrame(pendingEvalRafId);
    }
    pendingEvalRafId = null;
  }

  function cancelPendingPersistTimer() {
    if (pendingPersistTimerId !== null) {
      clearTimeout(pendingPersistTimerId);
      pendingPersistTimerId = null;
    }
  }

  function persistWorkspaceNow() {
    cancelPendingPersistTimer();
    if (!workspace || !currentChallenge) return;
    try {
      const workspaceJson = Blockly.serialization.workspaces.save(workspace);
      saveChallengeWorkspace(safeStorage, currentChallenge, workspaceJson, {
        preservePendingStarterUpdate: !dom.starterNotice.hidden,
      });
    } catch (err) {
      console.error('Failed to serialize workspace for storage:', err);
    }
  }

  function schedulePersistWorkspace() {
    cancelPendingPersistTimer();
    pendingPersistTimerId = setTimeout(() => {
      pendingPersistTimerId = null;
      persistWorkspaceNow();
    }, 120);
  }

  function scheduleEvaluateAndRender({ persist = false } = {}) {
    if (persist) {
      schedulePersistWorkspace();
    }
    if (typeof globalThis.requestAnimationFrame !== 'function') {
      evaluateAndRender();
      return;
    }
    if (pendingEvalRafId !== null) return;
    pendingEvalRafId = globalThis.requestAnimationFrame(() => {
      pendingEvalRafId = null;
      evaluateAndRender();
    });
  }

  function recordMatchOnceOutsideFrame(evaluation) {
    if (!currentChallenge || currentChallenge.kind === 'sandbox' || !currentChallenge.target) {
      return;
    }
    if (!evaluation?.ok || !evaluation.matchResult?.matched) return;
    const matchKey = `${currentChallenge.id}:${usageLogger.getSessionId()}`;
    if (lastLoggedMatchKey === matchKey) return;
    lastLoggedMatchKey = matchKey;
    const measures = evaluation?.evalResult?.measures ?? currentChallenge.target?.measures ?? 1;
    const stepElapsedCount = evaluation?.evalResult?.endStep ?? 0;
    usageLogger.logEvent({
      type: 'match',
      challengeId: currentChallenge.id,
      outcome: 'matched',
      measures,
      stepElapsedCount,
    });
    recordBeatBlocksStagePassed(safeStorage, currentChallenge.id);
    notifyHostMilestone(
      'beatblocks_stage_pass',
      { stageId: currentChallenge.id },
      safeStorage,
    );
  }

  function evaluateAndRender() {
    if (!workspace || !currentChallenge) return;

    const attachInfo = syncAttachedBlockStates(
      Blockly,
      workspace,
      strings.unattachedBlockReason,
      strings.duplicateTriggerReason,
    );
    const duplicateIds = attachInfo?.duplicateTriggerIds ?? [];
    if (duplicateIds.length > 0) {
      hasDuplicateTriggerNotice = true;
      showWorkspaceNotice(
        formatString(strings.duplicateTriggerBanner, { ids: duplicateIds.join(', ') }),
        'error',
        0,
      );
    } else if (hasDuplicateTriggerNotice) {
      hasDuplicateTriggerNotice = false;
      showWorkspaceNotice('');
    }

    let workspaceJson = null;
    try {
      workspaceJson = Blockly.serialization.workspaces.save(workspace);
    } catch (err) {
      console.error('Failed to serialize workspace:', err);
      return;
    }

    lastEvaluation = evaluateWorkspaceSafely(workspaceJson, currentChallenge);

    if (lastEvaluation.ok && lastEvaluation.evalResult) {
      syncSchedulerProgram(lastEvaluation.evalResult);
      timeline.render({
        evalResult: lastEvaluation.evalResult,
        challenge: currentChallenge,
        sandboxMeasures: openStudioMeta.measures,
      });
      patternView?.render({
        evalResult: lastEvaluation.evalResult,
      });
    } else {
      const fallbackMeasures = isSandboxChallengeActive()
        ? openStudioMeta.measures
        : (currentChallenge.target?.measures ?? 1);
      const emptyEval = { events: [], spans: [], measures: fallbackMeasures, overflow: null };
      syncSchedulerProgram(null);
      timeline.render({
        evalResult: emptyEval,
        challenge: currentChallenge,
        sandboxMeasures: openStudioMeta.measures,
      });
      patternView?.render({
        evalResult: emptyEval,
      });
    }

    const isMatchedNow = Boolean(
      !isSandboxChallengeActive() &&
        currentChallenge?.target &&
        lastEvaluation?.ok &&
        lastEvaluation?.matchResult?.matched,
    );
    if (isMatchedNow && !wasMatchedVisual) {
      const matchedEvalSnap = lastEvaluation;
      setTimeout(() => {
        if (lastEvaluation === matchedEvalSnap && matchedEvalSnap?.matchResult?.matched) {
          recordMatchOnceOutsideFrame(matchedEvalSnap);
        }
      }, 0);
    }
    wasMatchedVisual = isMatchedNow;

    renderStatusBanner(lastEvaluation);
    syncTriggerPadsUi(scheduler.getTriggerStates());
    timeline.setTriggerStates(scheduler.getTriggerStates());
    if (dom.playBattleBtn) {
      const hasTriggers = Boolean(
        lastEvaluation?.ok && (lastEvaluation.evalResult?.triggers?.length ?? 0) > 0,
      );
      dom.playBattleBtn.title = hasTriggers
        ? strings.playInBeatBattleTriggersTitle
        : strings.playInBeatBattleTitle;
    }
    updateDeleteButtonState();
  }

  function loadChallenge(challengeId, { logUsage = true } = {}) {
    cancelPendingEvalRaf();
    cancelPendingPersistTimer();
    if (pendingBattleNavTimer !== null) {
      clearTimeout(pendingBattleNavTimer);
      pendingBattleNavTimer = null;
    }
    disarmResetConfirm();
    disarmClearUsageConfirm();
    preImportRestoreSnapshot = null;
    hasDuplicateTriggerNotice = false;
    showWorkspaceNotice('');
    wasMatchedVisual = false;

    const challenge = getChallengeById(challengeId) ?? I2_CHALLENGES[0];
    currentChallenge = challenge;
    safeStorage.setItem(ACTIVE_CHALLENGE_KEY, challenge.id);

    scheduler.stop('challenge_changed');
    clearPlaybackBlockHighlights();
    setOverflowHighlight(null);
    selectedBlockId = null;

    const isSandbox = challenge.kind === 'sandbox';
    dom.challengeSelect.value = challenge.id;
    dom.challengeBadge.textContent = isSandbox
      ? strings.sandboxBadge
      : challenge.required
        ? strings.requiredBadge
        : strings.stretchBadge;
    dom.challengeBadge.classList.toggle('bb-badge-stretch', !isSandbox && !challenge.required);
    dom.challengeBadge.classList.toggle('bb-badge-sandbox', isSandbox);
    dom.promptText.textContent = challenge.prompt;

    if (isSandbox) {
      openStudioMeta = loadOpenStudioMeta(safeStorage);
    }
    syncOpenStudioControls();
    syncBeatBlocksAccompUi();

    const loaded = loadChallengeWorkspace(safeStorage, challenge);
    dom.starterNotice.hidden = !loaded.starterUpdated;

    const prevRecordUndo = Blockly.Events.getRecordUndo();
    Blockly.Events.setRecordUndo(false);
    pendingLoadCount += 1;
    suppressWorkspaceEvents = true;
    try {
      workspace.updateToolbox(buildFlatFlyoutToolbox(challenge.toolboxBlocks));
      Blockly.serialization.workspaces.load(
        normalizeWorkspaceForBlockly(loaded.workspaceJson),
        workspace,
      );
      ensureWhenRunBlock(workspace);
      workspace.clearUndo();
    } finally {
      Blockly.Events.setRecordUndo(prevRecordUndo);
      suppressWorkspaceEvents = false;
    }

    evaluateAndRender();
    wasMatchedVisual = Boolean(
      !isSandbox && lastEvaluation?.ok && lastEvaluation?.matchResult?.matched,
    );

    if (logUsage && currentChallenge) {
      usageLogger.logEvent({
        type: 'challenge_loaded',
        challengeId: currentChallenge.id,
        measures: isSandbox
          ? getEffectiveMeasures(lastEvaluation?.evalResult)
          : (lastEvaluation?.evalResult?.measures ?? currentChallenge.target?.measures ?? 1),
        stepElapsedCount: lastEvaluation?.evalResult?.endStep ?? 0,
      });
    }
  }

  // Blockly change listener: stop playback on any real edit, re-evaluate & persist
  workspace.addChangeListener((event) => {
    if (event.type === Blockly.Events.SELECTED) {
      if (event.newElementId) {
        const blk = workspace.getBlockById(event.newElementId);
        selectedBlockId = blk && !blk.isInFlyout ? blk.id : null;
      } else if (dom.blocklyDiv.contains(document.activeElement)) {
        // Clear remembered selection only when deselecting inside the workspace itself,
        // not when focus shifts to the toolbar Delete button.
        selectedBlockId = null;
      }
      updateDeleteButtonState();
      return;
    }

    if (event.type === Blockly.Events.BLOCK_DELETE && event.blockId === selectedBlockId) {
      selectedBlockId = null;
    }

    if (event.type === Blockly.Events.FINISHED_LOADING) {
      workspace.clearUndo();
      if (pendingLoadCount > 0) {
        pendingLoadCount -= 1;
        return;
      }
      if (suppressWorkspaceEvents) {
        return;
      }
      if (scheduler.isPlaying() || scheduler.isPausedByVisibility()) {
        scheduler.stop('workspace_loaded');
      }
      scheduleEvaluateAndRender({ persist: true });
      return;
    }

    if (suppressWorkspaceEvents) {
      return;
    }

    if (
      event.isUiEvent ||
      event.type === Blockly.Events.VIEWPORT_CHANGE ||
      event.recordUndo === false
    ) {
      return;
    }

    // Any real workspace mutation stops playback (`docs/design/beatblocks.md` §4)
    if (preImportRestoreSnapshot) {
      preImportRestoreSnapshot = null;
      showWorkspaceNotice('');
    }
    if (scheduler.isPlaying() || scheduler.isPausedByVisibility()) {
      scheduler.stop('workspace_edit');
    }

    scheduleEvaluateAndRender({ persist: true });
  });

  function logBeatBlocksRun(evaluation) {
    if (!currentChallenge) return;
    const isSandbox = isSandboxChallengeActive();
    const measures = isSandbox
      ? getEffectiveMeasures(evaluation?.evalResult)
      : (evaluation?.evalResult?.measures ?? currentChallenge.target?.measures ?? 1);
    const stepElapsedCount = evaluation?.evalResult?.endStep ?? 0;

    usageLogger.logEvent({
      type: 'run_started',
      challengeId: currentChallenge.id,
      measures,
      stepElapsedCount,
    });

    let outcome = 'not_yet';
    let overflowReason = null;
    if (!evaluation || !evaluation.ok) {
      outcome = 'conversion_error';
    } else if (evaluation.overflow) {
      overflowReason =
        evaluation.overflow.reason === 'visit_budget' ? 'visit_budget' : 'max_steps';
      outcome = overflowReason;
    } else if (!isSandbox && evaluation.matchResult?.matched) {
      outcome = 'matched';
    }

    usageLogger.logEvent({
      type: 'evaluate_result',
      challengeId: currentChallenge.id,
      outcome,
      measures,
      stepElapsedCount,
      ...(overflowReason ? { overflowReason } : {}),
    });

    if (!isSandbox && outcome === 'matched') {
      recordMatchOnceOutsideFrame(evaluation);
    }
  }

  // Controls
  function toggleRun() {
    disarmResetConfirm();
    disarmClearUsageConfirm();
    if (scheduler.isPlaying()) {
      scheduler.stop('user_stop');
      return;
    }
    try {
      ensureAudioContext();
      if (kit?.getMode?.() === 'fallback' && !scheduler.isPlaying()) {
        kit.retryLoad?.();
      }
      if (pendingEvalRafId !== null) {
        cancelPendingEvalRaf();
        evaluateAndRender();
      } else if (!lastEvaluation || !lastEvaluation.ok) {
        evaluateAndRender();
      }
      if (pendingPersistTimerId !== null) {
        persistWorkspaceNow();
      }
      logBeatBlocksRun(lastEvaluation);
      if (lastEvaluation?.ok && lastEvaluation.evalResult) {
        syncSchedulerProgram(lastEvaluation.evalResult);
        scheduler.start();
      }
    } catch {
      dom.statusPill.classList.remove('is-match', 'is-not-yet', 'is-overflow');
      dom.statusPill.classList.add('is-overflow');
      dom.statusPill.textContent = strings.audioBlockedNotice;
    }
  }

  function deleteSelectedBlock() {
    disarmResetConfirm();
    const selected = getDeletableSelectedBlock();
    if (!selected) return;
    selectedBlockId = null;
    if (typeof selected.checkAndDelete === 'function') {
      selected.checkAndDelete();
    } else {
      selected.dispose(true, true);
    }
    updateDeleteButtonState();
  }

  function formatBridgeRejectionMessage(validation) {
    const code = validation?.code;
    if (code === 'opening_overflow') {
      return lastEvaluation?.overflow?.reason === 'visit_budget'
        ? strings.overflowVisitBudget
        : strings.bridgeErrorOverflow;
    }
    if (code === 'opening_wrong_measure_count') {
      return Number.isInteger(validation.measures)
        ? formatString(strings.bridgeErrorWrongMeasureCount, { measures: validation.measures })
        : strings.bridgeErrorWrongMeasureUnknown;
    }
    if (code === 'opening_empty') {
      return strings.bridgeErrorEmpty;
    }
    if (code === 'opening_too_many_notes') {
      return formatString(strings.bridgeErrorTooManyNotes, {
        maxNotes: validation.maxNotes ?? MAX_BEATBLOCKS_OPENING_NOTES,
        noteCount: validation.noteCount ?? 0,
      });
    }
    return strings.bridgeErrorEncodeFailed;
  }

  function handlePlayInBeatBattle() {
    if (pendingBattleNavTimer !== null) {
      return;
    }
    disarmResetConfirm();
    if (pendingEvalRafId !== null) {
      cancelPendingEvalRaf();
      evaluateAndRender();
    } else if (!lastEvaluation) {
      evaluateAndRender();
    }
    if (pendingPersistTimerId !== null) {
      persistWorkspaceNow();
    }

    const pill = dom.statusPill;
    if (!lastEvaluation || !lastEvaluation.ok) {
      pill.classList.remove('is-match', 'is-not-yet', 'is-overflow');
      pill.classList.add('is-overflow');
      pill.textContent = strings.programErrorNotice;
      return;
    }

    const launch = prepareBeatBattleLaunch(lastEvaluation.evalResult, safeStorage);
    if (!launch.ok) {
      pill.classList.remove('is-match', 'is-not-yet', 'is-overflow');
      if (launch.validation?.code === 'opening_overflow') {
        pill.classList.add('is-overflow');
        setOverflowHighlight(lastEvaluation.overflow?.blockId);
      } else {
        pill.classList.add('is-not-yet');
      }
      pill.textContent = formatBridgeRejectionMessage(launch.validation);
      return;
    }

    usageLogger.flush();
    scheduler.stop('navigate_battle');
    if (launch.skippedTriggers > 0) {
      const msg = formatString(strings.bridgeSkippedTriggersNotice, {
        count: launch.skippedTriggers,
        plural: launch.skippedTriggers === 1 ? '' : 's',
      });
      pill.classList.remove('is-match', 'is-not-yet', 'is-overflow');
      pill.classList.add('is-not-yet');
      pill.textContent = msg;
      showWorkspaceNotice(msg, 'info', 0);
      pendingBattleNavTimer = setTimeout(() => {
        pendingBattleNavTimer = null;
        if (!navigateViaHost('battle/')) {
          globalThis.location.href = launch.url;
        }
      }, 350);
      return;
    }
    if (!navigateViaHost('battle/')) {
      globalThis.location.href = launch.url;
    }
  }

  for (const [id, ref] of dom.triggerPadBtns.entries()) {
    ref.btn?.addEventListener('click', () => {
      fireTriggerPad(id);
    });
  }

  dom.viewTimelineBtn?.addEventListener('click', () => {
    setActiveRightView('timeline');
  });
  dom.viewPatternBtn?.addEventListener('click', () => {
    setActiveRightView('pattern');
  });
  dom.playBattleBtn?.addEventListener('click', handlePlayInBeatBattle);

  dom.accompSelect?.addEventListener('change', (e) => {
    setBeatBlocksAccompaniment(e.target.value);
  });

  dom.accompSuggestedBtn?.addEventListener('click', () => {
    if (currentChallenge?.suggestedAccompanimentId) {
      setBeatBlocksAccompaniment(currentChallenge.suggestedAccompanimentId);
    }
  });

  dom.accompVolInput?.addEventListener('input', (e) => {
    const pct = Math.max(0, Math.min(100, Number(e.target.value) || 0));
    bbAccompVolume = pct / 100;
    accompSynth?.setVolume(bbAccompVolume);
  });

  dom.runBtn.addEventListener('click', toggleRun);

  dom.loopBtn.addEventListener('click', () => {
    disarmResetConfirm();
    const next = !scheduler.getLoop();
    scheduler.setLoop(next);
    safeStorage.setItem(LOOP_PREF_KEY, String(next));
  });

  dom.speedBtn?.addEventListener('click', () => {
    disarmResetConfirm();
    if (isSpeedOpen) closeSpeedPopover();
    else openSpeedPopover();
  });

  document.addEventListener('pointerdown', (e) => {
    if (
      isSpeedOpen &&
      !dom.speedPopover?.contains(e.target) &&
      !dom.speedBtn?.contains(e.target)
    ) {
      closeSpeedPopover();
    }
  });

  dom.themeBtn?.addEventListener('click', () => {
    const nextTheme = currentTheme === 'dark' ? 'light' : 'dark';
    const saved = saveThemeToStorage(safeStorage, nextTheme);
    applyTheme(saved.theme);
  });

  dom.muteBtn?.addEventListener('click', () => {
    muted = !muted;
    mixer?.setMuted?.(muted);
    accompSynth?.setMuted?.(muted);
    syncMuteUi();
  });

  for (const [m, btn] of measureButtons.entries()) {
    btn.addEventListener('click', () => {
      if (!isSandboxChallengeActive()) return;
      disarmResetConfirm();
      const nextMeasures = clampOpenStudioMeasures(m);
      if (scheduler.isPlaying() || scheduler.isPausedByVisibility()) {
        scheduler.stop('measure_changed');
      }
      openStudioMeta = normalizeOpenStudioMeta({
        ...openStudioMeta,
        measures: nextMeasures,
      });
      saveOpenStudioMeta(safeStorage, openStudioMeta);
      syncOpenStudioControls();
      evaluateAndRender();
    });
  }

  function mapImportErrorToMessage(errorCode) {
    if (errorCode === 'file_too_large') return strings.workspaceLoadTooLarge;
    if (errorCode === 'unknown_block_type') return strings.workspaceLoadUnknownBlock;
    if (errorCode === 'invalid_schema') return strings.workspaceLoadInvalidSchema;
    return strings.workspaceLoadInvalid;
  }

  if (dom.saveJsonBtn) {
    dom.saveJsonBtn.addEventListener('click', () => {
      if (!isSandboxChallengeActive() || !workspace) return;
      disarmResetConfirm();
      disarmClearUsageConfirm();
      try {
        if (pendingEvalRafId !== null) {
          cancelPendingEvalRaf();
          evaluateAndRender();
        }
        if (pendingPersistTimerId !== null) {
          persistWorkspaceNow();
        }
        const workspaceJson = Blockly.serialization.workspaces.save(workspace);
        const jsonText = exportBeatBlocksWorkspaceJson({
          title: openStudioMeta.title,
          measures: openStudioMeta.measures,
          workspaceJson,
        });
        const filename = suggestWorkspaceExportFilename(openStudioMeta.title);
        downloadJsonText(jsonText, filename);
        showWorkspaceNotice(formatString(strings.workspaceSavedNotice, { filename }), 'info');
      } catch {
        showWorkspaceNotice(strings.workspaceSaveErrorNotice, 'error');
      }
    });
  }

  if (dom.loadJsonBtn && dom.workspaceFileInput) {
    const loadWorkspaceSnapshotAtomically = (nextWorkspaceJson, nextMeta) => {
      const prevMetaSnapshot = normalizeOpenStudioMeta(openStudioMeta);
      const prevWorkspaceSnapshot = Blockly.serialization.workspaces.save(workspace);

      cancelPendingEvalRaf();
      cancelPendingPersistTimer();
      scheduler.stop('workspace_loaded');
      clearPlaybackBlockHighlights();
      setOverflowHighlight(null);
      selectedBlockId = null;

      const prevRecordUndo = Blockly.Events.getRecordUndo();
      Blockly.Events.setRecordUndo(false);
      pendingLoadCount += 1;
      suppressWorkspaceEvents = true;
      let loadSucceeded = false;
      try {
        Blockly.serialization.workspaces.load(
          normalizeWorkspaceForBlockly(nextWorkspaceJson),
          workspace,
        );
        ensureWhenRunBlock(workspace);
        workspace.clearUndo();
        loadSucceeded = true;
      } catch {
        pendingLoadCount = Math.max(0, pendingLoadCount - 1);
        try {
          pendingLoadCount += 1;
          Blockly.serialization.workspaces.load(
            normalizeWorkspaceForBlockly(prevWorkspaceSnapshot),
            workspace,
          );
          ensureWhenRunBlock(workspace);
        } catch {
          pendingLoadCount = Math.max(0, pendingLoadCount - 1);
        }
        try {
          Blockly.Events.setGroup(false);
          workspace.clearUndo();
        } catch {
          // Ignore secondary cleanup error
        }
        persistWorkspaceNow();
        return { ok: false };
      } finally {
        Blockly.Events.setRecordUndo(prevRecordUndo);
        suppressWorkspaceEvents = false;
      }

      if (!loadSucceeded) {
        return { ok: false };
      }

      openStudioMeta = normalizeOpenStudioMeta(nextMeta);
      saveOpenStudioMeta(safeStorage, openStudioMeta);
      const liveSavedWorkspaceJson = Blockly.serialization.workspaces.save(workspace);
      saveChallengeWorkspace(safeStorage, OPEN_STUDIO_CHALLENGE, liveSavedWorkspaceJson);
      syncOpenStudioControls();
      evaluateAndRender();
      return {
        ok: true,
        prevSnapshot: {
          meta: prevMetaSnapshot,
          workspaceJson: prevWorkspaceSnapshot,
        },
      };
    };

    dom.loadJsonBtn.addEventListener('click', () => {
      disarmResetConfirm();
      disarmClearUsageConfirm();
      dom.workspaceFileInput.value = '';
      dom.workspaceFileInput.click();
    });

    dom.workspaceFileInput.addEventListener('change', async (e) => {
      const file = e.target?.files?.[0];
      if (!file || !isSandboxChallengeActive() || !workspace) return;
      if (file.size > WORKSPACE_JSON_MAX_BYTES) {
        showWorkspaceNotice(strings.workspaceLoadTooLarge, 'error', 6000);
        return;
      }

      let rawText;
      try {
        rawText = await file.text();
      } catch {
        showWorkspaceNotice(strings.workspaceLoadInvalid, 'error', 6000);
        return;
      }

      if (!isSandboxChallengeActive() || !workspace) return;

      const imported = importBeatBlocksWorkspaceJson(rawText);
      if (!imported.ok) {
        showWorkspaceNotice(mapImportErrorToMessage(imported.errorCode), 'error', 6000);
        return;
      }

      const applied = loadWorkspaceSnapshotAtomically(imported.data.workspace, {
        version: 1,
        measures: imported.data.measures,
        title: imported.data.title,
      });
      if (!applied.ok) {
        showWorkspaceNotice(strings.workspaceLoadInvalid, 'error', 6000);
        return;
      }

      preImportRestoreSnapshot = applied.prevSnapshot;
      const measuresText =
        openStudioMeta.measures === 1
          ? strings.sandboxMeasureSingular
          : formatString(strings.sandboxMeasurePlural, { n: openStudioMeta.measures });
      showWorkspaceNotice(
        formatString(strings.workspaceLoadedNotice, {
          title: openStudioMeta.title,
          measuresText,
        }),
        'info',
        0,
        { allowUndo: true },
      );
    });

    dom.undoLoadBtn?.addEventListener('click', () => {
      if (!preImportRestoreSnapshot || !isSandboxChallengeActive() || !workspace) return;
      const snap = preImportRestoreSnapshot;
      preImportRestoreSnapshot = null;
      const restored = loadWorkspaceSnapshotAtomically(snap.workspaceJson, snap.meta);
      if (restored.ok) {
        showWorkspaceNotice(strings.workspaceUndoneNotice, 'info', 4000);
      } else {
        showWorkspaceNotice(strings.workspaceLoadInvalid, 'error', 6000);
      }
    });
  }

  dom.deleteBtn.addEventListener('pointerdown', (e) => {
    // Keep Blockly workspace focus intact on mouse click while allowing keyboard activation.
    e.preventDefault();
  });
  dom.deleteBtn.addEventListener('click', deleteSelectedBlock);

  dom.resetBtn.addEventListener('blur', disarmResetConfirm);
  dom.resetBtn.addEventListener('click', () => {
    if (!currentChallenge) return;
    if (!resetArmed) {
      resetArmed = true;
      dom.resetBtn.textContent = strings.resetConfirmButton;
      dom.resetBtn.classList.add('is-confirming');
      resetConfirmTimer = setTimeout(disarmResetConfirm, 4000);
      return;
    }
    disarmResetConfirm();
    scheduler.stop('reset');
    resetChallengeToStarter(safeStorage, currentChallenge);
    usageLogger.logEvent({
      type: 'reset',
      challengeId: currentChallenge.id,
      measures: currentChallenge.target?.measures ?? 1,
      stepElapsedCount: 0,
    });
    loadChallenge(currentChallenge.id, { logUsage: false });
  });

  dom.starterResetBtn.addEventListener('click', () => {
    if (!currentChallenge) return;
    scheduler.stop('reset');
    resetChallengeToStarter(safeStorage, currentChallenge);
    usageLogger.logEvent({
      type: 'reset',
      challengeId: currentChallenge.id,
      measures: currentChallenge.target?.measures ?? 1,
      stepElapsedCount: 0,
    });
    loadChallenge(currentChallenge.id, { logUsage: false });
  });

  dom.starterDismissBtn.addEventListener('click', () => {
    if (!currentChallenge) return;
    acknowledgeStarterUpdate(safeStorage, currentChallenge);
    dom.starterNotice.hidden = true;
  });

  dom.challengeSelect.addEventListener('change', (e) => {
    loadChallenge(e.target.value);
  });

  if (dom.exportUsageBtn) {
    dom.exportUsageBtn.addEventListener('click', () => {
      disarmResetConfirm();
      disarmClearUsageConfirm();
      try {
        usageLogger.flush();
        const doc = buildUsageDocument(usageLogger.getHistorySnapshot());
        downloadUsageDocument(doc);
        showUsageNotice(strings.usageExportedNotice);
      } catch {
        showUsageNotice(strings.usageExportFailedNotice);
      }
    });
  }

  if (dom.clearUsageBtn) {
    dom.clearUsageBtn.addEventListener('blur', disarmClearUsageConfirm);
    dom.clearUsageBtn.addEventListener('click', () => {
      disarmResetConfirm();
      if (!clearUsageArmed) {
        clearUsageArmed = true;
        dom.clearUsageBtn.textContent = strings.usageClearConfirmButton;
        dom.clearUsageBtn.classList.add('is-confirming');
        clearUsageConfirmTimer = setTimeout(disarmClearUsageConfirm, 4000);
        return;
      }
      disarmClearUsageConfirm();
      const res = usageLogger.clearHistory();
      lastLoggedMatchKey = '';
      showUsageNotice(
        res?.persisted === false
          ? strings.usageClearedMemoryOnlyNotice
          : strings.usageClearedNotice,
      );
    });
  }

  if (dom.singleKeyLoopBtn) {
    dom.singleKeyLoopBtn.addEventListener('click', () => {
      disarmResetConfirm();
      singleKeyLoopEnabled = !singleKeyLoopEnabled;
      writeSingleKeyLoopPref(safeStorage, singleKeyLoopEnabled);
      syncSingleKeyLoopUi();
    });
  }

  function isBlocklyKeyboardNavActive() {
    if (!keyboardPluginActive || !workspace?.keyboardAccessibilityMode) return false;
    const activeEl = document.activeElement;
    return Boolean(activeEl && dom.blocklyDiv.contains(activeEl));
  }

  // Focus-scoped page-level keyboard shortcuts (never hijack Blockly inputs/dropdowns/controls)
  document.addEventListener('keydown', (e) => {
    if (isHelpModalOpen) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeHelpModal({ restoreFocus: true });
      }
      return;
    }
    if (isSpeedOpen && e.key === 'Escape') {
      e.preventDefault();
      closeSpeedPopover({ restoreFocus: true });
      return;
    }
    if (e.defaultPrevented) return;
    if (isTextOrSelectControl(e.target) || isTextOrSelectControl(document.activeElement)) return;
    if (Blockly.WidgetDiv?.isVisible?.() || Blockly.DropDownDiv?.isVisible?.()) return;

    if (
      (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4') &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !e.shiftKey
    ) {
      if (e.repeat || !challengeSupportsTriggers() || isBlocklyKeyboardNavActive()) return;
      if (fireTriggerPad(e.key, { allowStart: false })) {
        e.preventDefault();
      }
      return;
    }

    if ((e.key === 'Delete' || e.key === 'Backspace') && !keyboardPluginActive) {
      const selected = Blockly.common?.getSelected?.();
      if (selected && selected.isDeletable?.() && !selected.isInFlyout) {
        e.preventDefault();
        deleteSelectedBlock();
      }
      return;
    }

    if (e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.repeat || isInteractiveButtonOrLink(e.target) || isBlocklyKeyboardNavActive()) return;
      e.preventDefault();
      toggleRun();
      return;
    }

    if (isLoopShortcutMatch(e, singleKeyLoopEnabled)) {
      if (e.repeat) return;
      if (!e.altKey && (isInteractiveButtonOrLink(e.target) || isBlocklyKeyboardNavActive())) return;
      e.preventDefault();
      disarmResetConfirm();
      const next = !scheduler.getLoop();
      scheduler.setLoop(next);
      safeStorage.setItem(LOOP_PREF_KEY, String(next));
    }
  });

  window.addEventListener('resize', () => {
    Blockly.svgResize(workspace);
  });

  if (typeof ResizeObserver === 'function' && dom.blocklyDiv) {
    const resizeObserver = new ResizeObserver(() => {
      Blockly.svgResize(workspace);
    });
    resizeObserver.observe(dom.blocklyDiv);
  }

  // Initial load
  syncSpeedUi(scheduler.getSpeedId());
  loadChallenge(initialChallenge.id);

  // Expose minimal read-only debug handle for headless verification
  return {
    workspace,
    scheduler,
    keyboardPluginActive,
    isMuted: () => muted,
    getTheme: () => currentTheme,
    getChallenge: () => currentChallenge,
    getEvaluation: () => lastEvaluation,
    getOpenStudioMeta: () => ({ ...openStudioMeta }),
    fireTriggerPad,
    getAccompanimentState: () => ({
      pieceId: selectedAccompId,
      volume: bbAccompVolume,
      enabled: scheduler.isAccompanimentEnabled(),
    }),
    getRightView: () => activeRightView,
    getKit: () => kit,
    getMixer: () => mixer,
    getUsageLogger: () => usageLogger,
  };
}

if (typeof document !== 'undefined') {
  const start = () => {
    try {
      globalThis.__beatBlocksApp = initBeatBlocksApp();
    } catch (err) {
      console.error('BeatBlocks startup failed:', err);
      const statusPill = document.getElementById('bbStatusPill');
      if (statusPill) {
        statusPill.classList.remove('is-match', 'is-not-yet', 'is-overflow');
        statusPill.classList.add('is-overflow');
        statusPill.textContent = strings.initErrorNotice;
      }
    }
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
}
