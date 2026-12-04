/**
 * Classroom Playground Pure Pattern Model & Portable JSON (`site/src/playground/patternModel.js`).
 *
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock reads.
 * Supports 1..7 tracks, 18 hybrid sound voices, non-destructive 16/32 step toggling,
 * DAW-style Mute/Solo resolution, built-in classroom presets, and strict JSON export/import.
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
export const PLAYGROUND_SCHEMA_ID = 'beatbattle-playground-pattern-v1';
export const PLAYGROUND_DRAFT_STORAGE_KEY = 'bb:playground-draft:v1';
export const THEME_STORAGE_KEY = 'bb:theme:v1';
export const VALID_THEMES = Object.freeze(['dark', 'light']);

const DEFAULT_PATTERN_NAME = 'Classroom Groove';

function createEmptySteps() {
  return Array(PLAYGROUND_MAX_STEPS).fill(false);
}

function stepsFromIndices(indices) {
  const steps = createEmptySteps();
  if (!Array.isArray(indices)) return steps;
  for (const idx of indices) {
    if (Number.isInteger(idx) && idx >= 0 && idx < PLAYGROUND_MAX_STEPS) {
      steps[idx] = true;
    }
  }
  return steps;
}

function normalizeStepsMask(rawSteps) {
  if (Array.isArray(rawSteps) && rawSteps.length === PLAYGROUND_MAX_STEPS && typeof rawSteps[0] === 'boolean') {
    return rawSteps.map((v) => Boolean(v));
  }
  return stepsFromIndices(rawSteps);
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
    steps: normalizeStepsMask(track.steps),
  };
}

export function createTrack(options = {}) {
  const sound = isValidSoundId(options.sound) ? options.sound : DEFAULT_TRACK_SOUNDS[0];
  return {
    sound,
    muted: Boolean(options.muted),
    solo: Boolean(options.solo),
    steps: normalizeStepsMask(options.steps),
  };
}

export function createPlaygroundState(options = {}) {
  const measures = options.measures === 2 ? 2 : 1;
  const bpm = clampBpm(options.bpm ?? PLAYGROUND_DEFAULT_BPM);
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
]);

export function createPresetState(presetId) {
  const preset = PLAYGROUND_PRESETS.find((p) => p.id === presetId) ?? PLAYGROUND_PRESETS[0];
  return createPlaygroundState({
    name: preset.pattern.name,
    bpm: preset.pattern.bpm,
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

export function toggleStep(state, trackIndex, step, forceValue) {
  if (!Number.isInteger(trackIndex) || trackIndex < 0 || trackIndex >= state.tracks.length) {
    return state;
  }
  if (!Number.isInteger(step) || step < 0 || step >= PLAYGROUND_MAX_STEPS) {
    return state;
  }
  const nextTracks = state.tracks.map((track, idx) => {
    const cloned = cloneTrack(track);
    if (idx === trackIndex) {
      cloned.steps[step] = typeof forceValue === 'boolean' ? forceValue : !cloned.steps[step];
    }
    return cloned;
  });
  return {
    ...state,
    tracks: nextTracks,
  };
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

  const events = [];
  for (let step = 0; step < activeStepCount; step += 1) {
    for (const trackIdx of audibleIndices) {
      const track = tracks[trackIdx];
      if (track?.steps?.[step]) {
        events.push({ step, sound: track.sound });
      }
    }
  }

  return {
    measures,
    events,
    spans: [],
  };
}

function collectActiveIndices(steps, limit) {
  const indices = [];
  for (let s = 0; s < limit; s += 1) {
    if (steps[s]) indices.push(s);
  }
  return indices;
}

export function exportPatternJson(state) {
  const measures = state?.measures === 2 ? 2 : 1;
  const stepCount = measures * PLAYGROUND_STEPS_PER_MEASURE;
  return {
    schema: PLAYGROUND_SCHEMA_ID,
    name: sanitizePatternName(state?.name) || DEFAULT_PATTERN_NAME,
    bpm: clampBpm(state?.bpm ?? PLAYGROUND_DEFAULT_BPM),
    measures,
    steps: stepCount,
    tracks: (Array.isArray(state?.tracks) ? state.tracks : []).map((track) => ({
      sound: isValidSoundId(track.sound) ? track.sound : DEFAULT_TRACK_SOUNDS[0],
      muted: Boolean(track.muted),
      solo: Boolean(track.solo),
      steps: collectActiveIndices(track.steps, stepCount),
    })),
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
    for (const s of rawTrack.steps) {
      if (Number.isInteger(s) && s >= PLAYGROUND_STEPS_PER_MEASURE && s < PLAYGROUND_MAX_STEPS) {
        hasSecondMeasureStep = true;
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

    const stepSet = new Set();
    for (const s of rawTrack.steps) {
      if (Number.isInteger(s) && s >= 0 && s < PLAYGROUND_MAX_STEPS) {
        stepSet.add(s);
      }
    }

    assignedTracks.push(
      createTrack({
        sound,
        muted: Boolean(rawTrack.muted),
        solo: Boolean(rawTrack.solo),
        steps: Array.from(stepSet).sort((a, b) => a - b),
      }),
    );
  }

  const name = sanitizePatternName(parsed.name) || DEFAULT_PATTERN_NAME;

  return {
    ok: true,
    state: {
      name,
      bpm,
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
    measures: state?.measures === 2 ? 2 : 1,
    preserveMeasures: true,
    steps: getActiveStepCount(state),
    tracks: (Array.isArray(state?.tracks) ? state.tracks : []).map((track) => ({
      sound: isValidSoundId(track.sound) ? track.sound : DEFAULT_TRACK_SOUNDS[0],
      muted: Boolean(track.muted),
      solo: Boolean(track.solo),
      steps: collectActiveIndices(track.steps, PLAYGROUND_MAX_STEPS),
    })),
  };
  try {
    const persisted = Boolean(storage.setItem(PLAYGROUND_DRAFT_STORAGE_KEY, JSON.stringify(payload)));
    return { persisted };
  } catch {
    return { persisted: false };
  }
}
