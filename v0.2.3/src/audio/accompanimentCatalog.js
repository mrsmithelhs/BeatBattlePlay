/**
 * Curated Multi-Measure Musical Accompaniment Catalog (`site/src/audio/accompanimentCatalog.js`).
 *
 * Schema: `beatbattle-accompaniment-v1` (compact JSON note-event arrangements, 0 KB audio transfer).
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock reads.
 *
 * Provenance:
 * - Pieces 1–6 & 9–15: Self-authored CC0-1.0 BeatBattle arrangements (13 grooves).
 * - Pieces 7–8: Pre-1928 Public Domain classics (Scott Joplin 1902, J.S. Bach 1722) freshly
 *   scored as original CC0-1.0 note-event arrangements with full composer/source attribution.
 */

import {
  ACCOMPANIMENT_STEMS,
  ACCOMPANIMENT_VOICES,
  MAX_CHORD_POLYPHONY,
} from './accompanimentSynth.js';

export const ACCOMPANIMENT_SCHEMA_ID = 'beatbattle-accompaniment-v1';

export const ACCOMPANIMENT_CATEGORIES = Object.freeze([
  'dance_electronic',
  'hiphop_groove',
  'jazz_blues_latin',
  'classics',
]);

const VALID_SWINGS = new Set(['straight', 'light', 'jazz']);

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze(value[key]);
    }
  }
  return value;
}

function addNote(events, step, stem, voice, midi, durSteps, vel) {
  events.push({ step, stem, voice, midi, durSteps, vel });
}

function addChord(events, step, voice, midis, durSteps, vel) {
  const capped = midis.slice(0, MAX_CHORD_POLYPHONY);
  for (const midi of capped) {
    events.push({ step, stem: 'chords', voice, midi, durSteps, vel });
  }
}

// ---------------------------------------------------------------------------
// 1. Jazz Walking Bass & Rhodes Quartet (12-measure F Jazz Blues + Turnaround)
// ---------------------------------------------------------------------------
function buildJazzWalkingBluesEvents() {
  const events = [];
  // 12 measures of F Jazz Blues:
  // F7 | Bb7 | F7 | Cm7 F7 | Bb7 | Bdim7 | F7 | Am7 D7 | Gm7 | C7 | F7 D7 | Gm7 C7
  const walkingMeasures = [
    [41, 45, 48, 45], // m1 F7 -> Bb
    [46, 50, 53, 47], // m2 Bb7 -> F
    [41, 45, 48, 49], // m3 F7 -> Cm7
    [48, 46, 41, 45], // m4 Cm7 F7 -> Bb
    [46, 50, 53, 46], // m5 Bb7 -> Bdim7
    [47, 50, 53, 47], // m6 Bdim7 -> F
    [41, 45, 48, 46], // m7 F7 -> Am7
    [45, 48, 50, 44], // m8 Am7 D7 -> Gm7
    [43, 46, 50, 49], // m9 Gm7 -> C7
    [48, 46, 43, 42], // m10 C7 -> F7
    [41, 45, 50, 44], // m11 F7 D7 -> Gm7
    [43, 46, 48, 42], // m12 Gm7 C7 -> F7 turnaround
  ];
  const compings = [
    { m: 0, step: 0, chord: [57, 63, 67], dur: 4 },
    { m: 0, step: 6, chord: [57, 63, 67], dur: 4 },
    { m: 1, step: 2, chord: [56, 62, 67], dur: 4 },
    { m: 1, step: 10, chord: [56, 62, 67], dur: 4 },
    { m: 2, step: 0, chord: [57, 63, 67], dur: 4 },
    { m: 2, step: 10, chord: [57, 63, 67], dur: 4 },
    { m: 3, step: 0, chord: [58, 63, 67], dur: 4 },
    { m: 3, step: 8, chord: [57, 63, 69], dur: 4 },
    { m: 4, step: 0, chord: [56, 62, 67], dur: 4 },
    { m: 4, step: 6, chord: [56, 62, 67], dur: 4 },
    { m: 5, step: 2, chord: [56, 59, 65], dur: 6 },
    { m: 6, step: 0, chord: [57, 63, 67], dur: 4 },
    { m: 6, step: 10, chord: [57, 63, 67], dur: 4 },
    { m: 7, step: 0, chord: [55, 60, 64], dur: 4 },
    { m: 7, step: 8, chord: [54, 60, 66], dur: 4 },
    { m: 8, step: 2, chord: [58, 62, 65], dur: 4 },
    { m: 8, step: 10, chord: [58, 62, 65], dur: 4 },
    { m: 9, step: 0, chord: [58, 64, 69], dur: 4 },
    { m: 9, step: 8, chord: [58, 64, 69], dur: 4 },
    { m: 10, step: 0, chord: [57, 63, 67], dur: 4 },
    { m: 10, step: 8, chord: [54, 60, 66], dur: 4 },
    { m: 11, step: 0, chord: [58, 62, 65], dur: 4 },
    { m: 11, step: 8, chord: [58, 64, 69], dur: 4 },
  ];

  for (let m = 0; m < 12; m += 1) {
    const base = m * 16;
    const notes = walkingMeasures[m];
    for (let b = 0; b < 4; b += 1) {
      addNote(events, base + b * 4, 'bass', 'upright_bass', notes[b], 3.5, b === 0 ? 0.88 : 0.78);
    }
  }
  for (const c of compings) {
    addChord(events, c.m * 16 + c.step, 'rhodes', c.chord, c.dur, 0.72);
  }
  // Muted trumpet call-and-response phrases (measures 3-4, 7-8, 11-12)
  const hornFills = [
    [32 + 6, 72, 2, 0.74], [32 + 8, 75, 4, 0.8], [32 + 12, 74, 4, 0.76], [48 + 0, 72, 6, 0.72],
    [96 + 4, 69, 2, 0.72], [96 + 6, 72, 4, 0.78], [96 + 12, 74, 4, 0.76], [112 + 0, 72, 6, 0.72],
    [160 + 2, 77, 2, 0.76], [160 + 6, 75, 2, 0.74], [160 + 8, 72, 4, 0.78], [176 + 0, 70, 4, 0.72], [176 + 8, 69, 6, 0.7],
  ];
  for (const [step, midi, dur, vel] of hornFills) {
    addNote(events, step, 'lead', 'brass_lead', midi, dur, vel);
  }
  return events;
}

// ---------------------------------------------------------------------------
// 2. Autumn ii-V-I Jazz Standard Loop (16-measure A-A-B-A progression)
// ---------------------------------------------------------------------------
function buildAutumnIiViEvents() {
  const events = [];
  // 16 measures:
  // A1: Dm7 | G7 | Cmaj7 | Fmaj7
  // A2: Bm7b5 | E7 | Am7 | Am7
  // B:  Dm7 | G7 | Cmaj7 | A7
  // A3: Dm7 | G7 | Cmaj7 | A7
  const bassBars = [
    [38, 41, 45, 44], // m1 Dm7 -> G
    [43, 47, 50, 49], // m2 G7 -> C
    [48, 47, 45, 43], // m3 Cmaj7 -> F
    [41, 45, 48, 48], // m4 Fmaj7 -> Bm
    [47, 50, 53, 52], // m5 Bm7b5 -> E
    [40, 44, 47, 46], // m6 E7 -> Am
    [45, 48, 52, 50], // m7 Am7
    [45, 43, 41, 40], // m8 Am7 -> Dm
    [38, 41, 45, 44], // m9 Dm7 -> G
    [43, 47, 50, 49], // m10 G7 -> C
    [48, 52, 55, 50], // m11 Cmaj7 -> A7
    [45, 49, 52, 40], // m12 A7 -> Dm
    [38, 41, 45, 44], // m13 Dm7 -> G
    [43, 47, 50, 49], // m14 G7 -> C
    [48, 47, 45, 44], // m15 Cmaj7 -> A7
    [45, 43, 41, 40], // m16 A7 -> Dm
  ];
  const measureChords = [
    [53, 57, 60], // Dm7
    [53, 59, 64], // G13
    [52, 59, 62], // Cmaj9
    [52, 57, 60], // Fmaj7
    [53, 57, 59], // Bm7b5
    [52, 56, 62], // E7
    [55, 60, 64], // Am7
    [55, 60, 64], // Am7
    [53, 57, 60], // Dm7
    [53, 59, 64], // G13
    [52, 59, 62], // Cmaj9
    [55, 61, 64], // A7
    [53, 57, 60], // Dm7
    [53, 59, 64], // G13
    [52, 59, 62], // Cmaj9
    [55, 61, 64], // A7
  ];

  for (let m = 0; m < 16; m += 1) {
    const base = m * 16;
    for (let b = 0; b < 4; b += 1) {
      addNote(events, base + b * 4, 'bass', 'upright_bass', bassBars[m][b], 3.5, b === 0 ? 0.86 : 0.76);
    }
    const chord = measureChords[m];
    addChord(events, base + 0, 'rhodes', chord, 4, 0.72);
    addChord(events, base + 6, 'rhodes', chord, 4, 0.65);
    if (m % 2 === 1) {
      addChord(events, base + 12, 'rhodes', chord, 3, 0.6);
    }
  }

  // Lyrical sax lead phrases over each 4-measure phrase
  const saxNotes = [
    [0, 65, 4], [4, 67, 4], [8, 69, 6], [16, 71, 4], [20, 72, 4], [24, 71, 6], [32, 67, 8], [48, 69, 8],
    [64, 65, 4], [68, 69, 4], [72, 71, 6], [80, 68, 6], [88, 71, 4], [96, 69, 12],
    [128, 69, 4], [132, 72, 4], [136, 74, 6], [144, 76, 4], [148, 74, 4], [152, 71, 6], [160, 72, 8], [176, 73, 8],
    [192, 74, 4], [196, 72, 4], [200, 69, 6], [208, 71, 4], [212, 69, 4], [216, 67, 6], [224, 64, 12], [240, 67, 6],
  ];
  for (const [step, midi, dur] of saxNotes) {
    addNote(events, step, 'lead', 'sax_lead', midi, dur, 0.74);
  }
  return events;
}

