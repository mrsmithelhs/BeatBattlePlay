/**
 * Pure Rhythm Card library for BeatBattle Groove Showcase (`ruleset: 'showcase'`).
 *
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock reads, zero external imports.
 * All descriptions follow DEC-011 vocabulary (zero "bar").
 */

export const MAX_RHYTHM_CARD_STEPS = 5;

export const RHYTHM_CARD_ORDER = Object.freeze([
  'tresillo',
  'son_clave',
  'rumba_clave',
  'backbeat_anchor',
  'synco_bounce',
  'four_on_floor',
]);

export const RHYTHM_CARDS = Object.freeze({
  tresillo: Object.freeze({
    id: 'tresillo',
    label: 'Tresillo',
    steps: Object.freeze([0, 3, 6]),
    preferredLanes: Object.freeze(['kick', 'snare']),
    description: 'Classic 3-note syncopated pulse on steps 1, 4, and 7.',
  }),
  son_clave: Object.freeze({
    id: 'son_clave',
    label: 'Son Clave',
    steps: Object.freeze([0, 3, 6, 10, 12]),
    preferredLanes: Object.freeze(['snare', 'hat']),
    description: '3-2 clave timeline hitting steps 1, 4, 7, 11, and 13.',
  }),
  rumba_clave: Object.freeze({
    id: 'rumba_clave',
    label: 'Rumba Clave',
    steps: Object.freeze([0, 3, 7, 10, 12]),
    preferredLanes: Object.freeze(['snare', 'hat']),
    description: 'Delayed clave feel hitting steps 1, 4, 8, 11, and 13.',
  }),
  backbeat_anchor: Object.freeze({
    id: 'backbeat_anchor',
    label: 'Backbeat Anchor',
    steps: Object.freeze([4, 12]),
    preferredLanes: Object.freeze(['snare']),
    description: 'Steady beats 2 and 4 pocket on steps 5 and 13.',
  }),
  synco_bounce: Object.freeze({
    id: 'synco_bounce',
    label: 'Synco Bounce',
    steps: Object.freeze([2, 7, 10, 14]),
    preferredLanes: Object.freeze(['hat', 'kick']),
    description: 'Off-beat bounce across steps 3, 8, 11, and 15.',
  }),
  four_on_floor: Object.freeze({
    id: 'four_on_floor',
    label: 'Four-on-the-Floor',
    steps: Object.freeze([0, 4, 8, 12]),
    preferredLanes: Object.freeze(['kick']),
    description: 'Quarter-note drive on every beat: steps 1, 5, 9, and 13.',
  }),
});

/**
 * Returns true if `cardId` is a registered Rhythm Card ID.
 * @param {unknown} cardId
 * @returns {boolean}
 */
export function isValidRhythmCardId(cardId) {
  return typeof cardId === 'string' && Object.hasOwn(RHYTHM_CARDS, cardId);
}

/**
 * Looks up a frozen Rhythm Card definition by ID, or returns `null`.
 * @param {unknown} cardId
 */
export function getRhythmCard(cardId) {
  if (!isValidRhythmCardId(cardId)) return null;
  return RHYTHM_CARDS[cardId];
}

/**
 * Validates a Rhythm Card object against step-count (`<= 5`), bounds (`0..15`),
 * uniqueness/ascending order, and DEC-011 vocabulary constraints.
 *
 * @param {unknown} card
 * @returns {{ ok: boolean, reason: string | null }}
 */
export function validateRhythmCard(card) {
  if (!card || typeof card !== 'object' || Array.isArray(card)) {
    return { ok: false, reason: 'card must be an object' };
  }
  if (typeof card.id !== 'string' || !card.id) {
    return { ok: false, reason: 'card.id must be a non-empty string' };
  }
  if (typeof card.label !== 'string' || !card.label || /\bbar\b/i.test(card.label)) {
    return { ok: false, reason: 'card.label must be non-empty and free of "bar"' };
  }
  if (typeof card.description !== 'string' || !card.description || /\bbar\b/i.test(card.description)) {
    return { ok: false, reason: 'card.description must be non-empty and free of "bar"' };
  }
  if (!Array.isArray(card.steps) || card.steps.length === 0 || card.steps.length > MAX_RHYTHM_CARD_STEPS) {
    return { ok: false, reason: `card.steps must have 1..${MAX_RHYTHM_CARD_STEPS} entries` };
  }
  let prev = -1;
  for (let i = 0; i < card.steps.length; i += 1) {
    const s = card.steps[i];
    if (!Number.isInteger(s) || s < 0 || s > 15 || s <= prev) {
      return { ok: false, reason: 'card.steps must be strictly increasing integers in 0..15' };
    }
    prev = s;
  }
  if (!Array.isArray(card.preferredLanes) || card.preferredLanes.length === 0) {
    return { ok: false, reason: 'card.preferredLanes must be a non-empty array' };
  }
  return { ok: true, reason: null };
}
