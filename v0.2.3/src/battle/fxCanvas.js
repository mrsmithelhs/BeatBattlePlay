/**
 * Pooled `<canvas>` Reveal FX Overlay (`site/src/battle/fxCanvas.js`).
 *
 * - Pre-allocates a fixed pool of 128 particle objects once at creation (zero per-frame/per-burst allocations).
 * - Coalesces clash/read bursts per beat (`beat 0..3`, max 1 burst per beat) with a >= 340 ms hard cooldown (<= 3 Hz).
 * - DPR-scaled (capped <= 2) via ResizeObserver with zero layout reads inside `renderFrame`.
 * - Respects OS `prefers-reduced-motion: reduce` and the persisted UI `bb:reduced-motion:v1` toggle.
 */

import { DEFAULT_GRID_STEPS, STEPS_PER_BEAT } from '../config.js';
import { getStrings } from '../strings.js';
import { safeStorage } from '../ui/safeStorage.js';
import {
  formatCallResponseRuleCallout,
  formatShowcaseRuleCallout,
  formatShowtimeRuleCallout,
} from './gridModel.js';

export const FX_POOL_SIZE = 128;
export const FX_MIN_BURST_COOLDOWN_MS = 340;
export const FX_MIN_BURST_COOLDOWN_SEC = FX_MIN_BURST_COOLDOWN_MS / 1000;
export const FX_PARTICLES_PER_BURST = 12;
export const FX_MAX_DPR = 2;
export const REDUCED_MOTION_KEY = 'bb:reduced-motion:v1';

const BURST_COS = new Float32Array(FX_PARTICLES_PER_BURST);
const BURST_SIN = new Float32Array(FX_PARTICLES_PER_BURST);
const BURST_SPEED_SCALE = new Float32Array(FX_PARTICLES_PER_BURST);
for (let i = 0; i < FX_PARTICLES_PER_BURST; i += 1) {
  const angle = (i / FX_PARTICLES_PER_BURST) * Math.PI * 2 + 0.18;
  BURST_COS[i] = Math.cos(angle);
  BURST_SIN[i] = Math.sin(angle);
  BURST_SPEED_SCALE[i] = 0.65 + (i % 3) * 0.28;
}

const DARK_PALETTE = ['#22d3ee', '#ec4899', '#f59e0b', '#4ade80'];
const LIGHT_PALETTE = ['#0284c7', '#db2777', '#d97706', '#15803d'];

/**
 * Loads the explicit user reduced-motion preference from `safeStorage` (`bb:reduced-motion:v1`).
 * @param {object} [storage]
 * @returns {boolean}
 */
export function loadReducedMotionPref(storage = safeStorage) {
  if (!storage || typeof storage.getItem !== 'function') return false;
  try {
    const raw = storage.getItem(REDUCED_MOTION_KEY);
    return raw === 'true' || raw === '1' || raw === 'reduce';
  } catch {
    return false;
  }
}

/**
 * Saves the explicit user reduced-motion preference to `safeStorage` (`bb:reduced-motion:v1`).
 * @param {object} [storage]
 * @param {boolean} enabled
 * @returns {{ reducedMotion: boolean, persisted: boolean }}
 */
export function saveReducedMotionPref(storage = safeStorage, enabled = false) {
  const reducedMotion = Boolean(enabled);
  let persisted = false;
  if (storage && typeof storage.setItem === 'function') {
    try {
      persisted = Boolean(storage.setItem(REDUCED_MOTION_KEY, reducedMotion ? 'true' : 'false'));
    } catch {
      persisted = false;
    }
  }
  return { reducedMotion, persisted };
}