// ---------------------------------------------------------------------------
// 3. Blues Boogie Shuffle (12-measure A7 blues + turnaround)
// ---------------------------------------------------------------------------
function buildBluesBoogieEvents() {
  const events = [];
  // 12 measures in A7: A7x4 | D7x2 | A7x2 | E7 | D7 | A7 | E7
  const roots = [45, 45, 45, 45, 38, 38, 45, 45, 40, 38, 45, 40];
  const chords = {
    45: [55, 61, 64], // A7
    38: [54, 60, 64], // D9
    40: [56, 62, 64], // E7
  };

  for (let m = 0; m < 12; m += 1) {
    const base = m * 16;
    const root = roots[m];
    if (m === 10) {
      // Turnaround measure 11: descending walk A-G-F#-F
      const turn = [45, 43, 42, 41];
      for (let b = 0; b < 4; b += 1) {
        addNote(events, base + b * 4, 'bass', 'electric_bass', turn[b], 2, 0.85);
        addNote(events, base + b * 4 + 2, 'bass', 'electric_bass', turn[b] + 12, 1.5, 0.65);
      }
    } else if (m === 11) {
      // Measure 12: E7 turnaround E-G-G#-B
      const turn12 = [40, 43, 44, 47];
      for (let b = 0; b < 4; b += 1) {
        addNote(events, base + b * 4, 'bass', 'electric_bass', turn12[b], 2, 0.85);
        addNote(events, base + b * 4 + 2, 'bass', 'electric_bass', 52, 1.5, 0.65);
      }
    } else {
      // Classic boogie shuffle pattern: Root - 3 - 5 - 6 - b7 - 6 - 5 - 3
      const boogie = [root, root + 4, root + 7, root + 9, root + 10, root + 9, root + 7, root + 4];
      for (let i = 0; i < 8; i += 1) {
        addNote(events, base + i * 2, 'bass', 'electric_bass', boogie[i], 1.75, i % 2 === 0 ? 0.88 : 0.72);
      }
    }

    const chord = chords[root];
    addChord(events, base + 0, 'rhodes', chord, 3, 0.7);
    addChord(events, base + 6, 'rhodes', chord, 2, 0.62);
    addChord(events, base + 12, 'rhodes', chord, 2, 0.65);
  }

  // Blues sax riff hooks on measures 2, 4, 6, 8, 11-12
  const riffs = [
    [24, 69, 2], [26, 72, 2], [28, 73, 4],
    [56, 72, 2], [58, 69, 2], [60, 67, 4],
    [88, 72, 2], [90, 74, 2], [92, 72, 2], [94, 69, 2],
    [120, 69, 2], [122, 67, 2], [124, 64, 4],
    [168, 76, 4], [172, 72, 2], [174, 73, 2], [176, 69, 6], [184, 71, 4],
  ];
  for (const [step, midi, dur] of riffs) {
    addNote(events, step, 'lead', 'sax_lead', midi, dur, 0.75);
  }
  return events;
}

// ---------------------------------------------------------------------------
// 4. Funk Pocket Bass & Clav (8-measure E Mixolydian syncopated groove)
// ---------------------------------------------------------------------------
function buildFunkPocketEvents() {
  const events = [];
  // 8 measures: E9 vamp (mm 1-4), A9 -> B9 turnaround (mm 5-8)
  const bassPattern = (root) => [
    [0, root, 2, 0.94],
    [3, root + 12, 1, 0.78],
    [5, root, 1, 0.25], // Ghost note
    [6, root + 7, 2, 0.82],
    [10, root + 10, 1.5, 0.8],
    [12, root + 12, 1.5, 0.85],
    [14, root + 7, 1, 0.26], // Ghost note
    [15, root + 10, 1, 0.74],
  ];

  const roots = [40, 40, 40, 40, 45, 45, 40, 47];
  const chords = {
    40: [56, 62, 66], // E9 (G#-D-F#)
    45: [55, 61, 64], // A7 (G-C#-E)
    47: [57, 63, 66], // B7 (A-D#-F#)
  };

  for (let m = 0; m < 8; m += 1) {
    const base = m * 16;
    const root = roots[m];
    for (const [off, midi, dur, vel] of bassPattern(root)) {
      addNote(events, base + off, 'bass', 'electric_bass', midi, dur, vel);
    }
    const chord = chords[root];
    addChord(events, base + 0, 'rhodes', chord, 1.5, 0.76);
    addChord(events, base + 4, 'rhodes', chord, 1.5, 0.68);
    addChord(events, base + 10, 'rhodes', chord, 1.5, 0.74);
    addChord(events, base + 14, 'rhodes', chord, 1.5, 0.66);

    if (m % 2 === 1) {
      addNote(events, base + 10, 'lead', 'brass_lead', root + 24, 2, 0.8);
      addNote(events, base + 12, 'lead', 'brass_lead', root + 28, 3, 0.84);
    }
  }
  return events;
}

// ---------------------------------------------------------------------------
// 5. Pop / Rock Lift Progression (20-measure I-V-vi-IV Verse + Chorus + Bridge)
// ---------------------------------------------------------------------------
function buildPopRockLiftEvents() {
  const events = [];
  // 20 measures in C: Verse (mm 0-7) + Chorus (mm 8-15) + Bridge/Tag (mm 16-19)
  const prog = [
    { root: 36, pad: [60, 64, 67], arp: [64, 67, 72] }, // C
    { root: 43, pad: [59, 62, 67], arp: [62, 67, 71] }, // G
    { root: 45, pad: [60, 64, 69], arp: [64, 69, 72] }, // Am
    { root: 41, pad: [60, 65, 69], arp: [65, 69, 72] }, // F
  ];
  const bridgeProg = [
    { root: 41, pad: [60, 65, 69], arp: [65, 69, 72] }, // F
    { root: 43, pad: [59, 62, 67], arp: [62, 67, 71] }, // G
    { root: 45, pad: [60, 64, 69], arp: [64, 69, 72] }, // Am
    { root: 43, pad: [59, 62, 67], arp: [67, 71, 74] }, // G turnaround
  ];

  for (let m = 0; m < 20; m += 1) {
    const base = m * 16;
    const isBridge = m >= 16;
    const isChorus = m >= 8 && m < 16;
    const activeList = isBridge ? bridgeProg : prog;
    const item = activeList[m % 4];
    const nextItem = activeList[(m + 1) % 4];

    // Steady 8th-note root pedal with 5th pickup on "& of 4" before chord change
    for (let i = 0; i < 8; i += 1) {
      const step = base + i * 2;
      const midi =
        i === 7
          ? item.root + 7
          : i === 6 && (isChorus || isBridge)
            ? nextItem.root - 1
            : item.root;
      addNote(events, step, 'bass', 'electric_bass', midi, 1.75, i === 0 ? 0.9 : 0.76);
    }

    if (isChorus || isBridge) {
      addChord(events, base + 0, 'soft_pad', item.pad, 14, 0.68);
      addNote(events, base + 0, 'lead', 'brass_lead', item.arp[2], 4, isBridge ? 0.76 : 0.72);
      addNote(events, base + 6, 'lead', 'brass_lead', item.arp[1], 4, 0.7);
      addNote(events, base + 12, 'lead', 'brass_lead', item.arp[0], 4, 0.68);
    } else {
      addChord(events, base + 0, 'rhodes', item.pad, 6, 0.7);
      addChord(events, base + 8, 'rhodes', item.pad, 6, 0.65);
    }
  }
  return events;
}

