/**
 * Classroom Playground Pure Pattern Model & Portable JSON (`site/src/playground/patternModel.js`).
 *
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock reads.
 * Supports 1..7 tracks, 24 hybrid sound voices, per-track volume (0..1),
 * per-step drumroll levels (0..4), audio-only Swing ('straight' | 'light' | 'jazz'),
 * non-destructive 16/32 step toggling, DAW-style Mute/Solo resolution,
 * 10 built-in classroom presets, and backwards-compatible JSON export/import.
 */

import {
  ADD_TRACK_PRIORITY,
  DEFAULT_TRACK_SOUNDS,
  isValidSoundId,
} from './soundCatalog.js';

export const PLAYGROUND_MIN_TRACKS = 1;
export const PLAYGROUND_DEFAULT_TRACKS = 3;
export const PLAYGROUND_MAX_TRACKS = 7;
export const PLAYGROUND_STEPS_PER_MEASURE = 16;
export const PLAYGROUND_MAX_MEASURES = 2;
export const PLAYGROUND_MAX_STEPS = PLAYGROUND_STEPS_PER_MEASURE * PLAYGROUND_MAX_MEASURES;
export const PLAYGROUND_MIN_BPM = 40;
export const PLAYGROUND_MAX_BPM = 180;
export const PLAYGROUND_DEFAULT_BPM = 95;
export const PLAYGROUND_DEFAULT_TRACK_VOLUME = 0.85;
export const PLAYGROUND_MIN_STEP_LEVEL = 0;
export const PLAYGROUND_MAX_STEP_LEVEL = 4;
export const PLAYGROUND_SWING_MODES = Object.freeze({
  straight: 0,
  light: 0.18,
  jazz: 0.33,
});
export const PLAYGROUND_DEFAULT_SWING = 'straight';
export const VALID_SWING_MODES = Object.freeze(['straight', 'light', 'jazz']);
export const PLAYGROUND_SCHEMA_ID = 'beatbattle-playground-pattern-v1';
export const PLAYGROUND_DRAFT_STORAGE_KEY = 'bb:playground-draft:v1';
export const THEME_STORAGE_KEY = 'bb:theme:v1';
export const VALID_THEMES = Object.freeze(['dark', 'light']);

const DEFAULT_PATTERN_NAME = 'Classroom Groove';

function createEmptySteps() {
  return Array(PLAYGROUND_MAX_STEPS).fill(0);
}

export function clampStepLevel(value) {
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value === null || value === undefined || value === '') return 0;
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(Math.max(PLAYGROUND_MIN_STEP_LEVEL, Math.min(PLAYGROUND_MAX_STEP_LEVEL, num)));
}

export function clampTrackVolume(value, fallback = PLAYGROUND_DEFAULT_TRACK_VOLUME) {
  if (value === undefined || value === null || value === '') return fallback;
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(1, num));
}

export function normalizeSwingMode(value) {
  return typeof value === 'string' && VALID_SWING_MODES.includes(value)
    ? value
    : PLAYGROUND_DEFAULT_SWING;
}

export function getSwingAmount(mode) {
  const normalized = normalizeSwingMode(mode);
  return PLAYGROUND_SWING_MODES[normalized];
}

function isDenseStepArray(rawSteps) {
  if (!Array.isArray(rawSteps)) return false;
  if (rawSteps.length === 0) return false;
  if (rawSteps.some((v) => typeof v === 'boolean')) return true;
  if (
    (rawSteps.length === PLAYGROUND_STEPS_PER_MEASURE || rawSteps.length === PLAYGROUND_MAX_STEPS) &&
    rawSteps.every((v) => Number.isInteger(v) && v >= PLAYGROUND_MIN_STEP_LEVEL && v <= PLAYGROUND_MAX_STEP_LEVEL)
  ) {
    return true;
  }
  return false;
}

