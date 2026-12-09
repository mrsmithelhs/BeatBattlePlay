/**
 * BeatBattle 3 x 16 Grid, Directional Split-Fill, Integrated Ruler,
 * Column Verdict Strip, Threat Sightline, Breakdown & Playhead Renderer.
 *
 * Pure DOM view layer consuming `buildGridModel` snapshots from `matchDriver.getGridModel()`.
 * Zero direct `/engine` or Web Audio timing logic.
 */

import {
  DEFAULT_GRID_STEPS,
  EDIT_COSTS,
  SOUND_LANES,
  STEPS_PER_BEAT,
} from '../config.js';
import { formatString } from '../strings.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function laneLabel(lane, strings) {
  if (lane === 'kick') return strings.soundKick;
  if (lane === 'snare') return strings.soundSnare;
  if (lane === 'hat') return strings.soundHat;
  return lane;
}

function laneSymbol(lane, strings) {
  if (lane === 'kick') return strings.battleLaneSymbolKick ?? '●';
  if (lane === 'snare') return strings.battleLaneSymbolSnare ?? '■';
  if (lane === 'hat') return strings.battleLaneSymbolHat ?? '▲';
  return '';
}

function laneRpsTitle(lane, strings) {
  if (lane === 'kick') return strings.battleRpsKickTitle;
  if (lane === 'snare') return strings.battleRpsSnareTitle;
  if (lane === 'hat') return strings.battleRpsHatTitle;
  return '';
}

export function computeShowtimeDockHint({
  phase,
  model,
  snapshot,
  lanes = SOUND_LANES,
  strings,
}) {
  const showtimeRule = snapshot?.ruleView?.id === 'showtime' ? snapshot.ruleView : null;
  if (phase !== 'planning' || !showtimeRule) return '';

  const aBreakPrimed = Boolean(showtimeRule.A?.breakPrimed ?? showtimeRule.breakPrimed?.A);
  if (aBreakPrimed && (showtimeRule.phase === 'build' || showtimeRule.phase === 'drop')) {
    return strings.battleShowtimeDockDropArmed;
  }
  if (Array.isArray(showtimeRule.fillZoneSteps) && showtimeRule.fillZoneSteps.length > 0) {
    return strings.battleShowtimeDockFill;
  }
  if (Array.isArray(showtimeRule.breakZoneSteps) && showtimeRule.breakZoneSteps.length > 0) {
    const ownPattern = model?.ownPattern ?? snapshot?.ownPattern ?? null;
    const hasStandingBeat4 = lanes.some((lane) => {
      const laneSteps = Array.isArray(ownPattern?.[lane]) ? ownPattern[lane] : null;
      if (laneSteps) {
        return showtimeRule.breakZoneSteps.some((step) => laneSteps.includes(step));
      }
      return showtimeRule.breakZoneSteps.some((step) => {
        const c = model?.cells?.[lane]?.[step];
        return Boolean(c && (c.hasYours || c.isDraftMuted) && !c.isDraftAdded);
      });
    });
    if (hasStandingBeat4) {
      return strings.battleShowtimeDockBreak;
    }
  }
  return '';
}

export function computeModeDockHint({
  phase,
  model,
  snapshot,
  lanes = SOUND_LANES,
  strings,
}) {
  if (phase !== 'planning') return '';
  const rv = snapshot?.ruleView ?? model?.ruleView ?? null;
  if (!rv) return '';
  if (rv.id === 'showtime') {
    return computeShowtimeDockHint({ phase, model, snapshot, lanes, strings });
  }
  if (rv.id === 'showcase') {
    const hotBeat = Number.isInteger(rv.hotBeat) ? rv.hotBeat : null;
    if (hotBeat !== null && Array.isArray(rv.hotBeatSteps) && rv.hotBeatSteps.length > 0) {
      const first = rv.hotBeatSteps[0] + 1;
      const last = rv.hotBeatSteps[rv.hotBeatSteps.length - 1] + 1;
      return formatString(strings.battleShowcaseDockHint, {
        beat: hotBeat + 1,
        steps: `${first}–${last}`,
      });
    }
    return '';
  }
  if (rv.id === 'call_response' && !rv.isSuddenDeath) {
    if (rv.isAnswerRound) {
      const targetSteps = Array.isArray(rv.selfTargetSteps)
        ? rv.selfTargetSteps
        : Array.isArray(rv.A?.targetSteps)
          ? rv.A.targetSteps
          : [];
      const req = targetSteps.length >= 3 ? 3 : targetSteps.length;
      if (req > 0) {
        return formatString(strings.battleCallResponseDockAnswer, { req });
      }
    }
    const turn = snapshot?.turn ?? rv.turn ?? 1;
    if (turn === 2 || turn === 4 || turn === 6) {
      return strings.battleCallResponseDockCall;
    }
  }
  return '';
}

function createShapeSvg(lane, isOutline) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'bt-shape-svg');

  let shape;
  if (lane === 'kick') {
    shape = document.createElementNS(SVG_NS, 'circle');
    shape.setAttribute('cx', '12');
    shape.setAttribute('cy', '12');
    shape.setAttribute('r', isOutline ? '7.2' : '8.2');
  } else if (lane === 'snare') {
    shape = document.createElementNS(SVG_NS, 'rect');
    shape.setAttribute('x', isOutline ? '5' : '4.2');
    shape.setAttribute('y', isOutline ? '5' : '4.2');
    shape.setAttribute('width', isOutline ? '14' : '15.6');
    shape.setAttribute('height', isOutline ? '14' : '15.6');
    shape.setAttribute('rx', '2');
  } else {
    shape = document.createElementNS(SVG_NS, 'polygon');
    shape.setAttribute('points', isOutline ? '12,4.5 20,19 4,19' : '12,3.8 20.4,19.2 3.6,19.2');
  }

  if (isOutline) {
    shape.setAttribute('fill', 'none');
    shape.setAttribute('stroke', 'currentColor');
    shape.setAttribute('stroke-width', '2.5');
    shape.setAttribute('stroke-dasharray', '3 1.5');
  } else {
    shape.setAttribute('fill', 'currentColor');
  }

  svg.appendChild(shape);
  return svg;
}

function createTokenBadgeEl(sideClass = '') {
  const badge = document.createElement('span');
  badge.className = sideClass ? `bt-token-badge ${sideClass}` : 'bt-token-badge';
  badge.setAttribute('aria-hidden', 'true');
  badge.hidden = true;

  const accentGlyph = document.createElement('span');
  accentGlyph.className = 'bt-token-accent-glyph';
  accentGlyph.textContent = '!';
  accentGlyph.hidden = true;

  const shieldSvg = document.createElementNS(SVG_NS, 'svg');
  shieldSvg.setAttribute('viewBox', '0 0 16 16');
  shieldSvg.setAttribute('aria-hidden', 'true');
  shieldSvg.setAttribute('class', 'bt-token-shield-svg');
  const shieldPath = document.createElementNS(SVG_NS, 'path');
  shieldPath.setAttribute(
    'd',
    'M8 1.5L13.5 3.8v4c0 3.4-2.3 5.9-5.5 6.9-3.2-1-5.5-3.5-5.5-6.9v-4L8 1.5z',
  );
  shieldPath.setAttribute('fill', 'currentColor');
  shieldPath.setAttribute('stroke', 'currentColor');
  shieldPath.setAttribute('stroke-width', '1');
  shieldPath.setAttribute('stroke-linejoin', 'round');
  shieldSvg.appendChild(shieldPath);
  setSvgVisible(shieldSvg, false);

  badge.appendChild(accentGlyph);
  badge.appendChild(shieldSvg);
  return { badge, accentGlyph, shieldSvg };
}