// ---------------------------------------------------------------------------
// 6. Bossa Nova & Tumbao Trio (16-measure Imaj7-II7-ii7-V7)
// ---------------------------------------------------------------------------
function buildBossaTumbaoEvents() {
  const events = [];
  // 16 measures in F: | Fmaj7 | Fmaj7 | G7 | G7 | Gm7 | C7 | Fmaj7 | Fmaj7 | (x2)
  const sections = [
    { root: 41, fifth: 48, chord: [57, 60, 64] }, // Fmaj7
    { root: 41, fifth: 48, chord: [57, 60, 64] }, // Fmaj7
    { root: 43, fifth: 50, chord: [59, 62, 65] }, // G7
    { root: 43, fifth: 50, chord: [59, 62, 65] }, // G7
    { root: 43, fifth: 50, chord: [58, 62, 65] }, // Gm7
    { root: 48, fifth: 43, chord: [58, 64, 67] }, // C7
    { root: 41, fifth: 48, chord: [57, 60, 64] }, // Fmaj7
    { root: 41, fifth: 48, chord: [57, 60, 64] }, // Fmaj7
  ];

  // Clave comping rhythm (3-2 / 2-3): 0, 3, 6, 10, 12
  const claveSteps = [0, 3, 6, 10, 12];

  for (let m = 0; m < 16; m += 1) {
    const base = m * 16;
    const item = sections[m % 8];
    const nextItem = sections[(m + 1) % 8];

    // Bossa dotted-quarter + 8th bass (mm 1-8), Tumbao anticipation (mm 9-16)
    if (m < 8) {
      addNote(events, base + 0, 'bass', 'upright_bass', item.root, 5, 0.88);
      addNote(events, base + 6, 'bass', 'upright_bass', item.fifth, 2, 0.74);
      addNote(events, base + 8, 'bass', 'upright_bass', item.fifth, 5, 0.82);
      addNote(events, base + 14, 'bass', 'upright_bass', nextItem.root, 2, 0.75);
    } else {
      if (m === 8) addNote(events, base + 0, 'bass', 'upright_bass', item.root, 4, 0.85);
      addNote(events, base + 6, 'bass', 'upright_bass', item.fifth, 4, 0.8);
      addNote(events, base + 12, 'bass', 'upright_bass', nextItem.root, 4, 0.86);
    }

    for (let i = 0; i < claveSteps.length; i += 1) {
      if (m % 2 === 1 && i === 1) continue; // breathe lightly on even measures
      addChord(events, base + claveSteps[i], 'rhodes', item.chord, 2.5, 0.68);
    }
  }

  // Warm sax melody over measures 1-8 and 9-16
  const melody = [
    [0, 69, 6], [6, 72, 4], [10, 74, 4], [16, 72, 8], [26, 69, 4],
    [32, 71, 6], [38, 74, 4], [42, 71, 4], [48, 69, 8],
    [64, 67, 4], [68, 70, 4], [72, 69, 4], [80, 67, 6], [86, 64, 4], [96, 65, 12],
    [128, 72, 6], [134, 74, 4], [138, 76, 4], [144, 72, 8],
    [160, 71, 6], [166, 72, 4], [170, 74, 4], [176, 71, 8],
    [192, 70, 4], [196, 72, 4], [200, 70, 4], [208, 67, 6], [214, 64, 4], [224, 65, 12],
  ];
  for (const [step, midi, dur] of melody) {
    addNote(events, step, 'lead', 'sax_lead', midi, dur, 0.72);
  }
  return events;
}

// ---------------------------------------------------------------------------
// 7. Scott Joplin — The Entertainer (1902, Public Domain / CC0-1.0, 16m Excerpt)
// ---------------------------------------------------------------------------
function buildJoplinEntertainerEvents() {
  const events = [];
  // 16 measures of 4/4 (mapping two 2/4 ragtime measures per 4/4 measure):
  // mm 0-1: 3-octave ragtime intro unison pickup into C major
  // mm 2-15: Iconic A-strain ragtime theme with stride bass + Rhodes comping + lead
  const introLead = [
    [0, 74, 2], [2, 76, 2], [4, 72, 2], [6, 69, 4], [10, 71, 2], [12, 67, 4],
    [16, 62, 2], [18, 64, 2], [20, 60, 2], [22, 57, 4], [26, 59, 2], [28, 55, 4],
  ];
  for (const [s, m, d] of introLead) {
    addNote(events, s, 'lead', 'rhodes', m, d, 0.8);
  }
  // Intro bass cadence at end of measure 2
  addNote(events, 28, 'bass', 'upright_bass', 43, 4, 0.84);

  // Measures 2..15 (14 measures of A strain: C | G7 | C | C | C | D7 | G | C ... )
  const strideTable = [
    // [measureIndex, b1Bass, b2Chord, b3Bass, b4Chord]
    [2, 48, [60, 64, 67], 43, [60, 64, 67]],
    [3, 48, [60, 64, 67], 43, [59, 65, 67]],
    [4, 48, [60, 64, 67], 43, [60, 64, 67]],
    [5, 48, [60, 64, 67], 43, [60, 64, 67]],
    [6, 48, [60, 64, 67], 45, [60, 64, 69]],
    [7, 50, [60, 66, 69], 43, [59, 62, 67]],
    [8, 48, [60, 64, 67], 43, [60, 64, 67]],
    [9, 48, [60, 64, 67], 43, [59, 65, 67]],
    [10, 48, [60, 64, 67], 43, [60, 64, 67]],
    [11, 41, [60, 65, 69], 44, [60, 65, 68]],
    [12, 43, [60, 64, 67], 45, [60, 64, 69]],
    [13, 50, [60, 66, 69], 43, [59, 65, 67]],
    [14, 48, [60, 64, 67], 41, [60, 65, 69]],
    [15, 43, [59, 65, 67], 48, [60, 64, 67]],
  ];

  for (const [m, b1, c2, b3, c4] of strideTable) {
    const base = m * 16;
    addNote(events, base + 0, 'bass', 'upright_bass', b1, 3.5, 0.86);
    addChord(events, base + 4, 'rhodes', c2, 3, 0.68);
    addNote(events, base + 8, 'bass', 'upright_bass', b3, 3.5, 0.82);
    addChord(events, base + 12, 'rhodes', c4, 3, 0.68);
  }

  // Syncopated A-strain melody (starting at measure 2, step 32)
  const melodyOffsets = [
    // m2 (pickup D-D#-E -> C5)
    [32, 62, 2], [34, 63, 2], [36, 64, 2], [38, 72, 4], [42, 64, 2], [44, 72, 4],
    // m3
    [48, 64, 2], [50, 72, 6], [56, 72, 2], [58, 74, 2], [60, 75, 2], [62, 76, 2],
    // m4
    [64, 72, 2], [66, 74, 2], [68, 76, 4], [72, 71, 2], [74, 74, 4], [78, 72, 2],
    // m5
    [80, 72, 6], [88, 62, 2], [90, 63, 2], [92, 64, 2], [94, 72, 2],
    // m6
    [96, 72, 2], [98, 64, 2], [100, 72, 4], [104, 64, 2], [106, 72, 6],
    // m7
    [112, 69, 2], [114, 67, 2], [116, 66, 2], [118, 69, 2], [120, 72, 2], [122, 76, 2], [124, 74, 2], [126, 72, 2],
    // m8
    [128, 74, 6], [136, 62, 2], [138, 63, 2], [140, 64, 2], [142, 72, 2],
    // m9
    [144, 72, 2], [146, 64, 2], [148, 72, 4], [152, 64, 2], [154, 72, 6],
    // m10
    [160, 72, 2], [162, 74, 2], [164, 75, 2], [166, 76, 2], [168, 72, 2], [170, 74, 2], [172, 76, 4],
    // m11
    [176, 71, 2], [178, 74, 4], [182, 72, 2], [184, 72, 4], [188, 76, 2], [190, 77, 2],
    // m12
    [192, 76, 2], [194, 74, 2], [196, 72, 2], [198, 69, 2], [200, 67, 2], [202, 69, 2], [204, 72, 4],
    // m13
    [208, 74, 2], [210, 72, 2], [212, 69, 2], [214, 72, 2], [216, 71, 4], [220, 67, 4],
    // m14
    [224, 64, 2], [226, 67, 2], [228, 72, 2], [230, 76, 4], [234, 74, 2], [236, 72, 4],
    // m15 cadence
    [240, 71, 2], [242, 74, 4], [246, 72, 2], [248, 72, 6],
  ];

  // Measures 16..31: B-strain ragtime section in C major / G7 / Am / F turnaround (completes 32m A+B)
  const bStrainStride = [
    [16, 48, [60, 64, 67], 43, [60, 64, 67]], // C
    [17, 48, [60, 64, 67], 40, [60, 64, 67]], // C
    [18, 41, [60, 65, 69], 44, [60, 65, 68]], // F -> Fm
    [19, 48, [60, 64, 67], 43, [60, 64, 67]], // C
    [20, 48, [60, 64, 67], 43, [59, 62, 67]], // C -> G
    [21, 50, [60, 66, 69], 43, [59, 62, 67]], // D7 -> G
    [22, 48, [60, 64, 67], 43, [60, 64, 67]], // C
    [23, 43, [59, 65, 67], 43, [59, 65, 67]], // G7 turnaround
    [24, 48, [60, 64, 67], 43, [60, 64, 67]], // C
    [25, 48, [60, 64, 67], 40, [60, 64, 67]], // C
    [26, 41, [60, 65, 69], 44, [60, 65, 68]], // F -> Fm
    [27, 48, [60, 64, 67], 45, [60, 64, 69]], // C -> Am
    [28, 41, [60, 65, 69], 42, [60, 63, 69]], // F -> F#dim7
    [29, 48, [60, 64, 67], 45, [60, 64, 69]], // C/G -> Am
    [30, 50, [60, 66, 69], 43, [59, 65, 67]], // D7 -> G7
    [31, 48, [60, 64, 67], 43, [59, 65, 67]], // C -> G7 cadence
  ];
  for (const [m, b1, c2, b3, c4] of bStrainStride) {
    const base = m * 16;
    addNote(events, base + 0, 'bass', 'upright_bass', b1, 3.5, 0.86);
    addChord(events, base + 4, 'rhodes', c2, 3, 0.68);
    addNote(events, base + 8, 'bass', 'upright_bass', b3, 3.5, 0.82);
    addChord(events, base + 12, 'rhodes', c4, 3, 0.68);
  }
  const bLeadPhrases = [
    [256, 76, 2], [258, 72, 2], [260, 76, 4], [264, 72, 2], [266, 76, 2], [268, 72, 4],
    [272, 74, 2], [274, 76, 2], [276, 79, 4], [280, 76, 2], [282, 74, 2], [284, 72, 4],
    [288, 69, 2], [290, 72, 2], [292, 77, 4], [296, 76, 2], [298, 75, 2], [300, 72, 4],
    [304, 76, 2], [306, 74, 2], [308, 72, 4], [312, 67, 2], [314, 72, 2], [316, 76, 4],
    [320, 72, 2], [322, 74, 2], [324, 76, 4], [328, 74, 2], [330, 72, 2], [332, 71, 4],
    [336, 69, 2], [338, 72, 2], [340, 74, 4], [344, 76, 2], [346, 74, 2], [348, 71, 4],
    [352, 72, 2], [354, 74, 2], [356, 76, 4], [360, 79, 2], [362, 76, 2], [364, 74, 4],
    [368, 71, 2], [370, 74, 2], [372, 79, 4], [376, 77, 2], [378, 74, 2], [380, 71, 4],
    [384, 76, 2], [386, 72, 2], [388, 76, 4], [392, 72, 2], [394, 76, 2], [396, 72, 4],
    [400, 74, 2], [402, 76, 2], [404, 79, 4], [408, 76, 2], [410, 74, 2], [412, 72, 4],
    [416, 69, 2], [418, 72, 2], [420, 77, 4], [424, 75, 2], [426, 72, 2], [428, 68, 4],
    [432, 67, 2], [434, 72, 2], [436, 76, 4], [440, 72, 2], [442, 69, 2], [444, 67, 4],
    [448, 69, 2], [450, 72, 2], [452, 77, 4], [456, 75, 2], [458, 72, 2], [460, 69, 4],
    [464, 72, 2], [466, 76, 2], [468, 79, 4], [472, 76, 2], [474, 72, 2], [476, 69, 4],
    [480, 74, 2], [482, 72, 2], [484, 71, 4], [488, 74, 2], [490, 77, 2], [492, 74, 4],
    [496, 72, 4], [500, 76, 4], [504, 72, 6],
  ];
  for (const [step, midi, dur] of bLeadPhrases) {
    addNote(events, step, 'lead', 'brass_lead', midi, dur, 0.74);
  }
  return events;
}