function normalizeStepsInput(rawSteps, rawRolls = null, warnings = null, trackNum = 0) {
  const steps = createEmptySteps();
  if (Array.isArray(rawSteps)) {
    if (isDenseStepArray(rawSteps)) {
      const limit = Math.min(PLAYGROUND_MAX_STEPS, rawSteps.length);
      for (let i = 0; i < limit; i += 1) {
        steps[i] = clampStepLevel(rawSteps[i]);
      }
    } else {
      for (const entry of rawSteps) {
        if (Number.isInteger(entry) && entry >= 0 && entry < PLAYGROUND_MAX_STEPS) {
          steps[entry] = Math.max(steps[entry], 1);
        } else if (Array.isArray(entry) && Number.isInteger(entry[0]) && entry[0] >= 0 && entry[0] < PLAYGROUND_MAX_STEPS) {
          steps[entry[0]] = clampStepLevel(entry[1] ?? 1);
        } else if (entry && typeof entry === 'object' && Number.isInteger(entry.step) && entry.step >= 0 && entry.step < PLAYGROUND_MAX_STEPS) {
          steps[entry.step] = clampStepLevel(entry.level ?? entry.count ?? entry.subHits ?? 1);
        }
      }
    }
  }

  if (rawRolls && typeof rawRolls === 'object' && !Array.isArray(rawRolls)) {
    for (const [rawKey, rawLvl] of Object.entries(rawRolls)) {
      const idx = Number(rawKey);
      if (!Number.isInteger(idx) || idx < 0 || idx >= PLAYGROUND_MAX_STEPS) {
        warnings?.push(`Roll entry "${rawKey}" on track ${trackNum} is outside steps 1–32 and was ignored.`);
        continue;
      }
      if (steps[idx] <= 0) {
        warnings?.push(`Roll entry for inactive step ${idx + 1} on track ${trackNum} was ignored.`);
        continue;
      }
      const parsed = rawLvl === null || rawLvl === '' || typeof rawLvl === 'boolean' ? Number.NaN : Number(rawLvl);
      if (!Number.isFinite(parsed)) {
        warnings?.push(`Invalid roll level on track ${trackNum}, step ${idx + 1} fell back to 1x.`);
        continue;
      }
      const lvl = clampStepLevel(parsed);
      if (lvl !== Math.round(parsed) || lvl < 1) {
        warnings?.push(`Roll level ${parsed} on track ${trackNum}, step ${idx + 1} was clamped to ${Math.max(1, lvl)}x.`);
      }
      if (lvl >= 1) {
        steps[idx] = lvl;
      }
    }
  }

  return steps;
}

export function sanitizePatternName(name) {
  if (typeof name !== 'string') return '';
  return name.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 48);
}

export function clampBpm(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return PLAYGROUND_DEFAULT_BPM;
  return Math.round(Math.max(PLAYGROUND_MIN_BPM, Math.min(PLAYGROUND_MAX_BPM, num)));
}

function pickUnusedSound(tracks, fallbackIndex = 0) {
  const used = new Set(tracks.map((t) => t.sound));
  for (const candidate of ADD_TRACK_PRIORITY) {
    if (!used.has(candidate)) {
      return candidate;
    }
  }
  return ADD_TRACK_PRIORITY[fallbackIndex % ADD_TRACK_PRIORITY.length];
}

function cloneTrack(track) {
  return {
    sound: isValidSoundId(track.sound) ? track.sound : DEFAULT_TRACK_SOUNDS[0],
    muted: Boolean(track.muted),
    solo: Boolean(track.solo),
    volume: clampTrackVolume(track.volume, PLAYGROUND_DEFAULT_TRACK_VOLUME),
    steps: normalizeStepsInput(track.steps, track.rolls),
  };
}

export function createTrack(options = {}) {
  const sound = isValidSoundId(options.sound) ? options.sound : DEFAULT_TRACK_SOUNDS[0];
  return {
    sound,
    muted: Boolean(options.muted),
    solo: Boolean(options.solo),
    volume: clampTrackVolume(options.volume, PLAYGROUND_DEFAULT_TRACK_VOLUME),
    steps: normalizeStepsInput(options.steps, options.rolls),
  };
}

export function createPlaygroundState(options = {}) {
  const measures = options.measures === 2 ? 2 : 1;
  const bpm = clampBpm(options.bpm ?? PLAYGROUND_DEFAULT_BPM);
  const swing = normalizeSwingMode(options.swing);
  const name = sanitizePatternName(options.name) || DEFAULT_PATTERN_NAME;

  let tracks;
  if (Array.isArray(options.tracks) && options.tracks.length >= PLAYGROUND_MIN_TRACKS) {
    tracks = options.tracks.slice(0, PLAYGROUND_MAX_TRACKS).map((t) => createTrack(t));
  } else {
    tracks = DEFAULT_TRACK_SOUNDS.map((sound) => createTrack({ sound }));
  }

  return {
    name,
    bpm,
    swing,
    measures,
    tracks,
  };
}

