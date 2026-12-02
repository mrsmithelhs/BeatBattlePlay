/**
 * Shared 25 ms lookahead Web Audio scheduler for BeatBlocks and BeatBattle.
 *
 * Timing contract (`docs/architecture/technical_architecture.md` §2):
 * - Uses `setInterval` lookahead (25 ms) scheduling ~100 ms ahead on `audioCtx.currentTime`.
 * - Never uses `setTimeout` for individual note timing.
 * - Pauses and resyncs on `visibilitychange` to prevent catch-up bursts.
 * - Drives playhead + active block highlight via `requestAnimationFrame` + `audioCtx.currentTime`.
 */

import {
  AUDIO_SCHEDULER_CONFIG,
  DEFAULT_SPEED_ID,
  STEPS_PER_BEAT,
  STEPS_PER_MEASURE,
  getSpeedPreset,
} from '../config.js';

export function computeStepDurationSec(bpm) {
  const safeBpm = Number.isFinite(bpm) && bpm > 0 ? bpm : getSpeedPreset(DEFAULT_SPEED_ID).bpm;
  return 60 / safeBpm / STEPS_PER_BEAT;
}

export function getActiveSpansAtStep(spans, activeStep) {
  if (!Array.isArray(spans) || activeStep < 0) return [];
  const active = [];
  for (const span of spans) {
    const start = Number(span.step);
    const dur = Math.max(1, Number(span.duration) || 1);
    if (activeStep >= start && activeStep < start + dur) {
      active.push(span);
    }
  }
  return active;
}

