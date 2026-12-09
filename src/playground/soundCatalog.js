/**
 * Classroom Playground 24-Voice Hybrid Sound Catalog (`site/src/playground/soundCatalog.js`).
 *
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock reads.
 * Combines 6 existing CC0 WAV voices (Kit A Studio + Kit B Electronic) with
 * 18 deterministic Web Audio synthesized percussion, jazz, and pitched bass voices.
 */

export const PLAYGROUND_SOUND_GROUPS = Object.freeze([
  Object.freeze({
    id: 'studio',
    label: 'Studio Kit',
    sounds: Object.freeze([
      Object.freeze({
        id: 'kitA_kick',
        label: 'Studio Kick',
        groupId: 'studio',
        groupLabel: 'Studio Kit',
        source: 'kitA',
        kitLane: 'kick',
      }),
      Object.freeze({
        id: 'kitA_snare',
        label: 'Studio Snare',
        groupId: 'studio',
        groupLabel: 'Studio Kit',
        source: 'kitA',
        kitLane: 'snare',
      }),
      Object.freeze({
        id: 'kitA_hat',
        label: 'Studio Closed Hat',
        groupId: 'studio',
        groupLabel: 'Studio Kit',
        source: 'kitA',
        kitLane: 'hat',
      }),
    ]),
  }),
  Object.freeze({
    id: 'electronic',
    label: 'Electronic Kit',
    sounds: Object.freeze([
      Object.freeze({
        id: 'kitB_kick',
        label: 'Electro Kick',
        groupId: 'electronic',
        groupLabel: 'Electronic Kit',
        source: 'kitB',
        kitLane: 'kick',
      }),
      Object.freeze({
        id: 'kitB_snare',
        label: 'Electro Snare',
        groupId: 'electronic',
        groupLabel: 'Electronic Kit',
        source: 'kitB',
        kitLane: 'snare',
      }),
      Object.freeze({
        id: 'kitB_hat',
        label: 'Electro Closed Hat',
        groupId: 'electronic',
        groupLabel: 'Electronic Kit',
        source: 'kitB',
        kitLane: 'hat',
      }),
    ]),
  }),
  Object.freeze({
    id: 'jazz',
    label: 'Jazz & Acoustic Kit',
    sounds: Object.freeze([
      Object.freeze({
        id: 'jazz_ride',
        label: 'Jazz Ride Cymbal',
        groupId: 'jazz',
        groupLabel: 'Jazz & Acoustic Kit',
        source: 'synth',
        kitLane: null,
      }),
      Object.freeze({
        id: 'foot_hat_chick',
        label: 'Foot Hi-Hat Chick',
        groupId: 'jazz',
        groupLabel: 'Jazz & Acoustic Kit',
        source: 'synth',
        kitLane: null,
      }),
      Object.freeze({
        id: 'brush_snare',
        label: 'Brush Snare',
        groupId: 'jazz',
        groupLabel: 'Jazz & Acoustic Kit',
        source: 'synth',
        kitLane: null,
      }),
    ]),
  }),
  Object.freeze({
    id: 'expanded',
    label: 'Expanded Drum Kit',
    sounds: Object.freeze([
      Object.freeze({
        id: 'open_hat',
        label: 'Open Hi-Hat',
        groupId: 'expanded',
        groupLabel: 'Expanded Drum Kit',
        source: 'synth',
        kitLane: null,
      }),
      Object.freeze({
        id: 'clap',
        label: 'Hand Clap',
        groupId: 'expanded',
        groupLabel: 'Expanded Drum Kit',
        source: 'synth',
        kitLane: null,
      }),
      Object.freeze({
        id: 'rimshot',
        label: 'Rimshot / Sidestick',
        groupId: 'expanded',
        groupLabel: 'Expanded Drum Kit',
        source: 'synth',
        kitLane: null,
      }),
      Object.freeze({
        id: 'low_tom',
        label: 'Low Tom',
        groupId: 'expanded',
        groupLabel: 'Expanded Drum Kit',
        source: 'synth',
        kitLane: null,
      }),
      Object.freeze({
        id: 'high_tom',
        label: 'High Tom',
        groupId: 'expanded',
        groupLabel: 'Expanded Drum Kit',
        source: 'synth',
        kitLane: null,
      }),
      Object.freeze({
        id: 'crash_ride',
        label: 'Crash Cymbal',
        groupId: 'expanded',
        groupLabel: 'Expanded Drum Kit',
        source: 'synth',
        kitLane: null,
      }),
    ]),
  }),
  Object.freeze({
    id: 'percussion',
    label: 'Classroom Percussion & Pulse',
    sounds: Object.freeze([
      Object.freeze({
        id: 'clave',
        label: 'Clave / Woodblock',
        groupId: 'percussion',
        groupLabel: 'Classroom Percussion & Pulse',
        source: 'synth',
        kitLane: null,
      }),
      Object.freeze({
        id: 'cowbell',
        label: 'Cowbell',
        groupId: 'percussion',
        groupLabel: 'Classroom Percussion & Pulse',
        source: 'synth',
        kitLane: null,
      }),
      Object.freeze({
        id: 'shaker',
        label: 'Shaker',
        groupId: 'percussion',
        groupLabel: 'Classroom Percussion & Pulse',
        source: 'synth',
        kitLane: null,
      }),
      Object.freeze({
        id: 'conga_high',
        label: 'High Conga',
        groupId: 'percussion',
        groupLabel: 'Classroom Percussion & Pulse',
        source: 'synth',
        kitLane: null,
      }),
      Object.freeze({
        id: 'conga_low',
        label: 'Low Conga',
        groupId: 'percussion',
        groupLabel: 'Classroom Percussion & Pulse',
        source: 'synth',
        kitLane: null,
      }),
      Object.freeze({
        id: 'tambourine',
        label: 'Tambourine',
        groupId: 'percussion',
        groupLabel: 'Classroom Percussion & Pulse',
        source: 'synth',
        kitLane: null,
      }),
      Object.freeze({
        id: 'metronome_click',
        label: 'Metronome Click',
        groupId: 'percussion',
        groupLabel: 'Classroom Percussion & Pulse',
        source: 'synth',
        kitLane: null,
      }),
    ]),
  }),
  Object.freeze({
    id: 'bass',
    label: 'Pitched Bass',
    sounds: Object.freeze([
      Object.freeze({
        id: 'sub_bass_c2',
        label: '808 Sub Bass (C2)',
        groupId: 'bass',
        groupLabel: 'Pitched Bass',
        source: 'synth',
        kitLane: null,
      }),
      Object.freeze({
        id: 'bass_pluck_g2',
        label: 'Bass Pluck (G2)',
        groupId: 'bass',
        groupLabel: 'Pitched Bass',
        source: 'synth',
        kitLane: null,
      }),
    ]),
  }),
]);