function getColumnEventInfo(col, readEvents, step, ruleView = null) {
  let hasRead = false;
  let hasCaught = false;
  let hasBlockedRead = false;
  if (Array.isArray(readEvents)) {
    for (let i = 0; i < readEvents.length; i += 1) {
      const ev = readEvents[i];
      if (!ev || ev.step !== step || ev.player !== 'A') continue;
      if (ev.type === 'blocked') {
        hasBlockedRead = true;
      } else if (ev.type === 'read' || ev.type === 'calledIt' || ev.type === 'dodged') {
        hasRead = true;
      } else if (ev.type === 'caught') {
        hasCaught = true;
      }
    }
  }
  let modeCallout = null;
  let modeTone = -1;
  if (ruleView?.id === 'showtime' && Array.isArray(ruleView.ruleEvents)) {
    const strings = getStrings();
    for (let i = 0; i < ruleView.ruleEvents.length; i += 1) {
      const ev = ruleView.ruleEvents[i];
      if (!ev || ev.player !== 'A') continue;
      if (ev.type === 'drop_cashed' && (ev.steps?.[0] ?? 0) === step) {
        modeCallout = formatShowtimeRuleCallout(ev, strings);
        modeTone = 2;
        break;
      }
      if (ev.type === 'break_primed' && (ev.step ?? 12) === step) {
        modeCallout = formatShowtimeRuleCallout(ev, strings);
        modeTone = 0;
      } else if (
        ev.type === 'fill_bonus' &&
        Array.isArray(ev.steps) &&
        ev.steps.includes(step) &&
        !modeCallout
      ) {
        modeCallout = formatShowtimeRuleCallout(ev, strings);
        modeTone = 2;
      }
    }
  } else if (ruleView?.id === 'showcase' && Array.isArray(ruleView.ruleEvents)) {
    const strings = getStrings();
    for (let i = 0; i < ruleView.ruleEvents.length; i += 1) {
      const ev = ruleView.ruleEvents[i];
      if (!ev || ev.player !== 'A') continue;
      if (ev.type === 'card_completed' && (ev.steps?.[0] ?? 0) === step) {
        modeCallout = formatShowcaseRuleCallout(ev, strings);
        modeTone = 2;
        break;
      }
      if (
        ev.type === 'hot_beat_bonus' &&
        Array.isArray(ev.steps) &&
        ev.steps.includes(step) &&
        !modeCallout
      ) {
        modeCallout = formatShowcaseRuleCallout(ev, strings);
        modeTone = 0;
      }
    }
  } else if (ruleView?.id === 'call_response' && Array.isArray(ruleView.ruleEvents)) {
    const strings = getStrings();
    for (let i = 0; i < ruleView.ruleEvents.length; i += 1) {
      const ev = ruleView.ruleEvents[i];
      if (!ev || ev.player !== 'A') continue;
      if (ev.type === 'answer_bonus') {
        const triggerStep =
          (Array.isArray(ev.variedSteps) && Number.isInteger(ev.variedSteps[0])
            ? ev.variedSteps[0]
            : null) ??
          (Array.isArray(ev.matchedSteps) && Number.isInteger(ev.matchedSteps[0])
            ? ev.matchedSteps[0]
            : 8);
        if (triggerStep === step) {
          modeCallout = formatCallResponseRuleCallout(ev, strings);
          modeTone = ev.quality === 'answered' ? 2 : 0;
          break;
        }
      }
    }
  }
  const blockedA = Boolean(col?.blockedA) || hasBlockedRead;
  const blockedB = Boolean(col?.blockedB);
  const netAccent = (col?.accentA ?? 0) - (col?.accentB ?? 0);
  const netA = col?.netA ?? 0;
  const netB = col?.netB ?? 0;
  const synA = col?.synergyA ?? 0;

  if (modeCallout) {
    return { toneIdx: modeTone, calloutText: modeCallout };
  }
  if (netB > 0) {
    return {
      toneIdx: 1,
      calloutText: blockedB && !blockedA ? 'BLOCKED!' : null,
    }; // loss / magenta
  }
  if (blockedA || blockedB) {
    return { toneIdx: 3, calloutText: 'BLOCKED!' };
  }
  if (netAccent > 0 && netB === 0) {
    return { toneIdx: 2, calloutText: '+1 ACCENT' };
  }
  if (netA > 0 || (hasRead && netB === 0)) {
    return { toneIdx: 0, calloutText: null }; // win / cyan
  }
  if (hasCaught) {
    return { toneIdx: 1, calloutText: null }; // loss / magenta
  }
  if (synA > 0) {
    return { toneIdx: 2, calloutText: null }; // synergy / amber
  }
  return { toneIdx: -1, calloutText: null };
}

/**
 * Creates a pooled `<canvas>` particle overlay layered over the 3 x 16 grid.
 *
 * @param {HTMLCanvasElement | null} canvasEl
 * @param {{
 *   userReducedMotion?: boolean,
 *   theme?: 'dark' | 'light',
 *   gridSteps?: number,
 *   getDevicePixelRatio?: () => number,
 *   matchMediaFn?: (query: string) => { matches: boolean, addEventListener?: Function, removeEventListener?: Function } | null,
 *   ResizeObserverCtor?: typeof ResizeObserver | null,
 * }} [options]
 */