function syncTokenBadge(tokenRefs, halfEl, tokenType, blocked) {
  if (!tokenRefs || !halfEl) return;
  const { badge, accentGlyph, shieldSvg } = tokenRefs;
  if (tokenType === 'accent' || tokenType === 'shield') {
    badge.hidden = false;
    badge.dataset.token = tokenType;
    halfEl.dataset.token = tokenType;
    accentGlyph.hidden = tokenType !== 'accent';
    setSvgVisible(shieldSvg, tokenType === 'shield');
  } else {
    badge.hidden = true;
    delete badge.dataset.token;
    delete halfEl.dataset.token;
    accentGlyph.hidden = true;
    setSvgVisible(shieldSvg, false);
  }
  halfEl.dataset.blocked = blocked ? 'true' : '';
}

function setSvgVisible(svgEl, visible) {
  if (!svgEl) return;
  svgEl.hidden = !visible;
  if (typeof svgEl.toggleAttribute === 'function') {
    svgEl.toggleAttribute('hidden', !visible);
  }
  if (svgEl.style) {
    svgEl.style.display = visible ? '' : 'none';
  }
}

function createRpsSvg(lane) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'bt-rps-svg');

  if (lane === 'kick') {
    // Fist (> Hat / Scissors)
    const fist = document.createElementNS(SVG_NS, 'rect');
    fist.setAttribute('x', '4');
    fist.setAttribute('y', '5');
    fist.setAttribute('width', '12');
    fist.setAttribute('height', '10');
    fist.setAttribute('rx', '3');
    fist.setAttribute('fill', 'none');
    fist.setAttribute('stroke', 'currentColor');
    fist.setAttribute('stroke-width', '1.8');
    const knuckle = document.createElementNS(SVG_NS, 'path');
    knuckle.setAttribute('d', 'M7 9h6M8 5v3M12 5v3');
    knuckle.setAttribute('stroke', 'currentColor');
    knuckle.setAttribute('stroke-width', '1.6');
    knuckle.setAttribute('stroke-linecap', 'round');
    svg.appendChild(fist);
    svg.appendChild(knuckle);
  } else if (lane === 'snare') {
    // Open Hand / Paper (> Kick / Rock)
    const hand = document.createElementNS(SVG_NS, 'path');
    hand.setAttribute('d', 'M5 10V5.5a1 1 0 0 1 2 0V9m0-4.5a1 1 0 0 1 2 0V9m0-4a1 1 0 0 1 2 0v4m0-3a1 1 0 0 1 2 0v5.5a4.5 4.5 0 0 1-9 0V10a1 1 0 0 1 1 0z');
    hand.setAttribute('fill', 'none');
    hand.setAttribute('stroke', 'currentColor');
    hand.setAttribute('stroke-width', '1.6');
    hand.setAttribute('stroke-linecap', 'round');
    hand.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(hand);
  } else {
    // Scissors (> Snare / Paper)
    const blade1 = document.createElementNS(SVG_NS, 'path');
    blade1.setAttribute('d', 'M5 5l10 10M15 5L5 15');
    blade1.setAttribute('stroke', 'currentColor');
    blade1.setAttribute('stroke-width', '1.8');
    blade1.setAttribute('stroke-linecap', 'round');
    const ring1 = document.createElementNS(SVG_NS, 'circle');
    ring1.setAttribute('cx', '5.5');
    ring1.setAttribute('cy', '15');
    ring1.setAttribute('r', '2');
    ring1.setAttribute('fill', 'none');
    ring1.setAttribute('stroke', 'currentColor');
    ring1.setAttribute('stroke-width', '1.5');
    const ring2 = document.createElementNS(SVG_NS, 'circle');
    ring2.setAttribute('cx', '14.5');
    ring2.setAttribute('cy', '15');
    ring2.setAttribute('r', '2');
    ring2.setAttribute('fill', 'none');
    ring2.setAttribute('stroke', 'currentColor');
    ring2.setAttribute('stroke-width', '1.5');
    svg.appendChild(blade1);
    svg.appendChild(ring1);
    svg.appendChild(ring2);
  }

  return svg;
}

