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
  DEFAULT_EFFECT_STATE,
  SOUND_LANES,
  STEPS_PER_BEAT,
  STEPS_PER_MEASURE,
} from '../../config.js';
import { formatString } from '../../strings.js';
import { FROZEN_BLOCK_IDS } from '../converter.js';

const STEP_WIDTH_PX = 28;
const LABEL_COL_WIDTH_PX = 76;

function normalizeEffects(effects) {
  return {
    volume: effects?.volume ?? DEFAULT_EFFECT_STATE.volume,
    filter: effects?.filter ?? DEFAULT_EFFECT_STATE.filter,
    delay: effects?.delay ?? DEFAULT_EFFECT_STATE.delay,
  };
}

function formatEffectName(effect, strings) {
  if (effect === 'volume') return strings.effectNameVolume;
  if (effect === 'filter') return strings.effectNameFilter;
  if (effect === 'delay') return strings.effectNameDelay;
  return String(effect);
}

function formatEffectValue(value, strings) {
  if (value === 'full') return strings.effectValueFull;
  if (value === 'medium') return strings.effectValueMedium;
  if (value === 'low') return strings.effectValueLow;
  if (value === 'off') return strings.effectValueOff;
  if (value === 'high') return strings.effectValueHigh;
  return String(value);
}

function formatShortPinText(effect, value) {
  const eShort = effect === 'volume' ? 'V' : effect === 'filter' ? 'F' : 'D';
  const vShort =
    value === 'full'
      ? 'Full'
      : value === 'medium'
        ? 'Med'
        : value === 'low'
          ? 'Low'
          : value === 'high'
            ? 'Hi'
            : 'Off';
  return `${eShort}:${vShort}`;
}

function summarizeNonDefaultEffects(eff, strings) {
  const parts = [];
  if (eff.volume !== DEFAULT_EFFECT_STATE.volume) {
    parts.push(`${strings.effectNameVolume} ${formatEffectValue(eff.volume, strings)}`);
  }
  if (eff.filter !== DEFAULT_EFFECT_STATE.filter) {
    parts.push(`${strings.effectNameFilter} ${formatEffectValue(eff.filter, strings)}`);
  }
  if (eff.delay !== DEFAULT_EFFECT_STATE.delay) {
    parts.push(`${strings.effectNameDelay} ${formatEffectValue(eff.delay, strings)}`);
  }
  return parts.join(', ');
}

function createEl(doc, tag, className, textContent = null) {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (textContent !== null) el.textContent = textContent;
  return el;
}

