/**
 * BeatBlocks 3 x 16 Pattern Grid View (Measure 1, BeatBattle-consistent lanes & shapes).
 *
 * Displays Kick (●), Snare (■), and Hat (▲) across 16 steps grouped into 4 beats,
 * highlights the active playback step via `setPlayhead(stepFloat)`, and shows a
 * non-blocking badge when an evaluated program spans > 1 measure.
 */

import {
  SOUND_LANES,
  STEPS_PER_BEAT,
  STEPS_PER_MEASURE,
} from '../../config.js';
import { formatString } from '../../strings.js';
import { eventsToPatternGrid } from '../battleBridge.js';

const LANE_GLYPHS = Object.freeze({
  kick: '●',
  snare: '■',
  hat: '▲',
});

function createEl(doc, tag, className, textContent = null) {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (textContent !== null) el.textContent = textContent;
  return el;
}

function getLaneLabel(lane, strings) {
  if (lane === 'kick') return strings.soundKick;
  if (lane === 'snare') return strings.soundSnare;
  if (lane === 'hat') return strings.soundHat;
  return lane;
}

export function createPatternView(container, strings) {
  const doc = container.ownerDocument;
  container.innerHTML = '';

  const header = createEl(doc, 'div', 'bb-pattern-header');
  const titleWrap = createEl(doc, 'div', 'bb-pattern-title-wrap');
  titleWrap.appendChild(createEl(doc, 'h2', 'bb-pattern-title', strings.patternViewHeading));
  titleWrap.appendChild(createEl(doc, 'span', 'bb-pattern-sub', strings.patternViewSubheading));
  header.appendChild(titleWrap);

  const measureBadge = createEl(doc, 'span', 'bb-pattern-measure-badge');
  measureBadge.hidden = true;
  header.appendChild(measureBadge);
  container.appendChild(header);

  const gridWrap = createEl(doc, 'div', 'bb-pattern-grid');
  gridWrap.setAttribute('role', 'grid');
  gridWrap.setAttribute('aria-label', strings.patternViewAriaLabel);

  // Beat + Step ruler row
  const rulerRow = createEl(doc, 'div', 'bb-pattern-ruler');
  rulerRow.appendChild(createEl(doc, 'div', 'bb-pattern-label-spacer'));
  const stepHdrCells = [];
  for (let step = 0; step < STEPS_PER_MEASURE; step += 1) {
    const hdr = createEl(doc, 'div', 'bb-pattern-step-hdr');
    if (step % STEPS_PER_BEAT === 0) {
      hdr.classList.add('is-beat-start');
      const beatNum = Math.floor(step / STEPS_PER_BEAT) + 1;
      hdr.appendChild(createEl(doc, 'span', 'bb-pattern-beat-tag', `B${beatNum}`));
    }
    hdr.appendChild(createEl(doc, 'span', 'bb-pattern-step-num', String(step + 1)));
    hdr.dataset.step = String(step);
    rulerRow.appendChild(hdr);
    stepHdrCells.push(hdr);
  }
  gridWrap.appendChild(rulerRow);

  // 3 x 16 lane rows
  const cellMap = {};
  for (const lane of SOUND_LANES) {
    cellMap[lane] = [];
    const row = createEl(doc, 'div', `bb-pattern-row bb-pattern-row-${lane}`);
    row.setAttribute('role', 'row');
    row.dataset.lane = lane;

    const labelEl = createEl(doc, 'div', 'bb-pattern-lane-label');
    labelEl.setAttribute('role', 'rowheader');
    const shapeDot = createEl(
      doc,
      'span',
      `bb-pattern-lane-glyph bb-glyph-${lane}`,
      LANE_GLYPHS[lane] ?? '●',
    );
    shapeDot.setAttribute('aria-hidden', 'true');
    labelEl.appendChild(shapeDot);
    labelEl.appendChild(createEl(doc, 'span', 'bb-pattern-lane-name', getLaneLabel(lane, strings)));
    row.appendChild(labelEl);

    for (let step = 0; step < STEPS_PER_MEASURE; step += 1) {
      const cell = createEl(doc, 'div', 'bb-pattern-cell');
      cell.setAttribute('role', 'gridcell');
      cell.dataset.lane = lane;
      cell.dataset.step = String(step);
      if (step % STEPS_PER_BEAT === 0) {
        cell.classList.add('is-beat-start');
      }
      const glyph = createEl(doc, 'span', 'bb-pattern-cell-glyph');
      glyph.setAttribute('aria-hidden', 'true');
      cell.appendChild(glyph);
      row.appendChild(cell);
      cellMap[lane].push({ cell, glyph });
    }

    gridWrap.appendChild(row);
  }

  container.appendChild(gridWrap);

  const emptyHint = createEl(doc, 'div', 'bb-pattern-empty-hint', strings.patternViewEmptyHint);
  container.appendChild(emptyHint);

  let lastPlayheadStep = -1;

  function applyPlayheadStep(nextStep) {
    if (nextStep === lastPlayheadStep) return;
    if (lastPlayheadStep >= 0 && lastPlayheadStep < STEPS_PER_MEASURE) {
      stepHdrCells[lastPlayheadStep]?.classList.remove('is-playhead');
      for (const lane of SOUND_LANES) {
        cellMap[lane][lastPlayheadStep]?.cell.classList.remove('is-playhead');
      }
    }
    if (nextStep >= 0 && nextStep < STEPS_PER_MEASURE) {
      stepHdrCells[nextStep]?.classList.add('is-playhead');
      for (const lane of SOUND_LANES) {
        cellMap[lane][nextStep]?.cell.classList.add('is-playhead');
      }
      lastPlayheadStep = nextStep;
    } else {
      lastPlayheadStep = -1;
    }
  }

  function render({ evalResult } = {}) {
    const measures = Number.isInteger(evalResult?.measures) ? evalResult.measures : 1;
    const pattern = eventsToPatternGrid(evalResult, {
      gridSteps: STEPS_PER_MEASURE,
      lanes: SOUND_LANES,
    });

    let noteCount = 0;
    for (const lane of SOUND_LANES) {
      const activeSteps = new Set(pattern[lane] ?? []);
      noteCount += activeSteps.size;
      const laneName = getLaneLabel(lane, strings);
      const glyphChar = LANE_GLYPHS[lane] ?? '●';

      for (let step = 0; step < STEPS_PER_MEASURE; step += 1) {
        const ref = cellMap[lane][step];
        const isActive = activeSteps.has(step);
        ref.cell.classList.toggle('is-active', isActive);
        ref.cell.classList.toggle(`is-${lane}`, isActive);
        ref.cell.dataset.active = isActive ? 'true' : 'false';
        ref.glyph.textContent = isActive ? glyphChar : '';
        const label = `${laneName} ${step + 1}${isActive ? '' : ' (empty)'}`;
        ref.cell.setAttribute('aria-label', label);
        ref.cell.title = isActive ? `${laneName} · Step ${step + 1}` : '';
      }
    }

    if (measures > 1) {
      measureBadge.hidden = false;
      measureBadge.textContent = formatString(strings.patternViewMultiMeasureBadge, {
        measures,
      });
    } else {
      measureBadge.hidden = true;
      measureBadge.textContent = '';
    }

    emptyHint.hidden = noteCount > 0;
  }

  function setPlayhead(stepFloat) {
    if (stepFloat < 0 || !Number.isFinite(stepFloat)) {
      applyPlayheadStep(-1);
      return;
    }
    const stepIdx = Math.floor(stepFloat);
    if (stepIdx >= 0 && stepIdx < STEPS_PER_MEASURE) {
      applyPlayheadStep(stepIdx);
    } else {
      applyPlayheadStep(-1);
    }
  }

  return {
    render,
    setPlayhead,
  };
}