export function createGridView(elements, strings) {
  const {
    stepHeadersEl,
    gridRowsEl,
    revealFxLayerEl,
    grooveCalloutEl,
    verdictRowEl,
    verdictStripEl,
    playheadOverlayEl,
    playheadEl,
    threatTextEl,
  } = elements;

  const gridSteps = DEFAULT_GRID_STEPS;
  const lanes = SOUND_LANES.slice();

  // Integrated Beat + Step ruler (UI 1..16 with B1..B4 tags on beat starts)
  stepHeadersEl.innerHTML = '';
  const stepHdrRefs = [];
  for (let step = 0; step < gridSteps; step += 1) {
    const hdr = document.createElement('div');
    hdr.className = 'bt-step-hdr';
    const isBeatStart = step % STEPS_PER_BEAT === 0;
    if (isBeatStart) {
      hdr.classList.add('is-beat-start');
      const beatCorner = document.createElement('span');
      beatCorner.className = 'bt-beat-corner';
      beatCorner.textContent = formatString(strings.battleBeatCornerLabel, {
        n: Math.floor(step / STEPS_PER_BEAT) + 1,
      });
      hdr.appendChild(beatCorner);
    }

    const numSpan = document.createElement('span');
    numSpan.className = 'bt-step-num';
    numSpan.textContent = String(step + 1);

    const synSpan = document.createElement('span');
    synSpan.className = 'bt-step-syn';
    synSpan.textContent = '★';
    synSpan.hidden = true;

    const targetSpan = document.createElement('span');
    targetSpan.className = 'bt-step-target';
    targetSpan.textContent = strings.battleTargetColLabel;
    targetSpan.hidden = true;

    hdr.dataset.step = String(step);
    hdr.appendChild(numSpan);
    hdr.appendChild(synSpan);
    hdr.appendChild(targetSpan);
    stepHeadersEl.appendChild(hdr);
    stepHdrRefs.push({ hdr, numSpan, synSpan, targetSpan });
  }

  // Build 3 x 16 grid cells + RPS/cost lane headers
  gridRowsEl.innerHTML = '';
  const cellMap = {};
  const rpsBadgeMap = {};

  for (const lane of lanes) {
    cellMap[lane] = [];
    const row = document.createElement('div');
    row.className = 'bt-lane-row';
    row.dataset.lane = lane;

    const label = document.createElement('div');
    label.className = 'bt-lane-label';
    const dot = document.createElement('span');
    dot.className = `bt-shape-glyph is-${lane}`;
    dot.textContent = laneSymbol(lane, strings);
    dot.setAttribute('aria-hidden', 'true');

    const nameBlock = document.createElement('div');
    nameBlock.className = 'bt-lane-meta';
    const nameSpan = document.createElement('span');
    nameSpan.className = 'bt-lane-name';
    nameSpan.textContent = laneLabel(lane, strings);
    const costSpan = document.createElement('span');
    costSpan.className = 'bt-lane-cost';
    costSpan.textContent = `${EDIT_COSTS.add[lane]}⚡`;
    nameBlock.appendChild(nameSpan);
    nameBlock.appendChild(costSpan);

    const rpsBadge = document.createElement('span');
    rpsBadge.className = 'bt-rps-badge';
    rpsBadge.title = laneRpsTitle(lane, strings);
    rpsBadge.appendChild(createRpsSvg(lane));
    rpsBadgeMap[lane] = rpsBadge;

    label.appendChild(dot);
    label.appendChild(nameBlock);
    label.appendChild(rpsBadge);
    row.appendChild(label);

    const cellsWrap = document.createElement('div');
    cellsWrap.className = 'bt-lane-cells';
    for (let step = 0; step < gridSteps; step += 1) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bt-cell';
      if (step % STEPS_PER_BEAT === 0) btn.classList.add('is-beat-start');
      btn.dataset.lane = lane;
      btn.dataset.step = String(step);
      btn.dataset.state = 'empty';
      btn.dataset.draft = '';
      btn.dataset.slideFrom = '';
      btn.dataset.slideAway = '';
      btn.dataset.target = 'false';
      btn.dataset.cursor = 'false';
      btn.dataset.oppPop = 'false';
      btn.dataset.editable = 'false';
      btn.dataset.affordable = 'true';
      btn.dataset.counterHint = 'false';
      btn.dataset.clashRole = '';

      const halfYours = document.createElement('span');
      halfYours.className = 'bt-half bt-half-yours';
      halfYours.dataset.clashHalf = '';
      const yoursSvg = createShapeSvg(lane, false);
      setSvgVisible(yoursSvg, false);
      const muteSlash = document.createElement('span');
      muteSlash.className = 'bt-mute-slash';
      muteSlash.textContent = '✕';
      muteSlash.setAttribute('aria-hidden', 'true');
      muteSlash.hidden = true;
      const draftTag = document.createElement('span');
      draftTag.className = 'bt-draft-tag';
      draftTag.hidden = true;
      const hoverTag = document.createElement('span');
      hoverTag.className = 'bt-hover-tag';
      hoverTag.setAttribute('aria-hidden', 'true');
      hoverTag.hidden = true;

      const clashBadge = document.createElement('span');
      clashBadge.className = 'bt-clash-badge';
      clashBadge.textContent = '⚔';
      clashBadge.setAttribute('aria-hidden', 'true');
      clashBadge.hidden = true;

      const tokenYours = createTokenBadgeEl('is-yours');
      const guideDot = document.createElement('span');
      guideDot.className = 'bt-guide-dot';
      guideDot.setAttribute('aria-hidden', 'true');
      guideDot.hidden = true;

      halfYours.appendChild(yoursSvg);
      halfYours.appendChild(muteSlash);
      halfYours.appendChild(draftTag);
      halfYours.appendChild(hoverTag);
      halfYours.appendChild(clashBadge);
      halfYours.appendChild(tokenYours.badge);
      halfYours.appendChild(guideDot);

      const halfTheirs = document.createElement('span');
      halfTheirs.className = 'bt-half bt-half-theirs';
      halfTheirs.dataset.clashHalf = '';
      const theirsSvg = createShapeSvg(lane, true);
      setSvgVisible(theirsSvg, false);
      const tokenTheirs = createTokenBadgeEl('is-theirs');
      halfTheirs.appendChild(theirsSvg);
      halfTheirs.appendChild(tokenTheirs.badge);

      btn.appendChild(halfYours);
      btn.appendChild(halfTheirs);
      cellsWrap.appendChild(btn);

      cellMap[lane].push({
        btn,
        halfYours,
        halfTheirs,
        yoursSvg,
        theirsSvg,
        muteSlash,
        draftTag,
        hoverTag,
        clashBadge,
        tokenYours,
        tokenTheirs,
        guideDot,
      });
    }
    row.appendChild(cellsWrap);
    gridRowsEl.appendChild(row);
  }

  // Build 16 Reveal / Target Column FX overlay slots
  const fxSlots = [];
  if (revealFxLayerEl) {
    revealFxLayerEl.innerHTML = '';
    for (let step = 0; step < gridSteps; step += 1) {
      const slot = document.createElement('div');
      slot.className = 'bt-col-fx-slot';
      slot.dataset.step = String(step);

      const targetRail = document.createElement('div');
      targetRail.className = 'bt-col-target-rail';
      targetRail.hidden = true;

      const shimmyEl = document.createElement('div');
      shimmyEl.className = 'bt-col-shimmy';
      shimmyEl.hidden = true;

      const floatEl = document.createElement('div');
      floatEl.className = 'bt-col-float';
      floatEl.hidden = true;

      slot.appendChild(targetRail);
      slot.appendChild(shimmyEl);
      slot.appendChild(floatEl);
      revealFxLayerEl.appendChild(slot);
      fxSlots.push({ slot, targetRail, shimmyEl, floatEl, clearTimerId: null });
    }
  }

  // Build 16 column verdict strip slots
  verdictStripEl.innerHTML = '';
  const verdictEls = [];
  for (let step = 0; step < gridSteps; step += 1) {
    const slot = document.createElement('div');
    slot.className = 'bt-verdict-cell';
    if (step % STEPS_PER_BEAT === 0) slot.classList.add('is-beat-start');
    slot.dataset.step = String(step);
    slot.dataset.resolved = 'false';

    const provSpan = document.createElement('span');
    provSpan.className = 'bt-verdict-prov';
    provSpan.textContent = '·';

    const badgeSpan = document.createElement('span');
    badgeSpan.className = 'bt-read-badge';
    badgeSpan.hidden = true;

    slot.appendChild(provSpan);
    slot.appendChild(badgeSpan);

    slot.addEventListener('mouseenter', () => {
      setHoverStep(step, 'verdict');
    });
    slot.addEventListener('focus', () => {
      setHoverStep(step, 'verdict');
    });
    slot.addEventListener('mouseleave', () => {
      if (hoverStep === step && hoverSource === 'verdict') {
        setHoverStep(null, null);
      }
    });
    slot.addEventListener('blur', () => {
      if (hoverStep === step && hoverSource === 'verdict') {
        setHoverStep(null, null);
      }
    });

    verdictStripEl.appendChild(slot);
    verdictEls.push({ slot, provSpan, badgeSpan });
  }

  // Cache playhead overlay width via ResizeObserver to avoid per-frame layout reads
  let overlayWidthPx = playheadOverlayEl ? playheadOverlayEl.clientWidth : 0;
  let resizeObserver = null;
  const updateOverlayWidth = () => {
    if (playheadOverlayEl) {
      overlayWidthPx = playheadOverlayEl.clientWidth;
    }
  };
  if (typeof globalThis.ResizeObserver === 'function' && playheadOverlayEl) {
    resizeObserver = new ResizeObserver(updateOverlayWidth);
    resizeObserver.observe(playheadOverlayEl);
  } else if (typeof globalThis.addEventListener === 'function') {
    globalThis.addEventListener('resize', updateOverlayWidth);
  }

  let hoverStep = null;
  let hoverSource = null;
  let prevPhase = null;
  let lastModel = null;
  let lastSnapshot = null;
  let lastCursor = null;
  let prevOppPattern = null;
  let lastPopTurn = -1;
  let activePopSteps = null;
  let dropTargetRef = null;
  let lastRevealFxKey = '';
  let lastRevealFxTimeMs = -Infinity;
  let maxRevealedStep = -1;
  let lastRevealedTurn = -1;
  let reducedMotion = false;
  let lastGrooveTurn = -1;
  let grooveTimerId = null;

  function clearRevealFxSlots() {
    for (const fx of fxSlots) {
      if (fx.clearTimerId !== null) {
        clearTimeout(fx.clearTimerId);
        fx.clearTimerId = null;
      }
      fx.shimmyEl.hidden = true;
      fx.shimmyEl.classList.remove('is-animating', 'is-positive', 'is-negative');
      fx.floatEl.hidden = true;
      fx.floatEl.classList.remove('is-animating', 'is-positive', 'is-negative', 'is-synergy');
      fx.floatEl.textContent = '';
    }
  }

  function hideGrooveCallout() {
    if (grooveTimerId !== null) {
      clearTimeout(grooveTimerId);
      grooveTimerId = null;
    }
    if (grooveCalloutEl) {
      grooveCalloutEl.hidden = true;
      grooveCalloutEl.classList.remove('is-active');
      grooveCalloutEl.textContent = '';
    }
  }

  function triggerGrooveCallout(model, snapshot) {
    if (!grooveCalloutEl || !model?.musicalitySummary) return;
    const mus = model.musicalitySummary;
    const resTurn = snapshot?.lastResolution?.turn ?? -1;
    if (mus.total <= 0 || resTurn < 1 || lastGrooveTurn === resTurn) return;
    lastGrooveTurn = resTurn;

    const parts = [];
    if (mus.variety > 0) parts.push(formatString(strings.battleGrooveVariety, { n: mus.variety }));
    if (mus.syncopation > 0) {
      parts.push(formatString(strings.battleGrooveSyncopation, { n: mus.syncopation }));
    }
    if (mus.consistency > 0) {
      parts.push(formatString(strings.battleGrooveConsistency, { n: mus.consistency }));
    }
    if (parts.length === 0) return;

    if (grooveTimerId !== null) {
      clearTimeout(grooveTimerId);
      grooveTimerId = null;
    }
    grooveCalloutEl.textContent = formatString(strings.battleGrooveCallout, {
      total: mus.total,
      parts: parts.join(' · '),
    });
    grooveCalloutEl.hidden = false;
    grooveCalloutEl.classList.remove('is-active');
    void grooveCalloutEl.offsetWidth;
    grooveCalloutEl.classList.add('is-active');
    grooveTimerId = setTimeout(() => {
      grooveCalloutEl.hidden = true;
      grooveCalloutEl.classList.remove('is-active');
      grooveTimerId = null;
    }, 2000);
  }

  function triggerRevealColumnFx(step) {
    if (!lastModel || !fxSlots[step]) return;
    const isReduced =
      reducedMotion ||
      (typeof document !== 'undefined' && document.documentElement?.dataset?.reducedMotion === 'true');
    if (isReduced) {
      if (step === gridSteps - 1) {
        triggerGrooveCallout(lastModel, lastSnapshot);
      }
      return;
    }

    const col = lastModel.columns?.[step];
    if (!col) return;
    const nowMs = typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now();
    const canPopTransient = nowMs - lastRevealFxTimeMs >= 340;
    const fx = fxSlots[step];
    if (canPopTransient) {
      lastRevealFxTimeMs = nowMs;
      if (fx.clearTimerId !== null) {
        clearTimeout(fx.clearTimerId);
        fx.clearTimerId = null;
      }

      if (col.shimmyTone) {
        fx.shimmyEl.className = `bt-col-shimmy ${col.shimmyTone === 'positive' ? 'is-positive' : 'is-negative'}`;
        fx.shimmyEl.hidden = false;
        void fx.shimmyEl.offsetWidth;
        fx.shimmyEl.classList.add('is-animating');
      }

      const calloutText =
        col.floatingCalloutText ||
        (col.netDelta > 0 ? `+${col.netDelta}` : col.netDelta < 0 ? `${col.netDelta}` : '');
      if (calloutText) {
        const hasSynergy = Array.isArray(col.calloutTags) && col.calloutTags.some((t) => t.tone === 'synergy');
        const toneClass =
          col.shimmyTone === 'negative'
            ? 'is-negative'
            : hasSynergy
              ? 'is-synergy'
              : 'is-positive';
        fx.floatEl.textContent = calloutText;
        fx.floatEl.className = `bt-col-float ${toneClass}`;
        fx.floatEl.hidden = false;
        void fx.floatEl.offsetWidth;
        fx.floatEl.classList.add('is-animating');
      }

      fx.clearTimerId = setTimeout(() => {
        fx.clearTimerId = null;
        fx.shimmyEl.hidden = true;
        fx.shimmyEl.classList.remove('is-animating', 'is-positive', 'is-negative');
        fx.floatEl.hidden = true;
        fx.floatEl.classList.remove('is-animating', 'is-positive', 'is-negative', 'is-synergy');
        fx.floatEl.textContent = '';
      }, 950);
    }

    if (step === gridSteps - 1) {
      triggerGrooveCallout(lastModel, lastSnapshot);
    }
  }

  function applySweepClashBadges(model, phase) {
    if (!model) return;
    const isReveal = phase === 'reveal';
    const isRevealOrEnd = isReveal || phase === 'match_over';
    for (let step = 0; step < gridSteps; step += 1) {
      const col = model.columns?.[step];
      const netOutcome = col && col.netA > 0 && col.netB === 0
        ? 'win'
        : col && col.netB > 0 && col.netA === 0
          ? 'loss'
          : col && col.netA > col.netB
            ? 'win'
            : col && col.netB > col.netA
              ? 'loss'
              : null;
      const reached = !isReveal || step <= maxRevealedStep;
      for (const lane of lanes) {
        const refs = cellMap[lane]?.[step];
        if (!refs) continue;
        const cellData = model.cells?.[lane]?.[step];
        if (isRevealOrEnd) {
          syncTokenBadge(
            refs.tokenYours,
            refs.halfYours,
            cellData?.revealTokenA ?? null,
            Boolean(reached && cellData?.revealBlockedA),
          );
          syncTokenBadge(
            refs.tokenTheirs,
            refs.halfTheirs,
            reached ? (cellData?.revealTokenB ?? null) : null,
            Boolean(reached && cellData?.revealBlockedB),
          );
        } else {
          syncTokenBadge(refs.tokenYours, refs.halfYours, cellData?.draftToken ?? null, false);
          syncTokenBadge(refs.tokenTheirs, refs.halfTheirs, null, false);
        }
        const showBlockedBadge = Boolean(isRevealOrEnd && reached && cellData?.revealBlockedA);
        const showClashBadge =
          Boolean(isRevealOrEnd && reached && netOutcome && cellData && cellData.revealClashA === netOutcome);
        const showAccentTieBadge =
          Boolean(isRevealOrEnd && reached && netOutcome === 'win' && !showClashBadge && col?.accentA > 0 && cellData?.revealTokenA === 'accent');

        if (showBlockedBadge) {
          refs.clashBadge.hidden = false;
          refs.clashBadge.dataset.result = 'blocked';
          refs.clashBadge.textContent = strings.battleClashBlockedBadge ?? '🛡 0-0';
        } else if (showClashBadge || showAccentTieBadge) {
          refs.clashBadge.hidden = false;
          refs.clashBadge.dataset.result = netOutcome;
          refs.clashBadge.textContent =
            netOutcome === 'win'
              ? col?.netA > 0 && col.netA !== 2
                ? `⚔+${col.netA}`
                : (strings.battleClashWinBadge ?? '⚔+2')
              : col?.netB > 0 && col.netB !== 2
                ? `⚔-${col.netB}`
                : (strings.battleClashLossBadge ?? '⚔-2');
        } else {
          refs.clashBadge.hidden = true;
          delete refs.clashBadge.dataset.result;
        }
      }
    }
  }

  function computePopSet(model, snapshot) {
    const phase = snapshot?.phase ?? 'idle';
    const turn = snapshot?.turn ?? 0;
    if (phase === 'idle' || phase === 'opening') {
      prevOppPattern = model.oppPattern;
      lastPopTurn = -1;
      activePopSteps = null;
      return;
    }
    if (phase === 'planning') {
      prevOppPattern = model.oppPattern;
      activePopSteps = null;
      return;
    }
    if ((phase === 'reveal' || phase === 'match_over') && turn !== lastPopTurn) {
      lastPopTurn = turn;
      const pops = new Set();
      if (prevOppPattern) {
        for (const lane of lanes) {
          const prevList = prevOppPattern[lane] ?? [];
          const nowList = model.oppPattern[lane] ?? [];
          for (const step of nowList) {
            if (!prevList.includes(step)) {
              pops.add(`${lane}:${step}`);
            }
          }
        }
      }
      activePopSteps = pops;
      prevOppPattern = model.oppPattern;
    }
  }

  function getReadLabelMap() {
    return {
      read: strings.battleReadEventRead,
      dodged: strings.battleReadEventDodged,
      caught: strings.battleReadEventCaught,
      calledIt: strings.battleReadEventCalledIt,
      blocked: strings.battleReadEventBlocked,
    };
  }

  function formatRoundBreakdown(res) {
    if (!res) return '';
    let clash = 0;
    let uncontested = 0;
    let synergy = 0;
    for (const col of res.columns ?? []) {
      clash += col.netA ?? 0;
      uncontested += col.uncontestedA ?? 0;
      synergy += col.synergyA ?? 0;
    }
    const musA = res.musicality?.A ?? { variety: 0, syncopation: 0, consistency: 0 };
    const groove = (musA.variety ?? 0) + (musA.syncopation ?? 0) + (musA.consistency ?? 0);
    const ruleId = res.ruleView?.id ?? null;
    const ruleBonus =
      (ruleId === 'showtime' || ruleId === 'showcase' || ruleId === 'call_response')
        ? (res.ruleView?.bonusByPlayer?.A ?? 0)
        : 0;
    const total = clash + uncontested + synergy + groove + ruleBonus;
    const parts = [
      formatString(strings.battleBreakdownClash, { n: clash }),
      formatString(strings.battleBreakdownOpen, { n: uncontested }),
      formatString(strings.battleBreakdownSynergy, { n: synergy }),
      formatString(strings.battleBreakdownGroove, {
        n: groove,
        v: musA.variety ?? 0,
        s: musA.syncopation ?? 0,
        c: musA.consistency ?? 0,
      }),
    ];
    if (ruleBonus > 0) {
      const bonusTmpl =
        ruleId === 'showcase'
          ? strings.battleShowcaseBreakdownBonus
          : ruleId === 'call_response'
            ? strings.battleCallResponseBreakdownBonus
            : strings.battleShowtimeBreakdownBonus;
      parts.push(formatString(bonusTmpl, { n: ruleBonus }));
    }
    if (
      res.ruleView?.id === 'showtime' &&
      Array.isArray(res.ruleView.ruleEvents) &&
      res.ruleView.ruleEvents.some((ev) => ev?.type === 'break_primed' && ev.player === 'A')
    ) {
      parts.push(strings.battleShowtimeBreakArmed);
    }
    return formatString(strings.battleRoundBreakdown, {
      turn: res.turn ?? 1,
      total,
      parts: parts.join(' · '),
    });
  }

  function formatColumnBreakdown(col) {
    if (!col) return '';
    const uiStep = col.step + 1;
    const ptsA = (col.netA ?? 0) + (col.uncontestedA ?? 0) + (col.synergyA ?? 0);
    const ptsB = (col.netB ?? 0) + (col.uncontestedB ?? 0) + (col.synergyB ?? 0);
    let head;
    if (ptsA > ptsB) {
      head = ptsB > 0
        ? formatString(strings.battleBreakdownYouWin, { ptsA, ptsB })
        : formatString(strings.battleBreakdownYouOnly, { ptsA });
    } else if (ptsB > ptsA) {
      head = ptsA > 0
        ? formatString(strings.battleBreakdownCpuWin, { ptsB, ptsA })
        : formatString(strings.battleBreakdownCpuOnly, { ptsB });
    } else if (ptsA > 0) {
      head = formatString(strings.battleBreakdownTieEach, { n: ptsA });
    } else {
      head = strings.battleBreakdownEvenPts;
    }

    const details = [];
    if (Array.isArray(col.beatingPairs) && col.beatingPairs.length > 0) {
      const pairTexts = col.beatingPairs.map(
        (p) =>
          `${laneLabel(p.winLane, strings)} ${strings.battleBreakdownBeatVerb} ${laneLabel(p.loseLane, strings)}`,
      );
      const clashTag =
        col.netA > 0
          ? `⚔+${col.netA}`
          : col.netB > 0
            ? `⚔ ${strings.battleCpuLabel} +${col.netB}`
            : '⚔ =';
      details.push(`${pairTexts.join(', ')} (${clashTag})`);
    } else if (col.netA > 0) {
      details.push(`⚔+${col.netA}`);
    } else if (col.netB > 0) {
      details.push(`⚔ ${strings.battleCpuLabel} +${col.netB}`);
    }

    if (col.uncontestedA > 0) details.push(`◦+${col.uncontestedA}`);
    if (col.uncontestedB > 0) details.push(`◦ ${strings.battleCpuLabel} +${col.uncontestedB}`);
    if (col.synergyA > 0) details.push(`★+${col.synergyA}`);
    if (col.synergyB > 0) details.push(`★ ${strings.battleCpuLabel} +${col.synergyB}`);
    if (col.blockedA && strings.battleBreakdownBlocked) details.push(strings.battleBreakdownBlocked);
    if (col.blockedB && strings.battleBreakdownOppBlocked) details.push(strings.battleBreakdownOppBlocked);
    if ((col.accentA ?? 0) > 0 && (col.accentB ?? 0) > 0) {
      if (strings.battleBreakdownAccentCanceled) details.push(strings.battleBreakdownAccentCanceled);
    } else if ((col.accentA ?? 0) > 0 && strings.battleBreakdownAccent) {
      details.push(formatString(strings.battleBreakdownAccent, { n: col.accentA }));
    } else if ((col.accentB ?? 0) > 0 && strings.battleBreakdownOppAccent) {
      details.push(formatString(strings.battleBreakdownOppAccent, { n: col.accentB }));
    }

    const readMap = getReadLabelMap();
    const playerReads = (col.readEvents ?? []).filter((ev) => ev.player === 'A');
    if (playerReads.length > 0) {
      details.push(playerReads.map((ev) => readMap[ev.type] ?? ev.label).join(' / '));
    }

    const summary = details.length > 0 ? `${head} — ${details.join(' · ')}` : head;
    return formatString(strings.battleColBreakdown, { step: uiStep, summary });
  }

  function renderCounterHighlights(model, snapshot, cursor) {
    const phase = snapshot?.phase ?? 'idle';
    const focusStep = Number.isInteger(hoverStep)
      ? hoverStep
      : cursor && Number.isInteger(cursor.step)
        ? cursor.step
        : null;
    const activePlanning = phase === 'planning' && focusStep !== null && Boolean(model?.columns?.[focusStep]);

    const activeCounterLanes = new Set();
    for (const lane of lanes) {
      for (let step = 0; step < gridSteps; step += 1) {
        const cellData = model?.cells?.[lane]?.[step];
        const refs = cellMap[lane][step];
        const showHint =
          activePlanning &&
          step === focusStep &&
          Boolean(cellData?.isCounterHintTarget) &&
          !cellData?.hasYours;
        refs.btn.dataset.counterHint = showHint ? 'true' : 'false';
        if (showHint) {
          activeCounterLanes.add(lane);
        }
      }
    }

    for (const lane of lanes) {
      rpsBadgeMap[lane]?.classList.toggle('is-counter-active', activeCounterLanes.has(lane));
    }
  }

  function setDockStatusText(text, isActive) {
    if (!threatTextEl) return;
    threatTextEl.textContent = text;
    threatTextEl.title = text;
    threatTextEl.classList.toggle('is-active', Boolean(isActive));
  }

  function renderDockStatus(model, snapshot, cursor) {
    if (!threatTextEl) return;
    const phase = snapshot?.phase ?? 'idle';
    const lastRes = snapshot?.lastResolution ?? null;

    if (phase === 'idle') {
      setDockStatusText(strings.battleDockIdlePrompt, false);
      return;
    }

    if (phase === 'opening') {
      setDockStatusText(strings.battleDockOpeningPrompt, false);
      return;
    }

    if (phase === 'reveal' || phase === 'match_over') {
      if (Number.isInteger(hoverStep) && lastRes && model?.columns?.[hoverStep]) {
        setDockStatusText(formatColumnBreakdown(model.columns[hoverStep]), true);
        return;
      }
      if (lastRes) {
        setDockStatusText(formatRoundBreakdown(lastRes), true);
        return;
      }
    }

    // Planning phase: hovering a resolved verdict slot shows prior column breakdown
    if (hoverSource === 'verdict' && Number.isInteger(hoverStep) && lastRes && model?.columns?.[hoverStep]) {
      setDockStatusText(formatColumnBreakdown(model.columns[hoverStep]), true);
      return;
    }

    const targetCols = Array.isArray(snapshot?.announcedTargetColumns)
      ? snapshot.announcedTargetColumns
      : [];
    const targetWarn =
      phase === 'planning' && targetCols.length > 0
        ? formatString(strings.battleTargetColWarning, {
            steps: targetCols.map((s) => s + 1).join(', '),
          })
        : '';

    const showtimeRule = snapshot?.ruleView?.id === 'showtime' ? snapshot.ruleView : null;
    const modeRule = snapshot?.ruleView ?? model?.ruleView ?? null;
    const modeHint = computeModeDockHint({
      phase,
      model,
      snapshot,
      lanes,
      strings,
    });

    const focusStep = Number.isInteger(hoverStep)
      ? hoverStep
      : cursor && Number.isInteger(cursor.step)
        ? cursor.step
        : null;

    if (focusStep === null || !model?.columns?.[focusStep]) {
      const prompt = targetWarn || modeHint || strings.battleThreatPrompt;
      setDockStatusText(prompt, Boolean(targetWarn || modeHint));
      return;
    }

    const col = model.columns[focusStep];
    const uiStep = focusStep + 1;
    if (!col.threatSightlines || col.threatSightlines.length === 0) {
      if (targetWarn) {
        setDockStatusText(targetWarn, true);
      } else if (
        modeHint &&
        (col.isFillZone ||
          col.isBreakZone ||
          col.isHotBeat ||
          col.isCardTarget ||
          col.isAnswerTarget ||
          (modeRule?.id === 'call_response' &&
            ((modeRule.isAnswerRound && focusStep >= 8) || (!modeRule.isAnswerRound && focusStep < 8))) ||
          ((showtimeRule?.A?.breakPrimed ?? showtimeRule?.breakPrimed?.A) && uiStep === 1))
      ) {
        setDockStatusText(modeHint, true);
      } else {
        setDockStatusText(formatString(strings.battleNoThreatLine, { step: uiStep }), false);
      }
      return;
    }

    const parts = col.threatSightlines.map((s) =>
      formatString(strings.battleThreatLine, {
        step: uiStep,
        oppLane: laneLabel(s.oppLane, strings),
        counterLane: laneLabel(s.counterLane, strings),
        cost: s.cost,
      }),
    );
    setDockStatusText(targetWarn ? `${targetWarn} · ${parts.join(' · ')}` : parts.join(' · '), true);
  }

  function update(model, snapshot, cursor) {
    lastModel = model;
    lastSnapshot = snapshot;
    lastCursor = cursor;
    computePopSet(model, snapshot);

    const activeStep = snapshot?.step ?? -1;
    const phase = snapshot?.phase ?? 'idle';
    if (phase !== prevPhase) {
      if (prevPhase === 'reveal' && (phase === 'planning' || phase === 'match_over')) {
        triggerGrooveCallout(model, snapshot);
      }
      if (phase === 'idle' || phase === 'opening') {
        lastRevealFxKey = '';
        lastGrooveTurn = -1;
        hideGrooveCallout();
        clearRevealFxSlots();
      } else if (phase === 'planning') {
        lastRevealFxKey = '';
        clearRevealFxSlots();
      }
      if ((phase === 'reveal' || phase === 'match_over') && hoverSource !== 'verdict') {
        hoverStep = null;
        hoverSource = null;
      }
      prevPhase = phase;
    }
    const hasResolution = Boolean(snapshot?.lastResolution);
    const isRevealOrEnd = phase === 'reveal' || phase === 'match_over';
    const isEditable =
      phase === 'planning' &&
      !snapshot?.locked?.A &&
      !snapshot?.submissionInFlight &&
      !snapshot?.paused;

    const verdictRow = verdictRowEl ?? verdictStripEl?.parentElement;
    verdictRow?.classList.toggle('is-quiet', !hasResolution);
    const gridMatrixEl = elements.gridMatrixEl ?? stepHeadersEl?.closest?.('.bt-grid-matrix') ?? null;
    if (gridMatrixEl) {
      gridMatrixEl.classList.toggle('is-call-response', Boolean(model.isCallResponse));
      gridMatrixEl.classList.toggle('is-answer-round', Boolean(model.isAnswerRound));
    }

    const readLabelMap = getReadLabelMap();

    for (let step = 0; step < gridSteps; step += 1) {
      const col = model.columns[step];
      const hdrRef = stepHdrRefs[step];
      const { hdr, synSpan, targetSpan } = hdrRef;
      const showSyn = col.ownSynergyValue > 0;
      synSpan.hidden = !showSyn;
      targetSpan.hidden = !col.isTargetColumn;
      hdr.classList.toggle('is-target-col', Boolean(col.isTargetColumn));
      hdr.classList.toggle('is-active-col', step === activeStep);
      hdr.classList.toggle('has-synergy', showSyn);
      const isFillZone = Boolean(col.isFillZone);
      const isBreakZone = Boolean(col.isBreakZone);
      const isZoneSpan = isFillZone || isBreakZone;
      hdr.classList.toggle('is-fill-zone', isFillZone);
      hdr.classList.toggle('is-break-zone', isBreakZone);
      hdr.classList.toggle('is-zone-start', isZoneSpan && step === 12);
      hdr.classList.toggle('is-zone-end', isZoneSpan && step === 15);
      hdr.classList.toggle('is-hot-beat', Boolean(col.isHotBeat));
      hdr.classList.toggle('is-hot-start', Boolean(col.isHotBeatStart));
      hdr.classList.toggle('is-hot-end', Boolean(col.isHotBeatEnd));
      hdr.classList.toggle('is-card-target', Boolean(col.isCardTarget));
      hdr.classList.toggle('is-answer-target', Boolean(col.isAnswerTarget));
      if (model.isCallResponse && (step === 0 || step === 8)) {
        hdr.dataset.dividerLabel =
          step === 0
            ? strings.battleCallResponseDividerCall
            : strings.battleCallResponseDividerAnswer;
      } else {
        delete hdr.dataset.dividerLabel;
      }

      if (fxSlots[step]) {
        fxSlots[step].slot.classList.toggle('is-target-col', Boolean(col.isTargetColumn));
        fxSlots[step].targetRail.hidden = !col.isTargetColumn;
      }

      const titleParts = [];
      if (model.isCallResponse) {
        titleParts.push(
          step < 8 ? strings.battleCallResponseDividerCall : strings.battleCallResponseDividerAnswer,
        );
      }
      if (col.isTargetColumn) titleParts.push(strings.battleTargetColLabel);
      if (showSyn) {
        titleParts.push(
          formatString(strings.battleSynergySparkTitle, { value: col.ownSynergyValue }),
        );
      }
      hdr.title = titleParts.join(' · ');

      const v = verdictEls[step];
      v.slot.classList.toggle('is-win-a', hasResolution && col.verdict === 'A');
      v.slot.classList.toggle('is-win-b', hasResolution && col.verdict === 'B');
      v.slot.classList.toggle('is-swept', phase === 'reveal' && step === activeStep);
      v.slot.dataset.resolved = hasResolution ? 'true' : 'false';
      v.slot.dataset.provenance = hasResolution ? col.provenanceLabel : '';

      if (!hasResolution) {
        v.slot.removeAttribute('tabindex');
        v.slot.removeAttribute('role');
        v.provSpan.textContent = '·';
        v.badgeSpan.hidden = true;
        v.badgeSpan.textContent = '';
        v.slot.title = '';
        v.slot.removeAttribute('aria-label');
      } else {
        v.slot.tabIndex = 0;
        v.slot.setAttribute('role', 'button');
        const ptsA = (col.netA ?? 0) + (col.uncontestedA ?? 0) + (col.synergyA ?? 0);
        const ptsB = (col.netB ?? 0) + (col.uncontestedB ?? 0) + (col.synergyB ?? 0);
        const diff = ptsA - ptsB;

        let chipText = '=';
        if (col.verdict === 'A') {
          chipText = `▲ +${diff > 0 ? diff : ptsA}`;
        } else if (col.verdict === 'B') {
          chipText = `▼ -${diff < 0 ? -diff : ptsB}`;
        }
        v.provSpan.textContent = chipText;

        const playerReadEvents = col.readEvents.filter((ev) => ev.player === 'A');
        const stepTitle = formatString(strings.battleStepLabel, { step: step + 1 });
        const provText = col.provenanceLabel || '=';

        if (playerReadEvents.length > 0) {
          const readText = playerReadEvents
            .map((ev) => readLabelMap[ev.type] ?? ev.label)
            .join(' / ');
          v.badgeSpan.hidden = false;
          v.badgeSpan.textContent = readText;
          const verdictSummary = `${stepTitle}: ${provText} — ${readText}`;
          v.slot.title = verdictSummary;
          v.slot.setAttribute('aria-label', verdictSummary);
        } else if (col.netA > 0 || col.netB > 0) {
          v.badgeSpan.hidden = false;
          v.badgeSpan.textContent = '⚔';
          const verdictSummary = `${stepTitle}: ${provText}`;
          v.slot.title = verdictSummary;
          v.slot.setAttribute('aria-label', verdictSummary);
        } else if (col.synergyA > 0 || col.synergyB > 0) {
          v.badgeSpan.hidden = false;
          v.badgeSpan.textContent = '★';
          const verdictSummary = `${stepTitle}: ${provText}`;
          v.slot.title = verdictSummary;
          v.slot.setAttribute('aria-label', verdictSummary);
        } else {
          v.badgeSpan.hidden = true;
          v.badgeSpan.textContent = '';
          const verdictSummary = `${stepTitle}: ${provText}`;
          v.slot.title = col.provenanceLabel ? verdictSummary : '';
          v.slot.setAttribute('aria-label', verdictSummary);
        }
      }
    }

    for (const lane of lanes) {
      const rowCells = model.cells[lane];
      for (let step = 0; step < gridSteps; step += 1) {
        const cellData = rowCells[step];
        const refs = cellMap[lane][step];
        const {
          btn,
          halfYours,
          halfTheirs,
          yoursSvg,
          theirsSvg,
          muteSlash,
          draftTag,
          hoverTag,
          tokenYours,
          tokenTheirs,
          guideDot,
        } = refs;

        const isSlidAway = cellData.slidAwayDir === -1 || cellData.slidAwayDir === 1;
        const showAddPreview =
          isEditable && !cellData.hasYours && !cellData.isDraftMuted && !isSlidAway;

        btn.dataset.state = cellData.state;
        btn.dataset.editable = isEditable ? 'true' : 'false';
        btn.dataset.affordable = showAddPreview ? (cellData.canAffordAdd ? 'true' : 'false') : '';
        btn.dataset.target = cellData.isTargetColumn ? 'true' : 'false';
        const isCursor = Boolean(cursor && cursor.lane === lane && cursor.step === step);
        btn.dataset.cursor = isCursor ? 'true' : 'false';
        btn.classList.toggle('is-cursor', isCursor);
        btn.classList.toggle('is-target-col', Boolean(cellData.isTargetColumn));
        btn.classList.toggle('is-active-col', step === activeStep);
        btn.classList.toggle('is-fill-zone', Boolean(cellData.isFillZone));
        btn.classList.toggle('is-break-zone', Boolean(cellData.isBreakZone));
        btn.classList.toggle('is-hot-beat', Boolean(cellData.isHotBeat));
        btn.classList.toggle('is-card-target', Boolean(cellData.isCardTarget));
        btn.classList.toggle('is-answer-target', Boolean(cellData.isAnswerTarget));
        if (guideDot) {
          const showDot = Boolean(cellData.isAnswerTarget);
          guideDot.hidden = !showDot;
          guideDot.classList.toggle('is-varied-hint', showDot && Boolean(cellData.isAnswerVariedLane));
        }
        btn.setAttribute('aria-disabled', isEditable ? 'false' : 'true');

        const showYours = cellData.hasYours || cellData.isDraftMuted || isSlidAway;
        setSvgVisible(yoursSvg, showYours);
        setSvgVisible(theirsSvg, cellData.hasTheirs);
        muteSlash.hidden = !cellData.isDraftMuted;

        btn.dataset.slideFrom =
          cellData.slidFromDir === -1 ? 'left' : cellData.slidFromDir === 1 ? 'right' : '';
        btn.dataset.slideAway =
          cellData.slidAwayDir === -1 ? 'left' : cellData.slidAwayDir === 1 ? 'right' : '';

        if (cellData.isDraftAdded) {
          btn.dataset.draft = 'added';
          draftTag.hidden = false;
          draftTag.textContent = `${cellData.draftCost}⚡`;
        } else if (cellData.isDraftSlid) {
          btn.dataset.draft = 'slid';
          draftTag.hidden = false;
          draftTag.textContent =
            cellData.slidFromDir === -1 ? '→' : cellData.slidFromDir === 1 ? '←' : '↔';
        } else if (cellData.isDraftMuted) {
          btn.dataset.draft = 'muted';
          draftTag.hidden = false;
          draftTag.textContent = '0';
        } else if (isSlidAway) {
          btn.dataset.draft = '';
          draftTag.hidden = false;
          draftTag.textContent = cellData.slidAwayDir === 1 ? '→' : '←';
        } else {
          btn.dataset.draft = '';
          draftTag.hidden = true;
          draftTag.textContent = '';
        }

        hoverTag.hidden = !showAddPreview;
        if (showAddPreview) {
          hoverTag.textContent = cellData.canAffordAdd ? `${cellData.addCost}⚡` : '✕';
        }

        const clashRole = isRevealOrEnd && cellData.revealClashRole ? cellData.revealClashRole : '';
        btn.dataset.clashRole = clashRole;
        halfYours.dataset.clashHalf =
          isRevealOrEnd && cellData.revealClashA ? cellData.revealClashA : '';
        halfTheirs.dataset.clashHalf =
          isRevealOrEnd && cellData.revealClashB ? cellData.revealClashB : '';

        const isPop = Boolean(activePopSteps && activePopSteps.has(`${lane}:${step}`));
        btn.dataset.oppPop = isPop ? 'true' : 'false';

        const stateLabel =
          cellData.state === 'both'
            ? strings.battleCellStateBoth
            : cellData.state === 'yours'
              ? strings.battleCellStateYours
              : cellData.state === 'theirs'
                ? strings.battleCellStateTheirs
                : strings.battleCellStateEmpty;
        const descParts = [
          formatString(strings.battleCellAriaLabel, {
            lane: laneLabel(lane, strings),
            step: step + 1,
            state: stateLabel,
          }),
        ];
        if (cellData.isDraftAdded) {
          descParts.push(formatString(strings.battleCellDraftAdded, { cost: cellData.draftCost }));
        }
        if (cellData.isDraftSlid) descParts.push(strings.battleCellDraftSlid);
        if (isSlidAway && Number.isInteger(cellData.slidToStep)) {
          descParts.push(formatString(strings.battleCellDraftSlidTo, { step: cellData.slidToStep + 1 }));
        }
        if (cellData.isDraftMuted) descParts.push(strings.battleCellDraftMuted);
        if (!isRevealOrEnd && cellData.draftToken === 'accent') descParts.push(strings.battleCellDraftAccent);
        if (!isRevealOrEnd && cellData.draftToken === 'shield') descParts.push(strings.battleCellDraftShield);
        if (isRevealOrEnd && cellData.revealBlockedA) descParts.push(strings.battleCellRevealBlocked);
        if (isRevealOrEnd && cellData.revealClashA === 'win') descParts.push(strings.battleCellClashWin);
        if (isRevealOrEnd && cellData.revealClashA === 'loss') descParts.push(strings.battleCellClashLoss);
        if (cellData.isTargetColumn) descParts.push(strings.battleTargetColLabel);
        btn.setAttribute('aria-label', descParts.join(', '));
      }
    }

    const curTurn = snapshot?.turn ?? 0;
    if (phase === 'reveal') {
      if (curTurn !== lastRevealedTurn) {
        lastRevealedTurn = curTurn;
        maxRevealedStep = activeStep >= 0 ? activeStep : -1;
      } else if (activeStep > maxRevealedStep) {
        maxRevealedStep = activeStep;
      }
    } else if (phase === 'match_over') {
      maxRevealedStep = gridSteps - 1;
    } else {
      lastRevealedTurn = -1;
      maxRevealedStep = -1;
    }

    applySweepClashBadges(model, phase);
    renderCounterHighlights(model, snapshot, cursor);
    renderDockStatus(model, snapshot, cursor);

    if (phase === 'reveal' && activeStep >= 0 && activeStep < gridSteps) {
      const fxKey = `${curTurn}:${activeStep}`;
      if (fxKey !== lastRevealFxKey) {
        lastRevealFxKey = fxKey;
        triggerRevealColumnFx(activeStep);
      }
    }
  }

  function setPlayhead(stepFloat, phase) {
    if (!playheadEl || !playheadOverlayEl) return;
    if (!Number.isFinite(stepFloat) || stepFloat < 0 || phase === 'idle') {
      playheadEl.hidden = true;
      return;
    }
    if (overlayWidthPx <= 0) {
      overlayWidthPx = playheadOverlayEl.clientWidth;
    }
    playheadEl.hidden = false;
    const clamped = Math.max(0, Math.min(gridSteps, stepFloat));
    const xPx = (clamped / gridSteps) * overlayWidthPx;
    playheadOverlayEl.style.setProperty('--playhead-x', `${xPx.toFixed(2)}px`);

    if (phase === 'reveal' && lastModel) {
      const sweepStep = Math.min(gridSteps - 1, Math.max(0, Math.floor(clamped)));
      if (sweepStep > maxRevealedStep) {
        maxRevealedStep = sweepStep;
        applySweepClashBadges(lastModel, phase);
      }
      const fxKey = `${lastSnapshot?.turn ?? 0}:${sweepStep}`;
      if (fxKey !== lastRevealFxKey) {
        lastRevealFxKey = fxKey;
        triggerRevealColumnFx(sweepStep);
      }
    }
  }

  function setReducedMotion(enabled) {
    reducedMotion = Boolean(enabled);
    if (reducedMotion) {
      clearRevealFxSlots();
    }
  }

  function setHoverStep(step, source = 'grid') {
    const normalized = Number.isInteger(step) && step >= 0 && step < gridSteps ? step : null;
    const nextSource = normalized !== null ? source : null;
    if (normalized === hoverStep && nextSource === hoverSource) return;
    hoverStep = normalized;
    hoverSource = nextSource;
    if (lastModel) {
      renderCounterHighlights(lastModel, lastSnapshot, lastCursor);
      renderDockStatus(lastModel, lastSnapshot, lastCursor);
    }
  }

  function getCellElement(lane, step) {
    return cellMap[lane]?.[step]?.btn ?? null;
  }

  function focusCell(lane, step) {
    const el = getCellElement(lane, step);
    if (el && typeof el.focus === 'function') {
      el.focus();
    }
  }

  function clearDropTarget() {
    if (dropTargetRef) {
      dropTargetRef.classList.remove('is-drop-target');
      dropTargetRef = null;
    }
  }

  function setDropTarget(lane, step) {
    clearDropTarget();
    const el = getCellElement(lane, step);
    if (el) {
      el.classList.add('is-drop-target');
      dropTargetRef = el;
    }
  }

  function destroy() {
    hideGrooveCallout();
    clearRevealFxSlots();
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    } else if (typeof globalThis.removeEventListener === 'function') {
      globalThis.removeEventListener('resize', updateOverlayWidth);
    }
  }

  return {
    update,
    setPlayhead,
    setHoverStep,
    setReducedMotion,
    getCellElement,
    focusCell,
    setDropTarget,
    clearDropTarget,
    destroy,
  };
}