export const PLAYGROUND_PRESETS = Object.freeze([
  Object.freeze({
    id: 'empty',
    label: 'Empty (Start Fresh)',
    pattern: Object.freeze({
      name: 'Classroom Groove',
      bpm: 95,
      swing: 'straight',
      measures: 1,
      tracks: Object.freeze([
        Object.freeze({ sound: 'kitA_kick', steps: Object.freeze([]) }),
        Object.freeze({ sound: 'kitA_snare', steps: Object.freeze([]) }),
        Object.freeze({ sound: 'kitA_hat', steps: Object.freeze([]) }),
      ]),
    }),
  }),
  Object.freeze({
    id: 'backbeatPocket',
    label: 'Backbeat Pocket',
    pattern: Object.freeze({
      name: 'Backbeat Pocket',
      bpm: 95,
      swing: 'straight',
      measures: 1,
      tracks: Object.freeze([
        Object.freeze({ sound: 'kitA_kick', steps: Object.freeze([0, 8]) }),
        Object.freeze({ sound: 'kitA_snare', steps: Object.freeze([4, 12]) }),
        Object.freeze({ sound: 'kitA_hat', steps: Object.freeze([0, 2, 4, 6, 8, 10, 12, 14]) }),
      ]),
    }),
  }),
  Object.freeze({
    id: 'fourOnFloor',
    label: 'Four-on-the-Floor',
    pattern: Object.freeze({
      name: 'Four-on-the-Floor',
      bpm: 120,
      swing: 'straight',
      measures: 1,
      tracks: Object.freeze([
        Object.freeze({ sound: 'kitB_kick', steps: Object.freeze([0, 4, 8, 12]) }),
        Object.freeze({ sound: 'clap', steps: Object.freeze([4, 12]) }),
        Object.freeze({ sound: 'kitB_hat', steps: Object.freeze([0, 4, 8, 12]) }),
        Object.freeze({ sound: 'open_hat', steps: Object.freeze([2, 6, 10, 14]) }),
      ]),
    }),
  }),
  Object.freeze({
    id: 'tresilloSyncopation',
    label: 'Tresillo / Syncopation',
    pattern: Object.freeze({
      name: 'Tresillo / Syncopation',
      bpm: 100,
      swing: 'straight',
      measures: 1,
      tracks: Object.freeze([
        Object.freeze({ sound: 'kitA_kick', steps: Object.freeze([0, 3, 6, 10, 12]) }),
        Object.freeze({ sound: 'clave', steps: Object.freeze([0, 3, 6, 10, 12]) }),
        Object.freeze({ sound: 'kitA_snare', steps: Object.freeze([4, 12]) }),
        Object.freeze({ sound: 'shaker', steps: Object.freeze([0, 2, 4, 6, 8, 10, 12, 14]) }),
      ]),
    }),
  }),
  Object.freeze({
    id: 'boomBap',
    label: 'Boom-Bap',
    pattern: Object.freeze({
      name: 'Boom-Bap',
      bpm: 88,
      swing: 'straight',
      measures: 1,
      tracks: Object.freeze([
        Object.freeze({ sound: 'kitA_kick', steps: Object.freeze([0, 7, 10]) }),
        Object.freeze({ sound: 'kitA_snare', steps: Object.freeze([4, 12]) }),
        Object.freeze({ sound: 'kitA_hat', steps: Object.freeze([0, 2, 4, 6, 8, 10, 12, 14]) }),
        Object.freeze({ sound: 'sub_bass_c2', steps: Object.freeze([0, 7, 10]) }),
      ]),
    }),
  }),
  Object.freeze({
    id: 'twoMeasureFill',
    label: 'Two-Measure Fill',
    pattern: Object.freeze({
      name: 'Two-Measure Fill',
      bpm: 95,
      swing: 'straight',
      measures: 2,
      tracks: Object.freeze([
        Object.freeze({ sound: 'kitA_kick', steps: Object.freeze([0, 8, 16, 24]) }),
        Object.freeze({ sound: 'kitA_snare', steps: Object.freeze([4, 12, 20, 28, 30]) }),
        Object.freeze({
          sound: 'kitA_hat',
          steps: Object.freeze([0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26]),
        }),
        Object.freeze({ sound: 'high_tom', steps: Object.freeze([28, 29]) }),
        Object.freeze({ sound: 'low_tom', steps: Object.freeze([30, 31]) }),
        Object.freeze({ sound: 'crash_ride', steps: Object.freeze([0]) }),
      ]),
    }),
  }),
  Object.freeze({
    id: 'jazzSwingQuartet',
    label: 'Jazz Swing Quartet',
    pattern: Object.freeze({
      name: 'Jazz Swing Quartet',
      bpm: 112,
      swing: 'jazz',
      measures: 1,
      tracks: Object.freeze([
        Object.freeze({ sound: 'jazz_ride', volume: 0.9, steps: Object.freeze([0, 4, 6, 8, 12, 14]) }),
        Object.freeze({ sound: 'foot_hat_chick', volume: 0.85, steps: Object.freeze([4, 12]) }),
        Object.freeze({ sound: 'brush_snare', volume: 0.6, steps: Object.freeze([2, 4, 10, 12]) }),
        Object.freeze({ sound: 'kitA_kick', volume: 0.65, steps: Object.freeze([0, 8]) }),
        Object.freeze({ sound: 'bass_pluck_g2', volume: 0.78, steps: Object.freeze([0, 4, 8, 12]) }),
      ]),
    }),
  }),
  Object.freeze({
    id: 'bossaNova1216',
    label: '12/16 Bossa Nova',
    pattern: Object.freeze({
      name: '12/16 Bossa Nova',
      bpm: 118,
      swing: 'straight',
      measures: 1,
      tracks: Object.freeze([
        Object.freeze({ sound: 'kitA_kick', volume: 0.85, steps: Object.freeze([0, 3, 4, 7, 8, 11, 12, 15]) }),
        Object.freeze({ sound: 'rimshot', volume: 0.85, steps: Object.freeze([0, 3, 6, 10, 12]) }),
        Object.freeze({ sound: 'conga_high', volume: 0.8, steps: Object.freeze([2, 6, 11, 14]) }),
        Object.freeze({ sound: 'conga_low', volume: 0.8, steps: Object.freeze([4, 7, 15]) }),
        Object.freeze({ sound: 'shaker', volume: 0.55, steps: Object.freeze([0, 2, 4, 6, 8, 10, 12, 14]) }),
      ]),
    }),
  }),
  Object.freeze({
    id: 'bluesShuffle',
    label: 'Blues Shuffle',
    pattern: Object.freeze({
      name: 'Blues Shuffle',
      bpm: 96,
      swing: 'jazz',
      measures: 1,
      tracks: Object.freeze([
        Object.freeze({ sound: 'kitA_kick', volume: 0.85, steps: Object.freeze([0, 8]) }),
        Object.freeze({ sound: 'kitA_snare', volume: 0.85, steps: Object.freeze([4, 12]) }),
        Object.freeze({ sound: 'jazz_ride', volume: 0.75, steps: Object.freeze([0, 2, 4, 6, 8, 10, 12, 14]) }),
        Object.freeze({ sound: 'foot_hat_chick', volume: 0.7, steps: Object.freeze([4, 12]) }),
        Object.freeze({ sound: 'sub_bass_c2', volume: 0.7, steps: Object.freeze([0, 2, 4, 6, 8, 10, 12, 14]) }),
      ]),
    }),
  }),
  Object.freeze({
    id: 'snareRollMarch',
    label: 'Snare Roll March',
    pattern: Object.freeze({
      name: 'Snare Roll March',
      bpm: 100,
      swing: 'straight',
      measures: 1,
      tracks: Object.freeze([
        Object.freeze({ sound: 'kitA_kick', volume: 0.85, steps: Object.freeze([0, 4, 8, 12]) }),
        Object.freeze({
          sound: 'kitA_snare',
          volume: 0.88,
          steps: Object.freeze([2, 4, 6, 8, 10, 12, 14, 15]),
          rolls: Object.freeze({ 2: 2, 6: 2, 10: 3, 14: 4, 15: 4 }),
        }),
        Object.freeze({ sound: 'crash_ride', volume: 0.65, steps: Object.freeze([0]) }),
        Object.freeze({ sound: 'tambourine', volume: 0.7, steps: Object.freeze([4, 12]) }),
      ]),
    }),
  }),
]);