export function createTimelineView(container, strings, options = {}) {
  const doc = container.ownerDocument;
  const onSpanSelect = typeof options.onSpanSelect === 'function' ? options.onSpanSelect : null;
  const onPinSelect =
    typeof options.onPinSelect === 'function' ? options.onPinSelect : onSpanSelect;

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

  const fxLegend = createEl(doc, 'div', 'bb-fx-legend');
  fxLegend.hidden = true;
  const fxVolItem = createEl(doc, 'span', 'bb-fx-legend-item bb-fx-legend-vol');
  const fxVolIcon = createEl(doc, 'span', 'bb-fx-legend-icon bb-fx-icon-vol');
  fxVolIcon.setAttribute('aria-hidden', 'true');
  fxVolItem.appendChild(fxVolIcon);
  fxVolItem.appendChild(doc.createTextNode(strings.fxLegendVolume));

  const fxFilterItem = createEl(doc, 'span', 'bb-fx-legend-item bb-fx-legend-filter');
  const fxFilterIcon = createEl(doc, 'span', 'bb-fx-legend-icon bb-fx-icon-filter');
  fxFilterIcon.setAttribute('aria-hidden', 'true');
  fxFilterItem.appendChild(fxFilterIcon);
  fxFilterItem.appendChild(doc.createTextNode(strings.fxLegendFilter));

  const fxDelayItem = createEl(doc, 'span', 'bb-fx-legend-item bb-fx-legend-delay');
  const fxDelayIcon = createEl(doc, 'span', 'bb-fx-legend-icon bb-fx-icon-delay', '› ›');
  fxDelayIcon.setAttribute('aria-hidden', 'true');
  fxDelayItem.appendChild(fxDelayIcon);
  fxDelayItem.appendChild(doc.createTextNode(strings.fxLegendDelay));

  fxLegend.appendChild(fxVolItem);
  fxLegend.appendChild(fxFilterItem);
  fxLegend.appendChild(fxDelayItem);
  container.appendChild(fxLegend);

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
  const triggerViews = new Map();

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

  function render({ evalResult, challenge, sandboxMeasures = 1 }) {
    const isSandbox = challenge?.kind === 'sandbox' || !challenge?.target;
    const evalMeasures = Math.max(1, evalResult?.measures ?? 1);
    const targetMeasures = !isSandbox ? Math.max(1, challenge?.target?.measures ?? 1) : 1;
    const actualTriggers = Array.isArray(evalResult?.triggers) ? evalResult.triggers : [];
    const targetTriggers =
      !isSandbox && Array.isArray(challenge?.target?.triggers) ? challenge.target.triggers : [];
    const maxTriggerMeasures = Math.max(
      1,
      ...actualTriggers.map((t) => Math.max(1, t?.measures ?? 1)),
      ...targetTriggers.map((t) => Math.max(1, t?.measures ?? 1)),
    );
    const requestedSandboxMeasures =
      isSandbox && Number.isInteger(sandboxMeasures)
        ? Math.min(4, Math.max(1, sandboxMeasures))
        : 1;
    const totalMeasures = Math.max(
      evalMeasures,
      targetMeasures,
      requestedSandboxMeasures,
      actualTriggers.length > 0 || targetTriggers.length > 0 ? maxTriggerMeasures : 1,
      1,
    );
    const totalSteps = totalMeasures * STEPS_PER_MEASURE;
    currentTotalSteps = totalSteps;

    scrollWrap.innerHTML = '';
    spanElements = [];
    triggerViews.clear();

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

    const effectPins = Array.isArray(evalResult?.effectPins) ? evalResult.effectPins : [];
    const hasTriggerEffectPins = actualTriggers.some(
      (t) => Array.isArray(t?.effectPins) && t.effectPins.length > 0,
    );
    const hasEffectsInToolbox =
      Array.isArray(challenge?.toolboxBlocks) &&
      challenge.toolboxBlocks.includes(FROZEN_BLOCK_IDS.SET_EFFECT);
    fxLegend.hidden = !(hasEffectsInToolbox || effectPins.length > 0 || hasTriggerEffectPins);

    if (effectPins.length > 0) {
      const pinsRow = createEl(doc, 'div', 'bb-ruler-row bb-ruler-fx-pins');
      pinsRow.appendChild(createEl(doc, 'div', 'bb-ruler-spacer bb-fx-pins-spacer', strings.fxRulerLabel));
      const pinsTrack = createEl(doc, 'div', 'bb-ruler-track bb-fx-pins-track');
      pinsTrack.style.width = `${totalSteps * STEP_WIDTH_PX}px`;

      const pinsByStep = new Map();
      for (const pin of effectPins) {
        const clampedStep = Math.min(totalSteps, Math.max(0, Number(pin.step) || 0));
        if (!pinsByStep.has(clampedStep)) {
          pinsByStep.set(clampedStep, []);
        }
        pinsByStep.get(clampedStep).push(pin);
      }

      const PIN_GAP_PX = 3;
      const maxTrackPx = totalSteps * STEP_WIDTH_PX;
      const laneRightEdges = [];

      for (const [step, stepPins] of [...pinsByStep.entries()].sort((a, b) => a[0] - b[0])) {
        const isEndPin = step >= totalSteps;
        const estGroupWidth = stepPins.reduce(
          (sum, pin, idx) =>
            sum +
            Math.max(36, formatShortPinText(pin.effect, pin.value).length * 6.5 + 12) +
            (idx > 0 ? 2 : 0),
          0,
        );
        const desiredLeft = isEndPin
          ? Math.max(0, maxTrackPx - estGroupWidth)
          : Math.min(Math.max(0, maxTrackPx - estGroupWidth), step * STEP_WIDTH_PX);

        let laneIndex = 0;
        while (
          laneIndex < laneRightEdges.length &&
          desiredLeft < laneRightEdges[laneIndex] + PIN_GAP_PX
        ) {
          laneIndex += 1;
        }
        laneRightEdges[laneIndex] = desiredLeft + estGroupWidth;

        const group = createEl(doc, 'div', 'bb-fx-pin-group');
        group.style.top = `${2 + laneIndex * 18}px`;
        if (isEndPin) {
          group.style.right = '0px';
          group.dataset.endPin = 'true';
        } else {
          group.style.left = `${desiredLeft}px`;
        }
        for (const pin of stepPins) {
          const pinBtn = createEl(
            doc,
            'button',
            `bb-fx-pin bb-fx-pin-${pin.effect}`,
            formatShortPinText(pin.effect, pin.value),
          );
          pinBtn.type = 'button';
          pinBtn.dataset.step = String(pin.step);
          pinBtn.dataset.effect = String(pin.effect);
          pinBtn.dataset.value = String(pin.value);
          if (pin.blockId) {
            pinBtn.dataset.blockId = pin.blockId;
          }
          const pinLabel = isEndPin
            ? formatString(strings.fxEndPinAriaLabel, {
                step: totalSteps,
                effect: formatEffectName(pin.effect, strings),
                value: formatEffectValue(pin.value, strings),
              })
            : formatString(strings.fxPinAriaLabel, {
                step: (Number(pin.step) || 0) + 1,
                effect: formatEffectName(pin.effect, strings),
                value: formatEffectValue(pin.value, strings),
              });
          pinBtn.title = pinLabel;
          pinBtn.setAttribute('aria-label', pinLabel);
          if (onPinSelect && pin.blockId) {
            pinBtn.addEventListener('click', () => {
              onPinSelect(pin.blockId);
            });
          }
          group.appendChild(pinBtn);
        }
        pinsTrack.appendChild(group);
      }
      const laneCount = Math.max(1, laneRightEdges.length);
      if (laneCount > 1) {
        const rowHeight = 3 + laneCount * 18;
        pinsRow.style.height = `${rowHeight}px`;
        pinsTrack.style.height = `${rowHeight - 1}px`;
      }
      pinsRow.appendChild(pinsTrack);
      ruler.appendChild(pinsRow);
    }

    gridEl.appendChild(ruler);

    function applyFxVisuals(el, layer, step, rawEffects, duration = 1) {
      const eff = normalizeEffects(rawEffects);
      const effDuration = Math.max(1, Number(duration) || 1);
      el.classList.add(
        `is-fx-vol-${eff.volume}`,
        `is-fx-filter-${eff.filter}`,
        `is-fx-delay-${eff.delay}`,
      );
      el.dataset.fxVolume = eff.volume;
      el.dataset.fxFilter = eff.filter;
      el.dataset.fxDelay = eff.delay;

      if (eff.delay === 'low' || eff.delay === 'high') {
        const echoCount = eff.delay === 'high' ? 3 : 2;
        const echoWrap = createEl(
          doc,
          'span',
          `bb-fx-echo is-fx-delay-${eff.delay} is-fx-vol-${eff.volume}`,
        );
        echoWrap.setAttribute('aria-hidden', 'true');
        if (step + effDuration >= totalSteps) {
          echoWrap.classList.add('is-end-clamped');
          echoWrap.style.right = '3px';
        } else {
          echoWrap.style.left = `${(step + effDuration) * STEP_WIDTH_PX - 1}px`;
        }
        for (let i = 0; i < echoCount; i += 1) {
          echoWrap.appendChild(createEl(doc, 'span', 'bb-fx-echo-chev', '›'));
        }
        layer.appendChild(echoWrap);
      }
      return eff;
    }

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
      let effSummary = '';
      if (span.kind !== 'rest') {
        const applied = applyFxVisuals(bar, layer, span.step, span.effects, span.duration);
        effSummary = summarizeNonDefaultEffects(applied, strings);
      }
      const ariaDesc = effSummary
        ? formatString(strings.fxTimelineNoteEffectsAria, {
            kind: kindName,
            step: span.step + 1,
            duration: span.duration,
            effects: effSummary,
          })
        : formatString(strings.timelineBarAriaLabel, {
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

    // Target ghost lane (suppressed in Open Studio sandbox mode)
    if (!isSandbox) {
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
        // Target events are 1-step onset markers unless a challenge supplies `ev.duration`.
        const applied = applyFxVisuals(ghost, layer, ev.step, ev.effects, ev.duration ?? 1);
        const effSummary = summarizeNonDefaultEffects(applied, strings);
        if (effSummary) {
          const kindName =
            ev.sound === 'kick'
              ? strings.soundKick
              : ev.sound === 'snare'
                ? strings.soundSnare
                : strings.soundHat;
          const targetDesc = formatString(strings.fxTargetEffectsAria, {
            kind: kindName,
            step: ev.step + 1,
            effects: effSummary,
          });
          ghost.title = targetDesc;
          ghost.setAttribute('aria-label', targetDesc);
        }
        layer.appendChild(ghost);
      }
    }

    // Ordered Triggers (T1-T4) strip
    const actualById = new Map(actualTriggers.map((t) => [String(t.id), t]));
    const targetById = new Map(targetTriggers.map((t) => [String(t.id), t]));
    const triggerIdsOrdered = [...new Set([...actualById.keys(), ...targetById.keys()])].sort(
      (a, b) => Number(a) - Number(b),
    );

    if (triggerIdsOrdered.length > 0) {
      gridEl.classList.add('bb-has-triggers');
      const trigSection = createEl(doc, 'div', 'bb-trigger-lanes-section');
      trigSection.appendChild(
        createEl(doc, 'div', 'bb-lane-group-label', strings.triggerTimelineGroupLabel),
      );

      for (const trigId of triggerIdsOrdered) {
        const actualTrig = actualById.get(trigId) ?? null;
        const targetTrig = targetById.get(trigId) ?? null;
        const startMode = actualTrig?.startMode ?? targetTrig?.startMode ?? 'next_measure';
        const modeLabel =
          startMode === 'immediately'
            ? strings.triggerPadModeImmediate
            : strings.triggerPadModeNextMeasure;

        const card = createEl(doc, 'div', 'bb-trigger-lane');
        card.dataset.triggerId = trigId;
        card.setAttribute(
          'aria-label',
          formatString(strings.triggerLaneAriaLabel, { id: trigId, mode: modeLabel }),
        );

        const cardHeader = createEl(doc, 'div', 'bb-trigger-lane-header');
        const idBadge = createEl(
          doc,
          'span',
          'bb-trigger-lane-badge',
          formatString(strings.triggerLaneLabel, { id: trigId }),
        );
        const modeBadge = createEl(
          doc,
          'span',
          `bb-trigger-mode-badge is-${startMode}`,
          modeLabel,
        );
        const stateBadge = createEl(doc, 'span', 'bb-trigger-state-badge');
        stateBadge.hidden = true;
        cardHeader.appendChild(idBadge);
        cardHeader.appendChild(modeBadge);
        cardHeader.appendChild(stateBadge);
        card.appendChild(cardHeader);

        const laneBody = createEl(doc, 'div', 'bb-trigger-lane-body');
        const trigSpanElements = [];
        let trigPlayheadEl = null;

        if (actualTrig) {
          const trigSpans = Array.isArray(actualTrig.spans) ? actualTrig.spans : [];
          const hasTrigRest = trigSpans.some((s) => s.kind === 'rest');
          const trigLaneKeys = hasTrigRest ? [...SOUND_LANES, 'rest'] : [...SOUND_LANES];
          const trigRowsMap = new Map();

          for (const key of trigLaneKeys) {
            const labelText =
              key === 'kick'
                ? strings.soundKick
                : key === 'snare'
                  ? strings.soundSnare
                  : key === 'hat'
                    ? strings.soundHat
                    : strings.soundRest;
            const row = createEl(doc, 'div', `bb-track-row bb-track-row-compact bb-track-${key}`);
            const label = createEl(doc, 'div', 'bb-track-label', labelText);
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
            laneBody.appendChild(row);
            trigRowsMap.set(key, barsLayer);
          }

          for (const span of trigSpans) {
            const layer = trigRowsMap.get(span.kind);
            if (!layer) continue;
            const bar = createEl(
              doc,
              'div',
              span.kind === 'rest'
                ? 'bb-duration-bar bb-bar-compact bb-bar-rest'
                : `bb-duration-bar bb-bar-compact bb-bar-sound bb-bar-${span.kind}`,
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
            let effSummary = '';
            if (span.kind !== 'rest') {
              const applied = applyFxVisuals(bar, layer, span.step, span.effects, span.duration);
              effSummary = summarizeNonDefaultEffects(applied, strings);
            }
            const ariaDesc = effSummary
              ? formatString(strings.fxTimelineNoteEffectsAria, {
                  kind: kindName,
                  step: span.step + 1,
                  duration: span.duration,
                  effects: effSummary,
                })
              : formatString(strings.timelineBarAriaLabel, {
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
              bar.addEventListener('click', () => onSpanSelect(targetBlockId));
              bar.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSpanSelect(targetBlockId);
                }
              });
            }

            layer.appendChild(bar);
            trigSpanElements.push({
              el: bar,
              step: span.step,
              duration: Math.max(1, span.duration),
            });
          }

          if (actualTrig.overflow?.reason === 'max_steps') {
            const marker = createEl(doc, 'div', 'bb-overflow-marker bb-trigger-overflow-marker');
            const markerStep = Math.min(totalSteps, Math.max(0, actualTrig.overflow.step ?? 0));
            marker.style.left = `${LABEL_COL_WIDTH_PX + markerStep * STEP_WIDTH_PX}px`;
            laneBody.appendChild(marker);
          }

          trigPlayheadEl = createEl(doc, 'div', 'bb-trigger-playhead');
          trigPlayheadEl.hidden = true;
          laneBody.appendChild(trigPlayheadEl);
        }

        if (!isSandbox && targetTrig && Array.isArray(targetTrig.events)) {
          const targetSubLabel = createEl(
            doc,
            'div',
            'bb-trigger-target-sublabel',
            formatString(strings.triggerTargetLaneLabel, { id: trigId }),
          );
          laneBody.appendChild(targetSubLabel);

          const trigTargetRows = new Map();
          for (const key of SOUND_LANES) {
            const labelText =
              key === 'kick'
                ? strings.soundKick
                : key === 'snare'
                  ? strings.soundSnare
                  : strings.soundHat;
            const row = createEl(
              doc,
              'div',
              `bb-track-row bb-track-row-compact bb-track-target-compact bb-track-${key}`,
            );
            const label = createEl(doc, 'div', 'bb-track-label', labelText);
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
            laneBody.appendChild(row);
            trigTargetRows.set(key, barsLayer);
          }

          for (const ev of targetTrig.events) {
            const layer = trigTargetRows.get(ev.sound);
            if (!layer) continue;
            const ghost = createEl(doc, 'div', `bb-ghost-hit bb-ghost-compact bb-ghost-${ev.sound}`);
            ghost.style.left = `${ev.step * STEP_WIDTH_PX + 3}px`;
            ghost.style.width = `${STEP_WIDTH_PX - 6}px`;
            const applied = applyFxVisuals(ghost, layer, ev.step, ev.effects, ev.duration ?? 1);
            const effSummary = summarizeNonDefaultEffects(applied, strings);
            if (effSummary) {
              const kindName =
                ev.sound === 'kick'
                  ? strings.soundKick
                  : ev.sound === 'snare'
                    ? strings.soundSnare
                    : strings.soundHat;
              const targetDesc = formatString(strings.fxTargetEffectsAria, {
                kind: kindName,
                step: ev.step + 1,
                effects: effSummary,
              });
              ghost.title = targetDesc;
              ghost.setAttribute('aria-label', targetDesc);
            }
            layer.appendChild(ghost);
          }
        }

        card.appendChild(laneBody);
        trigSection.appendChild(card);

        triggerViews.set(trigId, {
          card,
          stateBadge,
          playheadEl: trigPlayheadEl,
          spanElements: trigSpanElements,
          length: actualTrig?.length ?? targetTrig?.events?.length ?? 0,
        });
      }

      gridEl.appendChild(trigSection);
    }

    playheadEl = createEl(doc, 'div', 'bb-playhead');
    playheadEl.hidden = true;
    gridEl.appendChild(playheadEl);

    scrollWrap.appendChild(gridEl);
    emptyHint.hidden = spans.length > 0 || actualTriggers.length > 0;
  }

  function setTriggerPlayheads(activeTriggersMap = null) {
    for (const [trigId, view] of triggerViews.entries()) {
      const info = activeTriggersMap?.[trigId];
      if (!info || !Number.isFinite(info.stepFloat) || info.stepFloat < 0) {
        if (view.playheadEl) view.playheadEl.hidden = true;
        view.card.classList.remove('is-playing');
        for (const item of view.spanElements) {
          item.el.classList.remove('bb-bar-active');
        }
        continue;
      }
      view.card.classList.add('is-playing');
      const clamped = Math.min(currentTotalSteps, Math.max(0, info.stepFloat));
      if (view.playheadEl) {
        view.playheadEl.hidden = false;
        const xPx = LABEL_COL_WIDTH_PX + clamped * STEP_WIDTH_PX;
        view.playheadEl.style.transform = `translate3d(${xPx}px, 0, 0)`;
      }
      const activeStep = Math.floor(clamped);
      for (const item of view.spanElements) {
        const isActive = activeStep >= item.step && activeStep < item.step + item.duration;
        item.el.classList.toggle('bb-bar-active', isActive);
      }
    }
  }

  function setTriggerStates(triggerStates = null) {
    for (const [trigId, view] of triggerViews.entries()) {
      const st = triggerStates?.[trigId]?.state ?? 'idle';
      view.card.classList.toggle('is-armed', st === 'armed');
      view.card.classList.toggle('is-playing', st === 'playing');
      if (st === 'armed') {
        view.stateBadge.hidden = false;
        view.stateBadge.textContent = strings.triggerPadStateArmed;
        view.stateBadge.className = 'bb-trigger-state-badge is-armed';
      } else if (st === 'playing') {
        view.stateBadge.hidden = false;
        view.stateBadge.textContent = strings.triggerPadStatePlaying;
        view.stateBadge.className = 'bb-trigger-state-badge is-playing';
      } else {
        view.stateBadge.hidden = true;
        view.stateBadge.textContent = '';
      }
    }
  }

  function setPlayhead(stepFloat) {
    if (!playheadEl || !gridEl) return;
    if (stepFloat < 0 || !Number.isFinite(stepFloat)) {
      playheadEl.hidden = true;
      for (const item of spanElements) {
        item.el.classList.remove('bb-bar-active');
      }
      setTriggerPlayheads(null);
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
    setTriggerPlayheads,
    setTriggerStates,
  };
}