export const PLAYGROUND_SOUNDS = Object.freeze(
  PLAYGROUND_SOUND_GROUPS.flatMap((group) => group.sounds),
);

export const SOUND_BY_ID = Object.freeze(
  Object.fromEntries(PLAYGROUND_SOUNDS.map((sound) => [sound.id, sound])),
);

export const DEFAULT_TRACK_SOUNDS = Object.freeze([
  'kitA_kick',
  'kitA_snare',
  'kitA_hat',
]);

export const ADD_TRACK_PRIORITY = Object.freeze([
  'clap',
  'open_hat',
  'jazz_ride',
  'brush_snare',
  'foot_hat_chick',
  'conga_high',
  'conga_low',
  'tambourine',
  'clave',
  'sub_bass_c2',
  'cowbell',
  'shaker',
  'low_tom',
  'high_tom',
  'rimshot',
  'crash_ride',
  'bass_pluck_g2',
  'metronome_click',
  'kitB_kick',
  'kitB_snare',
  'kitB_hat',
  'kitA_kick',
  'kitA_snare',
  'kitA_hat',
]);

export function isValidSoundId(soundId) {
  return typeof soundId === 'string' && Object.hasOwn(SOUND_BY_ID, soundId);
}

export function getSoundMeta(soundId) {
  return isValidSoundId(soundId) ? SOUND_BY_ID[soundId] : null;
}