export function createPresetState(presetId) {
  const preset = PLAYGROUND_PRESETS.find((p) => p.id === presetId) ?? PLAYGROUND_PRESETS[0];
  return createPlaygroundState({
    name: preset.pattern.name,
    bpm: preset.pattern.bpm,
    swing: preset.pattern.swing,
    measures: preset.pattern.measures,
    tracks: preset.pattern.tracks,
  });
}

export function getActiveStepCount(state) {
  return state?.measures === 2 ? PLAYGROUND_MAX_STEPS : PLAYGROUND_STEPS_PER_MEASURE;
}

export function canAddTrack(state) {
  return Array.isArray(state?.tracks) && state.tracks.length < PLAYGROUND_MAX_TRACKS;
}

export function canRemoveTrack(state) {
  return Array.isArray(state?.tracks) && state.tracks.length > PLAYGROUND_MIN_TRACKS;
}

export function addTrack(state) {
  if (!canAddTrack(state)) return state;
  const nextSound = pickUnusedSound(state.tracks, state.tracks.length);
  return {
    ...state,
    tracks: [...state.tracks.map(cloneTrack), createTrack({ sound: nextSound })],
  };
}

export function removeTrack(state, trackIndex) {
  if (!canRemoveTrack(state)) return state;
  if (!Number.isInteger(trackIndex) || trackIndex < 0 || trackIndex >= state.tracks.length) {
    return state;
  }
  const nextTracks = state.tracks.filter((_, idx) => idx !== trackIndex).map(cloneTrack);
  return {
    ...state,
    tracks: nextTracks,
  };
}

