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

function setEffectBlock(id, effectName, effectValue) {
  return {
    type: FROZEN_BLOCK_IDS.SET_EFFECT,
    id,
    fields: { EFFECT_NAME: effectName, EFFECT_VALUE: effectValue },
  };
}

function whenTriggeredHat(id, triggerId, startMode, attachedBlocks = [], x = 320, y = 24) {
  const hat = {
    type: FROZEN_BLOCK_IDS.WHEN_TRIGGERED,
    id,
    x,
    y,
    fields: { TRIGGER_ID: String(triggerId), TRIGGER_START: startMode },
  };
  const first = chainBlocks(attachedBlocks);
  if (first) {
    hat.next = { block: first };
  }
  return hat;
}

function makeWorkspaceWithTriggers(anchorId, attachedBlocks = [], triggerHats = []) {
  const base = makeWorkspace(anchorId, attachedBlocks);
  base.blocks.blocks.push(...triggerHats);
  return base;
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

// ---------------------------------------------------------------------------
// Accompany a Piece (5 optional stretch challenges paired with accompanimentCatalog)
// ---------------------------------------------------------------------------
const acc1Starter = makeWorkspace('acc1_start_when');
const acc1Reference = makeWorkspace('acc1_ref_when', [
  repeatBlock('acc1_ref_rep', 2, [
    togetherBlock('acc1_ref_tog1', [
      playDrum('acc1_ref_k1', 'kick', 4),
      playDrum('acc1_ref_h1', 'hat', 4),
    ]),
    togetherBlock('acc1_ref_tog2', [
      playDrum('acc1_ref_s1', 'snare', 2),
      playDrum('acc1_ref_h2', 'hat', 2),
    ]),
    playDrum('acc1_ref_h3', 'hat', 2),
  ]),
]);

const acc2Starter = makeWorkspace('acc2_start_when');
const acc2Reference = makeWorkspace('acc2_ref_when', [
  repeatBlock('acc2_ref_rep', 2, [
    togetherBlock('acc2_ref_tog1', [
      playDrum('acc2_ref_k1', 'kick', 4),
      playDrum('acc2_ref_h1', 'hat', 4),
    ]),
    togetherBlock('acc2_ref_tog2', [
      playDrum('acc2_ref_s1', 'snare', 4),
      playDrum('acc2_ref_h2', 'hat', 4),
    ]),
    togetherBlock('acc2_ref_tog3', [
      playDrum('acc2_ref_k2', 'kick', 2),
      playDrum('acc2_ref_h3', 'hat', 2),
    ]),
    restBlock('acc2_ref_rest', 2),
    togetherBlock('acc2_ref_tog4', [
      playDrum('acc2_ref_s2', 'snare', 2),
      playDrum('acc2_ref_h4', 'hat', 2),
    ]),
    playDrum('acc2_ref_h5', 'hat', 2),
  ]),
]);

const acc3Starter = makeWorkspace('acc3_start_when');
const acc3Reference = makeWorkspace('acc3_ref_when', [
  repeatBlock('acc3_ref_outer', 2, [
    togetherBlock('acc3_ref_tog', [
      playInOrderBlock('acc3_ref_seq', [
        playDrum('acc3_ref_k1', 'kick', 4),
        playDrum('acc3_ref_s1', 'snare', 2),
        playDrum('acc3_ref_k2', 'kick', 4),
        playDrum('acc3_ref_s2', 'snare', 2),
        playDrum('acc3_ref_k3', 'kick', 4),
      ]),
      repeatBlock('acc3_ref_hats', 4, [
        playDrum('acc3_ref_h1', 'hat', 2),
        playDrum('acc3_ref_h2', 'hat', 2),
      ]),
    ]),
  ]),
]);

const acc4Starter = makeWorkspace('acc4_start_when');
const acc4Reference = makeWorkspace('acc4_ref_when', [
  repeatBlock('acc4_ref_rep', 2, [
    playDrum('acc4_ref_k1', 'kick', 2),
    playDrum('acc4_ref_h1', 'hat', 2),
    togetherBlock('acc4_ref_tog', [
      playDrum('acc4_ref_k2', 'kick', 2),
      playDrum('acc4_ref_s1', 'snare', 2),
    ]),
    playDrum('acc4_ref_h2', 'hat', 2),
  ]),
]);

const acc5Starter = makeWorkspace('acc5_start_when');
const acc5Reference = makeWorkspace('acc5_ref_when', [
  repeatBlock('acc5_ref_outer', 2, [
    togetherBlock('acc5_ref_tog', [
      playInOrderBlock('acc5_ref_seq', [
        playDrum('acc5_ref_k1', 'kick', 4),
        playDrum('acc5_ref_s1', 'snare', 2),
        restBlock('acc5_ref_rest', 4),
        playDrum('acc5_ref_k2', 'kick', 2),
        playDrum('acc5_ref_s2', 'snare', 4),
      ]),
      repeatBlock('acc5_ref_hats', 4, [
        playDrum('acc5_ref_h1', 'hat', 2),
        playDrum('acc5_ref_h2', 'hat', 2),
      ]),
    ]),
  ]),
]);

export const ACCOMPANIMENT_CHALLENGES = Object.freeze([
  defineChallenge({
    id: 'accomp-1-jazz-pocket',
    title: 'Stretch: Jazz Pocket Accompaniment',
    prompt:
      'Pick Jazz Walking Bass & Rhodes Quartet in Accompaniment, then build a 1-measure (16-step) jazz pocket using repeat and play together.',
    required: false,
    requiresRepeat: true,
    suggestedAccompanimentId: 'jazz-walking-blues',
    toolboxBlocks: [
      FROZEN_BLOCK_IDS.PLAY_DRUM,
      FROZEN_BLOCK_IDS.PLAY_TOGETHER,
      FROZEN_BLOCK_IDS.PLAY_IN_ORDER,
      FROZEN_BLOCK_IDS.REPEAT,
      FROZEN_BLOCK_IDS.REST,
    ],
    starterWorkspace: acc1Starter,
    referenceSolution: acc1Reference,
    target: {
      measures: 1,
      events: [
        { step: 0, sound: 'kick' },
        { step: 0, sound: 'hat' },
        { step: 4, sound: 'snare' },
        { step: 4, sound: 'hat' },
        { step: 6, sound: 'hat' },
        { step: 8, sound: 'kick' },
        { step: 8, sound: 'hat' },
        { step: 12, sound: 'snare' },
        { step: 12, sound: 'hat' },
        { step: 14, sound: 'hat' },
      ],
    },
  }),

  defineChallenge({
    id: 'accomp-2-funk-pop-backbeat',
    title: 'Stretch: Funk & Pop Backbeat',
    prompt:
      'Turn on Funk Pocket Bass & Clav (or Pop/Rock Lift) and build a 2-measure (32-step) syncopated groove with repeat, play together, and a rest.',
    required: false,
    requiresRepeat: true,
    suggestedAccompanimentId: 'funk-pocket-groove',
    toolboxBlocks: [
      FROZEN_BLOCK_IDS.PLAY_DRUM,
      FROZEN_BLOCK_IDS.PLAY_TOGETHER,
      FROZEN_BLOCK_IDS.PLAY_IN_ORDER,
      FROZEN_BLOCK_IDS.REPEAT,
      FROZEN_BLOCK_IDS.REST,
    ],
    starterWorkspace: acc2Starter,
    referenceSolution: acc2Reference,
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
        { step: 14, sound: 'hat' },
        { step: 16, sound: 'kick' },
        { step: 16, sound: 'hat' },
        { step: 20, sound: 'snare' },
        { step: 20, sound: 'hat' },
        { step: 24, sound: 'kick' },
        { step: 24, sound: 'hat' },
        { step: 28, sound: 'snare' },
        { step: 28, sound: 'hat' },
        { step: 30, sound: 'hat' },
      ],
    },
  }),

  defineChallenge({
    id: 'accomp-3-bossa-classical-pulse',
    title: 'Stretch: Bossa & Classical Pulse',
    prompt:
      'Combine repeat, play sequential, and play together for a 2-measure (32-step) groove alongside Bossa Nova & Tumbao Trio or Scott Joplin.',
    required: false,
    requiresRepeat: true,
    requiresPlaySequential: true,
    suggestedAccompanimentId: 'bossa-tumbao-trio',
    toolboxBlocks: [
      FROZEN_BLOCK_IDS.PLAY_DRUM,
      FROZEN_BLOCK_IDS.PLAY_TOGETHER,
      FROZEN_BLOCK_IDS.PLAY_IN_ORDER,
      FROZEN_BLOCK_IDS.REPEAT,
      FROZEN_BLOCK_IDS.REST,
    ],
    starterWorkspace: acc3Starter,
    referenceSolution: acc3Reference,
    target: {
      measures: 2,
      events: [
        { step: 0, sound: 'kick' },
        { step: 0, sound: 'hat' },
        { step: 2, sound: 'hat' },
        { step: 4, sound: 'snare' },
        { step: 4, sound: 'hat' },
        { step: 6, sound: 'kick' },
        { step: 6, sound: 'hat' },
        { step: 8, sound: 'hat' },
        { step: 10, sound: 'snare' },
        { step: 10, sound: 'hat' },
        { step: 12, sound: 'kick' },
        { step: 12, sound: 'hat' },
        { step: 14, sound: 'hat' },
        { step: 16, sound: 'kick' },
        { step: 16, sound: 'hat' },
        { step: 18, sound: 'hat' },
        { step: 20, sound: 'snare' },
        { step: 20, sound: 'hat' },
        { step: 22, sound: 'kick' },
        { step: 22, sound: 'hat' },
        { step: 24, sound: 'hat' },
        { step: 26, sound: 'snare' },
        { step: 26, sound: 'hat' },
        { step: 28, sound: 'kick' },
        { step: 28, sound: 'hat' },
        { step: 30, sound: 'hat' },
      ],
    },
  }),

  defineChallenge({
    id: 'accomp-4-house-four-on-floor',
    title: 'Stretch: House Four-on-the-Floor',
    prompt:
      'Pick Classic House Piano Anthem in Accompaniment, then build a 1-measure (16-step) four-on-the-floor groove using repeat and play together.',
    required: false,
    requiresRepeat: true,
    suggestedAccompanimentId: 'house-piano-anthem',
    toolboxBlocks: [
      FROZEN_BLOCK_IDS.PLAY_DRUM,
      FROZEN_BLOCK_IDS.PLAY_TOGETHER,
      FROZEN_BLOCK_IDS.PLAY_IN_ORDER,
      FROZEN_BLOCK_IDS.REPEAT,
      FROZEN_BLOCK_IDS.REST,
    ],
    starterWorkspace: acc4Starter,
    referenceSolution: acc4Reference,
    target: {
      measures: 1,
      events: [
        { step: 0, sound: 'kick' },
        { step: 2, sound: 'hat' },
        { step: 4, sound: 'kick' },
        { step: 4, sound: 'snare' },
        { step: 6, sound: 'hat' },
        { step: 8, sound: 'kick' },
        { step: 10, sound: 'hat' },
        { step: 12, sound: 'kick' },
        { step: 12, sound: 'snare' },
        { step: 14, sound: 'hat' },
      ],
    },
  }),

  // Legacy packet-ID kept stable (`accomp-5-hiphop-dembow-pocket`) paired with `hiphop-boombap-pocket` (usage-log ID continuity)
  defineChallenge({
    id: 'accomp-5-hiphop-dembow-pocket',
    title: 'Stretch: Hip-Hop Boom-Bap Pocket',
    prompt:
      'Pair Boom-Bap Hip-Hop Pocket with a 2-measure (32-step) syncopated kick, snare, and 8th-note hat groove using repeat and play sequential inside play together.',
    required: false,
    requiresRepeat: true,
    requiresPlaySequential: true,
    suggestedAccompanimentId: 'hiphop-boombap-pocket',
    toolboxBlocks: [
      FROZEN_BLOCK_IDS.PLAY_DRUM,
      FROZEN_BLOCK_IDS.PLAY_TOGETHER,
      FROZEN_BLOCK_IDS.PLAY_IN_ORDER,
      FROZEN_BLOCK_IDS.REPEAT,
      FROZEN_BLOCK_IDS.REST,
    ],
    starterWorkspace: acc5Starter,
    referenceSolution: acc5Reference,
    target: {
      measures: 2,
      events: [
        { step: 0, sound: 'kick' },
        { step: 0, sound: 'hat' },
        { step: 2, sound: 'hat' },
        { step: 4, sound: 'snare' },
        { step: 4, sound: 'hat' },
        { step: 6, sound: 'hat' },
        { step: 8, sound: 'hat' },
        { step: 10, sound: 'kick' },
        { step: 10, sound: 'hat' },
        { step: 12, sound: 'snare' },
        { step: 12, sound: 'hat' },
        { step: 14, sound: 'hat' },
        { step: 16, sound: 'kick' },
        { step: 16, sound: 'hat' },
        { step: 18, sound: 'hat' },
        { step: 20, sound: 'snare' },
        { step: 20, sound: 'hat' },
        { step: 22, sound: 'hat' },
        { step: 24, sound: 'hat' },
        { step: 26, sound: 'kick' },
        { step: 26, sound: 'hat' },
        { step: 28, sound: 'snare' },
        { step: 28, sound: 'hat' },
        { step: 30, sound: 'hat' },
      ],
    },
  }),
]);

