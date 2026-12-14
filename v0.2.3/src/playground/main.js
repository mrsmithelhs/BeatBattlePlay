/**
 * Classroom Playground Application Controller (`site/src/playground/main.js`).
 *
 * Manages:
 * - Background WAV prefetch (`kitA`, `kitB`) with zero pre-gesture `AudioContext`
 * - First-gesture `AudioContext` + `createPlaygroundSoundBank` (24 voices + limiter)
 * - Shared 25 ms `createScheduler` with live next-measure quantized `setBpm`,
 *   audio-only Swing timing, and per-step drumroll bursts
 * - Dark / Light classroom theme persistence (`bb:theme:v1`) via `safeStorage`
 * - Session draft persistence (`bb:playground-draft:v1`) via `safeStorage`
 * - Portable JSON export/import with schema validation
 */

import { createScheduler } from '../audio/scheduler.js';
import { ACCOMPANIMENT_CATALOG, getAccompanimentPieceById } from '../audio/accompanimentCatalog.js';
import { createAccompanimentSynth } from '../audio/accompanimentSynth.js';
import { populateAccompanimentSelect } from '../ui/accompanimentSelect.js';
import { formatString, getStrings } from '../strings.js';
import { safeStorage } from '../ui/safeStorage.js';
import { createHelpMenu, createTutorialOverlay } from '../ui/tutorialOverlay.js';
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
  cycleStepRoll,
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
  setPatternSwing,
  setTrackSound,
  setTrackVolume,
  suggestExportFilename,
  toggleStep,
  toggleTrackMute,
  toggleTrackSolo,
} from './patternModel.js';
import { createPlaygroundSoundBank, prefetchPlaygroundAudio } from './soundBank.js';
import { bootHostBridge, mountHostChrome } from '../integration/hostBridge.js';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  bootHostBridge();
}

const PG_ACCOMP_STORAGE_KEY = 'bb:playground-accomp:v1';

function createDefaultAccompPrefs() {
  return {
    pieceId: '',
    volume: 0.7,
    mutedStems: {
      bass: false,
      chords: false,
      lead: false,
    },
  };
}

