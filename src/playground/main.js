/**
 * Classroom Playground Application Controller (`site/src/playground/main.js`).
 *
 * Manages:
 * - Background WAV prefetch (`kitA`, `kitB`) with zero pre-gesture `AudioContext`
 * - First-gesture `AudioContext` + `createPlaygroundSoundBank` (18 voices + limiter)
 * - Shared 25 ms `createScheduler` with live next-measure quantized `setBpm`
 * - Dark / Light classroom theme persistence (`bb:theme:v1`) via `safeStorage`
 * - Session draft persistence (`bb:playground-draft:v1`) via `safeStorage`
 * - Portable JSON export/import with schema validation
 */

import { createScheduler } from '../audio/scheduler.js';
import { formatString, getStrings } from '../strings.js';
import { safeStorage } from '../ui/safeStorage.js';
import { createPlaygroundGridView } from './gridView.js';
import {
  PLAYGROUND_MAX_TRACKS,
  PLAYGROUND_PRESETS,
  addTrack,
  buildSchedulerProgram,
  canAddTrack,
  clampBpm,
  clearAllSteps,
  copyMeasure1ToMeasure2,
  createPresetState,
  exportPatternJson,
  getActiveStepCount,
  importPatternJson,
  loadDraftFromStorage,
  loadThemeFromStorage,
  removeTrack,
  saveDraftToStorage,
  saveThemeToStorage,
  setMeasures,
  setPatternBpm,
  setPatternName,
  setTrackSound,
  suggestExportFilename,
  toggleStep,
  toggleTrackMute,
  toggleTrackSolo,
} from './patternModel.js';
import { createPlaygroundSoundBank, prefetchPlaygroundAudio } from './soundBank.js';