export function setTrackSound(state, trackIndex, soundId) {
  if (!isValidSoundId(soundId)) return state;
  if (!Number.isInteger(trackIndex) || trackIndex < 0 || trackIndex >= state.tracks.length) {
    return state;
  }
  const nextTracks = state.tracks.map((track, idx) =>
    idx === trackIndex ? { ...cloneTrack(track), sound: soundId } : cloneTrack(track),
  );
  return {
    ...state,
    tracks: nextTracks,
  };
}

export function setTrackVolume(state, trackIndex, nextVolume) {
  if (!Number.isInteger(trackIndex) || trackIndex < 0 || trackIndex >= state.tracks.length) {
    return state;
  }
  const volume = clampTrackVolume(nextVolume, clampTrackVolume(state.tracks[trackIndex]?.volume));
  const nextTracks = state.tracks.map((track, idx) =>
    idx === trackIndex ? { ...cloneTrack(track), volume } : cloneTrack(track),
  );
  return {
    ...state,
    tracks: nextTracks,
  };
}

export function toggleTrackMute(state, trackIndex) {
  if (!Number.isInteger(trackIndex) || trackIndex < 0 || trackIndex >= state.tracks.length) {
    return state;
  }
  const nextTracks = state.tracks.map((track, idx) =>
    idx === trackIndex ? { ...cloneTrack(track), muted: !track.muted } : cloneTrack(track),
  );
  return {
    ...state,
    tracks: nextTracks,
  };
}

export function toggleTrackSolo(state, trackIndex) {
  if (!Number.isInteger(trackIndex) || trackIndex < 0 || trackIndex >= state.tracks.length) {
    return state;
  }
  const nextTracks = state.tracks.map((track, idx) =>
    idx === trackIndex ? { ...cloneTrack(track), solo: !track.solo } : cloneTrack(track),
  );
  return {
    ...state,
    tracks: nextTracks,
  };
}

export function setStepLevel(state, trackIndex, step, level) {
  if (!Number.isInteger(trackIndex) || trackIndex < 0 || trackIndex >= state.tracks.length) {
    return state;
  }
  if (!Number.isInteger(step) || step < 0 || step >= PLAYGROUND_MAX_STEPS) {
    return state;
  }
  const normalizedLevel = clampStepLevel(level);
  const nextTracks = state.tracks.map((track, idx) => {
    const cloned = cloneTrack(track);
    if (idx === trackIndex) {
      cloned.steps[step] = normalizedLevel;
    }
    return cloned;
  });
  return {
    ...state,
    tracks: nextTracks,
  };
}

export function toggleStep(state, trackIndex, step, forceValue) {
  if (!Number.isInteger(trackIndex) || trackIndex < 0 || trackIndex >= state.tracks.length) {
    return state;
  }
  if (!Number.isInteger(step) || step < 0 || step >= PLAYGROUND_MAX_STEPS) {
    return state;
  }
  const current = clampStepLevel(state.tracks[trackIndex]?.steps?.[step]);
  let nextLevel;
  if (typeof forceValue === 'boolean') {
    nextLevel = forceValue ? 1 : 0;
  } else if (typeof forceValue === 'number') {
    nextLevel = clampStepLevel(forceValue);
  } else {
    nextLevel = current > 0 ? 0 : 1;
  }
  return setStepLevel(state, trackIndex, step, nextLevel);
}

export function cycleStepRoll(state, trackIndex, step) {
  if (!Number.isInteger(trackIndex) || trackIndex < 0 || trackIndex >= state.tracks.length) {
    return state;
  }
  if (!Number.isInteger(step) || step < 0 || step >= PLAYGROUND_MAX_STEPS) {
    return state;
  }
  const current = clampStepLevel(state.tracks[trackIndex]?.steps?.[step]);
  let nextLevel;
  if (current <= 1) {
    nextLevel = 2;
  } else if (current < PLAYGROUND_MAX_STEP_LEVEL) {
    nextLevel = current + 1;
  } else {
    nextLevel = 1;
  }
  return setStepLevel(state, trackIndex, step, nextLevel);
}