export function createScheduler(options = {}) {
  const {
    audioCtx = null,
    getAudioContext = null,
    kit = null,
    getKit = null,
    lookaheadMs = AUDIO_SCHEDULER_CONFIG.lookaheadMs,
    scheduleAheadSec = AUDIO_SCHEDULER_CONFIG.scheduleAheadSec,
    startLeadInSec = 0.03,
    setIntervalFn = (...args) => globalThis.setInterval(...args),
    clearIntervalFn = (...args) => globalThis.clearInterval(...args),
    requestAnimationFrameFn = (cb) =>
      typeof globalThis.requestAnimationFrame === 'function'
        ? globalThis.requestAnimationFrame(cb)
        : setTimeout(cb, 16),
    cancelAnimationFrameFn = (id) =>
      typeof globalThis.cancelAnimationFrame === 'function'
        ? globalThis.cancelAnimationFrame(id)
        : clearTimeout(id),
    doc = typeof globalThis.document !== 'undefined' ? globalThis.document : null,
    onFrame = null,
    onStateChange = null,
    onStop = null,
    resumeOnVisible = true,
  } = options;

  let activeCtx = audioCtx;
  let activeKit = kit;
  let speedId = DEFAULT_SPEED_ID;
  let bpm = getSpeedPreset(speedId).bpm;
  let loop = false;

  let eventsByStep = new Map();
  let spans = [];
  let totalSteps = STEPS_PER_MEASURE;

  let playing = false;
  let pausedByVisibility = false;
  let pausedStepFloat = 0;
  let stopAfterStep = null;

  let startTime = 0;
  let nextStepTime = 0;
  let nextScheduleStep = 0;
  let intervalId = null;
  let rafId = null;

  function resolveCtx() {
    if (!activeCtx && typeof getAudioContext === 'function') {
      activeCtx = getAudioContext();
    }
    return activeCtx;
  }

  function resolveKit(ctx) {
    if (!activeKit && typeof getKit === 'function') {
      activeKit = getKit(ctx);
    }
    return activeKit;
  }

  function notifyState(extra = {}) {
    if (typeof onStateChange === 'function') {
      onStateChange({
        playing,
        pausedByVisibility,
        loop,
        speedId,
        bpm,
        totalSteps,
        ...extra,
      });
    }
  }

  function clearTimers() {
    if (intervalId !== null) {
      clearIntervalFn(intervalId);
      intervalId = null;
    }
    if (rafId !== null) {
      cancelAnimationFrameFn(rafId);
      rafId = null;
    }
  }

  function rebuildEventsMap(events) {
    const map = new Map();
    if (!Array.isArray(events)) return map;
    for (const ev of events) {
      const step = Number(ev?.step);
      if (!Number.isInteger(step) || step < 0) continue;
      if (!map.has(step)) {
        map.set(step, []);
      }
      map.get(step).push(ev.sound);
    }
    return map;
  }

  function setProgram(programData = {}) {
    const measures = Math.max(1, Number(programData.measures) || 1);
    totalSteps = measures * STEPS_PER_MEASURE;
    eventsByStep = rebuildEventsMap(programData.events);
    spans = Array.isArray(programData.spans) ? programData.spans : [];
  }

  function setSpeed(nextSpeedId) {
    const preset = getSpeedPreset(nextSpeedId);
    const wasPlaying = playing;
    const ctx = wasPlaying ? resolveCtx() : null;
    const oldStepDur = computeStepDurationSec(bpm);
    let rawFloat = 0;
    if (wasPlaying && ctx) {
      rawFloat = Math.max(0, (ctx.currentTime - startTime) / oldStepDur);
    }
    speedId = preset.id;
    bpm = preset.bpm;
    if (wasPlaying && ctx) {
      const now = ctx.currentTime;
      const stepDur = computeStepDurationSec(bpm);
      startTime = now - rawFloat * stepDur;
      nextScheduleStep = Math.max(nextScheduleStep, Math.ceil(rawFloat));
      nextStepTime = startTime + nextScheduleStep * stepDur;
    }
    notifyState();
  }

  function setLoop(nextLoop) {
    loop = Boolean(nextLoop);
    if (playing) {
      if (loop) {
        stopAfterStep = null;
      } else {
        const ctx = resolveCtx();
        const stepDur = computeStepDurationSec(bpm);
        const raw = ctx ? Math.max(0, (ctx.currentTime - startTime) / stepDur) : 0;
        const passEnd = Math.ceil(raw / totalSteps) * totalSteps;
        stopAfterStep = Math.max(totalSteps, passEnd);
      }
    } else {
      stopAfterStep = loop ? null : totalSteps;
    }
    notifyState();
  }

  function getPlaybackStepFloat(nowTime) {
    if (totalSteps <= 0) return 0;
    const stepDur = computeStepDurationSec(bpm);
    const raw = Math.max(0, (nowTime - startTime) / stepDur);
    if (loop) {
      return raw % totalSteps;
    }
    const endStep = stopAfterStep ?? totalSteps;
    if (raw >= endStep) {
      return totalSteps;
    }
    return raw % totalSteps;
  }

  function emitFrameAt(nowTime) {
    if (typeof onFrame !== 'function') return;
    const stepDur = computeStepDurationSec(bpm);
    const raw = Math.max(0, (nowTime - startTime) / stepDur);

    const endStep = stopAfterStep ?? totalSteps;
    if (!loop && raw >= endStep) {
      stop('ended');
      return;
    }

    const stepFloat = raw % totalSteps;
    const activeStep = Math.floor(stepFloat) % totalSteps;
    const activeSpans = getActiveSpansAtStep(spans, activeStep);
    const activeBlockIds = [];
    for (const span of activeSpans) {
      if (Array.isArray(span.blockIds)) {
        for (const id of span.blockIds) {
          if (!activeBlockIds.includes(id)) {
            activeBlockIds.push(id);
          }
        }
      }
    }

    onFrame({
      stepFloat,
      activeStep,
      totalSteps,
      activeBlockIds,
      activeSpans,
    });
  }

  function tick() {
    if (!playing) return;
    const ctx = resolveCtx();
    if (!ctx) return;
    const currentKit = resolveKit(ctx);

    const stepDur = computeStepDurationSec(bpm);
    const horizon = ctx.currentTime + scheduleAheadSec;

    const endStep = stopAfterStep ?? totalSteps;
    while (nextStepTime < horizon) {
      if (!loop && nextScheduleStep >= endStep) {
        break;
      }

      if (nextStepTime >= ctx.currentTime - 0.02) {
        const wrappedStep = nextScheduleStep % totalSteps;
        const sounds = eventsByStep.get(wrappedStep);
        if (sounds && currentKit && typeof currentKit.playSound === 'function') {
          for (const sound of sounds) {
            currentKit.playSound(sound, nextStepTime);
          }
        }
      }

      nextScheduleStep += 1;
      nextStepTime += stepDur;
    }

    if (!loop && nextScheduleStep >= endStep && ctx.currentTime >= startTime + endStep * stepDur) {
      stop('ended');
    }
  }

  function rafLoop() {
    if (!playing) return;
    const ctx = resolveCtx();
    if (ctx) {
      emitFrameAt(ctx.currentTime);
    }
    if (playing) {
      rafId = requestAnimationFrameFn(rafLoop);
    }
  }

  function startFromStep(stepFloat = 0) {
    const ctx = resolveCtx();
    if (!ctx) {
      throw new Error('Scheduler cannot start without an AudioContext.');
    }
    resolveKit(ctx);

    clearTimers();
    const stepDur = computeStepDurationSec(bpm);
    const now = ctx.currentTime;
    const clampedStep = Math.max(0, stepFloat);

    stopAfterStep = loop ? null : totalSteps;
    if (clampedStep === 0) {
      startTime = now + Math.max(0, startLeadInSec);
      nextScheduleStep = 0;
    } else {
      startTime = now - clampedStep * stepDur;
      nextScheduleStep = Math.ceil(clampedStep);
    }
    nextStepTime = startTime + nextScheduleStep * stepDur;

    playing = true;
    pausedByVisibility = false;

    tick();
    emitFrameAt(now);
    intervalId = setIntervalFn(tick, lookaheadMs);
    rafId = requestAnimationFrameFn(rafLoop);
    notifyState();

    if (ctx.state && ctx.state !== 'running') {
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        Promise.resolve(ctx.resume())
          .then(() => {
            if (playing && ctx.state !== 'running') {
              stop('audio_blocked');
            }
          })
          .catch(() => {
            if (playing) {
              stop('audio_blocked');
            }
          });
      } else {
        stop('audio_blocked');
      }
    }
  }

  function start() {
    startFromStep(0);
  }

  function stop(reason = 'stopped') {
    const wasPlaying = playing || pausedByVisibility;
    clearTimers();
    playing = false;
    pausedByVisibility = false;
    pausedStepFloat = 0;

    if (wasPlaying && reason !== 'ended' && activeKit && typeof activeKit.stopAll === 'function') {
      activeKit.stopAll();
    }

    if (typeof onFrame === 'function') {
      onFrame({
        stepFloat: -1,
        activeStep: -1,
        totalSteps,
        activeBlockIds: [],
        activeSpans: [],
      });
    }

    if (wasPlaying) {
      notifyState({ reason });
      if (typeof onStop === 'function') {
        onStop(reason);
      }
    }
  }

  function pauseForVisibility() {
    if (!playing) return;
    const ctx = resolveCtx();
    pausedStepFloat = ctx ? getPlaybackStepFloat(ctx.currentTime) : 0;
    clearTimers();
    playing = false;
    pausedByVisibility = true;
    if (activeKit && typeof activeKit.stopAll === 'function') {
      activeKit.stopAll();
    }
    notifyState({ reason: 'visibility_hidden' });
  }

  function resyncFromVisibility() {
    if (!pausedByVisibility) return;
    if (!resumeOnVisible) {
      stop('visibility_hidden');
      return;
    }
    startFromStep(pausedStepFloat);
  }

  function handleVisibilityChange() {
    if (!doc) return;
    const isHidden = doc.hidden === true || doc.visibilityState === 'hidden';
    if (isHidden) {
      if (playing) {
        pauseForVisibility();
      }
    } else if (pausedByVisibility) {
      resyncFromVisibility();
    }
  }

  if (doc && typeof doc.addEventListener === 'function') {
    doc.addEventListener('visibilitychange', handleVisibilityChange);
  }

  function dispose() {
    stop('disposed');
    if (doc && typeof doc.removeEventListener === 'function') {
      doc.removeEventListener('visibilitychange', handleVisibilityChange);
    }
  }

  return {
    setProgram,
    setSpeed,
    setLoop,
    start,
    stop,
    tick,
    emitFrameAt,
    pauseForVisibility,
    resyncFromVisibility,
    dispose,
    isPlaying: () => playing,
    isPausedByVisibility: () => pausedByVisibility,
    getSpeedId: () => speedId,
    getBpm: () => bpm,
    getLoop: () => loop,
    getTotalSteps: () => totalSteps,
  };
}