// ---------------------------------------------------------------------------
// 8. J.S. Bach — Prelude in C Major, BWV 846 (1722, Complete 35m Adapted 4/4)
// ---------------------------------------------------------------------------
function buildBachPreludeBwv846Events() {
  const events = [];
  // Complete 35-measure Urtext harmonic progression of BWV 846 mm. 1-35
  // Each measure: [bassMidi, tenorMidi, upper1, upper2, upper3]
  const bwv846Bars = [
    [48, 52, 67, 72, 76], // m1: C
    [48, 50, 69, 74, 77], // m2: Dm7/C
    [47, 50, 67, 74, 77], // m3: G7/B
    [48, 52, 67, 72, 76], // m4: C
    [48, 52, 69, 76, 81], // m5: Am/C
    [48, 50, 66, 69, 74], // m6: D7/C
    [47, 50, 67, 74, 79], // m7: G/B
    [47, 48, 64, 67, 72], // m8: Cmaj7/B
    [45, 48, 64, 67, 72], // m9: Am7
    [38, 45, 62, 66, 72], // m10: D7
    [43, 47, 62, 67, 71], // m11: G
    [43, 46, 64, 67, 73], // m12: C#dim7/G
    [41, 45, 62, 69, 74], // m13: Dm/F
    [41, 44, 62, 65, 71], // m14: Bdim7/F
    [40, 43, 60, 67, 72], // m15: C/E
    [40, 41, 57, 60, 65], // m16: Fmaj7/E
    [38, 41, 57, 60, 65], // m17: Dm7
    [43, 47, 55, 62, 65], // m18: G7
    [36, 40, 55, 60, 64], // m19: C
    [36, 43, 58, 60, 64], // m20: C7
    [41, 45, 57, 60, 64], // m21: Fmaj7
    [42, 48, 57, 63, 69], // m22: F#dim7
    [44, 53, 59, 62, 65], // m23: Abdim7/G7
    [43, 47, 55, 62, 65], // m24: G7 pedal
    [43, 48, 55, 64, 72], // m25: C/G pedal
    [43, 50, 55, 60, 65], // m26: G7sus4 pedal
    [43, 50, 55, 59, 65], // m27: G7 pedal
    [43, 51, 57, 60, 66], // m28: F#dim7/G pedal
    [43, 52, 55, 60, 67], // m29: C/G pedal
    [43, 50, 55, 60, 65], // m30: G7sus4 pedal
    [43, 50, 55, 59, 65], // m31: G7 pedal
    [36, 46, 55, 60, 64], // m32: C7 tonic pedal
    [36, 45, 57, 60, 65], // m33: F/C tonic pedal
    [36, 47, 62, 65, 71], // m34: G7/C climax over tonic pedal
    [36, 48, 60, 64, 67], // m35: Final C Major tonic resolution
  ];

  for (let m = 0; m < bwv846Bars.length; m += 1) {
    const base = m * 16;
    const [b, t, u1, u2, u3] = bwv846Bars[m];

    // Sustained bass voice on beats 1 and 3 (full final chord on m35)
    addNote(events, base + 0, 'bass', 'upright_bass', b, m === 34 ? 14 : 7, 0.84);
    if (m < 34) {
      addNote(events, base + 8, 'bass', 'upright_bass', b, 7, 0.78);
    }

    // Subtle 3-note warm pad harmony on Beat 1
    addChord(events, base + 0, 'soft_pad', [t, u1, u2], 14, 0.56);

    if (m === 34) {
      addNote(events, base + 0, 'lead', 'rhodes', u3 + 12 <= 84 ? u3 + 12 : u3, 14, 0.78);
    } else {
      const cell = [b + 12, t + 12, u1, u2, u3, u1, u2, u3];
      for (let half = 0; half < 2; half += 1) {
        const offset = base + half * 8;
        for (let i = 0; i < 8; i += 1) {
          addNote(events, offset + i, 'lead', 'rhodes', cell[i], 1.5, i === 0 ? 0.76 : 0.66);
        }
      }
    }
  }
  return events;
}