// ---------------------------------------------------------------------------
// Lesson 4 · Effects (3 optional challenges introducing bb_set_effect)
// ---------------------------------------------------------------------------
const fx1Starter = makeWorkspace('fx1_start_when', [
  setEffectBlock('fx1_start_flt_low', 'filter', 'low'),
  setEffectBlock('fx1_start_vol_med', 'volume', 'medium'),
  repeatBlock('fx1_start_rep1', 4, [
    togetherBlock('fx1_start_tog1', [
      playDrum('fx1_start_k1', 'kick', 4),
      playDrum('fx1_start_h1', 'hat', 4),
    ]),
  ]),
]);

const fx1Reference = makeWorkspace('fx1_ref_when', [
  setEffectBlock('fx1_ref_flt_low', 'filter', 'low'),
  setEffectBlock('fx1_ref_vol_med', 'volume', 'medium'),
  repeatBlock('fx1_ref_rep1', 4, [
    togetherBlock('fx1_ref_tog1', [
      playDrum('fx1_ref_k1', 'kick', 4),
      playDrum('fx1_ref_h1', 'hat', 4),
    ]),
  ]),
  setEffectBlock('fx1_ref_flt_off', 'filter', 'off'),
  setEffectBlock('fx1_ref_vol_full', 'volume', 'full'),
  repeatBlock('fx1_ref_rep2', 2, [
    togetherBlock('fx1_ref_tog2', [
      playDrum('fx1_ref_k2', 'kick', 4),
      playDrum('fx1_ref_h2', 'hat', 4),
    ]),
    togetherBlock('fx1_ref_tog3', [
      playDrum('fx1_ref_s1', 'snare', 4),
      playDrum('fx1_ref_h3', 'hat', 4),
    ]),
  ]),
]);

