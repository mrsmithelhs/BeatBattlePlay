/**
 * BeatBlocks Timeline Renderer (1-indexed measures, beats, and 16th steps).
 *
 * Displays:
 * - "Your rhythm" lane with duration bars (solid head + lighter tail for drums,
 *   hatched bar for rests) across Kick, Snare, Hat, and Rest tracks.
 * - "Target" ghost lane aligned underneath on the exact same step grid.
 * - Synchronized playhead driven via `--playhead-step` without layout thrashing.
 * - Overflow stop marker on overflowing step/block.
 */

import {
  BEATS_PER_MEASURE,
  SOUND_LANES,
  STEPS_PER_BEAT,
  STEPS_PER_MEASURE,
} from '../../config.js';
import { formatString } from '../../strings.js';

const STEP_WIDTH_PX = 28;
const LABEL_COL_WIDTH_PX = 76;

function createEl(doc, tag, className, textContent = null) {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (textContent !== null) el.textContent = textContent;
  return el;
}

export function createTimelineView(container, strings, options = {}) {
  const doc = container.ownerDocument;
  const onSpanSelect = typeof options.onSpanSelect === 'function' ? options.onSpanSelect : null;

  container.innerHTML = '';

  const header = createEl(doc, 'div', 'bb-timeline-header');
  const titleWrap = createEl(doc, 'div', 'bb-timeline-title-wrap');
  titleWrap.appendChild(createEl(doc, 'h2', 'bb-timeline-title', strings.timelineHeading));
  titleWrap.appendChild(createEl(doc, 'span', 'bb-timeline-sub', strings.timelineSubheading));
  header.appendChild(titleWrap);

  const legend = createEl(doc, 'div', 'bb-timeline-legend');
  const legendItems = [
    ['kick', strings.soundKick],
    ['snare', strings.soundSnare],
    ['hat', strings.soundHat],
    ['rest', strings.soundRest],
  ];
  for (const [kind, label] of legendItems) {
    const item = createEl(doc, 'span', `bb-legend-item bb-legend-${kind}`);
    item.appendChild(createEl(doc, 'span', `bb-legend-swatch bb-swatch-${kind}`));
    item.appendChild(doc.createTextNode(label));
    legend.appendChild(item);
  }
  header.appendChild(legend);
  container.appendChild(header);

  const scrollWrap = createEl(doc, 'div', 'bb-timeline-scroll');
  scrollWrap.setAttribute('tabindex', '0');
  scrollWrap.setAttribute('aria-label', strings.timelineHeading);
  container.appendChild(scrollWrap);

  const emptyHint = createEl(doc, 'div', 'bb-timeline-empty-hint', strings.emptyTimelineHint);
  container.appendChild(emptyHint);

  let gridEl = null;
  let playheadEl = null;
  let currentTotalSteps = STEPS_PER_MEASURE;
  let spanElements = [];

  function buildTrackGrid(totalMeasures, labelPrefix, lanes, isTarget) {
    const totalSteps = totalMeasures * STEPS_PER_MEASURE;
    const section = createEl(
      doc,
      'div',
      isTarget ? 'bb-lane-group bb-lane-target' : 'bb-lane-group bb-lane-player',
    );
    const groupTitle = createEl(
      doc,
      'div',
      'bb-lane-group-label',
      isTarget ? strings.targetLane : strings.yourRhythmLane,
    );
    section.appendChild(groupTitle);

    const rowsMap = new Map();
    for (const lane of lanes) {
      const row = createEl(doc, 'div', `bb-track-row bb-track-${lane.key}`);
      const label = createEl(doc, 'div', 'bb-track-label', lane.label);
      const cells = createEl(doc, 'div', 'bb-track-cells');
      cells.style.setProperty('--total-steps', String(totalSteps));

      for (let s = 0; s < totalSteps; s++) {
        const cell = createEl(doc, 'div', 'bb-step-cell');
        if (s % STEPS_PER_MEASURE === 0) {
          cell.classList.add('bb-measure-start');
        } else if (s % STEPS_PER_BEAT === 0) {
          cell.classList.add('bb-beat-start');
        }
        cells.appendChild(cell);
      }

      const barsLayer = createEl(doc, 'div', 'bb-bars-layer');
      cells.appendChild(barsLayer);

      row.appendChild(label);
      row.appendChild(cells);
      section.appendChild(row);
      rowsMap.set(lane.key, barsLayer);
    }

    return { section, rowsMap };
  }

  function render({ evalResult, challenge }) {
    const evalMeasures = Math.max(1, evalResult?.measures ?? 1);
    const targetMeasures = Math.max(1, challenge?.target?.measures ?? 1);
    const totalMeasures = Math.max(evalMeasures, targetMeasures, 1);
    const totalSteps = totalMeasures * STEPS_PER_MEASURE;
    currentTotalSteps = totalSteps;

    scrollWrap.innerHTML = '';
    spanElements = [];

    gridEl = createEl(doc, 'div', 'bb-timeline-grid');
    gridEl.style.setProperty('--total-steps', String(totalSteps));
    gridEl.style.setProperty('--step-width', `${STEP_WIDTH_PX}px`);
    gridEl.style.setProperty('--label-width', `${LABEL_COL_WIDTH_PX}px`);
    gridEl.style.width = `${LABEL_COL_WIDTH_PX + totalSteps * STEP_WIDTH_PX}px`;

    // 1-indexed Measure + Beat + Step ruler
    const ruler = createEl(doc, 'div', 'bb-ruler');

    const measureRow = createEl(doc, 'div', 'bb-ruler-row bb-ruler-measures');
    measureRow.appendChild(createEl(doc, 'div', 'bb-ruler-spacer'));
    const measureCells = createEl(doc, 'div', 'bb-ruler-track');
    for (let m = 1; m <= totalMeasures; m++) {
      const mCell = createEl(
        doc,
        'div',
        'bb-measure-pill',
        formatString(strings.measureLabel, { n: m }),
      );
      mCell.style.width = `${STEPS_PER_MEASURE * STEP_WIDTH_PX}px`;
      measureCells.appendChild(mCell);
    }
    measureRow.appendChild(measureCells);
    ruler.appendChild(measureRow);

    const beatRow = createEl(doc, 'div', 'bb-ruler-row bb-ruler-beats');
    beatRow.appendChild(createEl(doc, 'div', 'bb-ruler-spacer'));
    const beatCells = createEl(doc, 'div', 'bb-ruler-track');
    for (let m = 0; m < totalMeasures; m++) {
      for (let b = 1; b <= BEATS_PER_MEASURE; b++) {
        const bCell = createEl(
          doc,
          'div',
          'bb-beat-pill',
          formatString(strings.beatLabel, { n: b }),
        );
        bCell.style.width = `${STEPS_PER_BEAT * STEP_WIDTH_PX}px`;
        beatCells.appendChild(bCell);
      }
    }
    beatRow.appendChild(beatCells);
    ruler.appendChild(beatRow);

    const stepRow = createEl(doc, 'div', 'bb-ruler-row bb-ruler-steps');
    stepRow.appendChild(createEl(doc, 'div', 'bb-ruler-spacer'));
    const stepCells = createEl(doc, 'div', 'bb-ruler-track');
    for (let s = 1; s <= totalSteps; s++) {
      const sCell = createEl(doc, 'div', 'bb-step-num', String(s));
      if ((s - 1) % STEPS_PER_MEASURE === 0) {
        sCell.classList.add('bb-measure-start');
      } else if ((s - 1) % STEPS_PER_BEAT === 0) {
        sCell.classList.add('bb-beat-start');
      }
      stepCells.appendChild(sCell);
    }
    stepRow.appendChild(stepCells);
    ruler.appendChild(stepRow);
    gridEl.appendChild(ruler);

    const playerLanes = [
      { key: 'kick', label: strings.soundKick },
      { key: 'snare', label: strings.soundSnare },
      { key: 'hat', label: strings.soundHat },
      { key: 'rest', label: strings.soundRest },
    ];
    const playerSection = buildTrackGrid(totalMeasures, 'player', playerLanes, false);
    gridEl.appendChild(playerSection.section);

    // Render duration bars from `evalResult.spans`
    const spans = Array.isArray(evalResult?.spans) ? evalResult.spans : [];
    for (const span of spans) {
      const layer = playerSection.rowsMap.get(span.kind);
      if (!layer) continue;

      const bar = createEl(
        doc,
        'div',
        span.kind === 'rest'
          ? 'bb-duration-bar bb-bar-rest'
          : `bb-duration-bar bb-bar-sound bb-bar-${span.kind}`,
      );
      bar.style.left = `${span.step * STEP_WIDTH_PX + 2}px`;
      bar.style.width = `${Math.max(1, span.duration) * STEP_WIDTH_PX - 4}px`;
      bar.dataset.step = String(span.step);
      bar.dataset.duration = String(span.duration);
      bar.dataset.kind = String(span.kind);
      if (Array.isArray(span.blockIds)) {
        bar.dataset.blockIds = span.blockIds.join(',');
      }
      const kindName =
        span.kind === 'kick'
          ? strings.soundKick
          : span.kind === 'snare'
            ? strings.soundSnare
            : span.kind === 'hat'
              ? strings.soundHat
              : strings.soundRest;
      const ariaDesc = formatString(strings.timelineBarAriaLabel, {
        kind: kindName,
        step: span.step + 1,
        duration: span.duration,
      });
      bar.title = ariaDesc;
      bar.setAttribute('aria-label', ariaDesc);

      if (span.kind !== 'rest') {
        const head = createEl(doc, 'span', 'bb-bar-head');
        head.style.width = `${STEP_WIDTH_PX - 6}px`;
        bar.appendChild(head);
        if (span.duration > 1) {
          bar.appendChild(createEl(doc, 'span', 'bb-bar-tail'));
        }
      }

      if (onSpanSelect && Array.isArray(span.blockIds) && span.blockIds.length > 0) {
        const targetBlockId = span.blockIds[0];
        bar.setAttribute('role', 'button');
        bar.tabIndex = 0;
        bar.addEventListener('click', () => {
          onSpanSelect(targetBlockId);
        });
        bar.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSpanSelect(targetBlockId);
          }
        });
      }

      layer.appendChild(bar);
      spanElements.push({
        el: bar,
        step: span.step,
        duration: Math.max(1, span.duration),
      });
    }

    // Overflow stop marker if evaluation hit max_steps
    if (evalResult?.overflow?.reason === 'max_steps') {
      const marker = createEl(doc, 'div', 'bb-overflow-marker');
      const markerStep = Math.min(totalSteps, Math.max(0, evalResult.overflow.step ?? 0));
      marker.style.left = `${LABEL_COL_WIDTH_PX + markerStep * STEP_WIDTH_PX}px`;
      gridEl.appendChild(marker);
    }

    // Target ghost lane
    const targetLanes = SOUND_LANES.map((k) => ({
      key: k,
      label:
        k === 'kick' ? strings.soundKick : k === 'snare' ? strings.soundSnare : strings.soundHat,
    }));
    const targetSection = buildTrackGrid(totalMeasures, 'target', targetLanes, true);
    gridEl.appendChild(targetSection.section);

    const targetEvents = challenge?.target?.events ?? [];
    for (const ev of targetEvents) {
      const layer = targetSection.rowsMap.get(ev.sound);
      if (!layer) continue;
      const ghost = createEl(doc, 'div', `bb-ghost-hit bb-ghost-${ev.sound}`);
      ghost.style.left = `${ev.step * STEP_WIDTH_PX + 3}px`;
      ghost.style.width = `${STEP_WIDTH_PX - 6}px`;
      layer.appendChild(ghost);
    }

    playheadEl = createEl(doc, 'div', 'bb-playhead');
    playheadEl.hidden = true;
    gridEl.appendChild(playheadEl);

    scrollWrap.appendChild(gridEl);
    emptyHint.hidden = spans.length > 0;
  }

  function setPlayhead(stepFloat) {
    if (!playheadEl || !gridEl) return;
    if (stepFloat < 0 || !Number.isFinite(stepFloat)) {
      playheadEl.hidden = true;
      for (const item of spanElements) {
        item.el.classList.remove('bb-bar-active');
      }
      return;
    }

    const clamped = Math.min(currentTotalSteps, Math.max(0, stepFloat));
    playheadEl.hidden = false;
    const xPx = LABEL_COL_WIDTH_PX + clamped * STEP_WIDTH_PX;
    playheadEl.style.transform = `translate3d(${xPx}px, 0, 0)`;

    const activeStep = Math.floor(clamped) % Math.max(1, currentTotalSteps);
    for (const item of spanElements) {
      const isActive = activeStep >= item.step && activeStep < item.step + item.duration;
      item.el.classList.toggle('bb-bar-active', isActive);
    }

    // Keep playhead visible inside horizontal scroll when >2 measures
    const viewLeft = scrollWrap.scrollLeft;
    const viewRight = viewLeft + scrollWrap.clientWidth;
    if (xPx < viewLeft + LABEL_COL_WIDTH_PX || xPx > viewRight - 40) {
      scrollWrap.scrollLeft = Math.max(0, xPx - LABEL_COL_WIDTH_PX - STEP_WIDTH_PX * 4);
    }
  }

  return {
    render,
    setPlayhead,
  };
}