export function clearTrack(state, trackIndex) {
  if (!Number.isInteger(trackIndex) || trackIndex < 0 || trackIndex >= state.tracks.length) {
    return state;
  }
  const nextTracks = state.tracks.map((track, idx) => {
    const cloned = cloneTrack(track);
    if (idx === trackIndex) {
      cloned.steps = createEmptySteps();
    }
    return cloned;
  });
  return {
    ...state,
    tracks: nextTracks,
  };
}

export function clearAllSteps(state) {
  const nextTracks = state.tracks.map((track) => ({
    ...cloneTrack(track),
    steps: createEmptySteps(),
  }));
  return {
    ...state,
    tracks: nextTracks,
  };
}

export function setMeasures(state, nextMeasures) {
  const normalized = nextMeasures === 2 ? 2 : 1;
  if (state.measures === normalized) return state;
  return {
    ...state,
    measures: normalized,
    tracks: state.tracks.map(cloneTrack),
  };
}

export function copyMeasure1ToMeasure2(state) {
  const nextTracks = state.tracks.map((track) => {
    const cloned = cloneTrack(track);
    for (let s = 0; s < PLAYGROUND_STEPS_PER_MEASURE; s += 1) {
      cloned.steps[PLAYGROUND_STEPS_PER_MEASURE + s] = cloned.steps[s];
    }
    return cloned;
  });
  return {
    ...state,
    tracks: nextTracks,
  };
}

export function setPatternName(state, nextName) {
  const cleaned = sanitizePatternName(nextName);
  return {
    ...state,
    name: cleaned || DEFAULT_PATTERN_NAME,
    tracks: state.tracks.map(cloneTrack),
  };
}

export function setPatternBpm(state, nextBpm) {
  return {
    ...state,
    bpm: clampBpm(nextBpm),
    tracks: state.tracks.map(cloneTrack),
  };
}

export function setPatternSwing(state, nextSwing) {
  return {
    ...state,
    swing: normalizeSwingMode(nextSwing),
    tracks: state.tracks.map(cloneTrack),
  };
}

export function getAudibleTrackIndices(tracks) {
  if (!Array.isArray(tracks) || tracks.length === 0) return [];
  const hasSolo = tracks.some((t) => Boolean(t?.solo));
  const audible = [];
  for (let i = 0; i < tracks.length; i += 1) {
    const t = tracks[i];
    if (!t || t.muted) continue;
    if (hasSolo && !t.solo) continue;
    audible.push(i);
  }
  return audible;
}

export function buildSchedulerProgram(state) {
  const measures = state?.measures === 2 ? 2 : 1;
  const activeStepCount = measures * PLAYGROUND_STEPS_PER_MEASURE;
  const tracks = Array.isArray(state?.tracks) ? state.tracks : [];
  const audibleIndices = getAudibleTrackIndices(tracks);
  const swing = getSwingAmount(state?.swing);

  const events = [];
  for (let step = 0; step < activeStepCount; step += 1) {
    for (const trackIdx of audibleIndices) {
      const track = tracks[trackIdx];
      const level = clampStepLevel(track?.steps?.[step]);
      if (level > 0) {
        events.push({
          step,
          sound: track.sound,
          velocity: clampTrackVolume(track.volume, PLAYGROUND_DEFAULT_TRACK_VOLUME),
          subHits: level,
        });
      }
    }
  }

  return {
    measures,
    swing,
    events,
    spans: [],
  };
}

function collectSerializedSteps(steps, limit) {
  const indices = [];
  const rolls = {};
  let hasRolls = false;
  for (let s = 0; s < limit; s += 1) {
    const lvl = clampStepLevel(steps?.[s]);
    if (lvl > 0) {
      indices.push(s);
      if (lvl >= 2) {
        rolls[String(s)] = lvl;
        hasRolls = true;
      }
    }
  }
  return { indices, rolls: hasRolls ? rolls : null };
}

function serializeTrack(track, limit) {
  const { indices, rolls } = collectSerializedSteps(track.steps, limit);
  const entry = {
    sound: isValidSoundId(track.sound) ? track.sound : DEFAULT_TRACK_SOUNDS[0],
    muted: Boolean(track.muted),
    solo: Boolean(track.solo),
    volume: clampTrackVolume(track.volume, PLAYGROUND_DEFAULT_TRACK_VOLUME),
    steps: indices,
  };
  if (rolls) {
    entry.rolls = rolls;
  }
  return entry;
}