// ---------------------------------------------------------------------------
// 9. Classic House Piano Anthem (16-measure Fm7-Dbmaj7-Eb-Cm7)
// ---------------------------------------------------------------------------
function buildHousePianoAnthemEvents() {
  const events = [];
  // 16 measures in F minor: Fm7 | Dbmaj7 | Eb | Cm7 (x4)
  const prog = [
    { root: 41, chord: [60, 63, 68], lead: [72, 75, 77] }, // Fm7
    { root: 37, chord: [60, 65, 68], lead: [73, 77, 80] }, // Dbmaj7
    { root: 39, chord: [58, 63, 67], lead: [75, 79, 82] }, // Eb
    { root: 36, chord: [58, 63, 67], lead: [72, 74, 79] }, // Cm7
  ];

  // Classic syncopated 90s House piano stab offsets
  const pianoHits = [
    [0, 2.5, 0.84],
    [3, 2.5, 0.78],
    [6, 3.0, 0.82],
    [10, 2.0, 0.76],
    [12, 2.5, 0.80],
  ];

  for (let m = 0; m < 16; m += 1) {
    const base = m * 16;
    const item = prog[m % 4];
    const nextItem = prog[(m + 1) % 4];

    // Driving House acid_synth_bass pocket
    addNote(events, base + 0, 'bass', 'acid_synth_bass', item.root, 2.5, 0.9);
    addNote(events, base + 3, 'bass', 'acid_synth_bass', item.root, 1.5, 0.72);
    addNote(events, base + 6, 'bass', 'acid_synth_bass', item.root + 12, 2, 0.82);
    addNote(events, base + 10, 'bass', 'acid_synth_bass', item.root + 7, 2, 0.78);
    addNote(events, base + 12, 'bass', 'acid_synth_bass', item.root, 2, 0.86);
    addNote(
      events,
      base + 14,
      'bass',
      'acid_synth_bass',
      m % 4 === 3 ? nextItem.root + 7 : item.root + 12,
      1.75,
      0.76,
    );

    for (const [off, dur, vel] of pianoHits) {
      addChord(events, base + off, 'house_piano', item.chord, dur, vel);
    }

    // Uplifting synth hook entering on mm 4-7 and mm 12-15
    if ((m >= 4 && m < 8) || m >= 12) {
      addNote(events, base + 0, 'lead', 'synth_pluck', item.lead[2], 3, 0.78);
      addNote(events, base + 4, 'lead', 'synth_pluck', item.lead[1], 3, 0.74);
      addNote(events, base + 8, 'lead', 'synth_pluck', item.lead[0], 3, 0.72);
      addNote(events, base + 12, 'lead', 'synth_pluck', item.lead[1], 3.5, 0.76);
    }
  }
  return events;
}

// ---------------------------------------------------------------------------
// 10. Festival EDM Build & Drop (24-measure: 8m Verse + 8m Build + 8m Drop)
// ---------------------------------------------------------------------------
function buildEdmFestivalDropEvents() {
  const events = [];
  // 24 measures in A minor: Am | F | C | G
  const prog = [
    { root: 45, chord: [60, 64, 69], melody: [81, 79, 76, 72] }, // Am
    { root: 41, chord: [60, 65, 69], melody: [77, 76, 72, 69] }, // F
    { root: 36, chord: [60, 64, 67], melody: [76, 79, 84, 79] }, // C
    { root: 43, chord: [59, 62, 67], melody: [79, 76, 74, 71] }, // G
  ];

  for (let m = 0; m < 24; m += 1) {
    const base = m * 16;
    const item = prog[m % 4];
    const isVerse = m < 8;
    const isBuild = m >= 8 && m < 16;
    const isDrop = m >= 16;

    if (isVerse) {
      // Verse (mm 0-7): clean 808 sub pulse + warm pad + gentle pluck motif
      addNote(events, base + 0, 'bass', 'sub_808_bass', item.root, 6, 0.88);
      addNote(events, base + 8, 'bass', 'sub_808_bass', item.root, 6, 0.82);
      addChord(events, base + 0, 'soft_pad', item.chord, 14, 0.62);
      addNote(events, base + 0, 'lead', 'synth_pluck', item.melody[0], 3, 0.74);
      addNote(events, base + 6, 'lead', 'synth_pluck', item.melody[1], 3, 0.7);
      addNote(events, base + 10, 'lead', 'synth_pluck', item.melody[2], 3, 0.72);
    } else if (isBuild) {
      // Tension Build (mm 8-15): accelerating chord pulses + rising pluck tension
      const isFinalBuildMeasure = m === 15;
      const pulseStep = m >= 12 ? 2 : 4;
      const limit = isFinalBuildMeasure ? 10 : 16; // Breath gap before the Drop on m16
      for (let off = 0; off < limit; off += pulseStep) {
        const rampVel = Math.min(0.92, 0.56 + (m - 8) * 0.045);
        addNote(events, base + off, 'bass', 'acid_synth_bass', item.root + 12, pulseStep * 0.75, rampVel * 0.9);
        addChord(events, base + off, 'supersaw_stab', item.chord, Math.min(2, pulseStep * 0.8), rampVel * 0.85);
        const arpIdx = Math.floor(off / pulseStep) % 4;
        addNote(events, base + off, 'lead', 'synth_pluck', item.melody[arpIdx] + (m >= 12 ? 12 : 0), 1.5, rampVel);
      }
      if (isFinalBuildMeasure) {
        // Big pre-drop impact hit on step 12 before silence on 14-15
        addNote(events, base + 12, 'lead', 'supersaw_stab', 81, 2, 0.92);
      }
    } else if (isDrop) {
      // Festival Drop (mm 16-23): pumping 808 + supersaw anthem stabs + lead hook
      for (const off of [0, 6, 10, 14]) {
        addNote(events, base + off, 'bass', 'sub_808_bass', item.root, off === 0 ? 4.5 : 2.5, 0.94);
      }
      for (const [off, dur, vel] of [[0, 2.5, 0.84], [3, 2, 0.76], [6, 3, 0.84], [10, 2, 0.78], [12, 2.5, 0.82]]) {
        addChord(events, base + off, 'supersaw_stab', item.chord, dur, vel);
      }
      addNote(events, base + 0, 'lead', 'supersaw_stab', item.melody[0], 3.5, 0.84);
      addNote(events, base + 4, 'lead', 'supersaw_stab', item.melody[1], 3.5, 0.8);
      addNote(events, base + 8, 'lead', 'supersaw_stab', item.melody[2], 3.5, 0.82);
      addNote(events, base + 12, 'lead', 'supersaw_stab', item.melody[3], 3.5, 0.8);
    }
  }
  return events;
}

// ---------------------------------------------------------------------------
// 11. Euphoric Trance Arpeggio (32-measure 136 BPM: Groove + Breakdown + Build + Climax)
// ---------------------------------------------------------------------------
function buildTranceEuphoricArpEvents() {
  const events = [];
  // 32 measures in D minor: Dm | Bb | F | C (8x)
  const prog = [
    { root: 38, pad: [57, 62, 65], arp: [62, 69, 74, 77, 81, 77, 74, 69] }, // Dm
    { root: 46, pad: [58, 62, 65], arp: [62, 70, 74, 77, 82, 77, 74, 70] }, // Bb
    { root: 41, pad: [57, 60, 65], arp: [65, 72, 77, 81, 84, 81, 77, 72] }, // F
    { root: 36, pad: [55, 60, 64], arp: [64, 72, 76, 79, 84, 79, 76, 72] }, // C
  ];

  for (let m = 0; m < 32; m += 1) {
    const base = m * 16;
    const item = prog[m % 4];
    const isBreakdown = m >= 8 && m < 16;
    const isBuild = m >= 16 && m < 24;
    const isClimax = m >= 24;

    if (!isBreakdown) {
      // Offbeat rolling Trance acid bass (steps 2, 3, 6, 7, 10, 11, 14, 15)
      for (const off of [2, 6, 10, 14]) {
        addNote(events, base + off, 'bass', 'acid_synth_bass', item.root, 1.4, 0.86);
        addNote(events, base + off + 1, 'bass', 'acid_synth_bass', item.root + 12, 1.0, 0.72);
      }
    } else if (m % 2 === 0) {
      addNote(events, base + 0, 'bass', 'sub_808_bass', item.root, 12, 0.76);
    }

    if (isBreakdown || isBuild) {
      addChord(events, base + 0, 'soft_pad', item.pad, 14, isBreakdown ? 0.64 : 0.7);
    } else if (isClimax) {
      addChord(events, base + 0, 'supersaw_stab', item.pad, 4, 0.78);
      addChord(events, base + 6, 'supersaw_stab', item.pad, 4, 0.74);
      addChord(events, base + 12, 'supersaw_stab', item.pad, 3, 0.76);
    } else {
      addChord(events, base + 0, 'soft_pad', item.pad, 12, 0.56);
    }

    // Continuous 16th-note (or 8th-note in early breakdown) euphoric synth_pluck arpeggio
    const arpStep = isBreakdown && m < 12 ? 2 : 1;
    for (let off = 0; off < 16; off += arpStep) {
      const note = item.arp[(off + m) % item.arp.length];
      const vel = off % 4 === 0 ? 0.78 : 0.64;
      addNote(events, base + off, 'lead', 'synth_pluck', note, arpStep === 1 ? 1.2 : 1.8, vel);
    }
  }
  return events;
}

