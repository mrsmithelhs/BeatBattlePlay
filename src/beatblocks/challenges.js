/**
 * BeatBlocks I2 Challenges (3 required + 2 optional stretch) and versioned Blockly starters.
 *
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock reads, zero eval.
 */

import { FROZEN_BLOCK_IDS, hashStarterWorkspace } from './converter.js';

function chainBlocks(blocks) {
  if (!blocks || blocks.length === 0) return undefined;
  const cloned = blocks.map((b) => ({ ...b }));
  for (let i = 0; i < cloned.length - 1; i++) {
    cloned[i].next = { block: cloned[i + 1] };
  }
  return cloned[0];
}

function makeWorkspace(anchorId, attachedBlocks = []) {
  const whenRun = {
    type: FROZEN_BLOCK_IDS.WHEN_RUN,
    id: anchorId,
    x: 24,
    y: 24,
  };
  const first = chainBlocks(attachedBlocks);
  if (first) {
    whenRun.next = { block: first };
  }
  return {
    blocks: {
      languageVersion: 0,
      blocks: [whenRun],
    },
  };
}

function playDrum(id, sound, dur) {
  return {
    type: FROZEN_BLOCK_IDS.PLAY_DRUM,
    id,
    fields: { SOUND: sound, DUR: dur },
  };
}

function restBlock(id, dur) {
  return {
    type: FROZEN_BLOCK_IDS.REST,
    id,
    fields: { DUR: dur },
  };
}

function repeatBlock(id, times, bodyBlocks) {
  const first = chainBlocks(bodyBlocks);
  return {
    type: FROZEN_BLOCK_IDS.REPEAT,
    id,
    fields: { TIMES: times },
    inputs: first ? { DO: { block: first } } : {},
  };
}

function togetherBlock(id, directChildBlocks) {
  const first = chainBlocks(directChildBlocks);
  return {
    type: FROZEN_BLOCK_IDS.PLAY_TOGETHER,
    id,
    inputs: first ? { DO: { block: first } } : {},
  };
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze(value[key]);
    }
  }
  return value;
}

function defineChallenge(spec) {
  const hash = hashStarterWorkspace(spec.starterWorkspace);
  return deepFreeze({
    ...spec,
    starterVersion: `1-${hash}`,
  });
}

// ---------------------------------------------------------------------------
// Challenge 1 (Required): Sequence + Play Together (folds in I1)
// ---------------------------------------------------------------------------
const c1Starter = makeWorkspace('c1_start_when', [
  togetherBlock('c1_start_tog_1', [
    playDrum('c1_start_k1', 'kick', 4),
    playDrum('c1_start_h1', 'hat', 4),
  ]),
]);

const c1Reference = makeWorkspace('c1_ref_when', [
  togetherBlock('c1_ref_tog_1', [
    playDrum('c1_ref_k1', 'kick', 4),
    playDrum('c1_ref_h1', 'hat', 4),
  ]),
  playDrum('c1_ref_s1', 'snare', 4),
  togetherBlock('c1_ref_tog_2', [
    playDrum('c1_ref_k2', 'kick', 4),
    playDrum('c1_ref_h2', 'hat', 4),
  ]),
  playDrum('c1_ref_s2', 'snare', 4),
]);

// ---------------------------------------------------------------------------
// Challenge 2 (Required): Build & Compress with Repeat
// ---------------------------------------------------------------------------
const c2Starter = makeWorkspace('c2_start_when');

const c2Reference = makeWorkspace('c2_ref_when', [
  repeatBlock('c2_ref_rep', 4, [
    playDrum('c2_ref_k', 'kick', 2),
    playDrum('c2_ref_h', 'hat', 2),
  ]),
]);

// ---------------------------------------------------------------------------
// Challenge 3 (Required): Repeat + Play Together + Music Lab-Aligned Rest
// ---------------------------------------------------------------------------
const c3Starter = makeWorkspace('c3_start_when');