const fx2Starter = makeWorkspace('fx2_start_when', [
  playDrum('fx2_start_k1', 'kick', 4),
  playDrum('fx2_start_s1', 'snare', 4),
]);

const fx2Reference = makeWorkspace('fx2_ref_when', [
  playDrum('fx2_ref_k1', 'kick', 4),
  playDrum('fx2_ref_s1', 'snare', 4),
  setEffectBlock('fx2_ref_dly_high', 'delay', 'high'),
  playDrum('fx2_ref_k2', 'kick', 2),
  playDrum('fx2_ref_h1', 'hat', 2),
  playDrum('fx2_ref_s2', 'snare', 2),
  playDrum('fx2_ref_h2', 'hat', 2),
]);

const fx3Starter = makeWorkspace('fx3_start_when', [
  togetherBlock('fx3_start_tog1', [
    setEffectBlock('fx3_start_vol_low', 'volume', 'low'),
    playDrum('fx3_start_k1', 'kick', 4),
    playDrum('fx3_start_s1', 'snare', 4),
  ]),
  playDrum('fx3_start_h1', 'hat', 4),
]);

const fx3Reference = makeWorkspace('fx3_ref_when', [
  togetherBlock('fx3_ref_tog1', [
    setEffectBlock('fx3_ref_vol_low1', 'volume', 'low'),
    playDrum('fx3_ref_k1', 'kick', 4),
    setEffectBlock('fx3_ref_vol_full1', 'volume', 'full'),
    playDrum('fx3_ref_s1', 'snare', 4),
  ]),
  playDrum('fx3_ref_h1', 'hat', 4),
  playDrum('fx3_ref_k2', 'kick', 4),
  togetherBlock('fx3_ref_tog2', [
    setEffectBlock('fx3_ref_vol_low2', 'volume', 'low'),
    playDrum('fx3_ref_h2', 'hat', 4),
    setEffectBlock('fx3_ref_vol_full2', 'volume', 'full'),
    playDrum('fx3_ref_s2', 'snare', 4),
  ]),
]);