export function initPlayground() {
  const strings = getStrings('en');
  document.title = strings.playgroundTitle;

  const elements = {
    appEl: document.getElementById('pgApp'),
    homeLinkEl: document.getElementById('pgHomeLink'),
    blocksLinkEl: document.getElementById('pgBlocksLink'),
    battleLinkEl: document.getElementById('pgBattleLink'),
    logoEl: document.getElementById('pgLogo'),
    nameInputEl: document.getElementById('pgNameInput'),
    presetSelectEl: document.getElementById('pgPresetSelect'),
    noticeEl: document.getElementById('pgNoticeBanner'),
    alertEl: document.getElementById('pgAlertBanner'),
    themeBtnEl: document.getElementById('pgThemeBtn'),
    muteBtnEl: document.getElementById('pgMuteBtn'),
    undoBtnEl: document.getElementById('pgUndoBtn'),
    clearBtnEl: document.getElementById('pgClearBtn'),
    loadBtnEl: document.getElementById('pgLoadBtn'),
    fileInputEl: document.getElementById('pgFileInput'),
    saveBtnEl: document.getElementById('pgSaveBtn'),
    playBtnEl: document.getElementById('pgPlayBtn'),
    tempoLabelEl: document.getElementById('pgTempoLabel'),
    bpmPillsEl: document.getElementById('pgBpmPills'),
    bpmMinusBtnEl: document.getElementById('pgBpmMinusBtn'),
    bpmInputEl: document.getElementById('pgBpmInput'),
    bpmPlusBtnEl: document.getElementById('pgBpmPlusBtn'),
    bpmUnitEl: document.getElementById('pgBpmUnit'),
    pendingBpmEl: document.getElementById('pgPendingBpm'),
    measuresLabelEl: document.getElementById('pgMeasuresLabel'),
    measure1BtnEl: document.getElementById('pgMeasure1Btn'),
    measure2BtnEl: document.getElementById('pgMeasure2Btn'),
    copyMeasureBtnEl: document.getElementById('pgCopyMeasureBtn'),
    addTrackBtnEl: document.getElementById('pgAddTrackBtn'),
    trackRailHeaderEl: document.getElementById('pgTrackRailHeader'),
    shortcutsHintEl: document.getElementById('pgShortcutsHint'),
    summaryLineEl: document.getElementById('pgSummaryLine'),
    gridMatrixEl: document.getElementById('pgGridMatrix'),
    stepsBadgeEl: document.getElementById('pgStepsBadge'),
    stepHeadersEl: document.getElementById('pgStepHeaders'),
    gridRowsEl: document.getElementById('pgGridRows'),
    playheadOverlayEl: document.getElementById('pgPlayheadOverlay'),
    playheadEl: document.getElementById('pgPlayhead'),
  };

  // Populate localized UI strings
  if (elements.homeLinkEl) elements.homeLinkEl.textContent = strings.homeLinkLabel;
  if (elements.blocksLinkEl) elements.blocksLinkEl.textContent = strings.beatblocksLinkLabel;
  if (elements.battleLinkEl) elements.battleLinkEl.textContent = strings.battleTitle;
  if (elements.logoEl) elements.logoEl.textContent = strings.pgLogoText;
  if (elements.nameInputEl) elements.nameInputEl.setAttribute('aria-label', strings.pgPatternNameLabel);
  if (elements.presetSelectEl) elements.presetSelectEl.setAttribute('aria-label', strings.pgPresetsLabel);
  if (elements.clearBtnEl) elements.clearBtnEl.textContent = strings.pgClear;
  if (elements.undoBtnEl) elements.undoBtnEl.textContent = strings.pgUndo;
  if (elements.loadBtnEl) elements.loadBtnEl.textContent = strings.pgLoadJson;
  if (elements.saveBtnEl) elements.saveBtnEl.textContent = strings.pgSaveJson;
  if (elements.tempoLabelEl) elements.tempoLabelEl.textContent = strings.pgTempoLabel;
  if (elements.bpmUnitEl) elements.bpmUnitEl.textContent = strings.pgBpmUnit;
  if (elements.bpmMinusBtnEl) {
    elements.bpmMinusBtnEl.title = strings.pgBpmMinusTitle;
    elements.bpmMinusBtnEl.setAttribute('aria-label', strings.pgBpmMinusTitle);
  }
  if (elements.bpmPlusBtnEl) {
    elements.bpmPlusBtnEl.title = strings.pgBpmPlusTitle;
    elements.bpmPlusBtnEl.setAttribute('aria-label', strings.pgBpmPlusTitle);
  }
  if (elements.bpmInputEl) elements.bpmInputEl.setAttribute('aria-label', strings.pgBpmInputLabel);
  if (elements.measuresLabelEl) elements.measuresLabelEl.textContent = strings.pgMeasuresLabel;
  if (elements.measure1BtnEl) elements.measure1BtnEl.textContent = strings.pgMeasureOne;
  if (elements.measure2BtnEl) elements.measure2BtnEl.textContent = strings.pgMeasureTwo;
  if (elements.copyMeasureBtnEl) elements.copyMeasureBtnEl.textContent = strings.pgCopyMeasure;
  if (elements.trackRailHeaderEl) elements.trackRailHeaderEl.textContent = strings.pgTrackRailHeader;
  if (elements.shortcutsHintEl) elements.shortcutsHintEl.textContent = strings.pgShortcutsHint;

  // Populate presets dropdown
  if (elements.presetSelectEl) {
    elements.presetSelectEl.innerHTML = '';
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = strings.pgPresetPlaceholder;
    elements.presetSelectEl.appendChild(placeholder);
    for (const preset of PLAYGROUND_PRESETS) {
      const opt = document.createElement('option');
      opt.value = preset.id;
      opt.textContent = preset.label;
      elements.presetSelectEl.appendChild(opt);
    }
  }

  // Prefetch Kit A & Kit B WAV bytes without instantiating AudioContext pre-gesture.
  const prefetchedAudioPromise = prefetchPlaygroundAudio().catch(() => null);

  let audioCtx = null;
  let soundBank = null;
  let muted = false;
  let noticeTimer = null;
  let undoState = null;

  let theme = loadThemeFromStorage(safeStorage);
  let state = loadDraftFromStorage(safeStorage).state;

  function applyTheme(nextTheme) {
    theme = nextTheme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    if (document.body) document.body.dataset.theme = theme;
    if (elements.appEl) elements.appEl.dataset.theme = theme;
    if (elements.themeBtnEl) {
      elements.themeBtnEl.textContent =
        theme === 'dark' ? strings.pgThemeToLight : strings.pgThemeToDark;
      elements.themeBtnEl.title = strings.pgThemeToggleTitle;
    }
  }

  function showNotice(message, isError = false, autoClearMs = 4500) {
    if (noticeTimer) {
      clearTimeout(noticeTimer);
      noticeTimer = null;
    }
    if (elements.noticeEl) {
      elements.noticeEl.textContent = !isError && message ? message : '';
      elements.noticeEl.hidden = Boolean(isError || !message);
      if (!isError && message) elements.noticeEl.title = message;
    }
    if (elements.alertEl) {
      elements.alertEl.textContent = isError && message ? message : '';
      elements.alertEl.hidden = Boolean(!isError || !message);
      if (isError && message) elements.alertEl.title = message;
    }
    if (message && autoClearMs > 0) {
      noticeTimer = setTimeout(() => {
        showNotice('');
      }, autoClearMs);
    }
  }

  function ensureAudioContext() {
    if (!audioCtx) {
      const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (typeof AudioCtx !== 'function') {
        throw new Error('AudioContext unsupported');
      }
      audioCtx = new AudioCtx();
    }
    if (!soundBank) {
      soundBank = createPlaygroundSoundBank(audioCtx, {
        prefetched: prefetchedAudioPromise,
      });
      soundBank.setMuted(muted);
    }
    return audioCtx;
  }

  function ensureSoundBank(ctx) {
    if (!soundBank && ctx) {
      soundBank = createPlaygroundSoundBank(ctx, {
        prefetched: prefetchedAudioPromise,
      });
      soundBank.setMuted(muted);
    }
    return soundBank;
  }

  const gridView = createPlaygroundGridView(
    {
      gridMatrixEl: elements.gridMatrixEl,
      stepsBadgeEl: elements.stepsBadgeEl,
      stepHeadersEl: elements.stepHeadersEl,
      gridRowsEl: elements.gridRowsEl,
      playheadOverlayEl: elements.playheadOverlayEl,
      playheadEl: elements.playheadEl,
    },
    strings,
    {
      onToggleStep(trackIndex, step) {
        updateState(toggleStep(state, trackIndex, step));
      },
      onSetStep(trackIndex, step, value, deferPersist = false) {
        updateState(toggleStep(state, trackIndex, step, value), { persist: !deferPersist });
      },
      onDragEnd() {
        saveDraftToStorage(safeStorage, state);
      },
      onChangeSound(trackIndex, soundId) {
        updateState(setTrackSound(state, trackIndex, soundId));
      },
      onToggleMute(trackIndex) {
        updateState(toggleTrackMute(state, trackIndex));
      },
      onToggleSolo(trackIndex) {
        updateState(toggleTrackSolo(state, trackIndex));
      },
      onRemoveTrack(trackIndex) {
        updateState(removeTrack(state, trackIndex));
      },
    },
  );

  let bootComplete = false;

  const scheduler = createScheduler({
    getAudioContext: ensureAudioContext,
    getKit: ensureSoundBank,
    resumeAnchor: 'absolute',
    onFrame({ stepFloat, totalSteps }) {
      gridView.setPlayhead(stepFloat, totalSteps);
    },
    onStateChange({ playing, bpm, pendingBpm }) {
      if (bootComplete && pendingBpm === null && bpm !== state.bpm) {
        state = setPatternBpm(state, bpm);
        saveDraftToStorage(safeStorage, state);
      }
      syncTransportControls(playing, bpm, pendingBpm);
    },
    onStop(reason) {
      if (reason === 'audio_blocked') {
        showNotice(strings.pgAudioBlocked, true, 6000);
      }
      gridView.setPlayhead(-1, getActiveStepCount(state));
      syncTransportControls(false, scheduler.getBpm(), null);
    },
  });

  scheduler.setBpm(state.bpm, { quantize: 'immediate' });
  scheduler.setProgram(buildSchedulerProgram(state));
  scheduler.setLoop(true);
  bootComplete = true;

  function syncTransportControls(
    isPlaying = scheduler.isPlaying(),
    activeBpm = scheduler.getBpm(),
    pendingBpm = scheduler.getPendingBpm(),
  ) {
    if (elements.playBtnEl) {
      elements.playBtnEl.textContent = isPlaying ? `■ ${strings.pgStop}` : `▶ ${strings.pgPlay}`;
      elements.playBtnEl.setAttribute('aria-pressed', isPlaying ? 'true' : 'false');
    }

    const displayBpm = pendingBpm ?? activeBpm;
    if (elements.bpmInputEl && document.activeElement !== elements.bpmInputEl) {
      elements.bpmInputEl.value = String(displayBpm);
    }

    if (elements.bpmPillsEl) {
      const pills = elements.bpmPillsEl.querySelectorAll('[data-bpm]');
      for (const pill of pills) {
        const pillBpm = Number(pill.dataset.bpm);
        pill.setAttribute('aria-pressed', pillBpm === displayBpm ? 'true' : 'false');
      }
    }

    if (elements.pendingBpmEl) {
      const showPending = pendingBpm !== null && (isPlaying || scheduler.isPausedByVisibility());
      if (showPending) {
        elements.pendingBpmEl.textContent = formatString(strings.pgPendingBpmBadge, {
          bpm: pendingBpm,
        });
        elements.pendingBpmEl.hidden = false;
      } else {
        elements.pendingBpmEl.textContent = '';
        elements.pendingBpmEl.hidden = true;
      }
    }

    if (elements.summaryLineEl) {
      elements.summaryLineEl.textContent = formatString(strings.pgSummaryLine, {
        tracks: state.tracks.length,
        steps: getActiveStepCount(state),
        bpm: activeBpm,
      });
    }
  }

  function renderControls() {
    if (elements.nameInputEl && document.activeElement !== elements.nameInputEl) {
      elements.nameInputEl.value = state.name;
    }

    const isTwoMeasures = state.measures === 2;
    if (elements.measure1BtnEl) {
      elements.measure1BtnEl.setAttribute('aria-pressed', !isTwoMeasures ? 'true' : 'false');
    }
    if (elements.measure2BtnEl) {
      elements.measure2BtnEl.setAttribute('aria-pressed', isTwoMeasures ? 'true' : 'false');
    }
    if (elements.copyMeasureBtnEl) {
      elements.copyMeasureBtnEl.hidden = !isTwoMeasures;
      elements.copyMeasureBtnEl.disabled = !isTwoMeasures;
    }

    if (elements.addTrackBtnEl) {
      elements.addTrackBtnEl.textContent = formatString(strings.pgAddTrack, {
        count: state.tracks.length,
        max: PLAYGROUND_MAX_TRACKS,
      });
      elements.addTrackBtnEl.disabled = !canAddTrack(state);
    }

    if (elements.muteBtnEl) {
      elements.muteBtnEl.textContent = muted ? strings.pgMuted : strings.pgMute;
      elements.muteBtnEl.setAttribute('aria-pressed', muted ? 'true' : 'false');
    }

    if (elements.undoBtnEl) {
      elements.undoBtnEl.disabled = undoState === null;
    }

    syncTransportControls();
  }

  function updateState(nextState, { syncBpmImmediate = false, persist = true, keepUndo = false } = {}) {
    if (!keepUndo) {
      undoState = null;
    }
    state = nextState;
    scheduler.setProgram(buildSchedulerProgram(state));
    if (syncBpmImmediate) {
      scheduler.setBpm(state.bpm, { quantize: 'immediate' });
    }
    if (persist) {
      saveDraftToStorage(safeStorage, state);
    }
    gridView.render(state);
    renderControls();
  }

  function applyBpmChange(rawBpm) {
    const clamped = clampBpm(rawBpm);
    const activePlayback = scheduler.isPlaying() || scheduler.isPausedByVisibility();
    if (activePlayback) {
      scheduler.setBpm(clamped, { quantize: 'nextMeasure' });
      if (clamped !== scheduler.getBpm()) {
        showNotice(formatString(strings.pgPendingBpmNotice, { bpm: clamped }), false, 3000);
      }
      return;
    }

    state = setPatternBpm(state, clamped);
    scheduler.setBpm(clamped, { quantize: 'immediate' });
    saveDraftToStorage(safeStorage, state);
    renderControls();
  }

  function togglePlayStop() {
    if (scheduler.isPlaying() || scheduler.isPausedByVisibility()) {
      const pending = scheduler.getPendingBpm();
      scheduler.stop('user_stop');
      if (pending !== null) {
        state = setPatternBpm(state, pending);
        scheduler.setBpm(pending, { quantize: 'immediate' });
        saveDraftToStorage(safeStorage, state);
        renderControls();
      }
      return;
    }
    try {
      ensureAudioContext();
      soundBank?.retryLoad?.();
      scheduler.setProgram(buildSchedulerProgram(state));
      scheduler.setBpm(state.bpm, { quantize: 'immediate' });
      scheduler.start();
    } catch (err) {
      const msg = String(err?.message || '');
      if (msg.includes('unsupported')) {
        showNotice(strings.pgAudioUnsupported, true, 6000);
      } else {
        showNotice(strings.pgAudioBlocked, true, 6000);
      }
    }
  }

  // Event listeners
  elements.playBtnEl?.addEventListener('click', togglePlayStop);

  elements.themeBtnEl?.addEventListener('click', () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    applyTheme(nextTheme);
    saveThemeToStorage(safeStorage, nextTheme);
  });

  elements.muteBtnEl?.addEventListener('click', () => {
    muted = !muted;
    soundBank?.setMuted(muted);
    renderControls();
  });

  function captureUndoSnapshot() {
    undoState = structuredClone(state);
  }

  elements.undoBtnEl?.addEventListener('click', () => {
    if (!undoState) return;
    const restored = undoState;
    undoState = null;
    updateState(restored, { syncBpmImmediate: true });
    showNotice(strings.pgUndoneNotice, false, 2500);
  });

  elements.clearBtnEl?.addEventListener('click', () => {
    captureUndoSnapshot();
    updateState(clearAllSteps(state), { keepUndo: true });
    showNotice(strings.pgClearedNotice, false, 2500);
  });

  elements.nameInputEl?.addEventListener('input', (e) => {
    state = setPatternName(state, e.target.value);
    saveDraftToStorage(safeStorage, state);
  });

  elements.nameInputEl?.addEventListener('blur', () => {
    renderControls();
  });

  elements.presetSelectEl?.addEventListener('change', (e) => {
    const presetId = e.target.value;
    if (!presetId) return;
    captureUndoSnapshot();
    const presetState = createPresetState(presetId);
    updateState(presetState, { syncBpmImmediate: true, keepUndo: true });
    e.target.value = '';
    showNotice(formatString(strings.pgLoadedNotice, { name: presetState.name }), false, 2500);
  });

  elements.bpmPillsEl?.addEventListener('click', (e) => {
    const pill = e.target?.closest?.('[data-bpm]');
    if (!pill) return;
    applyBpmChange(Number(pill.dataset.bpm));
  });

  elements.bpmMinusBtnEl?.addEventListener('click', () => {
    const base = scheduler.getPendingBpm() ?? scheduler.getBpm();
    applyBpmChange(base - 1);
  });

  elements.bpmPlusBtnEl?.addEventListener('click', () => {
    const base = scheduler.getPendingBpm() ?? scheduler.getBpm();
    applyBpmChange(base + 1);
  });

  elements.bpmInputEl?.addEventListener('change', (e) => {
    const raw = String(e.target.value ?? '').trim();
    if (raw === '') {
      e.target.value = String(scheduler.getPendingBpm() ?? scheduler.getBpm());
      return;
    }
    applyBpmChange(raw);
    e.target.value = String(scheduler.getPendingBpm() ?? scheduler.getBpm());
  });

  elements.measure1BtnEl?.addEventListener('click', () => {
    updateState(setMeasures(state, 1));
  });

  elements.measure2BtnEl?.addEventListener('click', () => {
    updateState(setMeasures(state, 2));
  });

  elements.copyMeasureBtnEl?.addEventListener('click', () => {
    updateState(copyMeasure1ToMeasure2(state));
    showNotice(strings.pgCopiedMeasureNotice, false, 2500);
  });

  elements.addTrackBtnEl?.addEventListener('click', () => {
    updateState(addTrack(state));
  });

  elements.saveBtnEl?.addEventListener('click', () => {
    const effectiveBpm = scheduler.getPendingBpm() ?? state.bpm;
    const exportState =
      effectiveBpm !== state.bpm ? setPatternBpm(state, effectiveBpm) : state;
    const payload = exportPatternJson(exportState);
    const filename = suggestExportFilename(payload.name);
    const jsonText = JSON.stringify(payload, null, 2);
    const blob = new Blob([jsonText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showNotice(formatString(strings.pgExportedNotice, { filename }), false, 3000);
  });

  elements.loadBtnEl?.addEventListener('click', () => {
    if (!elements.fileInputEl) return;
    elements.fileInputEl.value = '';
    elements.fileInputEl.click();
  });

  elements.fileInputEl?.addEventListener('change', async (e) => {
    const file = e.target?.files?.[0];
    if (!file) return;
    if (file.size > 262144) {
      showNotice(strings.pgFileTooLarge, true, 6000);
      return;
    }
    try {
      const text = await file.text();
      const result = importPatternJson(text);
      if (!result.ok) {
        showNotice(result.errorMessage, true, 6000);
        return;
      }
      captureUndoSnapshot();
      updateState(result.state, { syncBpmImmediate: true, keepUndo: true });
      if (result.warnings.length > 0) {
        showNotice(result.warnings[0], false, 6000);
      } else {
        showNotice(formatString(strings.pgLoadedNotice, { name: result.state.name }), false, 3000);
      }
    } catch {
      showNotice(strings.pgFileReadError, true, 6000);
    }
  });

  document.addEventListener('keydown', (e) => {
    const target = e.target;
    const tag = target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.repeat) return;

    if (e.code === 'Space') {
      if (target?.closest?.('.pg-step-cell') || tag === 'BUTTON' || tag === 'A') {
        return;
      }
      e.preventDefault();
      togglePlayStop();
    } else if (e.code === 'KeyP' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      togglePlayStop();
    }
  });

  applyTheme(theme);
  gridView.render(state);
  renderControls();

  if (!safeStorage.isPersistent()) {
    showNotice(strings.pgStorageBlocked, false, 5000);
  }

  return {
    getState: () => state,
    scheduler,
  };
}

if (typeof document !== 'undefined' && document.getElementById('pgApp')) {
  initPlayground();
}