function loadAccompPrefs(storage) {
  const defaults = createDefaultAccompPrefs();
  try {
    const raw = storage?.getItem?.(PG_ACCOMP_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return defaults;
    const piece = typeof parsed.pieceId === 'string' ? getAccompanimentPieceById(parsed.pieceId) : null;
    const vol = Number(parsed.volume);
    const volume = Number.isFinite(vol) ? Math.max(0, Math.min(1, vol)) : defaults.volume;
    const rawMutes = parsed.mutedStems && typeof parsed.mutedStems === 'object' ? parsed.mutedStems : {};
    return {
      pieceId: piece ? piece.id : '',
      volume,
      mutedStems: {
        bass: Boolean(rawMutes.bass),
        chords: Boolean(rawMutes.chords),
        lead: Boolean(rawMutes.lead),
      },
    };
  } catch {
    return defaults;
  }
}

function saveAccompPrefs(storage, prefs) {
  try {
    storage?.setItem?.(PG_ACCOMP_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage write refusal
  }
}

export function initPlayground() {
  const strings = getStrings('en');
  document.title = strings.playgroundTitle;

  const elements = {
    appEl: document.getElementById('pgApp'),
    homeLinkEl: document.getElementById('pgHomeLink'),
    logoEl: document.getElementById('pgLogo'),
    nameInputEl: document.getElementById('pgNameInput'),
    presetSelectEl: document.getElementById('pgPresetSelect'),
    noticeEl: document.getElementById('pgNoticeBanner'),
    alertEl: document.getElementById('pgAlertBanner'),
    themeBtnEl: document.getElementById('pgThemeBtn'),
    swingLabelEl: document.getElementById('pgSwingLabel'),
    swingPillsEl: document.getElementById('pgSwingPills'),
    muteBtnEl: document.getElementById('pgMuteBtn'),
    undoBtnEl: document.getElementById('pgUndoBtn'),
    clearBtnEl: document.getElementById('pgClearBtn'),
    loadBtnEl: document.getElementById('pgLoadBtn'),
    fileInputEl: document.getElementById('pgFileInput'),
    saveBtnEl: document.getElementById('pgSaveBtn'),
    helpBtnEl: document.getElementById('pgHelpBtn'),
    helpOverlayEl: document.getElementById('pgHelpOverlay'),
    helpTitleEl: document.getElementById('pgHelpTitle'),
    helpSubtitleEl: document.getElementById('pgHelpSubtitle'),
    helpCloseBtnEl: document.getElementById('pgHelpCloseBtn'),
    helpTracksHeadingEl: document.getElementById('pgHelpTracksHeading'),
    helpTracksDescEl: document.getElementById('pgHelpTracksDesc'),
    helpMixHeadingEl: document.getElementById('pgHelpMixHeading'),
    helpMixDescEl: document.getElementById('pgHelpMixDesc'),
    helpRollsHeadingEl: document.getElementById('pgHelpRollsHeading'),
    helpRollsDescEl: document.getElementById('pgHelpRollsDesc'),
    helpIoHeadingEl: document.getElementById('pgHelpIoHeading'),
    helpIoDescEl: document.getElementById('pgHelpIoDesc'),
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
    rollLabelEl: document.getElementById('pgRollLabel'),
    rollPillsEl: document.getElementById('pgRollPills'),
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
    accompLabelEl: document.getElementById('pgAccompLabel'),
    accompSelectEl: document.getElementById('pgAccompSelect'),
    accompMatchBtnEl: document.getElementById('pgAccompMatchBtn'),
    accompVolLabelEl: document.getElementById('pgAccompVolLabel'),
    accompVolInputEl: document.getElementById('pgAccompVolInput'),
    accompVolPctEl: document.getElementById('pgAccompVolPct'),
    accompStemsEl: document.getElementById('pgAccompStems'),
    accompMeasureBadgeEl: document.getElementById('pgAccompMeasureBadge'),
  };

  // Populate localized UI strings
  if (elements.homeLinkEl) elements.homeLinkEl.textContent = strings.homeLinkLabel;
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
  if (elements.swingLabelEl) elements.swingLabelEl.textContent = strings.pgSwingLabel;
  if (elements.swingPillsEl) {
    const swingLabels = {
      straight: strings.pgSwingStraight,
      light: strings.pgSwingLight,
      jazz: strings.pgSwingJazz,
    };
    for (const pill of elements.swingPillsEl.querySelectorAll('[data-swing]')) {
      const mode = pill.dataset.swing;
      if (swingLabels[mode]) pill.textContent = swingLabels[mode];
    }
  }
  if (elements.rollLabelEl) elements.rollLabelEl.textContent = strings.pgRollLabel;
  if (elements.rollPillsEl) {
    for (const pill of elements.rollPillsEl.querySelectorAll('[data-roll-level]')) {
      const level = Number(pill.dataset.rollLevel);
      pill.title =
        level >= 2
          ? formatString(strings.pgRollBrushTitle, { level })
          : strings.pgRollSingleTitle;
    }
  }
  if (elements.trackRailHeaderEl) elements.trackRailHeaderEl.textContent = strings.pgTrackRailHeader;
  if (elements.shortcutsHintEl) elements.shortcutsHintEl.textContent = strings.pgShortcutsHint;
  if (elements.helpBtnEl) {
    elements.helpBtnEl.setAttribute('aria-label', strings.helpButtonLabel);
    elements.helpBtnEl.title = strings.helpButtonLabel;
  }
  if (elements.helpTitleEl) elements.helpTitleEl.textContent = strings.pgHelpTitle;
  if (elements.helpSubtitleEl) elements.helpSubtitleEl.textContent = strings.pgHelpSubtitle;
  if (elements.helpCloseBtnEl) {
    elements.helpCloseBtnEl.setAttribute('aria-label', strings.battleCloseLabel);
  }
  if (elements.helpTracksHeadingEl) {
    elements.helpTracksHeadingEl.textContent = strings.pgHelpTracksHeading;
  }
  if (elements.helpTracksDescEl) elements.helpTracksDescEl.textContent = strings.pgHelpTracksDesc;
  if (elements.helpMixHeadingEl) elements.helpMixHeadingEl.textContent = strings.pgHelpMixHeading;
  if (elements.helpMixDescEl) elements.helpMixDescEl.textContent = strings.pgHelpMixDesc;
  if (elements.helpRollsHeadingEl) {
    elements.helpRollsHeadingEl.textContent = strings.pgHelpRollsHeading;
  }
  if (elements.helpRollsDescEl) elements.helpRollsDescEl.textContent = strings.pgHelpRollsDesc;
  if (elements.helpIoHeadingEl) elements.helpIoHeadingEl.textContent = strings.pgHelpIoHeading;
  if (elements.helpIoDescEl) elements.helpIoDescEl.textContent = strings.pgHelpIoDesc;
  if (elements.accompLabelEl) elements.accompLabelEl.textContent = strings.pgAccompLabel;
  if (elements.accompMatchBtnEl) {
    elements.accompMatchBtnEl.textContent = strings.pgAccompMatchTempoBtn;
    elements.accompMatchBtnEl.title = strings.pgAccompMatchTempoTitle;
  }
  if (elements.accompVolLabelEl) elements.accompVolLabelEl.textContent = strings.pgAccompVolLabel;
  if (elements.accompVolInputEl) {
    elements.accompVolInputEl.setAttribute('aria-label', strings.pgAccompVolAria);
  }
  if (elements.accompStemsEl) {
    const stemLabels = {
      bass: strings.pgAccompStemBass,
      chords: strings.pgAccompStemChords,
      lead: strings.pgAccompStemLead,
    };
    for (const btn of elements.accompStemsEl.querySelectorAll('[data-stem]')) {
      const stem = btn.dataset.stem;
      if (stemLabels[stem]) {
        btn.textContent = stemLabels[stem];
        btn.title = formatString(strings.pgAccompStemToggleTitle, { stem: stemLabels[stem] });
      }
    }
  }

  // Populate accompaniment piece selector (Off by default, grouped by category)
  if (elements.accompSelectEl) {
    elements.accompSelectEl.setAttribute('aria-label', strings.pgAccompSelectLabel);
    populateAccompanimentSelect(elements.accompSelectEl, {
      catalog: ACCOMPANIMENT_CATALOG,
      offLabel: strings.pgAccompOffOption,
      categoryLabels: strings.accompCategoryLabels,
      formatOptionLabel: (piece) => `${piece.title} (${piece.measures}m · ${piece.defaultBpm} BPM)`,
    });
  }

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
  let accompSynth = null;
  let muted = false;
  let brushLevel = 1;
  let noticeTimer = null;
  let undoState = null;
  let volumePreGestureSnapshot = null;
  let volumePreGestureTrack = -1;

  let theme = loadThemeFromStorage(safeStorage);
  let state = loadDraftFromStorage(safeStorage).state;
  let accompPrefs = loadAccompPrefs(safeStorage);

  function applyTheme(nextTheme) {
    theme = nextTheme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    if (document.body) document.body.dataset.theme = theme;
    if (elements.appEl) elements.appEl.dataset.theme = theme;
    if (elements.themeBtnEl) {
      elements.themeBtnEl.textContent =
        theme === 'dark' ? strings.pgThemeToLight : strings.pgThemeToDark;
      elements.themeBtnEl.title = strings.pgThemeToggleTitle;
      elements.themeBtnEl.setAttribute('aria-pressed', theme === 'light' ? 'true' : 'false');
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

  function ensureAccompSynth(ctx) {
    if (!accompSynth && ctx) {
      accompSynth = createAccompanimentSynth(ctx, {
        volume: accompPrefs.volume,
        muted,
      });
      for (const stem of ['bass', 'chords', 'lead']) {
        accompSynth.setStemMuted(stem, Boolean(accompPrefs.mutedStems[stem]));
      }
    }
    return accompSynth;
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
      onCycleRoll(trackIndex, step) {
        updateState(cycleStepRoll(state, trackIndex, step));
      },
      onDragEnd() {
        saveDraftToStorage(safeStorage, state);
      },
      onChangeSound(trackIndex, soundId) {
        updateState(setTrackSound(state, trackIndex, soundId));
      },
      onVolumeInput(trackIndex, nextVol) {
        if (!volumePreGestureSnapshot || volumePreGestureTrack !== trackIndex) {
          volumePreGestureSnapshot = structuredClone(state);
          volumePreGestureTrack = trackIndex;
        }
        updateState(setTrackVolume(state, trackIndex, nextVol), {
          persist: false,
          keepUndo: true,
          isVolumeGesture: true,
        });
      },
      onVolumeCommit(trackIndex, nextVol) {
        const nextState = setTrackVolume(state, trackIndex, nextVol);
        const snapshot =
          volumePreGestureSnapshot && volumePreGestureTrack === trackIndex
            ? volumePreGestureSnapshot
            : structuredClone(state);
        volumePreGestureSnapshot = null;
        volumePreGestureTrack = -1;
        if (snapshot.tracks?.[trackIndex]?.volume !== nextState.tracks?.[trackIndex]?.volume) {
          undoState = snapshot;
        }
        updateState(nextState, { persist: true, keepUndo: true, isVolumeGesture: true });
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
    getAccompanimentSynth: ensureAccompSynth,
    resumeAnchor: 'absolute',
    onFrame({ stepFloat, totalSteps, accompMeasure, accompTotalMeasures }) {
      gridView.setPlayhead(stepFloat, totalSteps);
      syncAccompMeasureBadge(accompMeasure, accompTotalMeasures);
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
      syncAccompMeasureBadge(0, 0);
      syncTransportControls(false, scheduler.getBpm(), null);
    },
  });

  function syncAccompMeasureBadge(currentMeasure = 0, totalMeasures = 0) {
    if (!elements.accompMeasureBadgeEl) return;
    const piece = getAccompanimentPieceById(accompPrefs.pieceId);
    let nextText;
    if (!piece) {
      nextText = strings.pgAccompMeasureOff;
    } else if (scheduler.isPlaying() && currentMeasure > 0 && totalMeasures > 0) {
      nextText = formatString(strings.pgAccompMeasureLive, {
        current: currentMeasure,
        total: totalMeasures,
      });
    } else {
      nextText = formatString(strings.pgAccompMeasureReady, {
        total: piece.measures,
      });
    }
    if (elements.accompMeasureBadgeEl.textContent !== nextText) {
      elements.accompMeasureBadgeEl.textContent = nextText;
    }
  }

  function syncAccompControls() {
    const piece = getAccompanimentPieceById(accompPrefs.pieceId);
    if (elements.accompSelectEl) {
      elements.accompSelectEl.value = piece ? piece.id : '';
    }
    if (elements.accompMatchBtnEl) {
      elements.accompMatchBtnEl.disabled = !piece;
    }
    const volPct = Math.round(accompPrefs.volume * 100);
    if (elements.accompVolInputEl) {
      elements.accompVolInputEl.value = String(volPct);
      elements.accompVolInputEl.disabled = !piece;
    }
    if (elements.accompVolPctEl) {
      elements.accompVolPctEl.textContent = `${volPct}%`;
    }
    if (elements.accompStemsEl) {
      for (const btn of elements.accompStemsEl.querySelectorAll('[data-stem]')) {
        const stem = btn.dataset.stem;
        const stemMuted = Boolean(accompPrefs.mutedStems[stem]);
        btn.setAttribute('aria-pressed', stemMuted ? 'false' : 'true');
        btn.disabled = !piece || piece.stems?.[stem] === false;
      }
    }
    syncAccompMeasureBadge(0, piece?.measures ?? 0);
  }

  scheduler.setBpm(state.bpm, { quantize: 'immediate' });
  scheduler.setProgram(buildSchedulerProgram(state));
  scheduler.setAccompaniment(getAccompanimentPieceById(accompPrefs.pieceId));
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
      const swingLabelMap = {
        straight: strings.pgSwingStraight,
        light: strings.pgSwingLight,
        jazz: strings.pgSwingJazz,
      };
      elements.summaryLineEl.textContent = formatString(strings.pgSummaryLine, {
        tracks: state.tracks.length,
        steps: getActiveStepCount(state),
        bpm: activeBpm,
        swing: swingLabelMap[state.swing] ?? strings.pgSwingStraight,
      });
    }
  }

  function renderControls() {
    if (elements.nameInputEl && document.activeElement !== elements.nameInputEl) {
      elements.nameInputEl.value = state.name;
    }

    if (elements.swingPillsEl) {
      for (const pill of elements.swingPillsEl.querySelectorAll('[data-swing]')) {
        pill.setAttribute('aria-pressed', pill.dataset.swing === state.swing ? 'true' : 'false');
      }
    }

    if (elements.rollPillsEl) {
      for (const pill of elements.rollPillsEl.querySelectorAll('[data-roll-level]')) {
        pill.setAttribute(
          'aria-pressed',
          Number(pill.dataset.rollLevel) === brushLevel ? 'true' : 'false',
        );
      }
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
      elements.muteBtnEl.textContent = muted ? '🔇' : '🔊';
      elements.muteBtnEl.setAttribute('aria-pressed', muted ? 'true' : 'false');
      elements.muteBtnEl.setAttribute('aria-label', strings.pgMute);
      elements.muteBtnEl.title = muted ? strings.pgMuted : strings.pgMute;
    }

    if (elements.undoBtnEl) {
      elements.undoBtnEl.disabled = undoState === null;
    }

    syncTransportControls();
  }

  function updateState(
    nextState,
    { syncBpmImmediate = false, persist = true, keepUndo = false, isVolumeGesture = false } = {},
  ) {
    if (!isVolumeGesture) {
      volumePreGestureSnapshot = null;
      volumePreGestureTrack = -1;
    }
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
    accompSynth?.setMuted(muted);
    renderControls();
  });

  elements.accompSelectEl?.addEventListener('change', (e) => {
    const piece = getAccompanimentPieceById(e.target.value);
    accompPrefs = {
      ...accompPrefs,
      pieceId: piece ? piece.id : '',
    };
    saveAccompPrefs(safeStorage, accompPrefs);
    scheduler.setAccompaniment(piece);
    syncAccompControls();
  });

  elements.accompMatchBtnEl?.addEventListener('click', () => {
    const piece = getAccompanimentPieceById(accompPrefs.pieceId);
    if (!piece) return;
    captureUndoSnapshot();
    const swingLabelMap = {
      straight: strings.pgSwingStraight,
      light: strings.pgSwingLight,
      jazz: strings.pgSwingJazz,
    };
    let nextState = setPatternSwing(state, piece.recommendedSwing);
    const activePlayback = scheduler.isPlaying() || scheduler.isPausedByVisibility();
    if (activePlayback) {
      state = nextState;
      scheduler.setProgram(buildSchedulerProgram(state));
      scheduler.setBpm(piece.defaultBpm, { quantize: 'nextMeasure' });
      saveDraftToStorage(safeStorage, state);
      gridView.render(state);
      renderControls();
    } else {
      nextState = setPatternBpm(nextState, piece.defaultBpm);
      updateState(nextState, { syncBpmImmediate: true, keepUndo: true });
    }
    showNotice(
      formatString(strings.pgAccompMatchTempoNotice, {
        bpm: piece.defaultBpm,
        swing: swingLabelMap[piece.recommendedSwing] ?? strings.pgSwingStraight,
        title: piece.title,
      }),
      false,
      3000,
    );
  });

  elements.accompVolInputEl?.addEventListener('input', (e) => {
    const pct = Math.max(0, Math.min(100, Number(e.target.value) || 0));
    const nextVol = pct / 100;
    accompPrefs = {
      ...accompPrefs,
      volume: nextVol,
    };
    accompSynth?.setVolume(nextVol);
    if (elements.accompVolPctEl) {
      elements.accompVolPctEl.textContent = `${Math.round(pct)}%`;
    }
  });

  elements.accompVolInputEl?.addEventListener('change', () => {
    saveAccompPrefs(safeStorage, accompPrefs);
  });

  elements.accompStemsEl?.addEventListener('click', (e) => {
    const btn = e.target?.closest?.('[data-stem]');
    if (!btn || btn.disabled) return;
    const stem = btn.dataset.stem;
    if (!Object.hasOwn(accompPrefs.mutedStems, stem)) return;
    const nextMuted = !accompPrefs.mutedStems[stem];
    accompPrefs = {
      ...accompPrefs,
      mutedStems: {
        ...accompPrefs.mutedStems,
        [stem]: nextMuted,
      },
    };
    accompSynth?.setStemMuted(stem, nextMuted);
    saveAccompPrefs(safeStorage, accompPrefs);
    syncAccompControls();
  });

  function captureUndoSnapshot() {
    volumePreGestureSnapshot = null;
    volumePreGestureTrack = -1;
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

  elements.swingPillsEl?.addEventListener('click', (e) => {
    const pill = e.target?.closest?.('[data-swing]');
    if (!pill) return;
    updateState(setPatternSwing(state, pill.dataset.swing));
  });

  elements.rollPillsEl?.addEventListener('click', (e) => {
    const pill = e.target?.closest?.('[data-roll-level]');
    if (!pill) return;
    const nextLevel = Math.max(1, Math.min(4, Number(pill.dataset.rollLevel) || 1));
    brushLevel = nextLevel;
    gridView.setBrushLevel(brushLevel);
    renderControls();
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
    if (isHelpModalOpen) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeHelpModal({ restoreFocus: true });
      }
      return;
    }
    const target = e.target;
    const tag = target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.repeat) return;

    if (e.code === 'Space') {
      if (
        target?.closest?.('.pg-step-cell, .bb-help-menu, .bb-tut-root') ||
        tag === 'BUTTON' ||
        tag === 'A'
      ) {
        return;
      }
      e.preventDefault();
      togglePlayStop();
    } else if (e.code === 'KeyP' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (target?.closest?.('.bb-help-menu, .bb-tut-root')) return;
      e.preventDefault();
      togglePlayStop();
    }
  });

  applyTheme(theme);
  gridView.render(state);
  renderControls();
  syncAccompControls();

  const playgroundTourSteps = [
    {
      id: 'pg-grid',
      title: strings.pgTourStep1Title,
      body: strings.pgTourStep1Body,
      targetSelector: '#pgGridRows',
      interactive: true,
    },
    {
      id: 'pg-rail',
      title: strings.pgTourStep2Title,
      body: strings.pgTourStep2Body,
      targetSelector: '.pg-track-rail',
      interactive: true,
    },
    {
      id: 'pg-rolls',
      title: strings.pgTourStep3Title,
      body: strings.pgTourStep3Body,
      targetSelector: '#pgRollPills',
      interactive: true,
    },
    {
      id: 'pg-swing',
      title: strings.pgTourStep4Title,
      body: strings.pgTourStep4Body,
      targetSelector: '#pgSwingPills',
      interactive: true,
    },
    {
      id: 'pg-presets',
      title: strings.pgTourStep5Title,
      body: strings.pgTourStep5Body,
      targetSelector: ['#pgPresetSelect', '#pgSaveBtn'],
      interactive: false,
    },
  ];

  const tutorialOverlay = createTutorialOverlay({
    surfaceId: 'playground',
    storage: safeStorage,
    strings,
    steps: playgroundTourSteps,
    bottomOffset: '12px',
    focusRestoreEl: elements.helpBtnEl,
    autoOpen: true,
  });

  let isHelpModalOpen = false;

  function closeHelpModal({ restoreFocus = false } = {}) {
    if (!isHelpModalOpen) return;
    isHelpModalOpen = false;
    if (elements.helpOverlayEl) elements.helpOverlayEl.hidden = true;
    if (elements.appEl) elements.appEl.inert = false;
    tutorialOverlay.setSuspended(false);
    if (restoreFocus) elements.helpBtnEl?.focus();
  }

  function openHelpModal() {
    isHelpModalOpen = true;
    if (elements.helpOverlayEl) elements.helpOverlayEl.hidden = false;
    if (elements.appEl) elements.appEl.inert = true;
    tutorialOverlay.setSuspended(true);
    elements.helpCloseBtnEl?.focus();
  }

  let hostChrome = null;

  const helpMenu = createHelpMenu({
    triggerEl: elements.helpBtnEl,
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

  elements.helpCloseBtnEl?.addEventListener('click', () => closeHelpModal({ restoreFocus: true }));
  elements.helpOverlayEl?.addEventListener('click', (e) => {
    if (e.target === elements.helpOverlayEl) {
      closeHelpModal({ restoreFocus: true });
    }
  });

  if (!safeStorage.isPersistent()) {
    showNotice(strings.pgStorageBlocked, false, 5000);
  }

  hostChrome = mountHostChrome({
    onDiagnosticsVisibilityChange: (visible) => {
      helpMenu.setDiagnosticsVisible(visible);
    },
    safeStorage,
    strings,
  });

  return {
    getState: () => state,
    getAccompanimentState: () => ({
      ...accompPrefs,
      playing: scheduler.isPlaying(),
      enabled: scheduler.isAccompanimentEnabled(),
    }),
    scheduler,
  };
}

if (typeof document !== 'undefined' && document.getElementById('pgApp')) {
  globalThis.__playgroundApp = initPlayground();
}