export const EFFECTS_CHALLENGES = Object.freeze([
  defineChallenge({
    id: 'fx-1-dynamics-drop',
    title: 'Dynamics & Drop',
    prompt:
      'Keep Measure 1 muffled (Filter: Low, Volume: Medium), then reset Filter to Off and Volume to Full for a 2-measure full drop with repeat.',
    required: false,
    requiresRepeat: true,
    matchEffects: true,
    toolboxBlocks: [
      FROZEN_BLOCK_IDS.PLAY_DRUM,
      FROZEN_BLOCK_IDS.PLAY_TOGETHER,
      FROZEN_BLOCK_IDS.REPEAT,
      FROZEN_BLOCK_IDS.SET_EFFECT,
    ],
    starterWorkspace: fx1Starter,
    referenceSolution: fx1Reference,
    target: {
      measures: 2,
      events: [
        { step: 0, sound: 'kick', effects: { volume: 'medium', filter: 'low', delay: 'off' } },
        { step: 0, sound: 'hat', effects: { volume: 'medium', filter: 'low', delay: 'off' } },
        { step: 4, sound: 'kick', effects: { volume: 'medium', filter: 'low', delay: 'off' } },
        { step: 4, sound: 'hat', effects: { volume: 'medium', filter: 'low', delay: 'off' } },
        { step: 8, sound: 'kick', effects: { volume: 'medium', filter: 'low', delay: 'off' } },
        { step: 8, sound: 'hat', effects: { volume: 'medium', filter: 'low', delay: 'off' } },
        { step: 12, sound: 'kick', effects: { volume: 'medium', filter: 'low', delay: 'off' } },
        { step: 12, sound: 'hat', effects: { volume: 'medium', filter: 'low', delay: 'off' } },
        { step: 16, sound: 'kick', effects: { volume: 'full', filter: 'off', delay: 'off' } },
        { step: 16, sound: 'hat', effects: { volume: 'full', filter: 'off', delay: 'off' } },
        { step: 20, sound: 'snare', effects: { volume: 'full', filter: 'off', delay: 'off' } },
        { step: 20, sound: 'hat', effects: { volume: 'full', filter: 'off', delay: 'off' } },
        { step: 24, sound: 'kick', effects: { volume: 'full', filter: 'off', delay: 'off' } },
        { step: 24, sound: 'hat', effects: { volume: 'full', filter: 'off', delay: 'off' } },
        { step: 28, sound: 'snare', effects: { volume: 'full', filter: 'off', delay: 'off' } },
        { step: 28, sound: 'hat', effects: { volume: 'full', filter: 'off', delay: 'off' } },
      ],
    },
  }),

  defineChallenge({
    id: 'fx-2-echo-groove',
    title: 'Echo & Clean Reset',
    prompt:
      'Keep Beats 1–2 dry (Delay: Off), then set Delay to High for an 8th-note kick, hat, snare, hat turnaround on Beats 3–4 (resets cleanly on step 1 when looping).',
    required: false,
    requiresRepeat: false,
    matchEffects: true,
    toolboxBlocks: [
      FROZEN_BLOCK_IDS.PLAY_DRUM,
      FROZEN_BLOCK_IDS.PLAY_TOGETHER,
      FROZEN_BLOCK_IDS.REPEAT,
      FROZEN_BLOCK_IDS.REST,
      FROZEN_BLOCK_IDS.SET_EFFECT,
    ],
    starterWorkspace: fx2Starter,
    referenceSolution: fx2Reference,
    target: {
      measures: 1,
      events: [
        { step: 0, sound: 'kick', effects: { volume: 'full', filter: 'off', delay: 'off' } },
        { step: 4, sound: 'snare', effects: { volume: 'full', filter: 'off', delay: 'off' } },
        { step: 8, sound: 'kick', effects: { volume: 'full', filter: 'off', delay: 'high' } },
        { step: 10, sound: 'hat', effects: { volume: 'full', filter: 'off', delay: 'high' } },
        { step: 12, sound: 'snare', effects: { volume: 'full', filter: 'off', delay: 'high' } },
        { step: 14, sound: 'hat', effects: { volume: 'full', filter: 'off', delay: 'high' } },
      ],
    },
  }),

  defineChallenge({
    id: 'fx-3-spotlight-together',
    title: 'Spotlight Inside Together',
    prompt:
      'Use set Volume Low and set Volume Full inside play together so Beat 1 has a quiet kick + full snare, Beats 2–3 stay full (hat, kick), and Beat 4 has a quiet hat + full snare (1 measure, 16 steps).',
    required: false,
    requiresRepeat: false,
    matchEffects: true,
    toolboxBlocks: [
      FROZEN_BLOCK_IDS.PLAY_DRUM,
      FROZEN_BLOCK_IDS.PLAY_TOGETHER,
      FROZEN_BLOCK_IDS.REPEAT,
      FROZEN_BLOCK_IDS.REST,
      FROZEN_BLOCK_IDS.SET_EFFECT,
    ],
    starterWorkspace: fx3Starter,
    referenceSolution: fx3Reference,
    target: {
      measures: 1,
      events: [
        { step: 0, sound: 'kick', effects: { volume: 'low', filter: 'off', delay: 'off' } },
        { step: 0, sound: 'snare', effects: { volume: 'full', filter: 'off', delay: 'off' } },
        { step: 4, sound: 'hat', effects: { volume: 'full', filter: 'off', delay: 'off' } },
        { step: 8, sound: 'kick', effects: { volume: 'full', filter: 'off', delay: 'off' } },
        { step: 12, sound: 'snare', effects: { volume: 'full', filter: 'off', delay: 'off' } },
        { step: 12, sound: 'hat', effects: { volume: 'low', filter: 'off', delay: 'off' } },
      ],
    },
  }),
]);

