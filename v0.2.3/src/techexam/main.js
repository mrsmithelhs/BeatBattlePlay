/**
 * TechExam target-free `/techexam/` Blockly practice surface controller.
 * Implements `blockly-surface-protocol-v1` (Plan 99 practice-only pilot):
 * - Inert standalone mode without `?host=gas` + valid `#te-boot=<rs256-jwt>`.
 * - Zero bundled targets/starters/toolboxes; items arrive at runtime via TE_ITEM_LOAD.
 * - Shell-initiated submission only (replies to TE_REQUEST_SUBMIT).
 * - Zero persistent storage of practice items (read-only `bb:theme:v1` only).
 * - Zero pre-gesture `AudioContext`.
 */

import { BLOCKLY_CONFIG } from '../config.js';
import { formatString, getStrings } from '../strings.js';
import { safeStorage } from '../ui/safeStorage.js';
import { loadThemeFromStorage } from '../playground/patternModel.js';
import { createScheduler } from '../audio/scheduler.js';
import { createAudioMixer } from '../audio/mixer.js';
import { createSampleKit, prefetchKitBuffers } from '../audio/kits.js';
import { FROZEN_BLOCK_IDS } from '../beatblocks/converter.js';
import {
  buildFlatFlyoutToolbox,
  ensureWhenRunBlock,
  normalizeWorkspaceForBlockly,
  refreshSoundLaneLabels,
  registerBeatBlocks,
  syncAttachedBlockStates,
} from '../beatblocks/ui/blocks.js';
import { createTimelineView } from '../beatblocks/ui/timelineView.js';
import { bootTechExamChannel, hasGasHostHint } from './channel.js';
import { DEFAULT_TEMPO_BPM, ERROR_CODES, MESSAGE_TYPES } from './protocol.js';
import {
  buildNeutralProgramForSubmit,
  evaluatePracticeHint,
  parseItemLoadPayload,
  parseRequestSubmitPayload,
  parseResultPayload,
} from './runtimeModel.js';

const strings = getStrings('en');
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

function isTextOrSelectControl(target) {
  if (!target || typeof target.closest !== 'function') return false;
  return Boolean(
    target.isContentEditable ||
      target.closest(
        'input, textarea, select, [contenteditable="true"], .blocklyHtmlInput, .blocklyDropDownDiv, .blocklyWidgetDiv',
      ),
  );
}

function isInteractiveButtonOrLink(target) {
  if (!target || typeof target.closest !== 'function') return false;
  return Boolean(target.closest('button, a, [role="button"]'));
}