// ---------------------------------------------------------------------------
// 12. Boom-Bap Hip-Hop Pocket (16-measure 90 BPM Light Swing Cm7-Fm7-Abmaj7-G7)
// ---------------------------------------------------------------------------
function buildHiphopBoombapPocketEvents() {
  const events = [];
  // 16 measures in C minor: Cm7 | Fm7 | Abmaj7 | G7
  const prog = [
    { root: 36, chord: [58, 63, 67], lead: [72, 75, 79] }, // Cm7
    { root: 41, chord: [60, 63, 68], lead: [77, 75, 72] }, // Fm7
    { root: 44, chord: [60, 63, 67], lead: [75, 79, 80] }, // Abmaj7
    { root: 43, chord: [59, 65, 68], lead: [79, 77, 74] }, // G7alt
  ];

  for (let m = 0; m < 16; m += 1) {
    const base = m * 16;
    const item = prog[m % 4];
    const nextItem = prog[(m + 1) % 4];

    // Boom-bap sub_808_bass pocket locked to kick/snare syncopation
    addNote(events, base + 0, 'bass', 'sub_808_bass', item.root, 5, 0.92);
    addNote(events, base + 6, 'bass', 'sub_808_bass', item.root + 7, 2.5, 0.78);
    addNote(events, base + 10, 'bass', 'sub_808_bass', item.root, 3.5, 0.86);
    addNote(events, base + 14, 'bass', 'sub_808_bass', m % 2 === 1 ? nextItem.root - 1 : item.root + 10, 2, 0.74);

    // Dusty Rhodes sampled chops
    addChord(events, base + 0, 'rhodes', item.chord, 2.5, 0.76);
    addChord(events, base + 6, 'rhodes', item.chord, 2, 0.68);
    addChord(events, base + 11, 'rhodes', item.chord, 2.5, 0.72);

    // Mellow sax_lead motif on odd measures & tag
    if (m % 2 === 1) {
      addNote(events, base + 2, 'lead', 'sax_lead', item.lead[0], 3, 0.7);
      addNote(events, base + 6, 'lead', 'sax_lead', item.lead[1], 3, 0.68);
      addNote(events, base + 12, 'lead', 'sax_lead', item.lead[2], 3.5, 0.72);
    }
  }
  return events;
}

// ---------------------------------------------------------------------------
// 13. Trap / Party 808 Bounce (16-measure 140 BPM Half-Time Feel Em-C-Am-B7)
// ---------------------------------------------------------------------------
function buildTrap808BounceEvents() {
  const events = [];
  // 16 measures in E minor: Em | C | Am | B7
  const prog = [
    { root: 40, pad: [55, 59, 64], bell: [76, 79, 83, 79] }, // Em
    { root: 36, pad: [55, 60, 64], bell: [76, 79, 84, 79] }, // C
    { root: 45, pad: [57, 60, 64], bell: [76, 81, 84, 81] }, // Am
    { root: 47, pad: [57, 63, 66], bell: [75, 78, 83, 78] }, // B7
  ];

  for (let m = 0; m < 16; m += 1) {
    const base = m * 16;
    const item = prog[m % 4];

    // Heavy half-time 808 sub bounce with octave fills every 4th measure
    addNote(events, base + 0, 'bass', 'sub_808_bass', item.root, 5.5, 0.96);
    addNote(events, base + 6, 'bass', 'sub_808_bass', item.root, 2.5, 0.84);
    addNote(events, base + 10, 'bass', 'sub_808_bass', item.root, 3.5, 0.9);
    if (m % 4 === 3) {
      addNote(events, base + 14, 'bass', 'sub_808_bass', item.root + 12, 2, 0.88);
    }

    // Atmospheric pad on even measures leaving headroom for 808 sustain
    if (m % 2 === 0) {
      addChord(events, base + 0, 'soft_pad', item.pad, 14, 0.54);
    }

    // Half-time Trap bell ostinato
    const bellOffsets = m >= 8 ? [0, 3, 6, 8, 11, 14] : [0, 3, 6, 10, 12];
    for (let i = 0; i < bellOffsets.length; i += 1) {
      const note = item.bell[i % item.bell.length];
      addNote(events, base + bellOffsets[i], 'lead', 'synth_pluck', note, 2, i === 0 ? 0.8 : 0.72);
    }
  }
  return events;
}

// ---------------------------------------------------------------------------
// 14. Nu-Disco / Synthwave Drive (16-measure 116 BPM Am-F-C-G)
// ---------------------------------------------------------------------------
function buildNudiscoSynthwaveDriveEvents() {
  const events = [];
  // 16 measures in A minor: Am | F | C | G
  const prog = [
    { root: 33, chord: [60, 64, 69], lead: [72, 76, 81] }, // Am
    { root: 29, chord: [60, 65, 69], lead: [72, 77, 81] }, // F
    { root: 36, chord: [60, 64, 67], lead: [72, 76, 79] }, // C
    { root: 31, chord: [59, 62, 67], lead: [71, 74, 79] }, // G
  ];

  for (let m = 0; m < 16; m += 1) {
    const base = m * 16;
    const item = prog[m % 4];

    // Driving octave-pumping Nu-Disco acid_synth_bass
    for (let i = 0; i < 8; i += 1) {
      const midi = i % 2 === 0 ? item.root + 12 : item.root + 24;
      addNote(events, base + i * 2, 'bass', 'acid_synth_bass', midi, 1.6, i % 2 === 0 ? 0.88 : 0.78);
    }

    // Retro Synthwave supersaw stabs
    addChord(events, base + 0, 'supersaw_stab', item.chord, 3.5, 0.74);
    addChord(events, base + 6, 'supersaw_stab', item.chord, 3.5, 0.7);
    addChord(events, base + 12, 'supersaw_stab', item.chord, 3.5, 0.72);

    // Pluck arpeggio in mm 0-7, retro brass_lead hook in mm 8-15
    if (m < 8) {
      for (const [idx, off] of [0, 4, 8, 12].entries()) {
        addNote(events, base + off, 'lead', 'synth_pluck', item.lead[idx % 3], 2.5, 0.74);
      }
    } else {
      addNote(events, base + 0, 'lead', 'brass_lead', item.lead[2], 4, 0.76);
      addNote(events, base + 6, 'lead', 'brass_lead', item.lead[1], 4, 0.72);
      addNote(events, base + 12, 'lead', 'brass_lead', item.lead[0], 3.5, 0.74);
    }
  }
  return events;
}

// ---------------------------------------------------------------------------
// 15. Reggaeton / Dancehall Dembow Vibe (16-measure 98 BPM Gm-Eb-Bb-F)
// ---------------------------------------------------------------------------
function buildReggaetonDembowVibeEvents() {
  const events = [];
  // 16 measures in G minor: Gm | Eb | Bb | F
  const prog = [
    { root: 43, chord: [58, 62, 67], lead: [74, 79, 77] }, // Gm
    { root: 39, chord: [58, 63, 67], lead: [75, 79, 74] }, // Eb
    { root: 46, chord: [58, 62, 65], lead: [77, 82, 79] }, // Bb
    { root: 41, chord: [57, 60, 65], lead: [77, 74, 72] }, // F
  ];

  for (let m = 0; m < 16; m += 1) {
    const base = m * 16;
    const item = prog[m % 4];

    // Dotted-quarter + 8th Dembow bass bounce (steps 0, 6, 8, 14 = 6+2+6+2)
    addNote(events, base + 0, 'bass', 'sub_808_bass', item.root, 5, 0.92);
    addNote(events, base + 6, 'bass', 'sub_808_bass', item.root + 7, 2, 0.8);
    addNote(events, base + 8, 'bass', 'sub_808_bass', item.root, 5, 0.88);
    addNote(events, base + 14, 'bass', 'sub_808_bass', item.root + 7, 2, 0.78);

    // Dembow syncopated pluck/marimba chord skank (3-3-2 + offbeat chops)
    for (const [off, dur, vel] of [[0, 2, 0.76], [3, 1.5, 0.72], [6, 2, 0.78], [10, 1.5, 0.7], [12, 2, 0.74]]) {
      addChord(events, base + off, 'synth_pluck', item.chord, dur, vel);
    }

    // Tropical dancehall call-and-response lead hook
    if (m % 2 === 0) {
      addNote(events, base + 0, 'lead', 'synth_pluck', item.lead[0], 3, 0.78);
      addNote(events, base + 3, 'lead', 'synth_pluck', item.lead[1], 3, 0.76);
      addNote(events, base + 6, 'lead', 'synth_pluck', item.lead[2], 4, 0.74);
    } else {
      addNote(events, base + 8, 'lead', 'synth_pluck', item.lead[1], 2.5, 0.76);
      addNote(events, base + 11, 'lead', 'synth_pluck', item.lead[2], 2.5, 0.74);
      addNote(events, base + 14, 'lead', 'synth_pluck', item.lead[0], 2, 0.72);
    }
  }
  return events;
}