// ---------------------------------------------------------------------------
// Lesson 5 · Triggers (2 optional challenges; pending TechExam overlap check before assignment)
// ---------------------------------------------------------------------------
const trigMainGroove = (prefix) => [
  repeatBlock(`${prefix}_rep`, 2, [
    togetherBlock(`${prefix}_tog1`, [
      playDrum(`${prefix}_k1`, 'kick', 4),
      playDrum(`${prefix}_h1`, 'hat', 4),
    ]),
    togetherBlock(`${prefix}_tog2`, [
      playDrum(`${prefix}_s1`, 'snare', 4),
      playDrum(`${prefix}_h2`, 'hat', 4),
    ]),
  ]),
];

const trig1Starter = makeWorkspaceWithTriggers(
  'trig1_start_when',
  trigMainGroove('trig1_start_main'),
  [
    whenTriggeredHat(
      'trig1_start_hat1',
      '1',
      'next_measure',
      [playDrum('trig1_start_s1', 'snare', 4)],
      24,
      360,
    ),
  ],
);

const trig1Reference = makeWorkspaceWithTriggers(
  'trig1_ref_when',
  trigMainGroove('trig1_ref_main'),
  [
    whenTriggeredHat(
      'trig1_ref_hat1',
      '1',
      'next_measure',
      [
        playDrum('trig1_ref_s1', 'snare', 4),
        playDrum('trig1_ref_h1', 'hat', 4),
        repeatBlock('trig1_ref_t1_rep', 2, [
          playDrum('trig1_ref_s2', 'snare', 2),
          playDrum('trig1_ref_h2', 'hat', 2),
        ]),
      ],
      24,
      360,
    ),
  ],
);

