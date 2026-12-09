/**
 * Classroom Playground Step Sequencer Grid Renderer (`site/src/playground/gridView.js`).
 *
 * Pure DOM view layer:
 * - Renders beat/step ruler (1..16 or 1..32) with Beat-1 and Measure-2 markers
 * - Renders 1..7 track rails (color dot, 24-voice <optgroup> selector, volume slider, M/S/× controls)
 * - Renders clean single-hit cells and 2×/3×/4× drumroll badge cells
 * - Supports pointer drag-painting along a track row, Shift+Click roll cycling,
 *   roving keyboard navigation, and rAF/AudioContext-driven playhead synchronization
 */

import { STEPS_PER_BEAT } from '../config.js';
import { formatString } from '../strings.js';
import {
  PLAYGROUND_DEFAULT_TRACK_VOLUME,
  PLAYGROUND_MIN_TRACKS,
  PLAYGROUND_STEPS_PER_MEASURE,
  clampStepLevel,
  clampTrackVolume,
  getActiveStepCount,
  getAudibleTrackIndices,
} from './patternModel.js';
import { PLAYGROUND_SOUND_GROUPS, getSoundMeta } from './soundCatalog.js';

export function createPlaygroundGridView(elements, strings, callbacks = {}) {
  const {
    gridMatrixEl,
    stepsBadgeEl,
    stepHeadersEl,
    gridRowsEl,
    playheadOverlayEl,
    playheadEl,
  } = elements;

  const {
    onToggleStep = () => {},
    onSetStep = () => {},
    onCycleRoll = () => {},
    onDragEnd = () => {},
    onChangeSound = () => {},
    onVolumeInput = () => {},
    onVolumeCommit = () => {},
    onToggleMute = () => {},
    onToggleSolo = () => {},
    onRemoveTrack = () => {},
  } = callbacks;

  let currentState = null;
  let lastStepCount = -1;
  let lastTrackCount = -1;
  let lastActiveStep = -1;
  let brushLevel = 1;
  let focusCoords = { trackIndex: 0, step: 0 };
  let dragState = null;
  let suppressClickCell = null;
  let suppressSpaceClickCell = null;

  let headerRefs = [];
  let rowRefs = [];

  function buildSoundSelect(trackIndex, selectedSound) {
    const select = document.createElement('select');
    select.className = 'pg-sound-select';
    select.setAttribute(
      'aria-label',
      formatString(strings.pgTrackSoundLabel, { n: trackIndex + 1 }),
    );

    for (const group of PLAYGROUND_SOUND_GROUPS) {
      const optgroup = document.createElement('optgroup');
      optgroup.label = group.label;
      for (const sound of group.sounds) {
        const option = document.createElement('option');
        option.value = sound.id;
        option.textContent = sound.label;
        if (sound.id === selectedSound) {
          option.selected = true;
        }
        optgroup.appendChild(option);
      }
      select.appendChild(optgroup);
    }

    select.addEventListener('change', (e) => {
      onChangeSound(trackIndex, e.target.value);
    });
    return select;
  }

  function updateVolumeControls(refs, trackIndex, volume01) {
    const pct = Math.round(clampTrackVolume(volume01, PLAYGROUND_DEFAULT_TRACK_VOLUME) * 100);
    const pctText = formatString(strings.pgTrackVolumeValue, { pct });
    const volLabel = formatString(strings.pgTrackVolumeLabel, { n: trackIndex + 1 });
    if (refs.volInput) {
      if (Number(refs.volInput.value) !== pct) {
        refs.volInput.value = String(pct);
      }
      refs.volInput.setAttribute('aria-label', volLabel);
      refs.volInput.setAttribute('aria-valuetext', pctText);
      refs.volInput.title = `${volLabel}: ${pctText}`;
    }
    if (refs.volPctEl) {
      refs.volPctEl.textContent = pctText;
    }
  }

  function updateCellAttributes(btn, trackIndex, step, soundId, rawLevel) {
    const level = clampStepLevel(rawLevel);
    const active = level > 0;
    const meta = getSoundMeta(soundId);
    const soundLabel = meta ? meta.label : soundId;
    btn.dataset.level = String(level);
    btn.textContent = level >= 2 ? `${level}×` : '';
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    const stateText =
      level >= 2
        ? formatString(strings.pgStepStateRoll, { level })
        : active
          ? strings.pgStepStateOn
          : strings.pgStepStateOff;
    btn.setAttribute(
      'aria-label',
      formatString(strings.pgStepCellLabel, {
        track: trackIndex + 1,
        sound: soundLabel,
        step: step + 1,
        state: stateText,
      }),
    );
  }

  function focusCell(trackIndex, step) {
    const row = rowRefs[trackIndex];
    const cell = row?.cells?.[step];
    if (!cell) return;
    for (const r of rowRefs) {
      for (const c of r.cells) {
        c.tabIndex = -1;
      }
    }
    focusCoords = { trackIndex, step };
    cell.tabIndex = 0;
    cell.focus();
  }

  function rebuildRuler(stepCount) {
    stepHeadersEl.innerHTML = '';
    headerRefs = [];
    for (let step = 0; step < stepCount; step += 1) {
      const hdr = document.createElement('div');
      hdr.className = 'pg-step-hdr';
      if (step % STEPS_PER_BEAT === 0) {
        hdr.classList.add('is-beat-start');
      }
      if (step === PLAYGROUND_STEPS_PER_MEASURE) {
        hdr.classList.add('is-measure-start');
      }
      hdr.textContent = String(step + 1);
      stepHeadersEl.appendChild(hdr);
      headerRefs.push(hdr);
    }
  }

  function captureGridFocus() {
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    if (!active || !gridRowsEl.contains(active)) return null;
    const rowEl = active.closest?.('.pg-track-row');
    const trackIndex = Number(rowEl?.dataset?.trackIndex);
    if (!Number.isInteger(trackIndex)) return null;
    if (active.classList?.contains('pg-step-cell')) {
      return { role: 'cell', trackIndex, step: Number(active.dataset.step) || 0 };
    }
    if (active.classList?.contains('pg-sound-select')) return { role: 'sound', trackIndex };
    if (active.classList?.contains('pg-track-vol')) return { role: 'vol', trackIndex };
    if (active.classList?.contains('is-mute')) return { role: 'mute', trackIndex };
    if (active.classList?.contains('is-solo')) return { role: 'solo', trackIndex };
    if (active.classList?.contains('is-remove')) return { role: 'remove', trackIndex };
    return null;
  }

  function restoreGridFocus(savedFocus) {
    if (!savedFocus || rowRefs.length === 0) return;
    const clampedTrack = Math.max(0, Math.min(rowRefs.length - 1, savedFocus.trackIndex));
    const refs = rowRefs[clampedTrack];
    if (!refs) return;
    if (savedFocus.role === 'cell') {
      const clampedStep = Math.max(0, Math.min(refs.cells.length - 1, savedFocus.step));
      focusCell(clampedTrack, clampedStep);
    } else if (savedFocus.role === 'sound') {
      refs.selectEl?.focus();
    } else if (savedFocus.role === 'vol') {
      refs.volInput?.focus();
    } else if (savedFocus.role === 'mute') {
      refs.muteBtn?.focus();
    } else if (savedFocus.role === 'solo') {
      refs.soloBtn?.focus();
    } else if (savedFocus.role === 'remove') {
      if (refs.removeBtn && !refs.removeBtn.disabled) {
        refs.removeBtn.focus();
      } else {
        refs.selectEl?.focus();
      }
    }
  }

  function rebuildRows(state) {
    const savedFocus = captureGridFocus();
    const stepCount = getActiveStepCount(state);
    const trackCount = state.tracks.length;
    gridRowsEl.innerHTML = '';
    rowRefs = [];

    if (focusCoords.trackIndex >= trackCount) {
      focusCoords.trackIndex = Math.max(0, trackCount - 1);
    }
    if (focusCoords.step >= stepCount) {
      focusCoords.step = Math.max(0, stepCount - 1);
    }

    for (let trackIdx = 0; trackIdx < trackCount; trackIdx += 1) {
      const track = state.tracks[trackIdx];
      const rowEl = document.createElement('div');
      rowEl.className = 'pg-track-row';
      rowEl.dataset.trackIndex = String(trackIdx);

      const railEl = document.createElement('div');
      railEl.className = 'pg-track-rail';

      const dotEl = document.createElement('span');
      dotEl.className = 'pg-track-dot';
      dotEl.setAttribute('aria-hidden', 'true');

      const selectEl = buildSoundSelect(trackIdx, track.sound);

      const volInput = document.createElement('input');
      volInput.type = 'range';
      volInput.className = 'pg-track-vol';
      volInput.min = '0';
      volInput.max = '100';
      volInput.step = '1';
      volInput.value = String(
        Math.round(clampTrackVolume(track.volume, PLAYGROUND_DEFAULT_TRACK_VOLUME) * 100),
      );

      const volPctEl = document.createElement('span');
      volPctEl.className = 'pg-track-vol-pct';
      volPctEl.setAttribute('aria-hidden', 'true');

      volInput.addEventListener('input', (e) => {
        const nextVol = Math.max(0, Math.min(1, Number(e.target.value) / 100));
        onVolumeInput(trackIdx, nextVol);
      });
      volInput.addEventListener('change', (e) => {
        const nextVol = Math.max(0, Math.min(1, Number(e.target.value) / 100));
        onVolumeCommit(trackIdx, nextVol);
      });

      const muteBtn = document.createElement('button');
      muteBtn.type = 'button';
      muteBtn.className = 'pg-rail-btn is-mute';
      muteBtn.textContent = 'M';
      muteBtn.title = formatString(strings.pgTrackMuteLabel, { n: trackIdx + 1 });
      muteBtn.setAttribute('aria-label', muteBtn.title);
      muteBtn.setAttribute('aria-pressed', track.muted ? 'true' : 'false');
      muteBtn.addEventListener('click', () => onToggleMute(trackIdx));

      const soloBtn = document.createElement('button');
      soloBtn.type = 'button';
      soloBtn.className = 'pg-rail-btn is-solo';
      soloBtn.textContent = 'S';
      soloBtn.title = formatString(strings.pgTrackSoloLabel, { n: trackIdx + 1 });
      soloBtn.setAttribute('aria-label', soloBtn.title);
      soloBtn.setAttribute('aria-pressed', track.solo ? 'true' : 'false');
      soloBtn.addEventListener('click', () => onToggleSolo(trackIdx));

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'pg-rail-btn is-remove';
      removeBtn.textContent = '×';
      removeBtn.title = formatString(strings.pgTrackRemoveLabel, { n: trackIdx + 1 });
      removeBtn.setAttribute('aria-label', removeBtn.title);
      removeBtn.disabled = trackCount <= PLAYGROUND_MIN_TRACKS;
      removeBtn.addEventListener('click', () => onRemoveTrack(trackIdx));

      railEl.append(dotEl, selectEl, volInput, volPctEl, muteBtn, soloBtn, removeBtn);

      const cellsWrap = document.createElement('div');
      cellsWrap.className = 'pg-track-cells';
      const cells = [];

      for (let step = 0; step < stepCount; step += 1) {
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'pg-step-cell';
        if (step % STEPS_PER_BEAT === 0) {
          cell.classList.add('is-beat-start');
        }
        if (step === PLAYGROUND_STEPS_PER_MEASURE) {
          cell.classList.add('is-measure-start');
        }
        cell.dataset.trackIndex = String(trackIdx);
        cell.dataset.step = String(step);
        cell.tabIndex =
          trackIdx === focusCoords.trackIndex && step === focusCoords.step ? 0 : -1;

        updateCellAttributes(cell, trackIdx, step, track.sound, track.steps[step]);

        cell.addEventListener('pointerdown', (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          suppressClickCell = cell;
          focusCoords = { trackIndex: trackIdx, step };
          for (const r of rowRefs) {
            for (const c of r.cells) {
              c.tabIndex = c === cell ? 0 : -1;
            }
          }
          if (e.shiftKey) {
            dragState = null;
            onCycleRoll(trackIdx, step);
            return;
          }
          const currentLevel = clampStepLevel(currentState?.tracks?.[trackIdx]?.steps?.[step]);
          const targetLevel =
            brushLevel >= 2
              ? currentLevel === brushLevel
                ? 0
                : brushLevel
              : currentLevel > 0
                ? 0
                : 1;
          dragState = { trackIndex: trackIdx, value: targetLevel, moved: false };
          onSetStep(trackIdx, step, targetLevel, true);
        });

        cell.addEventListener('pointerenter', () => {
          if (!dragState || dragState.trackIndex !== trackIdx) return;
          const currentLevel = clampStepLevel(currentState?.tracks?.[trackIdx]?.steps?.[step]);
          if (dragState.value === 1 && currentLevel >= 1) return;
          if (currentLevel !== dragState.value) {
            dragState.moved = true;
            onSetStep(trackIdx, step, dragState.value, true);
          }
        });

        cell.addEventListener('click', (e) => {
          if (suppressClickCell === cell) {
            suppressClickCell = null;
            return;
          }
          if (suppressSpaceClickCell === cell) {
            suppressSpaceClickCell = null;
            return;
          }
          if (e.detail === 0) {
            if (e.shiftKey) {
              onCycleRoll(trackIdx, step);
            } else if (brushLevel >= 2) {
              const currentLevel = clampStepLevel(currentState?.tracks?.[trackIdx]?.steps?.[step]);
              onSetStep(trackIdx, step, currentLevel === brushLevel ? 0 : brushLevel, false);
            } else {
              onToggleStep(trackIdx, step);
            }
          }
        });

        cell.addEventListener('keydown', (e) => {
          if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            if (e.repeat) return;
            if (e.key === ' ') {
              suppressSpaceClickCell = cell;
            }
            if (e.shiftKey) {
              onCycleRoll(trackIdx, step);
            } else if (brushLevel >= 2) {
              const currentLevel = clampStepLevel(currentState?.tracks?.[trackIdx]?.steps?.[step]);
              onSetStep(trackIdx, step, currentLevel === brushLevel ? 0 : brushLevel, false);
            } else {
              onToggleStep(trackIdx, step);
            }
            return;
          }
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            focusCell(trackIdx, Math.min(stepCount - 1, step + 1));
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            focusCell(trackIdx, Math.max(0, step - 1));
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            focusCell(Math.min(trackCount - 1, trackIdx + 1), step);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            focusCell(Math.max(0, trackIdx - 1), step);
          } else if (e.key === 'Home') {
            e.preventDefault();
            focusCell(trackIdx, 0);
          } else if (e.key === 'End') {
            e.preventDefault();
            focusCell(trackIdx, stepCount - 1);
          }
        });

        cell.addEventListener('keyup', (e) => {
          if (e.key === ' ' && suppressSpaceClickCell === cell) {
            setTimeout(() => {
              if (suppressSpaceClickCell === cell) {
                suppressSpaceClickCell = null;
              }
            }, 0);
          }
        });

        cell.addEventListener('blur', () => {
          if (suppressSpaceClickCell === cell) {
            suppressSpaceClickCell = null;
          }
        });

        cellsWrap.appendChild(cell);
        cells.push(cell);
      }

      rowEl.append(railEl, cellsWrap);
      gridRowsEl.appendChild(rowEl);
      const refs = { rowEl, selectEl, volInput, volPctEl, muteBtn, soloBtn, removeBtn, cells };
      updateVolumeControls(refs, trackIdx, track.volume);
      rowRefs.push(refs);
    }

    restoreGridFocus(savedFocus);
  }

  function handlePointerMove(e) {
    if (!dragState) return;
    const target = document.elementFromPoint(e.clientX, e.clientY);
    const cell = target?.closest?.('.pg-step-cell');
    if (!cell) return;
    const trackIdx = Number(cell.dataset.trackIndex);
    const step = Number(cell.dataset.step);
    if (trackIdx !== dragState.trackIndex || !Number.isInteger(step)) return;
    const currentLevel = clampStepLevel(currentState?.tracks?.[trackIdx]?.steps?.[step]);
    if (dragState.value === 1 && currentLevel >= 1) return;
    if (currentLevel !== dragState.value) {
      dragState.moved = true;
      onSetStep(trackIdx, step, dragState.value, true);
    }
  }

  function handlePointerUp() {
    const hadDrag = Boolean(dragState);
    dragState = null;
    suppressClickCell = null;
    suppressSpaceClickCell = null;
    if (hadDrag) {
      onDragEnd();
    }
  }

  gridRowsEl.addEventListener('pointermove', handlePointerMove);
  globalThis.window?.addEventListener?.('pointerup', handlePointerUp);
  globalThis.window?.addEventListener?.('pointercancel', handlePointerUp);

  function render(state) {
    currentState = state;
    const stepCount = getActiveStepCount(state);
    const trackCount = state.tracks.length;

    gridMatrixEl.dataset.steps = String(stepCount);
    gridMatrixEl.style.setProperty('--pg-steps', String(stepCount));
    gridMatrixEl.style.setProperty('--pg-track-count', String(trackCount));
    if (playheadOverlayEl) {
      playheadOverlayEl.style.setProperty('--pg-track-count', String(trackCount));
    }
    if (stepsBadgeEl) {
      stepsBadgeEl.textContent = formatString(strings.pgStepsCountBadge, { count: stepCount });
    }

    if (stepCount !== lastStepCount) {
      rebuildRuler(stepCount);
      lastStepCount = stepCount;
      lastActiveStep = -1;
    }

    if (trackCount !== lastTrackCount || rowRefs.length !== trackCount || rowRefs[0]?.cells?.length !== stepCount) {
      rebuildRows(state);
      lastTrackCount = trackCount;
      lastActiveStep = -1;
    }

    const audibleSet = new Set(getAudibleTrackIndices(state.tracks));

    for (let trackIdx = 0; trackIdx < trackCount; trackIdx += 1) {
      const track = state.tracks[trackIdx];
      const refs = rowRefs[trackIdx];
      if (!refs) continue;

      refs.rowEl.classList.toggle('is-inaudible', !audibleSet.has(trackIdx));
      if (refs.selectEl.value !== track.sound) {
        refs.selectEl.value = track.sound;
      }
      updateVolumeControls(refs, trackIdx, track.volume);
      refs.muteBtn.setAttribute('aria-pressed', track.muted ? 'true' : 'false');
      refs.soloBtn.setAttribute('aria-pressed', track.solo ? 'true' : 'false');
      refs.removeBtn.disabled = trackCount <= PLAYGROUND_MIN_TRACKS;

      for (let step = 0; step < stepCount; step += 1) {
        const cell = refs.cells[step];
        updateCellAttributes(cell, trackIdx, step, track.sound, track.steps[step]);
      }
    }
  }

  function setBrushLevel(level) {
    const parsed = clampStepLevel(level);
    brushLevel = parsed >= 1 ? parsed : 1;
  }

  function setPlayhead(stepFloat, totalSteps) {
    const safeTotal = Number.isInteger(totalSteps) && totalSteps > 0 ? totalSteps : lastStepCount;
    if (!Number.isFinite(stepFloat) || stepFloat < 0 || safeTotal <= 0) {
      if (playheadEl) playheadEl.hidden = true;
      if (lastActiveStep !== -1) {
        headerRefs[lastActiveStep]?.classList.remove('is-active-col');
        for (const r of rowRefs) {
          r.cells[lastActiveStep]?.classList.remove('is-active-col');
        }
        lastActiveStep = -1;
      }
      return;
    }

    const wrappedFloat = ((stepFloat % safeTotal) + safeTotal) % safeTotal;
    const activeStep = Math.floor(wrappedFloat) % safeTotal;

    if (playheadEl) {
      playheadEl.hidden = false;
      playheadEl.style.left = `${(wrappedFloat / safeTotal) * 100}%`;
      playheadEl.style.width = `${(1 / safeTotal) * 100}%`;
    }

    if (activeStep !== lastActiveStep) {
      if (lastActiveStep !== -1) {
        headerRefs[lastActiveStep]?.classList.remove('is-active-col');
        for (const r of rowRefs) {
          r.cells[lastActiveStep]?.classList.remove('is-active-col');
        }
      }
      headerRefs[activeStep]?.classList.add('is-active-col');
      for (const r of rowRefs) {
        r.cells[activeStep]?.classList.add('is-active-col');
      }
      lastActiveStep = activeStep;
    }
  }

  function dispose() {
    gridRowsEl.removeEventListener('pointermove', handlePointerMove);
    globalThis.window?.removeEventListener?.('pointerup', handlePointerUp);
    globalThis.window?.removeEventListener?.('pointercancel', handlePointerUp);
  }

  return {
    render,
    setBrushLevel,
    setPlayhead,
    dispose,
  };
}
