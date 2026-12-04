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
  SPEED_ORDER,
  SPEED_PRESETS,
} from '../../config.js';
import { formatString, getStrings } from '../../strings.js';
import { safeStorage } from '../../ui/safeStorage.js';
import { createScheduler } from '../../audio/scheduler.js';
import { createAudioMixer } from '../../audio/mixer.js';
import { createSampleKit, prefetchKitBuffers } from '../../audio/kits.js';
import { I2_CHALLENGES, I3_CHALLENGES, getChallengeById } from '../challenges.js';
import { FROZEN_BLOCK_IDS } from '../converter.js';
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
  evaluateWorkspaceSafely,
  isLoopShortcutMatch,
  loadChallengeWorkspace,
  readSingleKeyLoopPref,
  resetChallengeToStarter,
  saveChallengeWorkspace,
  writeSingleKeyLoopPref,
} from './starterState.js';
import { createTimelineView } from './timelineView.js';

const strings = getStrings('en');

// Extensible map for structural requirement mismatches (shown only after rhythm matches).
const STRUCTURAL_REQUIREMENT_STRINGS = Object.freeze({
  repeat_required: strings.statusRequirementRepeat,
  nested_repeat_required: strings.statusRequirementNestedRepeat,
  sequential_required: strings.statusRequirementSequential,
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

function getChallengeTitle(challenge) {
  if (challenge.required) {
    return `${challenge.title} (${strings.requiredBadge})`;
  }
  if (challenge.title.startsWith('Stretch:')) {
    return challenge.title;
  }
  return `${challenge.title} (${strings.stretchBadge})`;
}

export function initBeatBlocksApp() {
  const Blockly = globalThis.Blockly;
  if (!Blockly) {
    throw new Error('Vendored Blockly failed to load.');
  }

  registerBeatBlocks(Blockly, strings);

  // DOM refs
  const dom = {
    homeLink: document.getElementById('bbHomeLink'),
    logo: document.getElementById('bbLogo'),
    challengeLabel: document.getElementById('bbChallengeLabel'),
    challengeSelect: document.getElementById('bbChallengeSelect'),
    challengeBadge: document.getElementById('bbChallengeBadge'),
    runBtn: document.getElementById('bbRunBtn'),
    loopBtn: document.getElementById('bbLoopBtn'),
    speedLabel: document.getElementById('bbSpeedLabel'),
    speedGroup: document.getElementById('bbSpeedGroup'),
    deleteBtn: document.getElementById('bbDeleteBtn'),
    resetBtn: document.getElementById('bbResetBtn'),
    promptText: document.getElementById('bbPromptText'),
    statusPill: document.getElementById('bbStatusPill'),
    storageNotice: document.getElementById('bbStorageNotice'),
    storageNoticeText: document.getElementById('bbStorageNoticeText'),
    starterNotice: document.getElementById('bbStarterNotice'),
    starterNoticeText: document.getElementById('bbStarterNoticeText'),
    starterResetBtn: document.getElementById('bbStarterResetBtn'),
    starterDismissBtn: document.getElementById('bbStarterDismissBtn'),
    blocklyDiv: document.getElementById('blocklyDiv'),
    timelinePanel: document.getElementById('bbTimelinePanel'),
    shortcutsHint: document.getElementById('bbShortcutsHint'),
    singleKeyLoopBtn: document.getElementById('bbSingleKeyLoopBtn'),
  };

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
  dom.logo.textContent = strings.beatblocksTitle;
  dom.challengeLabel.textContent = strings.challengeLabel;
  dom.speedLabel.textContent = strings.speedLabel;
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

  // Populate challenge selector grouped cleanly by lesson stage (I2, plus I3 when enabled/local)
  const i3Enabled = isI3StageEnabled();
  const challengeGroups = [{ label: strings.challengeGroupI2, items: I2_CHALLENGES }];
  if (i3Enabled) {
    challengeGroups.push({ label: strings.challengeGroupI3, items: I3_CHALLENGES });
  }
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

  // Populate speed buttons (words primary, BPM secondary)
  const speedButtons = new Map();
  const speedNameById = {
    slow: strings.speedSlow,
    medium: strings.speedMedium,
    fast: strings.speedFast,
  };
  for (const id of SPEED_ORDER) {
    const preset = SPEED_PRESETS[id];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bb-speed-btn';
    btn.dataset.speedId = id;
    btn.setAttribute('aria-pressed', 'false');

    const nameSpan = document.createElement('span');
    nameSpan.textContent = speedNameById[id];
    const bpmSpan = document.createElement('span');
    bpmSpan.className = 'bb-bpm';
    bpmSpan.textContent = formatString(strings.speedBpmSecondary, { bpm: preset.bpm });

    btn.appendChild(nameSpan);
    btn.appendChild(bpmSpan);
    dom.speedGroup.appendChild(btn);
    speedButtons.set(id, btn);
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
  let lastEvaluation = null;
  let suppressWorkspaceEvents = false;
  let activeHighlightedBlockIds = new Set();
  let overflowHighlightedBlockId = null;
  let selectedBlockId = null;

  const timeline = createTimelineView(dom.timelinePanel, strings, {
    onSpanSelect(blockId) {
      const block = workspace?.getBlockById(blockId);
      if (block) {
        block.select();
      }
    },
  });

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

  function ensureKitAndMixer(ctx) {
    if (!mixer) {
      mixer = createAudioMixer(ctx, { stereoSpread: 0 });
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
    onFrame({ stepFloat, activeBlockIds }) {
      timeline.setPlayhead(stepFloat);
      setPlaybackBlockHighlights(activeBlockIds);
    },
    onStateChange(state) {
      if (state.reason === 'visibility_hidden') {
        mixer?.stopAll?.();
      }
      dom.runBtn.textContent = state.playing ? strings.stopButton : strings.runButton;
      dom.runBtn.classList.toggle('is-playing', state.playing);
      dom.runBtn.setAttribute('aria-pressed', String(state.playing));

      dom.loopBtn.setAttribute('aria-pressed', String(state.loop));
      dom.loopBtn.textContent = `${strings.loopLabel}: ${state.loop ? strings.loopRepeatState : strings.loopOnceState}`;

      for (const [id, btn] of speedButtons.entries()) {
        btn.setAttribute('aria-pressed', String(id === state.speedId));
      }
    },
    onStop(reason) {
      if (reason !== 'ended') {
        mixer?.stopAll?.();
      }
      timeline.setPlayhead(-1);
      clearPlaybackBlockHighlights();
      if (reason === 'audio_blocked') {
        dom.statusPill.classList.remove('is-match', 'is-not-yet', 'is-overflow');
        dom.statusPill.classList.add('is-overflow');
        dom.statusPill.textContent = strings.audioBlockedNotice;
      }
    },
  });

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

  // Inject Blockly workspace (flat flyout, sounds: false)
  const savedChallenge = getChallengeById(safeStorage.getItem(ACTIVE_CHALLENGE_KEY));
  const initialChallenge =
    (savedChallenge && visibleChallenges.includes(savedChallenge) ? savedChallenge : null) ??
    I2_CHALLENGES[0];

  workspace = Blockly.inject(dom.blocklyDiv, {
    toolbox: buildFlatFlyoutToolbox(initialChallenge.toolboxBlocks),
    media: BLOCKLY_CONFIG.mediaPath,
    sounds: BLOCKLY_CONFIG.sounds,
    renderer: 'zelos',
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

    setOverflowHighlight(null);

    const { evalResult, matchResult } = evaluation;
    if (!evalResult || (evalResult.spans.length === 0 && evalResult.length === 0)) {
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
  let pendingEvalPersist = false;
  let resetConfirmTimer = null;
  let resetArmed = false;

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
    pendingEvalPersist = false;
  }

  function scheduleEvaluateAndRender({ persist = false } = {}) {
    pendingEvalPersist = pendingEvalPersist || persist;
    if (typeof globalThis.requestAnimationFrame !== 'function') {
      const shouldPersist = pendingEvalPersist;
      pendingEvalPersist = false;
      evaluateAndRender({ persist: shouldPersist });
      return;
    }
    if (pendingEvalRafId !== null) return;
    pendingEvalRafId = globalThis.requestAnimationFrame(() => {
      pendingEvalRafId = null;
      const shouldPersist = pendingEvalPersist;
      pendingEvalPersist = false;
      evaluateAndRender({ persist: shouldPersist });
    });
  }

  function evaluateAndRender({ persist = false } = {}) {
    if (!workspace || !currentChallenge) return;

    syncAttachedBlockStates(Blockly, workspace, strings.unattachedBlockReason);

    let workspaceJson = null;
    try {
      workspaceJson = Blockly.serialization.workspaces.save(workspace);
    } catch (err) {
      console.error('Failed to serialize workspace:', err);
      return;
    }

    if (persist) {
      saveChallengeWorkspace(safeStorage, currentChallenge, workspaceJson, {
        preservePendingStarterUpdate: !dom.starterNotice.hidden,
      });
    }

    lastEvaluation = evaluateWorkspaceSafely(workspaceJson, currentChallenge);

    if (lastEvaluation.ok && lastEvaluation.evalResult) {
      scheduler.setProgram(lastEvaluation.evalResult);
      timeline.render({
        evalResult: lastEvaluation.evalResult,
        challenge: currentChallenge,
      });
    } else {
      scheduler.setProgram({ events: [], spans: [], measures: currentChallenge.target.measures });
      timeline.render({
        evalResult: { events: [], spans: [], measures: 1, overflow: null },
        challenge: currentChallenge,
      });
    }

    renderStatusBanner(lastEvaluation);
    updateDeleteButtonState();
  }

  function loadChallenge(challengeId) {
    cancelPendingEvalRaf();
    disarmResetConfirm();

    const challenge = getChallengeById(challengeId) ?? I2_CHALLENGES[0];
    currentChallenge = challenge;
    safeStorage.setItem(ACTIVE_CHALLENGE_KEY, challenge.id);

    scheduler.stop('challenge_changed');
    clearPlaybackBlockHighlights();
    setOverflowHighlight(null);
    selectedBlockId = null;

    dom.challengeSelect.value = challenge.id;
    dom.challengeBadge.textContent = challenge.required
      ? strings.requiredBadge
      : strings.stretchBadge;
    dom.challengeBadge.classList.toggle('bb-badge-stretch', !challenge.required);
    dom.promptText.textContent = challenge.prompt;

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

    evaluateAndRender({ persist: false });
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
    if (scheduler.isPlaying() || scheduler.isPausedByVisibility()) {
      scheduler.stop('workspace_edit');
    }

    scheduleEvaluateAndRender({ persist: true });
  });

  // Controls
  function toggleRun() {
    disarmResetConfirm();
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
        const shouldPersist = pendingEvalPersist;
        cancelPendingEvalRaf();
        evaluateAndRender({ persist: shouldPersist });
      } else if (!lastEvaluation || !lastEvaluation.ok) {
        evaluateAndRender({ persist: false });
      }
      if (lastEvaluation?.ok && lastEvaluation.evalResult) {
        scheduler.setProgram(lastEvaluation.evalResult);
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

  dom.runBtn.addEventListener('click', toggleRun);

  dom.loopBtn.addEventListener('click', () => {
    disarmResetConfirm();
    const next = !scheduler.getLoop();
    scheduler.setLoop(next);
    safeStorage.setItem(LOOP_PREF_KEY, String(next));
  });

  for (const [id, btn] of speedButtons.entries()) {
    btn.addEventListener('click', () => {
      disarmResetConfirm();
      scheduler.setSpeed(id);
      safeStorage.setItem(SPEED_PREF_KEY, id);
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
    loadChallenge(currentChallenge.id);
  });

  dom.starterResetBtn.addEventListener('click', () => {
    if (!currentChallenge) return;
    scheduler.stop('reset');
    resetChallengeToStarter(safeStorage, currentChallenge);
    loadChallenge(currentChallenge.id);
  });

  dom.starterDismissBtn.addEventListener('click', () => {
    if (!currentChallenge) return;
    acknowledgeStarterUpdate(safeStorage, currentChallenge);
    dom.starterNotice.hidden = true;
  });

  dom.challengeSelect.addEventListener('change', (e) => {
    loadChallenge(e.target.value);
  });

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
    if (e.defaultPrevented) return;
    if (isTextOrSelectControl(e.target)) return;
    if (Blockly.WidgetDiv?.isVisible?.() || Blockly.DropDownDiv?.isVisible?.()) return;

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
  loadChallenge(initialChallenge.id);

  // Expose minimal read-only debug handle for headless verification
  return {
    workspace,
    scheduler,
    keyboardPluginActive,
    getChallenge: () => currentChallenge,
    getEvaluation: () => lastEvaluation,
    getKit: () => kit,
    getMixer: () => mixer,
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
