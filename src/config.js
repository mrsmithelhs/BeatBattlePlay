/**
 * Shared client configuration for BeatBlocks (and BeatBattle).
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock reads.
 */

export const STEPS_PER_BEAT = 4;
export const BEATS_PER_MEASURE = 4;
export const STEPS_PER_MEASURE = STEPS_PER_BEAT * BEATS_PER_MEASURE;
export const MAX_MEASURES = 4;
export const MAX_STEPS = MAX_MEASURES * STEPS_PER_MEASURE;

export const SOUND_LANES = Object.freeze(['kick', 'snare', 'hat']);

export const BEATBLOCKS_PLAY_DURATIONS = Object.freeze([1, 2, 4]);
export const BEATBLOCKS_REST_DURATIONS = Object.freeze([1, 2, 4, 8, 16]);
export const MIN_REPEAT_TIMES = 1;
export const MAX_REPEAT_TIMES = 16;

export const DEFAULT_SPEED_ID = 'slow';

export const SPEED_PRESETS = Object.freeze({
  slow: Object.freeze({
    id: 'slow',
    bpm: 60,
    measuresPerTurn: 5,
  }),
  medium: Object.freeze({
    id: 'medium',
    bpm: 95,
    measuresPerTurn: 8,
  }),
  fast: Object.freeze({
    id: 'fast',
    bpm: 120,
    measuresPerTurn: 10,
  }),
});

export const SPEED_ORDER = Object.freeze(['slow', 'medium', 'fast']);

export const AUDIO_SCHEDULER_CONFIG = Object.freeze({
  lookaheadMs: 25,
  scheduleAheadSec: 0.1,
});

export const BLOCKLY_CONFIG = Object.freeze({
  mediaPath: '../vendor/blockly/media/',
  sounds: false,
});

/**
 * Distinct per-family Blockly colors (WCAG AA+ contrast with white text).
 */
export const BEATBLOCKS_BLOCK_COLORS = Object.freeze({
  whenRun: '#b45309',
  playDrum: '#1d4ed8',
  rest: '#475569',
  repeat: '#0f766e',
  playTogether: '#7e22ce',
});

export function getSpeedPreset(speedId) {
  return SPEED_PRESETS[speedId] ?? SPEED_PRESETS[DEFAULT_SPEED_ID];
}