const c3Reference = makeWorkspace('c3_ref_when', [
  repeatBlock('c3_ref_rep', 2, [
    togetherBlock('c3_ref_tog', [
      playDrum('c3_ref_k', 'kick', 2),
      playDrum('c3_ref_h', 'hat', 2),
    ]),
    restBlock('c3_ref_rest', 4),
    playDrum('c3_ref_s', 'snare', 2),
  ]),
]);

// ---------------------------------------------------------------------------
// Stretch 1 (Optional): Syncopated Groove with BeatBlocks 16th Rest & Hi-Hat
// ---------------------------------------------------------------------------
const s1Starter = makeWorkspace('s1_start_when');

const s1Reference = makeWorkspace('s1_ref_when', [
  repeatBlock('s1_ref_rep', 2, [
    togetherBlock('s1_ref_tog', [
      playDrum('s1_ref_k', 'kick', 2),
      playDrum('s1_ref_h1', 'hat', 2),
    ]),
    restBlock('s1_ref_rest', 1),
    playDrum('s1_ref_h2', 'hat', 1),
    playDrum('s1_ref_s', 'snare', 2),
    playDrum('s1_ref_h3', 'hat', 2),
  ]),
]);

// ---------------------------------------------------------------------------
// Stretch 2 (Optional): 2-Measure Layered Groove (Repeat + Together + Rest)
// ---------------------------------------------------------------------------
const s2Starter = makeWorkspace('s2_start_when');

const s2Reference = makeWorkspace('s2_ref_when', [
  repeatBlock('s2_ref_rep', 2, [
    togetherBlock('s2_ref_tog_1', [
      playDrum('s2_ref_k1', 'kick', 4),
      playDrum('s2_ref_h1', 'hat', 4),
    ]),
    togetherBlock('s2_ref_tog_2', [
      playDrum('s2_ref_s1', 'snare', 4),
      playDrum('s2_ref_h2', 'hat', 4),
    ]),
  ]),
  togetherBlock('s2_ref_tog_3', [
    playDrum('s2_ref_k2', 'kick', 2),
    playDrum('s2_ref_h3', 'hat', 2),
  ]),
  playDrum('s2_ref_h4', 'hat', 2),
  playDrum('s2_ref_s2', 'snare', 4),
  restBlock('s2_ref_rest', 4),
  togetherBlock('s2_ref_tog_4', [
    playDrum('s2_ref_k3', 'kick', 2),
    playDrum('s2_ref_s3', 'snare', 2),
  ]),
  playDrum('s2_ref_h5', 'hat', 2),
]);