export function exportPatternJson(state) {
  const measures = state?.measures === 2 ? 2 : 1;
  const stepCount = measures * PLAYGROUND_STEPS_PER_MEASURE;
  return {
    schema: PLAYGROUND_SCHEMA_ID,
    name: sanitizePatternName(state?.name) || DEFAULT_PATTERN_NAME,
    bpm: clampBpm(state?.bpm ?? PLAYGROUND_DEFAULT_BPM),
    swing: normalizeSwingMode(state?.swing),
    measures,
    steps: stepCount,
    tracks: (Array.isArray(state?.tracks) ? state.tracks : []).map((track) =>
      serializeTrack(track, stepCount),
    ),
  };
}

export function suggestExportFilename(name) {
  const cleaned = sanitizePatternName(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${cleaned || 'classroom-groove'}.beatbattle-pattern.json`;
}

export function importPatternJson(rawInput) {
  let parsed = rawInput;
  if (typeof rawInput === 'string') {
    try {
      parsed = JSON.parse(rawInput);
    } catch {
      return {
        ok: false,
        errorCode: 'invalid_json',
        errorMessage: 'That file is not valid JSON.',
      };
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      errorCode: 'invalid_object',
      errorMessage: 'Pattern JSON must be an object.',
    };
  }

  if (parsed.schema !== PLAYGROUND_SCHEMA_ID) {
    return {
      ok: false,
      errorCode: 'invalid_schema',
      errorMessage: `Unsupported pattern format (expected ${PLAYGROUND_SCHEMA_ID}).`,
    };
  }

  if (
    !Array.isArray(parsed.tracks) ||
    parsed.tracks.length < PLAYGROUND_MIN_TRACKS ||
    parsed.tracks.length > PLAYGROUND_MAX_TRACKS
  ) {
    return {
      ok: false,
      errorCode: 'invalid_tracks',
      errorMessage: `Pattern must contain between ${PLAYGROUND_MIN_TRACKS} and ${PLAYGROUND_MAX_TRACKS} tracks.`,
    };
  }

  if (typeof parsed.bpm !== 'number' || !Number.isFinite(parsed.bpm)) {
    return {
      ok: false,
      errorCode: 'invalid_bpm',
      errorMessage: 'Pattern BPM must be a valid number.',
    };
  }

  const warnings = [];
  const bpm = clampBpm(parsed.bpm);
  if (bpm !== Math.round(parsed.bpm)) {
    warnings.push(
      `Tempo ${Math.round(parsed.bpm)} BPM was clamped to ${bpm} BPM (${PLAYGROUND_MIN_BPM}–${PLAYGROUND_MAX_BPM}).`,
    );
  }

  let swing = PLAYGROUND_DEFAULT_SWING;
  if (parsed.swing !== undefined) {
    if (typeof parsed.swing === 'string' && VALID_SWING_MODES.includes(parsed.swing)) {
      swing = parsed.swing;
    } else {
      warnings.push(`Unknown swing "${String(parsed.swing)}" fell back to "straight".`);
    }
  }

  if (
    parsed.measures !== undefined &&
    parsed.measures !== 1 &&
    parsed.measures !== 2
  ) {
    return {
      ok: false,
      errorCode: 'invalid_measures',
      errorMessage: 'Pattern measures must be 1 or 2.',
    };
  }

  const normalizedStepsByTrack = [];
  let hasSecondMeasureStep = false;
  for (let i = 0; i < parsed.tracks.length; i += 1) {
    const rawTrack = parsed.tracks[i];
    if (!rawTrack || typeof rawTrack !== 'object' || Array.isArray(rawTrack)) {
      return {
        ok: false,
        errorCode: 'invalid_track_entry',
        errorMessage: `Track ${i + 1} is malformed.`,
      };
    }
    if (!Array.isArray(rawTrack.steps)) {
      return {
        ok: false,
        errorCode: 'invalid_track_steps',
        errorMessage: `Track ${i + 1} must have a steps array.`,
      };
    }
    const normalizedSteps = normalizeStepsInput(rawTrack.steps, rawTrack.rolls, warnings, i + 1);
    normalizedStepsByTrack.push(normalizedSteps);
    for (let s = PLAYGROUND_STEPS_PER_MEASURE; s < PLAYGROUND_MAX_STEPS; s += 1) {
      if (normalizedSteps[s] > 0) {
        hasSecondMeasureStep = true;
        break;
      }
    }
  }

  let measures = 1;
  if (parsed.measures === 2 || parsed.steps === PLAYGROUND_MAX_STEPS) {
    measures = 2;
  } else if (parsed.measures === undefined && hasSecondMeasureStep) {
    measures = 2;
  } else if (parsed.measures === 1 && parsed.preserveMeasures !== true && hasSecondMeasureStep) {
    measures = 2;
  }

  const assignedTracks = [];
  const usedSounds = new Set();

  for (let i = 0; i < parsed.tracks.length; i += 1) {
    const rawTrack = parsed.tracks[i];
    let sound = rawTrack.sound;
    if (!isValidSoundId(sound)) {
      let fallback = DEFAULT_TRACK_SOUNDS.find((id) => !usedSounds.has(id));
      if (!fallback) {
        fallback = ADD_TRACK_PRIORITY.find((id) => !usedSounds.has(id)) ?? DEFAULT_TRACK_SOUNDS[0];
      }
      warnings.push(
        `Unknown sound "${String(rawTrack.sound ?? '')}" on track ${i + 1} fell back to "${fallback}".`,
      );
      sound = fallback;
    }
    usedSounds.add(sound);

    let volume = PLAYGROUND_DEFAULT_TRACK_VOLUME;
    if (rawTrack.volume !== undefined) {
      const parsedVol =
        rawTrack.volume === null || rawTrack.volume === '' || typeof rawTrack.volume === 'boolean'
          ? Number.NaN
          : Number(rawTrack.volume);
      if (!Number.isFinite(parsedVol)) {
        warnings.push(
          `Invalid volume on track ${i + 1} fell back to ${Math.round(PLAYGROUND_DEFAULT_TRACK_VOLUME * 100)}%.`,
        );
      } else if (parsedVol < 0 || parsedVol > 1) {
        volume = clampTrackVolume(parsedVol, PLAYGROUND_DEFAULT_TRACK_VOLUME);
        warnings.push(
          `Volume ${parsedVol} on track ${i + 1} was clamped to ${Math.round(volume * 100)}%.`,
        );
      } else {
        volume = parsedVol;
      }
    }

    assignedTracks.push(
      createTrack({
        sound,
        muted: Boolean(rawTrack.muted),
        solo: Boolean(rawTrack.solo),
        volume,
        steps: normalizedStepsByTrack[i],
      }),
    );
  }

  const name = sanitizePatternName(parsed.name) || DEFAULT_PATTERN_NAME;

  return {
    ok: true,
    state: {
      name,
      bpm,
      swing,
      measures,
      tracks: assignedTracks,
    },
    warnings,
  };
}

export function loadThemeFromStorage(storage) {
  if (!storage || typeof storage.getItem !== 'function') return 'dark';
  try {
    const raw = storage.getItem(THEME_STORAGE_KEY);
    return VALID_THEMES.includes(raw) ? raw : 'dark';
  } catch {
    return 'dark';
  }
}

export function saveThemeToStorage(storage, theme) {
  const normalized = VALID_THEMES.includes(theme) ? theme : 'dark';
  let persisted = false;
  if (storage && typeof storage.setItem === 'function') {
    try {
      persisted = Boolean(storage.setItem(THEME_STORAGE_KEY, normalized));
    } catch {
      persisted = false;
    }
  }
  return { theme: normalized, persisted };
}

export function loadDraftFromStorage(storage) {
  if (!storage || typeof storage.getItem !== 'function') {
    return { state: createPlaygroundState(), restored: false };
  }
  try {
    const raw = storage.getItem(PLAYGROUND_DRAFT_STORAGE_KEY);
    if (!raw || typeof raw !== 'string') {
      return { state: createPlaygroundState(), restored: false };
    }
    const result = importPatternJson(raw);
    if (!result.ok) {
      return { state: createPlaygroundState(), restored: false };
    }
    return { state: result.state, restored: true };
  } catch {
    return { state: createPlaygroundState(), restored: false };
  }
}

export function saveDraftToStorage(storage, state) {
  if (!storage || typeof storage.setItem !== 'function') {
    return { persisted: false };
  }
  const payload = {
    schema: PLAYGROUND_SCHEMA_ID,
    name: sanitizePatternName(state?.name) || DEFAULT_PATTERN_NAME,
    bpm: clampBpm(state?.bpm ?? PLAYGROUND_DEFAULT_BPM),
    swing: normalizeSwingMode(state?.swing),
    measures: state?.measures === 2 ? 2 : 1,
    preserveMeasures: true,
    steps: getActiveStepCount(state),
    tracks: (Array.isArray(state?.tracks) ? state.tracks : []).map((track) =>
      serializeTrack(track, PLAYGROUND_MAX_STEPS),
    ),
  };
  try {
    const persisted = Boolean(storage.setItem(PLAYGROUND_DRAFT_STORAGE_KEY, JSON.stringify(payload)));
    return { persisted };
  } catch {
    return { persisted: false };
  }
}