const trig2Starter = makeWorkspaceWithTriggers(
  'trig2_start_when',
  trigMainGroove('trig2_start_main'),
  [
    whenTriggeredHat(
      'trig2_start_hat1',
      '1',
      'next_measure',
      [
        setEffectBlock('trig2_start_flt', 'filter', 'low'),
        playDrum('trig2_start_k1', 'kick', 4),
      ],
      24,
      360,
    ),
  ],
);

const trig2Reference = makeWorkspaceWithTriggers(
  'trig2_ref_when',
  trigMainGroove('trig2_ref_main'),
  [
    whenTriggeredHat(
      'trig2_ref_hat1',
      '1',
      'next_measure',
      [
        setEffectBlock('trig2_ref_flt', 'filter', 'low'),
        setEffectBlock('trig2_ref_vol', 'volume', 'medium'),
        repeatBlock('trig2_ref_t1_rep', 2, [
          playDrum('trig2_ref_t1_k', 'kick', 4),
          playDrum('trig2_ref_t1_h', 'hat', 4),
        ]),
      ],
      24,
      360,
    ),
    whenTriggeredHat(
      'trig2_ref_hat2',
      '2',
      'immediately',
      [
        setEffectBlock('trig2_ref_dly', 'delay', 'high'),
        playDrum('trig2_ref_t2_h1', 'hat', 2),
        playDrum('trig2_ref_t2_s1', 'snare', 2),
        playDrum('trig2_ref_t2_h2', 'hat', 2),
        playDrum('trig2_ref_t2_s2', 'snare', 2),
      ],
      24,
      540,
    ),
  ],
);