export const I2_CHALLENGES = Object.freeze([
  defineChallenge({
    id: 'i2-1-layer-and-step',
    title: 'Layer and Step',
    prompt:
      'Stack kick and hat inside play together on beats 1 and 3, with snare alone on beats 2 and 4 (1 measure, 16 steps).',
    required: true,
    requiresRepeat: false,
    toolboxBlocks: [FROZEN_BLOCK_IDS.PLAY_DRUM, FROZEN_BLOCK_IDS.PLAY_TOGETHER],
    starterWorkspace: c1Starter,
    referenceSolution: c1Reference,
    target: {
      measures: 1,
      events: [
        { step: 0, sound: 'kick' },
        { step: 0, sound: 'hat' },
        { step: 4, sound: 'snare' },
        { step: 8, sound: 'kick' },
        { step: 8, sound: 'hat' },
        { step: 12, sound: 'snare' },
      ],
    },
  }),

  defineChallenge({
    id: 'i2-2-repeat-the-groove',
    title: 'Repeat the Groove',
    prompt:
      'Build a 1-measure (16-step) alternating kick-and-hat pulse by wrapping two 8th notes inside a repeat 4 times block.',
    required: true,
    requiresRepeat: true,
    toolboxBlocks: [
      FROZEN_BLOCK_IDS.PLAY_DRUM,
      FROZEN_BLOCK_IDS.PLAY_TOGETHER,
      FROZEN_BLOCK_IDS.REPEAT,
    ],
    starterWorkspace: c2Starter,
    referenceSolution: c2Reference,
    target: {
      measures: 1,
      events: [
        { step: 0, sound: 'kick' },
        { step: 2, sound: 'hat' },
        { step: 4, sound: 'kick' },
        { step: 6, sound: 'hat' },
        { step: 8, sound: 'kick' },
        { step: 10, sound: 'hat' },
        { step: 12, sound: 'kick' },
        { step: 14, sound: 'hat' },
      ],
    },
  }),

  defineChallenge({
    id: 'i2-3-repeat-with-rest',
    title: 'Space in the Loop',
    prompt:
      'Use repeat 2 times with play together, a 1-beat (4-step) rest, and snare to land each snare on the "and" of beats 2 and 4 (1 measure, 16 steps).',
    required: true,
    requiresRepeat: true,
    toolboxBlocks: [
      FROZEN_BLOCK_IDS.PLAY_DRUM,
      FROZEN_BLOCK_IDS.PLAY_TOGETHER,
      FROZEN_BLOCK_IDS.REPEAT,
      FROZEN_BLOCK_IDS.REST,
    ],
    starterWorkspace: c3Starter,
    referenceSolution: c3Reference,
    target: {
      measures: 1,
      events: [
        { step: 0, sound: 'kick' },
        { step: 0, sound: 'hat' },
        { step: 6, sound: 'snare' },
        { step: 8, sound: 'kick' },
        { step: 8, sound: 'hat' },
        { step: 14, sound: 'snare' },
      ],
    },
  }),

  defineChallenge({
    id: 'i2-stretch-1-16th-pickup',
    title: 'Stretch: 16th-Note Pickup',
    prompt:
      'Use a BeatBlocks 16th (1-step) rest and a 16th hi-hat pickup inside a repeat 2 times loop for a crisp 1-measure groove.',
    required: false,
    requiresRepeat: true,
    toolboxBlocks: [
      FROZEN_BLOCK_IDS.PLAY_DRUM,
      FROZEN_BLOCK_IDS.PLAY_TOGETHER,
      FROZEN_BLOCK_IDS.REPEAT,
      FROZEN_BLOCK_IDS.REST,
    ],
    starterWorkspace: s1Starter,
    referenceSolution: s1Reference,
    target: {
      measures: 1,
      events: [
        { step: 0, sound: 'kick' },
        { step: 0, sound: 'hat' },
        { step: 3, sound: 'hat' },
        { step: 4, sound: 'snare' },
        { step: 6, sound: 'hat' },
        { step: 8, sound: 'kick' },
        { step: 8, sound: 'hat' },
        { step: 11, sound: 'hat' },
        { step: 12, sound: 'snare' },
        { step: 14, sound: 'hat' },
      ],
    },
  }),

  defineChallenge({
    id: 'i2-stretch-2-two-measure-fill',
    title: 'Stretch: Two-Measure Turnaround',
    prompt:
      'Build a 2-measure (32-step) groove: repeat a layered beat for measure 1, then add a measure-2 turnaround with a 1-beat (4-step) rest.',
    required: false,
    requiresRepeat: true,
    toolboxBlocks: [
      FROZEN_BLOCK_IDS.PLAY_DRUM,
      FROZEN_BLOCK_IDS.PLAY_TOGETHER,
      FROZEN_BLOCK_IDS.REPEAT,
      FROZEN_BLOCK_IDS.REST,
    ],
    starterWorkspace: s2Starter,
    referenceSolution: s2Reference,
    target: {
      measures: 2,
      events: [
        { step: 0, sound: 'kick' },
        { step: 0, sound: 'hat' },
        { step: 4, sound: 'snare' },
        { step: 4, sound: 'hat' },
        { step: 8, sound: 'kick' },
        { step: 8, sound: 'hat' },
        { step: 12, sound: 'snare' },
        { step: 12, sound: 'hat' },
        { step: 16, sound: 'kick' },
        { step: 16, sound: 'hat' },
        { step: 18, sound: 'hat' },
        { step: 20, sound: 'snare' },
        { step: 28, sound: 'kick' },
        { step: 28, sound: 'snare' },
        { step: 30, sound: 'hat' },
      ],
    },
  }),
]);

export function getChallengeById(id) {
  return I2_CHALLENGES.find((c) => c.id === id) ?? null;
}