export function initTechExamApp(options = {}) {
  const win = options.windowLike ?? globalThis.window;
  const doc = options.doc ?? win?.document ?? globalThis.document;
  const currentTheme = loadThemeFromStorage(safeStorage);
  if (doc?.documentElement?.dataset) {
    doc.documentElement.dataset.theme = currentTheme;
  }
  if (doc?.body?.dataset) {
    doc.body.dataset.theme = currentTheme;
  }

  const dom = {
    gateScreen: doc.getElementById('teGateScreen'),
    gateCard: doc.querySelector('.te-gate-card'),
    gateTitle: doc.getElementById('teGateTitle'),
    gateMessage: doc.getElementById('teGateMessage'),
    workspaceArea: doc.getElementById('tePracticeWorkspaceArea'),
    logo: doc.getElementById('teLogo'),
    itemTitle: doc.getElementById('teItemTitle'),
    tempoBadge: doc.getElementById('teTempoBadge'),
    playBtn: doc.getElementById('tePlayBtn'),
    loopBtn: doc.getElementById('teLoopBtn'),
    muteBtn: doc.getElementById('teMuteBtn'),
    resetBtn: doc.getElementById('teResetBtn'),
    promptText: doc.getElementById('tePromptText'),
    constraintBadge: doc.getElementById('teConstraintBadge'),
    previewPill: doc.getElementById('tePreviewPill'),
    blocklyDiv: doc.getElementById('teBlocklyDiv'),
    timelineMount: doc.getElementById('teTimelineMount'),
    resultPanel: doc.getElementById('teResultPanel'),
    resultHeading: doc.getElementById('teResultHeading'),
    resultStatusBadge: doc.getElementById('teResultStatusBadge'),
    resultSummary: doc.getElementById('teResultSummary'),
    resultMatchedCount: doc.getElementById('teResultMatchedCount'),
    resultMissingCount: doc.getElementById('teResultMissingCount'),
    resultExtraCount: doc.getElementById('teResultExtraCount'),
    resultWarnings: doc.getElementById('teResultWarnings'),
  };

  doc.title = strings.tePageTitle;
  if (dom.logo) dom.logo.textContent = strings.teLogoText;
  if (dom.gateTitle) dom.gateTitle.textContent = strings.teStandaloneTitle;
  if (dom.gateMessage) dom.gateMessage.textContent = strings.teStandaloneMessage;
  if (dom.workspaceArea) dom.workspaceArea.hidden = true;
  if (dom.gateScreen) dom.gateScreen.hidden = false;

  function showGate(title, message, { isError = false } = {}) {
    if (dom.workspaceArea) dom.workspaceArea.hidden = true;
    if (dom.gateScreen) dom.gateScreen.hidden = false;
    if (dom.gateCard) dom.gateCard.classList.toggle('is-error', Boolean(isError));
    if (dom.gateTitle) dom.gateTitle.textContent = title;
    if (dom.gateMessage) dom.gateMessage.textContent = message;
  }

  // Strictly inert standalone mode unless BOTH ?host=gas and #te-boot=<jwt> are present
  if (!hasGasHostHint(win?.location)) {
    return { mode: 'inert', channel: null, dispose: () => {} };
  }

  let currentItem = null;
  let workspace = null;
  let keyboardNav = null;
  let keyboardPluginActive = false;
  let timeline = null;
  let scheduler = null;
  let lastEvaluation = null;
  let suppressWorkspaceEvents = false;
  let pendingLoadCount = 0;
  let pendingEvalRafId = null;
  let activeHighlightedBlockIds = new Set();
  let overflowHighlightedBlockId = null;
  let resizeObserver = null;

  let prefetchedKitA = null;
  let prefetchStarted = false;
  let audioCtx = null;
  let mixer = null;
  let kit = null;
  let muted = false;

  function ensurePrefetchKitA() {
    if (prefetchStarted) return;
    prefetchStarted = true;
    prefetchKitBuffers('kitA')
      .then((buffers) => {
        prefetchedKitA = buffers;
      })
      .catch(() => null);
  }

  function ensureKitAndMixer(ctx) {
    if (!mixer) {
      mixer = createAudioMixer(ctx, { stereoSpread: 0 });
      mixer.setMuted(muted);
    }
    if (!kit) {
      kit = createSampleKit(ctx, {
        kitId: 'kitA',
        destination: mixer.getChannelInput('A'),
        prefetchedBuffers: prefetchedKitA,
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

  function syncMuteUi() {
    if (!dom.muteBtn) return;
    dom.muteBtn.textContent = muted ? '🔇' : '🔊';
    dom.muteBtn.setAttribute('aria-pressed', String(muted));
    dom.muteBtn.setAttribute('aria-label', strings.teMuteBtn);
    dom.muteBtn.title = muted ? strings.teMutedBtn : strings.teMuteBtn;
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

  const channel = bootTechExamChannel({
    windowLike: win,
    extraKeys: options.extraKeys,
    ...(options.allowLoopbackHttpOrigins !== undefined
      ? { allowLoopbackHttpOrigins: options.allowLoopbackHttpOrigins }
      : {}),
    ...(options.nowSeconds !== undefined ? { nowSeconds: options.nowSeconds } : {}),
    ...(options.subtle !== undefined ? { subtle: options.subtle } : {}),
    onBound() {
      ensurePrefetchKitA();
      showGate(strings.teStandaloneTitle, strings.teWaitingItemMessage, { isError: false });
    },
    onFail() {
      scheduler?.stop('channel_closed');
      currentItem = null;
      doc.removeEventListener('keydown', handleKeydown);
      win.removeEventListener('resize', handleResize);
      showGate(strings.teConnectionErrorTitle, strings.teConnectionErrorMessage, { isError: true });
    },
    onMessage(msg) {
      if (msg.type === MESSAGE_TYPES.TE_ITEM_LOAD) {
        const parsed = parseItemLoadPayload(msg);
        if (!parsed.ok) {
          channel?.sendError({
            code: parsed.code,
            message: parsed.message,
            recoverable: true,
          });
          return;
        }
        applyLoadedItem(parsed.item);
        return;
      }

      if (msg.type === MESSAGE_TYPES.TE_REQUEST_SUBMIT) {
        if (!currentItem || !workspace) {
          channel?.sendError({
            code: ERROR_CODES.ITEM_MISMATCH,
            opId: typeof msg.opId === 'string' ? msg.opId : undefined,
            message: 'No practice item is loaded.',
            recoverable: true,
          });
          return;
        }

        const req = parseRequestSubmitPayload(msg, currentItem.itemId);
        if (!req.ok) {
          channel?.sendError({
            code: req.code,
            opId: req.opId,
            message: req.message,
            recoverable: true,
          });
          return;
        }

        if (pendingEvalRafId !== null) {
          cancelPendingEvalRaf();
          evaluateAndRender();
        }

        let workspaceJson;
        try {
          workspaceJson = globalThis.Blockly.serialization.workspaces.save(workspace);
        } catch {
          channel?.sendError({
            code: ERROR_CODES.INVALID_WORKSPACE,
            opId: req.opId,
            message: 'Could not serialize workspace.',
            recoverable: true,
          });
          return;
        }

        const built = buildNeutralProgramForSubmit(workspaceJson);
        if (!built.ok) {
          channel?.sendError({
            code: built.code,
            opId: req.opId,
            message: built.message,
            recoverable: true,
          });
          return;
        }

        channel?.sendSubmit({
          opId: req.opId,
          itemId: currentItem.itemId,
          workspaceJson,
          neutralProgram: built.neutralProgram,
          pressLog: [],
        });
        return;
      }

      if (msg.type === MESSAGE_TYPES.TE_RESULT) {
        if (!currentItem) {
          channel?.sendError({
            code: ERROR_CODES.ITEM_MISMATCH,
            opId: typeof msg.opId === 'string' ? msg.opId : undefined,
            message: 'No practice item is loaded.',
            recoverable: true,
          });
          return;
        }
        const parsed = parseResultPayload(msg, currentItem.itemId);
        if (!parsed.ok) {
          channel?.sendError({
            code: parsed.code,
            opId: parsed.opId,
            message: parsed.message,
            recoverable: true,
          });
          return;
        }
        renderResultPanel(parsed.result);
      }
    },
  });

  if (!channel) {
    showGate(strings.teStandaloneTitle, strings.teStandaloneMessage, { isError: false });
    return { mode: 'inert', channel: null, dispose: () => {} };
  }

  scheduler = createScheduler({
    getAudioContext: ensureAudioContext,
    getKit: (ctx) => (ctx ? ensureKitAndMixer(ctx) : kit),
    doc,
    resumeAnchor: 'absolute',
    onFrame({ stepFloat, activeBlockIds }) {
      timeline?.setPlayhead(stepFloat);
      setPlaybackBlockHighlights(activeBlockIds);
    },
    onStateChange(state) {
      if (state.reason === 'visibility_hidden') {
        mixer?.stopAll?.();
      }
      if (dom.playBtn) {
        dom.playBtn.textContent = state.playing ? strings.teStopBtn : strings.tePlayBtn;
        dom.playBtn.classList.toggle('is-playing', state.playing);
        dom.playBtn.setAttribute('aria-pressed', String(state.playing));
      }
      if (dom.loopBtn) {
        dom.loopBtn.setAttribute('aria-pressed', String(state.loop));
        dom.loopBtn.textContent = `${strings.teLoopLabel}: ${state.loop ? strings.teLoopRepeat : strings.teLoopOnce}`;
      }
    },
    onStop(reason) {
      if (reason !== 'ended') {
        mixer?.stopAll?.();
      }
      timeline?.setPlayhead(-1);
      clearPlaybackBlockHighlights();
      if (reason === 'audio_blocked' && dom.previewPill) {
        dom.previewPill.classList.remove('is-match', 'is-not-yet', 'is-overflow');
        dom.previewPill.classList.add('is-overflow');
        dom.previewPill.textContent = strings.audioBlockedNotice;
      }
    },
  });

  function syncSchedulerProgram(evalResult) {
    if (!evalResult) {
      const fallbackMeasures = currentItem?.target?.measures ?? 1;
      scheduler.setProgram({ events: [], spans: [], measures: fallbackMeasures, swing: 'straight' });
      return;
    }
    scheduler.setProgram(evalResult);
  }

  function renderPreviewPill(evaluation) {
    const pill = dom.previewPill;
    if (!pill) return;
    pill.classList.remove('is-match', 'is-not-yet', 'is-overflow');

    if (!evaluation || !evaluation.ok) {
      pill.classList.add('is-overflow');
      pill.textContent = strings.tePreviewError;
      setOverflowHighlight(null);
      return;
    }
    if (evaluation.overflow) {
      pill.classList.add('is-overflow');
      pill.textContent =
        evaluation.overflow.reason === 'visit_budget'
          ? strings.tePreviewVisitBudget
          : strings.tePreviewOverflow;
      setOverflowHighlight(evaluation.overflow.blockId);
      return;
    }

    setOverflowHighlight(null);
    const ev = evaluation.evalResult;
    if (!ev || (ev.spans.length === 0 && ev.length === 0)) {
      pill.textContent = strings.tePreviewReady;
      return;
    }
    if (evaluation.hintMatch?.matched) {
      pill.classList.add('is-match');
      pill.textContent = strings.tePreviewMatchedHint;
      return;
    }
    pill.classList.add('is-not-yet');
    pill.textContent =
      evaluation.hintMatch?.reason === 'repeat_required'
        ? strings.tePreviewRepeatHint
        : strings.tePreviewNotYetHint;
  }

  function cancelPendingEvalRaf() {
    if (pendingEvalRafId !== null && typeof globalThis.cancelAnimationFrame === 'function') {
      globalThis.cancelAnimationFrame(pendingEvalRafId);
    }
    pendingEvalRafId = null;
  }

  function evaluateAndRender() {
    if (!workspace || !currentItem) return;
    const Blockly = globalThis.Blockly;

    syncAttachedBlockStates(Blockly, workspace, strings.unattachedBlockReason);

    let workspaceJson;
    try {
      workspaceJson = Blockly.serialization.workspaces.save(workspace);
    } catch {
      return;
    }

    lastEvaluation = evaluatePracticeHint(workspaceJson, currentItem);
    const timelineChallenge = {
      target: currentItem.target,
      toolboxBlocks: currentItem.toolboxBlocks,
    };

    if (lastEvaluation.ok && lastEvaluation.evalResult) {
      syncSchedulerProgram(lastEvaluation.evalResult);
      timeline?.render({
        evalResult: lastEvaluation.evalResult,
        challenge: timelineChallenge,
        laneLabels: currentItem.laneLabels,
      });
    } else {
      const emptyEval = {
        events: [],
        spans: [],
        measures: currentItem.target.measures,
        overflow: null,
      };
      syncSchedulerProgram(null);
      timeline?.render({
        evalResult: emptyEval,
        challenge: timelineChallenge,
        laneLabels: currentItem.laneLabels,
      });
    }

    renderPreviewPill(lastEvaluation);
  }

  function scheduleEvaluateAndRender() {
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

  function ensureWorkspaceInjected(toolboxBlocks) {
    const Blockly = globalThis.Blockly;
    if (!Blockly) {
      throw new Error('Vendored Blockly failed to load.');
    }

    if (!timeline && dom.timelineMount) {
      timeline = createTimelineView(dom.timelineMount, strings, {
        onSpanSelect: (blockId) => {
          const blk = workspace?.getBlockById(blockId);
          if (!blk) return;
          if (typeof Blockly.common?.setSelected === 'function') {
            Blockly.common.setSelected(blk);
          } else {
            blk.select?.();
          }
        },
      });
    }

    if (workspace) {
      return workspace;
    }

    registerBeatBlocks(Blockly, strings, {
      getLaneLabels: () => currentItem?.laneLabels ?? null,
    });

    try {
      if (Blockly.ContextMenuRegistry?.registry?.getItem?.('workspaceDelete')) {
        Blockly.ContextMenuRegistry.registry.unregister('workspaceDelete');
      }
    } catch {
      // Ignore if registry item is absent
    }

    let keyboardPluginReady = false;
    if (globalThis.KeyboardNavigation) {
      try {
        globalThis.KeyboardNavigation.registerKeyboardNavigationStyles?.();
        globalThis.KeyboardNavigation.registerFlyoutCursor?.();
        keyboardPluginReady = true;
      } catch {
        keyboardPluginReady = false;
      }
    }

    // Mask AudioContext during Blockly.inject so Blockly never creates an AudioContext pre-gesture.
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
        toolbox: buildFlatFlyoutToolbox(toolboxBlocks),
        media: new URL(BLOCKLY_CONFIG.mediaPath, new URL('../config.js', import.meta.url)).href,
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

    if (keyboardPluginReady && globalThis.KeyboardNavigation) {
      try {
        keyboardNav = new globalThis.KeyboardNavigation(workspace);
        keyboardPluginActive = true;
      } catch {
        keyboardNav?.dispose?.();
        keyboardNav = null;
        keyboardPluginActive = false;
      }
    }

    workspace.addChangeListener((event) => {
      if (event.type === Blockly.Events.FINISHED_LOADING) {
        workspace.clearUndo();
        if (pendingLoadCount > 0) {
          pendingLoadCount -= 1;
          return;
        }
        if (suppressWorkspaceEvents) return;
        if (scheduler.isPlaying() || scheduler.isPausedByVisibility()) {
          scheduler.stop('workspace_loaded');
        }
        scheduleEvaluateAndRender();
        return;
      }

      if (suppressWorkspaceEvents) return;
      if (
        event.isUiEvent ||
        event.type === Blockly.Events.SELECTED ||
        event.type === Blockly.Events.VIEWPORT_CHANGE ||
        event.recordUndo === false
      ) {
        return;
      }

      if (scheduler.isPlaying() || scheduler.isPausedByVisibility()) {
        scheduler.stop('workspace_edit');
      }
      scheduleEvaluateAndRender();
    });

    if (typeof ResizeObserver === 'function' && dom.blocklyDiv) {
      resizeObserver = new ResizeObserver(() => {
        if (workspace) Blockly.svgResize(workspace);
      });
      resizeObserver.observe(dom.blocklyDiv);
    }

    return workspace;
  }

  function loadWorkspaceJsonIntoEditor(workspaceJson) {
    const Blockly = globalThis.Blockly;
    if (!workspace || !Blockly) return;

    const prevRecordUndo = Blockly.Events.getRecordUndo();
    Blockly.Events.setRecordUndo(false);
    pendingLoadCount += 1;
    suppressWorkspaceEvents = true;
    try {
      Blockly.serialization.workspaces.load(
        normalizeWorkspaceForBlockly(workspaceJson),
        workspace,
      );
      ensureWhenRunBlock(workspace);
      refreshSoundLaneLabels(workspace);
      workspace.clearUndo();
    } finally {
      Blockly.Events.setRecordUndo(prevRecordUndo);
      suppressWorkspaceEvents = false;
    }
  }

  function renderResultPanel(result) {
    if (!dom.resultPanel) return;
    dom.resultPanel.classList.remove('is-matched', 'is-close', 'is-failed', 'is-needs-review');

    const statusClass =
      result.status === 'matched'
        ? 'is-matched'
        : result.status === 'close'
          ? 'is-close'
          : result.status === 'needs_review'
            ? 'is-needs-review'
            : 'is-failed';
    dom.resultPanel.classList.add(statusClass);

    const statusLabel =
      result.status === 'matched'
        ? strings.teStatusMatched
        : result.status === 'close'
          ? strings.teStatusClose
          : result.status === 'needs_review'
            ? strings.teStatusNeedsReview
            : strings.teStatusFailed;

    if (dom.resultHeading) dom.resultHeading.textContent = strings.teVerdictHeading;
    if (dom.resultStatusBadge) dom.resultStatusBadge.textContent = statusLabel;
    if (dom.resultSummary) dom.resultSummary.textContent = result.summary;

    const details = result.details;
    if (dom.resultMatchedCount) {
      dom.resultMatchedCount.textContent = formatString(strings.teResultMatchedCount, {
        matched: details.matchedEvents,
        target: details.targetEvents,
      });
    }
    if (dom.resultMissingCount) {
      dom.resultMissingCount.textContent = formatString(strings.teResultMissingCount, {
        count: details.missingEvents,
      });
    }
    if (dom.resultExtraCount) {
      dom.resultExtraCount.textContent = formatString(strings.teResultExtraCount, {
        count: details.extraEvents,
      });
    }
    if (dom.resultWarnings) {
      if (details.constraintWarnings.length > 0) {
        dom.resultWarnings.textContent = formatString(strings.teResultWarningsLabel, {
          warnings: details.constraintWarnings.join(' · '),
        });
        dom.resultWarnings.hidden = false;
      } else {
        dom.resultWarnings.textContent = '';
        dom.resultWarnings.hidden = true;
      }
    }

    dom.resultPanel.hidden = false;
  }

  function applyLoadedItem(item) {
    cancelPendingEvalRaf();
    scheduler.stop('item_changed');
    clearPlaybackBlockHighlights();
    setOverflowHighlight(null);

    currentItem = item;
    scheduler.setBpm(item.tempoBpm ?? DEFAULT_TEMPO_BPM);

    if (dom.gateScreen) dom.gateScreen.hidden = true;
    if (dom.workspaceArea) dom.workspaceArea.hidden = false;
    if (dom.resultPanel) dom.resultPanel.hidden = true;

    if (dom.itemTitle) dom.itemTitle.textContent = item.title;
    if (dom.tempoBadge) {
      dom.tempoBadge.textContent = formatString(strings.teBpmBadge, { bpm: item.tempoBpm });
    }
    if (dom.promptText) dom.promptText.textContent = item.prompt;
    if (dom.constraintBadge) {
      if (item.constraints?.requiresRepeat) {
        dom.constraintBadge.textContent = strings.teConstraintRepeat;
        dom.constraintBadge.hidden = false;
      } else {
        dom.constraintBadge.textContent = '';
        dom.constraintBadge.hidden = true;
      }
    }
    if (dom.resetBtn) dom.resetBtn.textContent = strings.teResetBtn;
    syncMuteUi();

    const ws = ensureWorkspaceInjected(item.toolboxBlocks);
    ws.updateToolbox(buildFlatFlyoutToolbox(item.toolboxBlocks));
    loadWorkspaceJsonIntoEditor(item.starterWorkspace);
    evaluateAndRender();
    globalThis.Blockly?.svgResize?.(ws);
  }

  function togglePlay() {
    if (!currentItem || !workspace) return;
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
      if (lastEvaluation?.ok && lastEvaluation.evalResult) {
        scheduler.setBpm(currentItem.tempoBpm);
        syncSchedulerProgram(lastEvaluation.evalResult);
        scheduler.start();
      }
    } catch {
      if (dom.previewPill) {
        dom.previewPill.classList.remove('is-match', 'is-not-yet', 'is-overflow');
        dom.previewPill.classList.add('is-overflow');
        dom.previewPill.textContent = strings.audioBlockedNotice;
      }
    }
  }

  function handleResetStarter() {
    if (!currentItem || !workspace) return;
    cancelPendingEvalRaf();
    scheduler.stop('reset');
    clearPlaybackBlockHighlights();
    setOverflowHighlight(null);
    loadWorkspaceJsonIntoEditor(currentItem.starterWorkspace);
    evaluateAndRender();
  }

  dom.playBtn?.addEventListener('click', togglePlay);
  dom.loopBtn?.addEventListener('click', () => {
    scheduler.setLoop(!scheduler.getLoop());
  });
  dom.muteBtn?.addEventListener('click', () => {
    muted = !muted;
    mixer?.setMuted?.(muted);
    syncMuteUi();
  });
  dom.resetBtn?.addEventListener('click', handleResetStarter);

  function handleKeydown(e) {
    if (!currentItem || !workspace || e.defaultPrevented) return;
    if (isTextOrSelectControl(e.target) || isTextOrSelectControl(doc.activeElement)) return;
    const Blockly = globalThis.Blockly;
    if (Blockly?.WidgetDiv?.isVisible?.() || Blockly?.DropDownDiv?.isVisible?.()) return;
    const inBlocklyNav = Boolean(
      keyboardPluginActive &&
        workspace?.keyboardAccessibilityMode &&
        doc.activeElement &&
        dom.blocklyDiv?.contains(doc.activeElement),
    );
    if ((e.key === 'Delete' || e.key === 'Backspace') && !keyboardPluginActive) {
      const selected = Blockly?.common?.getSelected?.();
      if (selected && selected.isDeletable?.() && !selected.isInFlyout) {
        e.preventDefault();
        if (typeof selected.checkAndDelete === 'function') {
          selected.checkAndDelete();
        } else {
          selected.dispose(true, true);
        }
      }
      return;
    }
    if (e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.repeat || isInteractiveButtonOrLink(e.target) || inBlocklyNav) return;
      e.preventDefault();
      togglePlay();
    }
  }

  function handleResize() {
    if (workspace) {
      globalThis.Blockly?.svgResize?.(workspace);
    }
  }

  showGate(strings.teStandaloneTitle, strings.teConnectingMessage, { isError: false });
  doc.addEventListener('keydown', handleKeydown);
  win.addEventListener('resize', handleResize);

  return {
    mode: 'connected',
    channel,
    getWorkspace: () => workspace,
    getCurrentItem: () => currentItem,
    getScheduler: () => scheduler,
    dispose() {
      cancelPendingEvalRaf();
      doc.removeEventListener('keydown', handleKeydown);
      win.removeEventListener('resize', handleResize);
      resizeObserver?.disconnect?.();
      resizeObserver = null;
      scheduler?.dispose();
      channel.dispose();
    },
  };
}

if (typeof document !== 'undefined') {
  const start = () => {
    try {
      globalThis.__techExamApp = initTechExamApp();
    } catch (err) {
      console.error('TechExam surface startup failed:', err);
      const gateMsg = document.getElementById('teGateMessage');
      if (gateMsg) {
        gateMsg.textContent = strings.teConnectionErrorMessage;
      }
    }
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
}