const RAW_PIECES = [
  {
    schema: ACCOMPANIMENT_SCHEMA_ID,
    id: 'jazz-walking-blues',
    category: 'jazz_blues_latin',
    title: 'Jazz Walking Bass & Rhodes Quartet',
    genre: 'Jazz Blues',
    measures: 12,
    stepsPerMeasure: 16,
    defaultBpm: 112,
    recommendedSwing: 'jazz',
    license: 'CC0-1.0',
    composer: 'BeatBattle Project',
    attribution: 'Self-authored original arrangement by BeatBattle Project (CC0-1.0).',
    sourceUrl: 'self-authored',
    stems: { bass: true, chords: true, lead: true },
    events: buildJazzWalkingBluesEvents(),
  },
  {
    schema: ACCOMPANIMENT_SCHEMA_ID,
    id: 'autumn-ii-v-i',
    category: 'jazz_blues_latin',
    title: 'Autumn ii-V-I Jazz Standard Loop',
    genre: 'Jazz Standard',
    measures: 16,
    stepsPerMeasure: 16,
    defaultBpm: 116,
    recommendedSwing: 'jazz',
    license: 'CC0-1.0',
    composer: 'BeatBattle Project',
    attribution: 'Self-authored original A-A-B-A ii-V-I arrangement by BeatBattle Project (CC0-1.0).',
    sourceUrl: 'self-authored',
    stems: { bass: true, chords: true, lead: true },
    events: buildAutumnIiViEvents(),
  },
  {
    schema: ACCOMPANIMENT_SCHEMA_ID,
    id: 'blues-boogie-shuffle',
    category: 'jazz_blues_latin',
    title: 'Blues Boogie Shuffle',
    genre: 'Blues Shuffle',
    measures: 12,
    stepsPerMeasure: 16,
    defaultBpm: 96,
    recommendedSwing: 'jazz',
    license: 'CC0-1.0',
    composer: 'BeatBattle Project',
    attribution: 'Self-authored 12-measure blues shuffle arrangement by BeatBattle Project (CC0-1.0).',
    sourceUrl: 'self-authored',
    stems: { bass: true, chords: true, lead: true },
    events: buildBluesBoogieEvents(),
  },
  {
    schema: ACCOMPANIMENT_SCHEMA_ID,
    id: 'funk-pocket-groove',
    category: 'hiphop_groove',
    title: 'Funk Pocket Bass & Clav',
    genre: 'Funk',
    measures: 8,
    stepsPerMeasure: 16,
    defaultBpm: 102,
    recommendedSwing: 'straight',
    license: 'CC0-1.0',
    composer: 'BeatBattle Project',
    attribution: 'Self-authored Mixolydian funk arrangement by BeatBattle Project (CC0-1.0).',
    sourceUrl: 'self-authored',
    stems: { bass: true, chords: true, lead: true },
    events: buildFunkPocketEvents(),
  },
  {
    schema: ACCOMPANIMENT_SCHEMA_ID,
    id: 'pop-rock-lift',
    category: 'hiphop_groove',
    title: 'Pop / Rock Lift Progression',
    genre: 'Pop / Rock',
    measures: 20,
    stepsPerMeasure: 16,
    defaultBpm: 118,
    recommendedSwing: 'straight',
    license: 'CC0-1.0',
    composer: 'BeatBattle Project',
    attribution: 'Self-authored Verse + Chorus + Bridge pop/rock arrangement by BeatBattle Project (CC0-1.0).',
    sourceUrl: 'self-authored',
    stems: { bass: true, chords: true, lead: true },
    events: buildPopRockLiftEvents(),
  },
  {
    schema: ACCOMPANIMENT_SCHEMA_ID,
    id: 'bossa-tumbao-trio',
    category: 'jazz_blues_latin',
    title: 'Bossa Nova & Tumbao Trio',
    genre: 'Latin / Bossa',
    measures: 16,
    stepsPerMeasure: 16,
    defaultBpm: 118,
    recommendedSwing: 'straight',
    license: 'CC0-1.0',
    composer: 'BeatBattle Project',
    attribution: 'Self-authored Bossa Nova & Tumbao trio arrangement by BeatBattle Project (CC0-1.0).',
    sourceUrl: 'self-authored',
    stems: { bass: true, chords: true, lead: true },
    events: buildBossaTumbaoEvents(),
  },
  {
    schema: ACCOMPANIMENT_SCHEMA_ID,
    id: 'joplin-the-entertainer',
    category: 'classics',
    title: 'Scott Joplin — The Entertainer (1902, Sections A+B)',
    genre: 'Ragtime (Public Domain)',
    measures: 32,
    stepsPerMeasure: 16,
    defaultBpm: 84,
    recommendedSwing: 'straight',
    license: 'PD / CC0-1.0',
    composer: 'Scott Joplin (1868–1917)',
    attribution: 'Composition by Scott Joplin (1902, Public Domain); original BeatBattle A+B note-event arrangement (CC0-1.0).',
    sourceUrl: 'https://imslp.org/wiki/The_Entertainer_(Joplin,_Scott)',
    stems: { bass: true, chords: true, lead: true },
    events: buildJoplinEntertainerEvents(),
  },
  {
    schema: ACCOMPANIMENT_SCHEMA_ID,
    id: 'bach-prelude-c-bwv846',
    category: 'classics',
    title: 'J.S. Bach — Prelude in C Major, BWV 846 (1722, Complete 35m)',
    genre: 'Baroque (Public Domain)',
    measures: 35,
    stepsPerMeasure: 16,
    defaultBpm: 76,
    recommendedSwing: 'straight',
    license: 'PD / CC0-1.0',
    composer: 'Johann Sebastian Bach (1685–1750)',
    attribution: 'Composition by J.S. Bach (1722, Public Domain); original BeatBattle complete 35-measure 4/4 note-event arrangement (CC0-1.0).',
    sourceUrl: 'https://imslp.org/wiki/Das_wohltemperierte_Klavier_I,_BWV_846_(Bach,_Johann_Sebastian)',
    stems: { bass: true, chords: true, lead: true },
    events: buildBachPreludeBwv846Events(),
  },
  {
    schema: ACCOMPANIMENT_SCHEMA_ID,
    id: 'house-piano-anthem',
    category: 'dance_electronic',
    title: 'Classic House Piano Anthem',
    genre: 'House',
    measures: 16,
    stepsPerMeasure: 16,
    defaultBpm: 124,
    recommendedSwing: 'straight',
    license: 'CC0-1.0',
    composer: 'BeatBattle Project',
    attribution: 'Self-authored original Classic House arrangement by BeatBattle Project (CC0-1.0).',
    sourceUrl: 'self-authored',
    stems: { bass: true, chords: true, lead: true },
    events: buildHousePianoAnthemEvents(),
  },
  {
    schema: ACCOMPANIMENT_SCHEMA_ID,
    id: 'edm-festival-drop',
    category: 'dance_electronic',
    title: 'Festival EDM Build & Drop',
    genre: 'Festival EDM',
    measures: 24,
    stepsPerMeasure: 16,
    defaultBpm: 128,
    recommendedSwing: 'straight',
    license: 'CC0-1.0',
    composer: 'BeatBattle Project',
    attribution: 'Self-authored 24-measure Festival EDM build-and-drop arrangement by BeatBattle Project (CC0-1.0).',
    sourceUrl: 'self-authored',
    stems: { bass: true, chords: true, lead: true },
    events: buildEdmFestivalDropEvents(),
  },
  {
    schema: ACCOMPANIMENT_SCHEMA_ID,
    id: 'trance-euphoric-arp',
    category: 'dance_electronic',
    title: 'Euphoric Trance Arpeggio',
    genre: 'Trance',
    measures: 32,
    stepsPerMeasure: 16,
    defaultBpm: 136,
    recommendedSwing: 'straight',
    license: 'CC0-1.0',
    composer: 'BeatBattle Project',
    attribution: 'Self-authored 32-measure Euphoric Trance arpeggio arrangement by BeatBattle Project (CC0-1.0).',
    sourceUrl: 'self-authored',
    stems: { bass: true, chords: true, lead: true },
    events: buildTranceEuphoricArpEvents(),
  },
  {
    schema: ACCOMPANIMENT_SCHEMA_ID,
    id: 'hiphop-boombap-pocket',
    category: 'hiphop_groove',
    title: 'Boom-Bap Hip-Hop Pocket',
    genre: 'Hip-Hop',
    measures: 16,
    stepsPerMeasure: 16,
    defaultBpm: 90,
    recommendedSwing: 'light',
    license: 'CC0-1.0',
    composer: 'BeatBattle Project',
    attribution: 'Self-authored 16-measure Boom-Bap Hip-Hop arrangement by BeatBattle Project (CC0-1.0).',
    sourceUrl: 'self-authored',
    stems: { bass: true, chords: true, lead: true },
    events: buildHiphopBoombapPocketEvents(),
  },
  {
    schema: ACCOMPANIMENT_SCHEMA_ID,
    id: 'trap-808-bounce',
    category: 'hiphop_groove',
    title: 'Trap / Party 808 Bounce',
    genre: 'Trap / 808 (Half-Time)',
    measures: 16,
    stepsPerMeasure: 16,
    defaultBpm: 140,
    recommendedSwing: 'straight',
    license: 'CC0-1.0',
    composer: 'BeatBattle Project',
    attribution: 'Self-authored 16-measure half-time Trap 808 arrangement by BeatBattle Project (CC0-1.0).',
    sourceUrl: 'self-authored',
    stems: { bass: true, chords: true, lead: true },
    events: buildTrap808BounceEvents(),
  },
  {
    schema: ACCOMPANIMENT_SCHEMA_ID,
    id: 'nudisco-synthwave-drive',
    category: 'dance_electronic',
    title: 'Nu-Disco / Synthwave Drive',
    genre: 'Nu-Disco / Synthwave',
    measures: 16,
    stepsPerMeasure: 16,
    defaultBpm: 116,
    recommendedSwing: 'straight',
    license: 'CC0-1.0',
    composer: 'BeatBattle Project',
    attribution: 'Self-authored 16-measure Nu-Disco and Synthwave arrangement by BeatBattle Project (CC0-1.0).',
    sourceUrl: 'self-authored',
    stems: { bass: true, chords: true, lead: true },
    events: buildNudiscoSynthwaveDriveEvents(),
  },
  {
    schema: ACCOMPANIMENT_SCHEMA_ID,
    id: 'reggaeton-dembow-vibe',
    category: 'hiphop_groove',
    title: 'Reggaeton / Dancehall Dembow Vibe',
    genre: 'Reggaeton / Dembow',
    measures: 16,
    stepsPerMeasure: 16,
    defaultBpm: 98,
    recommendedSwing: 'straight',
    license: 'CC0-1.0',
    composer: 'BeatBattle Project',
    attribution: 'Self-authored 16-measure Reggaeton and Dancehall Dembow arrangement by BeatBattle Project (CC0-1.0).',
    sourceUrl: 'self-authored',
    stems: { bass: true, chords: true, lead: true },
    events: buildReggaetonDembowVibeEvents(),
  },
];

