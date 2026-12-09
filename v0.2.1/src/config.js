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
export const TRIGGER_IDS = Object.freeze(['1', '2', '3', '4']);
export const TRIGGER_START_MODES = Object.freeze(['next_measure', 'immediately']);
export const EFFECT_TYPES = Object.freeze(['volume', 'filter', 'delay']);
export const EFFECT_VALUES = Object.freeze({
  volume: Object.freeze(['full', 'medium', 'low']),
  filter: Object.freeze(['off', 'medium', 'low']),
  delay: Object.freeze(['off', 'high', 'low']),
});
export const DEFAULT_EFFECT_STATE = Object.freeze({
  volume: 'full',
  filter: 'off',
  delay: 'off',
});
export const BEATBLOCKS_FEATURES = Object.freeze({
  showI3InProduction: false,
});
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

export const DEFAULT_GRID_STEPS = 16;
export const DEFAULT_TURNS_TOTAL = 8;
export const MAX_EDITS_PER_TURN = 64;
export const MAX_BEATBLOCKS_OPENING_NOTES = 7;
export const MAX_NOTES_PER_PLAYER = 12;
export const MAX_UNCONTESTED_COLUMNS = 3;

export const DEFAULT_RULESET_ID = 'classic';

export const RULESET_ORDER = Object.freeze(['classic', 'showtime', 'showcase', 'call_response']);

export const RULESETS = Object.freeze({
  classic: Object.freeze({
    id: 'classic',
    label: 'Classic Duel',
    shortLabel: 'Classic',
    description: 'Standard 8-round BeatBattle rules.',
  }),
  showtime: Object.freeze({
    id: 'showtime',
    label: 'Showtime',
    shortLabel: 'Showtime',
    description: '8-round Song Form arc with Beat-4 Fill discounts & Break/Drop bonuses.',
  }),
  showcase: Object.freeze({
    id: 'showcase',
    label: 'Groove Showcase',
    shortLabel: 'Showcase',
    description: 'Public Rhythm Cards (+3 once) & a moving 2-round Hot Beat (+1/col, max +3).',
  }),
  call_response: Object.freeze({
    id: 'call_response',
    label: 'Call & Response',
    shortLabel: 'Call & Resp',
    description: 'Trading Fours on R3/R5/R7: vary lanes on Steps 9–16 for +3 Answered! vs +1 Parrot.',
  }),
});

export function getRuleset(rulesetId) {
  if (typeof rulesetId !== 'string' || !Object.hasOwn(RULESETS, rulesetId)) {
    return null;
  }
  return RULESETS[rulesetId];
}

export const ENERGY_SCHEDULE = Object.freeze({
  baseEarly: 6,
  capEarly: 8,
  baseLate: 8,
  capLate: 10,
  lateTurnsCount: 2,
  maxCarryover: 2,
  muteCarryoverRefund: 0,
  suddenDeathBase: 8,
  suddenDeathCap: 10,
});

export const EDIT_COSTS = Object.freeze({
  add: Object.freeze({
    hat: 1,
    kick: 2,
    snare: 3,
  }),
  slide: 1,
  mute: 0,
});

export const TOKEN_COSTS = Object.freeze({
  accent: 1,
  shield: 2,
});

export const TOKEN_TYPES = Object.freeze(['accent', 'shield']);

export const TOKENS_DISABLED_PERSONAS = Object.freeze([
  'metronome',
  'hunter_warmup',
]);

export function isTokensEnabledByDefault(personaId) {
  if (typeof personaId !== 'string') return true;
  return !TOKENS_DISABLED_PERSONAS.includes(personaId);
}

export const SYNERGY_VALUES = Object.freeze({
  snareHat: 1,
  kickHat: 2,
  fullStack: 3,
  maxColumns: 4,
});

/**
 * Provisional named Round 1 starter grooves (6 notes each).
 * Distinct from The Metronome's signature groove (kick:[0,8], snare:[4,12], hat:[2,6,10]).
 */
export const STARTER_GROOVES = Object.freeze({
  backbeatPocket: Object.freeze({
    id: 'backbeatPocket',
    label: 'Backbeat Pocket',
    provisional: true,
    pattern: Object.freeze({
      kick: Object.freeze([0, 8]),
      snare: Object.freeze([4, 12]),
      hat: Object.freeze([6, 14]),
    }),
  }),
  driveBounce: Object.freeze({
    id: 'driveBounce',
    label: 'Drive Bounce',
    provisional: true,
    pattern: Object.freeze({
      kick: Object.freeze([0, 8]),
      snare: Object.freeze([4, 12]),
      hat: Object.freeze([2, 13]),
    }),
  }),
  syncoStep: Object.freeze({
    id: 'syncoStep',
    label: 'Synco Step',
    provisional: true,
    pattern: Object.freeze({
      kick: Object.freeze([0, 10]),
      snare: Object.freeze([4, 12]),
      hat: Object.freeze([3, 8]),
    }),
  }),
});

export const STARTER_GROOVE_ORDER = Object.freeze([
  'backbeatPocket',
  'driveBounce',
  'syncoStep',
]);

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
  playInOrder: '#be123c',
  setEffect: '#6d28d9',
  whenTriggered: '#15803d',
});

export function getSpeedPreset(speedId) {
  return SPEED_PRESETS[speedId] ?? SPEED_PRESETS[DEFAULT_SPEED_ID];
}
