/**
 * Student-facing UI string table (English first; Spanish-ready).
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock reads.
 *
 * Vocabulary contract (DECISION-011 / BeatBlocks §6):
 * - Use measure, beat, step, speed, pattern, note, mute.
 * - Never use "bar", "Code.org", or "Hour of Code".
 */

export const DEFAULT_LOCALE = 'en';

export const STRINGS = Object.freeze({
  en: Object.freeze({
    appTitle: 'BeatBattle',
    beatblocksTitle: 'BeatBlocks',
    beatblocksSubtitle: 'Snap rhythm blocks, hear your groove, and read the timeline.',
    homeLinkLabel: 'Home',

    homeHeading: 'BeatBattle & BeatBlocks',
    homeLead:
      'Build rhythm programs with blocks in BeatBlocks. Head-to-head BeatBattle arrives in a later build.',
    homeLaunchBeatBlocks: 'Open BeatBlocks',
    homeBeatBattleSoon: 'BeatBattle (8-round vs-CPU) is coming in a later slice.',

    challengeLabel: 'Challenge',
    requiredBadge: 'Required',
    stretchBadge: 'Stretch',

    runButton: 'Run',
    stopButton: 'Stop',
    loopLabel: 'Loop',
    loopOnceState: 'Once',
    loopRepeatState: 'Looping',

    speedLabel: 'Speed',
    speedSlow: 'Slow',
    speedMedium: 'Medium',
    speedFast: 'Fast',
    speedBpmSecondary: '{bpm} BPM',

    deleteButton: 'Delete block',
    deleteButtonTitle: 'Delete selected block (Delete / Backspace)',
    resetButton: 'Reset starter',
    resetConfirmButton: 'Confirm reset?',
    resetUpdatedButton: 'Reset to the updated starter',
    dismissButton: 'Dismiss',

    storageBlockedNotice:
      "Browser storage is turned off, so your blocks won't be kept after closing this tab.",
    starterUpdatedNotice:
      'This challenge starter was updated. Your saved blocks were kept.',
    audioBlockedNotice:
      'Audio output was blocked by the browser. Click Run again to start sound.',
    initErrorNotice:
      'BeatBlocks could not finish loading. Reload the page to try again.',

    statusIdle: 'Snap blocks under when run, then press Run.',
    statusMatch: 'Match',
    statusNotYet: 'Not yet',

    overflowMaxSteps: 'Your program is longer than 4 measures; it stopped here.',
    overflowVisitBudget: 'Your program repeated too many empty steps; it stopped here.',
    programErrorNotice: 'Check your blocks and try again.',

    editorAriaLabel: 'Block editor',
    timelineAriaLabel: 'Timeline',
    timelineHeading: 'Timeline',
    timelineSubheading: '16 steps = 1 measure (4 beats)',
    yourRhythmLane: 'Your rhythm',
    targetLane: 'Target',
    measureLabel: 'Measure {n}',
    beatLabel: 'Beat {n}',
    timelineBarAriaLabel: '{kind} at step {step} for {duration} steps',
    emptyTimelineHint: 'No notes yet. Add a play block under when run.',

    soundKick: 'Kick',
    soundSnare: 'Snare',
    soundHat: 'Hat',
    soundRest: 'Rest',

    shortcutsHint: 'Shortcuts: Space = Run/Stop · L = Loop · Delete = Remove selected block',

    blockWhenRun: 'when run',
    blockPlayPrefix: 'play',
    blockForLabel: 'for',
    blockRestPrefix: 'rest for',
    blockRepeatPrefix: 'repeat',
    blockTimesSuffix: 'times',
    blockDo: 'do',
    blockPlayTogether: 'play together',

    soundOptionKick: 'kick',
    soundOptionSnare: 'snare',
    soundOptionHat: 'hat',

    durPlay1: '16th (1 step)',
    durPlay2: '8th (2 steps)',
    durPlay4: 'quarter (4 steps)',

    durRest1: '16th (1 step, BeatBlocks)',
    durRest2: '½ beat (2 steps)',
    durRest4: '1 beat (4 steps)',
    durRest8: '2 beats (8 steps)',
    durRest16: '1 measure (16 steps)',

    unattachedBlockReason: 'Attach this block under when run so it plays.',
  }),
});

export function getStrings(locale = DEFAULT_LOCALE) {
  return STRINGS[locale] ?? STRINGS[DEFAULT_LOCALE];
}

export function formatString(template, vars = {}) {
  if (typeof template !== 'string') return '';
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match,
  );
}