export function createFxCanvasOverlay(canvasEl, options = {}) {
  const gridSteps =
    Number.isInteger(options.gridSteps) && options.gridSteps > 0
      ? options.gridSteps
      : DEFAULT_GRID_STEPS;
  const getDpr =
    typeof options.getDevicePixelRatio === 'function'
      ? options.getDevicePixelRatio
      : () => (typeof globalThis.devicePixelRatio === 'number' ? globalThis.devicePixelRatio : 1);
  const matchMediaFn =
    typeof options.matchMediaFn === 'function'
      ? options.matchMediaFn
      : typeof globalThis.matchMedia === 'function'
        ? (q) => globalThis.matchMedia(q)
        : null;
  const ResizeObserverImpl =
    options.ResizeObserverCtor !== undefined
      ? options.ResizeObserverCtor
      : typeof globalThis.ResizeObserver === 'function'
        ? globalThis.ResizeObserver
        : null;

  const ctx = canvasEl && typeof canvasEl.getContext === 'function' ? canvasEl.getContext('2d') : null;

  // Allocate fixed 128-particle pool ONCE at creation.
  const pool = new Array(FX_POOL_SIZE);
  for (let i = 0; i < FX_POOL_SIZE; i += 1) {
    pool[i] = {
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 0.4,
      size: 4,
      colorIdx: 0,
      shape: i % 3,
    };
  }
  let nextWriteIdx = 0;
  let activeCount = 0;
  const activeCallout = {
    active: false,
    text: '',
    x: 0,
    y: 0,
    life: 0,
    maxLife: 0.55,
    colorIdx: 0,
  };
  let lastCalloutText = null;

  let widthPx = 0;
  let heightPx = 0;
  let dpr = 1;
  let palette = options.theme === 'light' ? LIGHT_PALETTE : DARK_PALETTE;
  let userReducedMotion = Boolean(options.userReducedMotion);
  let osMediaQuery = null;
  let dprMediaQuery = null;
  const handleDprChange = () => {
    if (canvasEl) {
      syncCanvasSize(canvasEl.clientWidth || widthPx, canvasEl.clientHeight || heightPx);
    }
    armDprWatcher();
  };
  function armDprWatcher() {
    if (dprMediaQuery) {
      if (typeof dprMediaQuery.removeEventListener === 'function') {
        dprMediaQuery.removeEventListener('change', handleDprChange);
      } else if (typeof dprMediaQuery.removeListener === 'function') {
        dprMediaQuery.removeListener(handleDprChange);
      }
      dprMediaQuery = null;
    }
    if (!canvasEl || !matchMediaFn) return;
    const curDpr = Math.min(FX_MAX_DPR, Math.max(1, Number(getDpr()) || 1));
    try {
      const mq = matchMediaFn(`(resolution: ${curDpr}dppx)`);
      if (mq) {
        dprMediaQuery = mq;
        if (typeof mq.addEventListener === 'function') {
          mq.addEventListener('change', handleDprChange);
        } else if (typeof mq.addListener === 'function') {
          mq.addListener(handleDprChange);
        }
      }
    } catch {
      dprMediaQuery = null;
    }
  }
  armDprWatcher();
  let osReducedMotion = false;
  const onReducedMotionChange =
    typeof options.onReducedMotionChange === 'function' ? options.onReducedMotionChange : null;

  // Per-beat grouping & >= 340 ms rate limit state (zero per-burst allocation).
  let burstTurn = -1;
  const burstBeatsForTurn = new Uint8Array(4);
  let lastBurstTimeSec = -Infinity;
  let lastAcceptedBurstClockSec = -Infinity;
  let lastRenderTimeSec = null;
  let totalBurstsFired = 0;
  let totalBurstsSuppressed = 0;
  let lastSkipReason = null;
  let hasCanvasPixels = false;

  function isReducedMotion() {
    return osReducedMotion || userReducedMotion;
  }

  function clearCanvasPixels() {
    if (ctx && widthPx > 0 && heightPx > 0) {
      ctx.clearRect(0, 0, widthPx * dpr, heightPx * dpr);
    } else if (ctx && canvasEl) {
      ctx.clearRect(0, 0, canvasEl.width || 0, canvasEl.height || 0);
    }
    hasCanvasPixels = false;
  }

  function clear() {
    for (let i = 0; i < FX_POOL_SIZE; i += 1) {
      pool[i].active = false;
    }
    activeCount = 0;
    activeCallout.active = false;
    activeCallout.text = '';
    lastRenderTimeSec = null;
    clearCanvasPixels();
  }

  function resetTurnTracking() {
    burstTurn = -1;
    burstBeatsForTurn.fill(0);
  }

  function resetClock() {
    lastBurstTimeSec = -Infinity;
    lastAcceptedBurstClockSec = -Infinity;
    lastRenderTimeSec = null;
  }

  function syncCanvasSize(nextW, nextH) {
    const safeW = Number.isFinite(nextW) && nextW > 0 ? Math.floor(nextW) : 0;
    const safeH = Number.isFinite(nextH) && nextH > 0 ? Math.floor(nextH) : 0;
    const safeDpr = Math.min(FX_MAX_DPR, Math.max(1, Number(getDpr()) || 1));
    if (safeW === widthPx && safeH === heightPx && safeDpr === dpr) {
      return;
    }
    widthPx = safeW;
    heightPx = safeH;
    dpr = safeDpr;
    if (canvasEl && safeW > 0 && safeH > 0) {
      canvasEl.width = Math.round(safeW * safeDpr);
      canvasEl.height = Math.round(safeH * safeDpr);
    }
  }

  if (canvasEl) {
    syncCanvasSize(canvasEl.clientWidth || 0, canvasEl.clientHeight || 0);
  }

  let resizeObserver = null;
  const handleResize = () => {
    if (canvasEl) {
      syncCanvasSize(canvasEl.clientWidth || 0, canvasEl.clientHeight || 0);
    }
  };
  if (canvasEl && ResizeObserverImpl) {
    resizeObserver = new ResizeObserverImpl((entries) => {
      const entry = entries && entries[0];
      if (entry?.contentRect) {
        syncCanvasSize(entry.contentRect.width, entry.contentRect.height);
      } else {
        handleResize();
      }
    });
    resizeObserver.observe(canvasEl);
  } else if (canvasEl && typeof globalThis.addEventListener === 'function') {
    globalThis.addEventListener('resize', handleResize);
  }

  const handleMediaChange = (ev) => {
    osReducedMotion = Boolean(ev?.matches);
    if (isReducedMotion()) {
      clear();
    }
    onReducedMotionChange?.(isReducedMotion());
  };
  if (matchMediaFn) {
    try {
      osMediaQuery = matchMediaFn('(prefers-reduced-motion: reduce)');
      if (osMediaQuery) {
        osReducedMotion = Boolean(osMediaQuery.matches);
        if (typeof osMediaQuery.addEventListener === 'function') {
          osMediaQuery.addEventListener('change', handleMediaChange);
        } else if (typeof osMediaQuery.addListener === 'function') {
          osMediaQuery.addListener(handleMediaChange);
        }
      }
    } catch {
      osMediaQuery = null;
    }
  }

  function spawnParticlesAt(originX, originY, colorIdx, count = FX_PARTICLES_PER_BURST) {
    const safeCount = Math.min(FX_PARTICLES_PER_BURST, count);
    const speedBase = Math.max(48, Math.min(130, (widthPx || 640) * 0.14));
    for (let i = 0; i < safeCount; i += 1) {
      let slot = null;
      for (let probe = 0; probe < FX_POOL_SIZE; probe += 1) {
        const candidateIdx = (nextWriteIdx + probe) % FX_POOL_SIZE;
        if (!pool[candidateIdx].active) {
          slot = pool[candidateIdx];
          nextWriteIdx = (candidateIdx + 1) % FX_POOL_SIZE;
          activeCount += 1;
          break;
        }
      }
      if (!slot) {
        slot = pool[nextWriteIdx];
        nextWriteIdx = (nextWriteIdx + 1) % FX_POOL_SIZE;
      }
      const scale = BURST_SPEED_SCALE[i];
      slot.active = true;
      slot.x = originX;
      slot.y = originY;
      slot.vx = BURST_COS[i] * speedBase * scale;
      slot.vy = BURST_SIN[i] * speedBase * scale - 18;
      slot.life = 0;
      slot.maxLife = 0.36;
      slot.size = i % 3 === 0 ? 5 : 4;
      slot.colorIdx = i % 3 === 2 ? 3 : colorIdx;
      slot.shape = i % 3;
    }
  }

  function triggerBeatBurst(turn, step, beat, colorIdx, timeSec, calloutText = null) {
    if (isReducedMotion()) {
      lastSkipReason = 'reduced_motion';
      totalBurstsSuppressed += 1;
      return false;
    }
    if (!Number.isFinite(timeSec) || timeSec < 0) {
      lastSkipReason = 'invalid_clock';
      totalBurstsSuppressed += 1;
      return false;
    }
    if (timeSec < lastAcceptedBurstClockSec) {
      lastSkipReason = 'backward_clock';
      totalBurstsSuppressed += 1;
      return false;
    }
    if (timeSec - lastBurstTimeSec < FX_MIN_BURST_COOLDOWN_SEC - 1e-9) {
      lastSkipReason = 'rate_limited';
      totalBurstsSuppressed += 1;
      return false;
    }

    const safeBeat = Math.max(0, Math.min(3, beat | 0));
    if (turn !== burstTurn) {
      burstTurn = turn;
      burstBeatsForTurn.fill(0);
    }
    if (burstBeatsForTurn[safeBeat] === 1) {
      lastSkipReason = 'beat_coalesced';
      totalBurstsSuppressed += 1;
      return false;
    }

    burstBeatsForTurn[safeBeat] = 1;
    lastBurstTimeSec = timeSec;
    lastAcceptedBurstClockSec = timeSec;
    totalBurstsFired += 1;
    lastSkipReason = null;

    const w = widthPx > 0 ? widthPx : 640;
    const h = heightPx > 0 ? heightPx : 240;
    const colWidth = w / gridSteps;
    const safeStep = Math.max(0, Math.min(gridSteps - 1, step | 0));
    const originX = (safeStep + 0.5) * colWidth;
    const originY = h * 0.5;
    spawnParticlesAt(originX, originY, colorIdx);
    if (typeof calloutText === 'string' && calloutText.length > 0) {
      activeCallout.active = true;
      activeCallout.text = calloutText;
      activeCallout.x = Math.max(44, Math.min(w - 44, originX));
      activeCallout.y = Math.max(24, originY - 18);
      activeCallout.life = 0;
      activeCallout.maxLife = 0.55;
      activeCallout.colorIdx = colorIdx;
      lastCalloutText = calloutText;
    }
    return true;
  }

  /**
   * Attempts to fire a single coalesced beat burst, enforcing:
   * - Reduced motion suppression
   * - At most 1 burst per `(turn, beat)` (`beat 0..3`)
   * - Hard `>= 340 ms` minimum cooldown between visible bursts (`<= 3 Hz`)
   *
   * @returns {boolean}
   */
  function spawnBeatBurst({
    turn = 1,
    step = 0,
    beat = Math.floor(step / STEPS_PER_BEAT),
    colorIdx = 0,
    timeSec = 0,
    calloutText = null,
  } = {}) {
    return triggerBeatBurst(turn, step, beat, colorIdx, timeSec, calloutText);
  }

  function notifyRevealStepAt(turn, step, resolution, timeSec) {
    if (isReducedMotion()) {
      lastSkipReason = 'reduced_motion';
      return false;
    }
    if (!resolution || !Array.isArray(resolution.columns)) {
      lastSkipReason = 'no_resolution';
      return false;
    }
    const safeStep = Math.max(0, Math.min(gridSteps - 1, step | 0));
    const col = resolution.columns[safeStep];
    if (!col) {
      return false;
    }
    const { toneIdx, calloutText } = getColumnEventInfo(
      col,
      resolution.readEvents,
      safeStep,
      resolution.ruleView ?? null,
    );
    if (toneIdx < 0) {
      return false;
    }
    const beat = Math.floor(safeStep / STEPS_PER_BEAT);
    return triggerBeatBurst(
      Number.isInteger(turn) ? turn : (resolution.turn ?? 1),
      safeStep,
      beat,
      toneIdx,
      timeSec,
      calloutText,
    );
  }

  /**
   * Called strictly from `onFrame` audio time during Reveal (never from `onStepSchedule`).
   * Coalesces clash/read activity by beat (`beat 0..3`) with `>= 340 ms` rate limiting.
   *
   * @returns {boolean}
   */
  function notifyRevealStep({ turn, step, resolution, timeSec } = {}) {
    return notifyRevealStepAt(turn, step, resolution, timeSec);
  }

  /**
   * Advances and renders active pooled particles onto `<canvas>`.
   * Zero object allocations. Skips all draws and clears canvas when reduced motion is active.
   *
   * @param {number} nowSec
   * @returns {number} Active particles remaining
   */
  function renderFrame(nowSec) {
    if (isReducedMotion()) {
      if (activeCount > 0 || hasCanvasPixels) {
        clear();
      }
      return 0;
    }

    if (!Number.isFinite(nowSec) || nowSec < 0) {
      return activeCount;
    }

    if (activeCount === 0 && !activeCallout.active) {
      if (hasCanvasPixels) {
        clearCanvasPixels();
      }
      if (lastRenderTimeSec === null || nowSec >= lastRenderTimeSec) {
        lastRenderTimeSec = nowSec;
      }
      return 0;
    }

    let dt = 0;
    if (lastRenderTimeSec === null) {
      dt = 0.016;
      lastRenderTimeSec = nowSec;
    } else if (nowSec >= lastRenderTimeSec) {
      dt = Math.min(0.05, nowSec - lastRenderTimeSec);
      lastRenderTimeSec = nowSec;
    }

    if (ctx && widthPx > 0 && heightPx > 0) {
      ctx.setTransform?.(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, widthPx, heightPx);
    }

    let nextActive = 0;
    for (let i = 0; i < FX_POOL_SIZE; i += 1) {
      const p = pool[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 120 * dt;
      nextActive += 1;

      if (ctx && widthPx > 0 && heightPx > 0) {
        const progress = p.life / p.maxLife;
        const alpha = 1 - progress;
        ctx.globalAlpha = alpha > 0 ? alpha : 0;
        ctx.fillStyle = palette[p.colorIdx % palette.length];
        const sz = p.size * (1 - progress * 0.35);
        const rx = Math.round(p.x - sz * 0.5);
        const ry = Math.round(p.y - sz * 0.5);
        if (p.shape === 0) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, sz * 0.55, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillRect(rx, ry, sz, sz);
        }
      }
    }

    if (activeCallout.active) {
      activeCallout.life += dt;
      if (activeCallout.life >= activeCallout.maxLife) {
        activeCallout.active = false;
        activeCallout.text = '';
      } else if (ctx && widthPx > 0 && heightPx > 0 && typeof ctx.fillText === 'function') {
        const cProg = activeCallout.life / activeCallout.maxLife;
        const cAlpha = Math.max(0, 1 - cProg);
        const yLift = activeCallout.y - cProg * 14;
        ctx.globalAlpha = cAlpha;
        ctx.font = '800 11px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = palette[activeCallout.colorIdx % palette.length];
        ctx.fillText(activeCallout.text, activeCallout.x, yLift);
      }
    }

    if (ctx) {
      ctx.globalAlpha = 1;
      hasCanvasPixels = nextActive > 0 || activeCallout.active;
    }
    activeCount = nextActive;
    return activeCount;
  }

  function setReducedMotion(enabled) {
    userReducedMotion = Boolean(enabled);
    if (isReducedMotion()) {
      clear();
    }
  }

  function setTheme(theme) {
    palette = theme === 'light' ? LIGHT_PALETTE : DARK_PALETTE;
  }

  function setViewportSize(w, h) {
    syncCanvasSize(w, h);
  }

  function getStats() {
    return {
      poolSize: FX_POOL_SIZE,
      poolRef: pool,
      activeCount,
      totalBurstsFired,
      totalBurstsSuppressed,
      lastBurstTimeSec,
      lastSkipReason,
      lastCalloutText,
      reducedMotion: isReducedMotion(),
      osReducedMotion,
      userReducedMotion,
      widthPx,
      heightPx,
      dpr,
    };
  }

  function destroy() {
    clear();
    resetTurnTracking();
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    } else if (canvasEl && typeof globalThis.removeEventListener === 'function') {
      globalThis.removeEventListener('resize', handleResize);
    }
    if (osMediaQuery) {
      if (typeof osMediaQuery.removeEventListener === 'function') {
        osMediaQuery.removeEventListener('change', handleMediaChange);
      } else if (typeof osMediaQuery.removeListener === 'function') {
        osMediaQuery.removeListener(handleMediaChange);
      }
      osMediaQuery = null;
    }
    if (dprMediaQuery) {
      if (typeof dprMediaQuery.removeEventListener === 'function') {
        dprMediaQuery.removeEventListener('change', handleDprChange);
      } else if (typeof dprMediaQuery.removeListener === 'function') {
        dprMediaQuery.removeListener(handleDprChange);
      }
      dprMediaQuery = null;
    }
  }

  return {
    spawnBeatBurst,
    notifyRevealStep,
    notifyRevealStepAt,
    renderFrame,
    clear,
    resetTurnTracking,
    resetClock,
    setReducedMotion,
    isReducedMotion,
    setTheme,
    setViewportSize,
    getStats,
    destroy,
  };
}