export const TRIGGERS_CHALLENGES = Object.freeze([
  defineChallenge({
    id: 'trig-1-live-fill-pad',
    title: 'Cue a Fill Pad',
    prompt:
      'Keep the steady 1-measure groove under when run, then finish Trigger 1 (at next measure) with quarter snare, quarter hat, and repeat 2 times (8th snare + 8th hat). Turn on Loop, press Run, and cue Pad 1!',
    required: false,
    requiresRepeat: false,
    matchTriggers: true,
    toolboxBlocks: [
      FROZEN_BLOCK_IDS.PLAY_DRUM,
      FROZEN_BLOCK_IDS.PLAY_TOGETHER,
      FROZEN_BLOCK_IDS.REPEAT,
      FROZEN_BLOCK_IDS.REST,
      FROZEN_BLOCK_IDS.WHEN_TRIGGERED,
    ],
    starterWorkspace: trig1Starter,
    referenceSolution: trig1Reference,
    target: {
      measures: 1,
      events: [
        { step: 0, sound: 'kick' },
        { step: 0, sound: 'hat' },
        { step: 4, sound: 'snare' },
        { step: 4, sound: 'hat' },
        { step: 8, sound: 'kick' },
        { step: 8, sound: 'hat' },
        { step: 12, sound: 'snare' },
        { step: 12, sound: 'hat' },
      ],
      triggers: [
        {
          id: '1',
          startMode: 'next_measure',
          measures: 1,
          events: [
            { step: 0, sound: 'snare' },
            { step: 4, sound: 'hat' },
            { step: 8, sound: 'snare' },
            { step: 10, sound: 'hat' },
            { step: 12, sound: 'snare' },
            { step: 14, sound: 'hat' },
          ],
        },
      ],
    },
  }),

  defineChallenge({
    id: 'trig-2-two-pad-remix',
    title: 'Two-Pad Remix + FX',
    prompt:
      'Keep when run full and dry. Build Trigger 1 (at next measure) as a muffled drop (Filter: Low, Volume: Medium; repeat 2 kick + hat quarter notes) and Trigger 2 (immediately) with Delay: High for an 8th-note hat-snare burst.',
    required: false,
    requiresRepeat: false,
    matchTriggers: true,
    matchEffects: true,
    toolboxBlocks: [
      FROZEN_BLOCK_IDS.PLAY_DRUM,
      FROZEN_BLOCK_IDS.PLAY_TOGETHER,
      FROZEN_BLOCK_IDS.REPEAT,
      FROZEN_BLOCK_IDS.REST,
      FROZEN_BLOCK_IDS.SET_EFFECT,
      FROZEN_BLOCK_IDS.WHEN_TRIGGERED,
    ],
    starterWorkspace: trig2Starter,
    referenceSolution: trig2Reference,
    target: {
      measures: 1,
      events: [
        { step: 0, sound: 'kick', effects: { volume: 'full', filter: 'off', delay: 'off' } },
        { step: 0, sound: 'hat', effects: { volume: 'full', filter: 'off', delay: 'off' } },
        { step: 4, sound: 'snare', effects: { volume: 'full', filter: 'off', delay: 'off' } },
        { step: 4, sound: 'hat', effects: { volume: 'full', filter: 'off', delay: 'off' } },
        { step: 8, sound: 'kick', effects: { volume: 'full', filter: 'off', delay: 'off' } },
        { step: 8, sound: 'hat', effects: { volume: 'full', filter: 'off', delay: 'off' } },
        { step: 12, sound: 'snare', effects: { volume: 'full', filter: 'off', delay: 'off' } },
        { step: 12, sound: 'hat', effects: { volume: 'full', filter: 'off', delay: 'off' } },
      ],
      triggers: [
        {
          id: '1',
          startMode: 'next_measure',
          measures: 1,
          events: [
            { step: 0, sound: 'kick', effects: { volume: 'medium', filter: 'low', delay: 'off' } },
            { step: 4, sound: 'hat', effects: { volume: 'medium', filter: 'low', delay: 'off' } },
            { step: 8, sound: 'kick', effects: { volume: 'medium', filter: 'low', delay: 'off' } },
            { step: 12, sound: 'hat', effects: { volume: 'medium', filter: 'low', delay: 'off' } },
          ],
        },
        {
          id: '2',
          startMode: 'immediately',
          measures: 1,
          events: [
            { step: 0, sound: 'hat', effects: { volume: 'full', filter: 'off', delay: 'high' } },
            { step: 2, sound: 'snare', effects: { volume: 'full', filter: 'off', delay: 'high' } },
            { step: 4, sound: 'hat', effects: { volume: 'full', filter: 'off', delay: 'high' } },
            { step: 6, sound: 'snare', effects: { volume: 'full', filter: 'off', delay: 'high' } },
          ],
        },
      ],
    },
  }),
]);