export function validateAccompanimentPiece(piece) {
  const errors = [];
  if (!piece || typeof piece !== 'object' || Array.isArray(piece)) {
    return { ok: false, errors: ['Piece must be a non-null object.'] };
  }
  if (piece.schema && piece.schema !== ACCOMPANIMENT_SCHEMA_ID) {
    errors.push(`Unsupported schema "${piece.schema}".`);
  }
  for (const field of ['id', 'title', 'genre', 'license', 'attribution', 'sourceUrl']) {
    if (typeof piece[field] !== 'string' || piece[field].trim().length === 0) {
      errors.push(`Missing or empty required string field "${field}".`);
    }
  }
  if (piece.category !== undefined && !ACCOMPANIMENT_CATEGORIES.includes(piece.category)) {
    errors.push(`Invalid category "${piece.category}".`);
  }
  if (!Number.isInteger(piece.measures) || piece.measures < 1 || piece.measures > 64) {
    errors.push(`Invalid measures "${piece.measures}" (expected integer 1..64).`);
  }
  const stepsPerMeasure = piece.stepsPerMeasure ?? 16;
  if (!Number.isInteger(stepsPerMeasure) || stepsPerMeasure < 1 || stepsPerMeasure > 32) {
    errors.push(`Invalid stepsPerMeasure "${stepsPerMeasure}".`);
  }
  if (typeof piece.defaultBpm !== 'number' || !Number.isFinite(piece.defaultBpm) || piece.defaultBpm < 40 || piece.defaultBpm > 180) {
    errors.push(`Invalid defaultBpm "${piece.defaultBpm}" (expected 40..180).`);
  }
  if (!VALID_SWINGS.has(piece.recommendedSwing)) {
    errors.push(`Invalid recommendedSwing "${piece.recommendedSwing}".`);
  }
  if (!piece.stems || typeof piece.stems !== 'object' || Array.isArray(piece.stems)) {
    errors.push('Missing stems object.');
  } else {
    for (const stem of ACCOMPANIMENT_STEMS) {
      if (typeof piece.stems[stem] !== 'boolean') {
        errors.push(`stems.${stem} must be a boolean.`);
      }
    }
  }
  if (!Array.isArray(piece.events) || piece.events.length === 0) {
    errors.push('events must be a non-empty array.');
  } else {
    const totalSteps = (Number.isInteger(piece.measures) ? piece.measures : 1) * stepsPerMeasure;
    const chordCountsByStep = new Map();
    for (let i = 0; i < piece.events.length; i += 1) {
      const ev = piece.events[i];
      if (!ev || typeof ev !== 'object') {
        errors.push(`events[${i}] must be an object.`);
        continue;
      }
      if (!Number.isInteger(ev.step) || ev.step < 0 || ev.step >= totalSteps) {
        errors.push(`events[${i}].step (${ev.step}) is out of range 0..${totalSteps - 1}.`);
      }
      if (!ACCOMPANIMENT_STEMS.includes(ev.stem)) {
        errors.push(`events[${i}].stem "${ev.stem}" is invalid.`);
      }
      if (!ACCOMPANIMENT_VOICES.includes(ev.voice)) {
        errors.push(`events[${i}].voice "${ev.voice}" is invalid.`);
      }
      const notes = Array.isArray(ev.midi) ? ev.midi : [ev.midi];
      if (notes.length === 0 || notes.length > MAX_CHORD_POLYPHONY) {
        errors.push(`events[${i}].midi must contain 1..${MAX_CHORD_POLYPHONY} notes.`);
      }
      for (const m of notes) {
        if (!Number.isInteger(m) || m < 21 || m > 108) {
          errors.push(`events[${i}].midi note "${m}" is out of range 21..108.`);
        }
      }
      if (ev.stem === 'chords') {
        const nextCount = (chordCountsByStep.get(ev.step) ?? 0) + notes.length;
        chordCountsByStep.set(ev.step, nextCount);
        if (nextCount > MAX_CHORD_POLYPHONY) {
          errors.push(`Step ${ev.step} exceeds max ${MAX_CHORD_POLYPHONY}-note chord polyphony (${nextCount}).`);
        }
      }
      if (typeof ev.durSteps !== 'number' || !Number.isFinite(ev.durSteps) || ev.durSteps <= 0 || ev.durSteps > 64) {
        errors.push(`events[${i}].durSteps (${ev.durSteps}) must be > 0 and <= 64.`);
      }
      if (typeof ev.vel !== 'number' || !Number.isFinite(ev.vel) || ev.vel <= 0 || ev.vel > 1.5) {
        errors.push(`events[${i}].vel (${ev.vel}) must be in (0, 1.5].`);
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

export const ACCOMPANIMENT_CATALOG = deepFreeze(RAW_PIECES);

export function getAccompanimentPieceById(id) {
  if (typeof id !== 'string' || !id) return null;
  return ACCOMPANIMENT_CATALOG.find((p) => p.id === id) ?? null;
}

export function groupAccompanimentCatalog(catalog = ACCOMPANIMENT_CATALOG) {
  const buckets = new Map();
  for (const cat of ACCOMPANIMENT_CATEGORIES) {
    buckets.set(cat, []);
  }
  const fallback = [];
  for (const piece of catalog) {
    if (piece && buckets.has(piece.category)) {
      buckets.get(piece.category).push(piece);
    } else if (piece) {
      fallback.push(piece);
    }
  }
  const groups = [];
  for (const category of ACCOMPANIMENT_CATEGORIES) {
    const pieces = buckets.get(category);
    if (pieces.length > 0) {
      groups.push({ category, pieces });
    }
  }
  if (fallback.length > 0) {
    groups.push({ category: 'other', pieces: fallback });
  }
  return groups;
}
