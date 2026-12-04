/**
 * BeatBlocks I2 & I3 Challenges (3 required + 2 optional stretch per stage) and versioned Blockly starters.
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

function playInOrderBlock(id, bodyBlocks) {
  const first = chainBlocks(bodyBlocks);
  return {
    type: FROZEN_BLOCK_IDS.PLAY_IN_ORDER,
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

// ---------------------------------------------------------------------------
// I3 Challenges (3 required + 2 optional stretch): Play Sequential & Nested Loops
// ---------------------------------------------------------------------------

// I3-1 (Required): Play Sequential inside Play Together
const i3C1Starter = makeWorkspace('i3_c1_start_when', [
  togetherBlock('i3_c1_start_tog', [
    playDrum('i3_c1_start_k', 'kick', 4),
    playInOrderBlock('i3_c1_start_seq', [
      playDrum('i3_c1_start_h1', 'hat', 2),
      playDrum('i3_c1_start_h2', 'hat', 2),
    ]),
  ]),
]);

const i3C1Reference = makeWorkspace('i3_c1_ref_when', [
  repeatBlock('i3_c1_ref_rep', 4, [
    togetherBlock('i3_c1_ref_tog', [
      playDrum('i3_c1_ref_k', 'kick', 4),
      playInOrderBlock('i3_c1_ref_seq', [
        playDrum('i3_c1_ref_h1', 'hat', 2),
        playDrum('i3_c1_ref_h2', 'hat', 2),
      ]),
    ]),
  ]),
]);

// I3-2 (Required): Nested Repeat (Repeat inside Repeat)
const i3C2Starter = makeWorkspace('i3_c2_start_when');

const i3C2Reference = makeWorkspace('i3_c2_ref_when', [
  repeatBlock('i3_c2_ref_outer', 2, [
    repeatBlock('i3_c2_ref_inner', 3, [
      playDrum('i3_c2_ref_k', 'kick', 2),
      playDrum('i3_c2_ref_h1', 'hat', 2),
    ]),
    togetherBlock('i3_c2_ref_tog', [
      playDrum('i3_c2_ref_s', 'snare', 4),
      playDrum('i3_c2_ref_h2', 'hat', 4),
    ]),
  ]),
]);

// I3-3 (Required): Nested Repeat + Play Sequential + Music Lab-aligned Rest
const i3C3Starter = makeWorkspace('i3_c3_start_when');

const i3C3Reference = makeWorkspace('i3_c3_ref_when', [
  repeatBlock('i3_c3_ref_outer', 2, [
    repeatBlock('i3_c3_ref_inner', 2, [
      togetherBlock('i3_c3_ref_tog1', [
        playDrum('i3_c3_ref_k', 'kick', 4),
        playInOrderBlock('i3_c3_ref_seq', [
          playDrum('i3_c3_ref_h1', 'hat', 2),
          playDrum('i3_c3_ref_h2', 'hat', 2),
        ]),
      ]),
    ]),
    restBlock('i3_c3_ref_rest', 4),
    togetherBlock('i3_c3_ref_tog2', [
      playDrum('i3_c3_ref_s', 'snare', 4),
      playDrum('i3_c3_ref_h3', 'hat', 4),
    ]),
  ]),
]);

// I3 Stretch 1 (Optional): Repeat inside Play Sequential inside Play Together
const i3S1Starter = makeWorkspace('i3_s1_start_when');

const i3S1Reference = makeWorkspace('i3_s1_ref_when', [
  repeatBlock('i3_s1_ref_outer', 2, [
    togetherBlock('i3_s1_ref_tog', [
      playInOrderBlock('i3_s1_ref_seq1', [
        playDrum('i3_s1_ref_k1', 'kick', 4),
        playDrum('i3_s1_ref_s1', 'snare', 4),
        playDrum('i3_s1_ref_k2', 'kick', 4),
        playDrum('i3_s1_ref_s2', 'snare', 4),
      ]),
      playInOrderBlock('i3_s1_ref_seq2', [
        repeatBlock('i3_s1_ref_hat_rep1', 2, [
          playDrum('i3_s1_ref_h1', 'hat', 2),
          playDrum('i3_s1_ref_h2', 'hat', 2),
        ]),
        restBlock('i3_s1_ref_rest', 4),
        repeatBlock('i3_s1_ref_hat_rep2', 2, [
          playDrum('i3_s1_ref_h3', 'hat', 2),
        ]),
      ]),
    ]),
  ]),
]);

// I3 Stretch 2 (Optional): Three-Measure Groove with Nested Repeats, Play Sequential & 16th Syncopation
const i3S2Starter = makeWorkspace('i3_s2_start_when');

const i3S2Reference = makeWorkspace('i3_s2_ref_when', [
  repeatBlock('i3_s2_ref_outer', 3, [
    togetherBlock('i3_s2_ref_tog1', [
      playInOrderBlock('i3_s2_ref_seq1', [
        playDrum('i3_s2_ref_k1', 'kick', 4),
        playDrum('i3_s2_ref_s1', 'snare', 4),
      ]),
      playInOrderBlock('i3_s2_ref_seq2', [
        repeatBlock('i3_s2_ref_hat_rep', 2, [
          playDrum('i3_s2_ref_h1', 'hat', 2),
          restBlock('i3_s2_ref_rest16', 1),
          playDrum('i3_s2_ref_h2', 'hat', 1),
        ]),
      ]),
    ]),
    repeatBlock('i3_s2_ref_tail_rep', 2, [
      togetherBlock('i3_s2_ref_tog2', [
        playDrum('i3_s2_ref_k2', 'kick', 2),
        playDrum('i3_s2_ref_h3', 'hat', 2),
      ]),
      playDrum('i3_s2_ref_s2', 'snare', 2),
    ]),
  ]),
]);

export const I3_CHALLENGES = Object.freeze([
  defineChallenge({
    id: 'i3-1-sequential-in-together',
    title: 'Two Voices in One Beat',
    prompt:
      'Keep the kick quarter note and two 8th-note hats inside play sequential inside play together, then repeat 4 times for 1 measure (16 steps).',
    required: true,
    requiresRepeat: true,
    requiresNestedRepeat: false,
    requiresPlaySequential: true,
    toolboxBlocks: [
      FROZEN_BLOCK_IDS.PLAY_DRUM,
      FROZEN_BLOCK_IDS.PLAY_TOGETHER,
      FROZEN_BLOCK_IDS.PLAY_IN_ORDER,
      FROZEN_BLOCK_IDS.REPEAT,
    ],
    starterWorkspace: i3C1Starter,
    referenceSolution: i3C1Reference,
    target: {
      measures: 1,
      events: [
        { step: 0, sound: 'kick' },
        { step: 0, sound: 'hat' },
        { step: 2, sound: 'hat' },
        { step: 4, sound: 'kick' },
        { step: 4, sound: 'hat' },
        { step: 6, sound: 'hat' },
        { step: 8, sound: 'kick' },
        { step: 8, sound: 'hat' },
        { step: 10, sound: 'hat' },
        { step: 12, sound: 'kick' },
        { step: 12, sound: 'hat' },
        { step: 14, sound: 'hat' },
      ],
    },
  }),

  defineChallenge({
    id: 'i3-2-nested-repeat-groove',
    title: 'Loop Inside a Loop',
    prompt:
      'Use a repeat 2 times outer loop around an inner repeat 3 times (8th kick + 8th hat) and a beat-4 snare + hat layer for 2 measures (32 steps).',
    required: true,
    requiresRepeat: true,
    requiresNestedRepeat: true,
    requiresPlaySequential: false,
    toolboxBlocks: [
      FROZEN_BLOCK_IDS.PLAY_DRUM,
      FROZEN_BLOCK_IDS.PLAY_TOGETHER,
      FROZEN_BLOCK_IDS.PLAY_IN_ORDER,
      FROZEN_BLOCK_IDS.REPEAT,
      FROZEN_BLOCK_IDS.REST,
    ],
    starterWorkspace: i3C2Starter,
    referenceSolution: i3C2Reference,
    target: {
      measures: 2,
      events: [
        { step: 0, sound: 'kick' },
        { step: 2, sound: 'hat' },
        { step: 4, sound: 'kick' },
        { step: 6, sound: 'hat' },
        { step: 8, sound: 'kick' },
        { step: 10, sound: 'hat' },
        { step: 12, sound: 'snare' },
        { step: 12, sound: 'hat' },
        { step: 16, sound: 'kick' },
        { step: 18, sound: 'hat' },
        { step: 20, sound: 'kick' },
        { step: 22, sound: 'hat' },
        { step: 24, sound: 'kick' },
        { step: 26, sound: 'hat' },
        { step: 28, sound: 'snare' },
        { step: 28, sound: 'hat' },
      ],
    },
  }),

  defineChallenge({
    id: 'i3-3-nested-and-sequential',
    title: 'Layered Double Loop',
    prompt:
      'Combine nested repeat, play sequential inside play together, and a 1-beat (4-step) rest on beat 3 to build a 2-measure (32-step) groove.',
    required: true,
    requiresRepeat: true,
    requiresNestedRepeat: true,
    requiresPlaySequential: true,
    toolboxBlocks: [
      FROZEN_BLOCK_IDS.PLAY_DRUM,
      FROZEN_BLOCK_IDS.PLAY_TOGETHER,
      FROZEN_BLOCK_IDS.PLAY_IN_ORDER,
      FROZEN_BLOCK_IDS.REPEAT,
      FROZEN_BLOCK_IDS.REST,
    ],
    starterWorkspace: i3C3Starter,
    referenceSolution: i3C3Reference,
    target: {
      measures: 2,
      events: [
        { step: 0, sound: 'kick' },
        { step: 0, sound: 'hat' },
        { step: 2, sound: 'hat' },
        { step: 4, sound: 'kick' },
        { step: 4, sound: 'hat' },
        { step: 6, sound: 'hat' },
        { step: 12, sound: 'snare' },
        { step: 12, sound: 'hat' },
        { step: 16, sound: 'kick' },
        { step: 16, sound: 'hat' },
        { step: 18, sound: 'hat' },
        { step: 20, sound: 'kick' },
        { step: 20, sound: 'hat' },
        { step: 22, sound: 'hat' },
        { step: 28, sound: 'snare' },
        { step: 28, sound: 'hat' },
      ],
    },
  }),

  defineChallenge({
    id: 'i3-stretch-1-split-time-layer',
    title: 'Stretch: Split-Time Layer',
    prompt:
      'Inside repeat 2 times and play together, pair a kick-snare play sequential track with a nested-repeat hi-hat and 1-beat rest track (2 measures, 32 steps).',
    required: false,
    requiresRepeat: true,
    requiresNestedRepeat: true,
    requiresPlaySequential: true,
    toolboxBlocks: [
      FROZEN_BLOCK_IDS.PLAY_DRUM,
      FROZEN_BLOCK_IDS.PLAY_TOGETHER,
      FROZEN_BLOCK_IDS.PLAY_IN_ORDER,
      FROZEN_BLOCK_IDS.REPEAT,
      FROZEN_BLOCK_IDS.REST,
    ],
    starterWorkspace: i3S1Starter,
    referenceSolution: i3S1Reference,
    target: {
      measures: 2,
      events: [
        { step: 0, sound: 'kick' },
        { step: 0, sound: 'hat' },
        { step: 2, sound: 'hat' },
        { step: 4, sound: 'snare' },
        { step: 4, sound: 'hat' },
        { step: 6, sound: 'hat' },
        { step: 8, sound: 'kick' },
        { step: 12, sound: 'snare' },
        { step: 12, sound: 'hat' },
        { step: 14, sound: 'hat' },
        { step: 16, sound: 'kick' },
        { step: 16, sound: 'hat' },
        { step: 18, sound: 'hat' },
        { step: 20, sound: 'snare' },
        { step: 20, sound: 'hat' },
        { step: 22, sound: 'hat' },
        { step: 24, sound: 'kick' },
        { step: 28, sound: 'snare' },
        { step: 28, sound: 'hat' },
        { step: 30, sound: 'hat' },
      ],
    },
  }),

  defineChallenge({
    id: 'i3-stretch-2-three-measure-groove',
    title: 'Stretch: Three-Measure Groove',
    prompt:
      'Repeat a 1-measure pattern 3 times (48 steps) combining play sequential, nested repeat, and a BeatBlocks 16th (1-step) rest for a 3-measure groove.',
    required: false,
    requiresRepeat: true,
    requiresNestedRepeat: true,
    requiresPlaySequential: true,
    toolboxBlocks: [
      FROZEN_BLOCK_IDS.PLAY_DRUM,
      FROZEN_BLOCK_IDS.PLAY_TOGETHER,
      FROZEN_BLOCK_IDS.PLAY_IN_ORDER,
      FROZEN_BLOCK_IDS.REPEAT,
      FROZEN_BLOCK_IDS.REST,
    ],
    starterWorkspace: i3S2Starter,
    referenceSolution: i3S2Reference,
    target: {
      measures: 3,
      events: [
        { step: 0, sound: 'kick' },
        { step: 0, sound: 'hat' },
        { step: 3, sound: 'hat' },
        { step: 4, sound: 'snare' },
        { step: 4, sound: 'hat' },
        { step: 7, sound: 'hat' },
        { step: 8, sound: 'kick' },
        { step: 8, sound: 'hat' },
        { step: 10, sound: 'snare' },
        { step: 12, sound: 'kick' },
        { step: 12, sound: 'hat' },
        { step: 14, sound: 'snare' },
        { step: 16, sound: 'kick' },
        { step: 16, sound: 'hat' },
        { step: 19, sound: 'hat' },
        { step: 20, sound: 'snare' },
        { step: 20, sound: 'hat' },
        { step: 23, sound: 'hat' },
        { step: 24, sound: 'kick' },
        { step: 24, sound: 'hat' },
        { step: 26, sound: 'snare' },
        { step: 28, sound: 'kick' },
        { step: 28, sound: 'hat' },
        { step: 30, sound: 'snare' },
        { step: 32, sound: 'kick' },
        { step: 32, sound: 'hat' },
        { step: 35, sound: 'hat' },
        { step: 36, sound: 'snare' },
        { step: 36, sound: 'hat' },
        { step: 39, sound: 'hat' },
        { step: 40, sound: 'kick' },
        { step: 40, sound: 'hat' },
        { step: 42, sound: 'snare' },
        { step: 44, sound: 'kick' },
        { step: 44, sound: 'hat' },
        { step: 46, sound: 'snare' },
      ],
    },
  }),
]);

export const ALL_CHALLENGES = Object.freeze([...I2_CHALLENGES, ...I3_CHALLENGES]);

export function getChallengeById(id) {
  return ALL_CHALLENGES.find((c) => c.id === id) ?? null;
}