const openStudioStarter = makeWorkspace('open_studio_start_when');

export const OPEN_STUDIO_CHALLENGE = defineChallenge({
  id: 'open-studio',
  kind: 'sandbox',
  title: 'Open Studio',
  prompt:
    'Free create: snap rhythm blocks for 1 to 4 measures, add live triggers (1–4) or Accompaniment, save/load JSON, or play a 1-measure groove in BeatBattle.',
  required: false,
  requiresRepeat: false,
  toolboxBlocks: [
    FROZEN_BLOCK_IDS.PLAY_DRUM,
    FROZEN_BLOCK_IDS.PLAY_TOGETHER,
    FROZEN_BLOCK_IDS.PLAY_IN_ORDER,
    FROZEN_BLOCK_IDS.REPEAT,
    FROZEN_BLOCK_IDS.REST,
    FROZEN_BLOCK_IDS.SET_EFFECT,
    FROZEN_BLOCK_IDS.WHEN_TRIGGERED,
  ],
  starterWorkspace: openStudioStarter,
  referenceSolution: null,
  target: null,
});

export function getChallengeById(id) {
  if (id === OPEN_STUDIO_CHALLENGE.id) {
    return OPEN_STUDIO_CHALLENGE;
  }
  return (
    ALL_CHALLENGES.find((c) => c.id === id) ??
    ACCOMPANIMENT_CHALLENGES.find((c) => c.id === id) ??
    EFFECTS_CHALLENGES.find((c) => c.id === id) ??
    TRIGGERS_CHALLENGES.find((c) => c.id === id) ??
    null
  );
}
