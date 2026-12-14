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
  SPEED_PRESETS,
  STEPS_PER_BEAT,
  STEPS_PER_MEASURE,
  TRIGGER_IDS,
  getSpeedPreset,
} from '../config.js';

const SWING_MODE_FRACTIONS = Object.freeze({
  straight: 0,
  light: 0.18,
  jazz: 0.33,
});

function resolveSwingFraction(value) {
  if (typeof value === 'string' && Object.hasOwn(SWING_MODE_FRACTIONS, value)) {
    return SWING_MODE_FRACTIONS[value];
  }
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(0.45, num));
}

function resolveSpeedIdForBpm(targetBpm) {
  for (const preset of Object.values(SPEED_PRESETS)) {
    if (Math.abs(targetBpm - preset.bpm) < 1e-9) {
      return preset.id;
    }
  }
  return 'custom';
}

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
    accompanimentSynth = null,
    getAccompanimentSynth = null,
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
    onStepSchedule = null,
    onStateChange = null,
    onTriggerStateChange = null,
    onStop = null,
    resumeOnVisible = true,
    resumeAnchor = 'measure',
  } = options;

  let activeCtx = audioCtx;
  let activeKit = kit;
  let activeAccompSynth = accompanimentSynth;
  let speedId = DEFAULT_SPEED_ID;
  let bpm = getSpeedPreset(speedId).bpm;
  let pendingBpm = null;
  let pendingBpmAtStep = null;
  let transitionBarrier = null;
  let loop = false;

  let eventsByStep = new Map();
  let spans = [];
  let totalSteps = STEPS_PER_MEASURE;
  let swingFraction = 0;

  let accompPiece = null;
  let accompEnabled = false;
  let accompEventsByStep = new Map();
  let accompStepsPerMeasure = STEPS_PER_MEASURE;
  let accompMeasures = 0;
  let accompTotalSteps = 0;

  let playing = false;
  let manualPaused = false;
  let pausedByVisibility = false;
  let pausedStepFloat = 0;
  let pausedRawStep = 0;
  let pausedScheduleStep = null;
  let stopAfterStep = null;

  let startTime = 0;
  let nextStepTime = 0;
  let nextScheduleStep = 0;
  let intervalId = null;
  let rafId = null;
  const triggerSlots = new Map();

  function resolveCtx() {
    if ((!activeCtx || activeCtx.state === 'closed') && typeof getAudioContext === 'function') {
      const next = getAudioContext();
      if (next) activeCtx = next;
    }
    return activeCtx;
  }

  function resolveKit(ctx) {
    if (!activeKit && typeof getKit === 'function') {
      activeKit = getKit(ctx);
    }
    return activeKit;
  }

  function resolveAccompSynth(ctx) {
    if (!activeAccompSynth && typeof getAccompanimentSynth === 'function') {
      activeAccompSynth = getAccompanimentSynth(ctx);
    }
    return activeAccompSynth;
  }

  function notifyState(extra = {}) {
    if (typeof onStateChange === 'function') {
      onStateChange({
        playing,
        manualPaused,
        pausedByVisibility,
        loop,
        speedId,
        bpm,
        pendingBpm,
        totalSteps,
        accompEnabled: Boolean(accompEnabled && accompPiece),
        accompId: accompPiece?.id ?? null,
        accompTotalMeasures: accompMeasures,
        accompTotalSteps,
        ...extra,
      });
    }
  }

  function getTriggerStates() {
    const out = {};
    for (const id of TRIGGER_IDS) {
      const slot = triggerSlots.get(id);
      out[id] = slot
        ? {
            id,
            state: slot.state,
            startMode: slot.startMode,
            totalSteps: slot.totalSteps,
            startAbsStep: slot.startAbsStep,
          }
        : {
            id,
            state: 'idle',
            startMode: null,
            totalSteps: 0,
            startAbsStep: -1,
          };
    }
    return out;
  }

  function notifyTriggerStates() {
    if (typeof onTriggerStateChange === 'function') {
      onTriggerStateChange(getTriggerStates());
    }
  }

  function cancelTriggers(reason = 'cancelled') {
    if (triggerSlots.size === 0) return false;
    const ids = [...triggerSlots.keys()];
    triggerSlots.clear();
    if (activeKit && typeof activeKit.stopTagged === 'function') {
      for (const id of ids) {
        activeKit.stopTagged(`trigger:${id}`);
      }
    }
    notifyTriggerStates(reason);
    return true;
  }

  function updateTriggerStatesAtRaw(raw) {
    if (triggerSlots.size === 0) return false;
    let changed = false;
    for (const [id, slot] of triggerSlots.entries()) {
      if (raw >= slot.startAbsStep + slot.totalSteps) {
        triggerSlots.delete(id);
        changed = true;
      } else if (slot.state === 'armed' && raw >= slot.startAbsStep) {
        slot.state = 'playing';
        changed = true;
      }
    }
    if (changed) {
      notifyTriggerStates();
    }
    return changed;
  }

  function scheduleDrumEvents(
    currentKit,
    stepEvents,
    stepTime,
    swungStepTime,
    stepDur,
    nextIsOffbeatEighth,
    streamTag = null,
  ) {
    if (!stepEvents || !currentKit || typeof currentKit.playSound !== 'function') return;
    const nextScheduledStepTime =
      stepTime + stepDur + (nextIsOffbeatEighth ? swingFraction * 2 * stepDur : 0);
    const availableGap = Math.max(0.002, nextScheduledStepTime - swungStepTime);
    const rawWindow = Math.min(stepDur, availableGap);
    const safeMargin = Math.min(0.004, Math.max(0.0005, rawWindow * 0.05));
    const usableWindow = Math.max(0.001, rawWindow - safeMargin);

    for (const ev of stepEvents) {
      const { sound, velocity, subHits, effects } = ev;
      const effectiveSubHits =
        subHits <= 1
          ? 1
          : Math.min(subHits, Math.max(1, Math.floor(usableWindow / 0.01)));
      if (effectiveSubHits <= 1) {
        if (velocity === 1 && !effects && !streamTag) {
          currentKit.playSound(sound, swungStepTime);
        } else {
          const hitOpts = {};
          if (velocity !== 1) hitOpts.velocity = velocity;
          if (effects) hitOpts.effects = effects;
          if (streamTag) hitOpts.streamTag = streamTag;
          currentKit.playSound(sound, swungStepTime, hitOpts);
        }
      } else {
        for (let i = 0; i < effectiveSubHits; i += 1) {
          const subTime = swungStepTime + (i / effectiveSubHits) * usableWindow;
          const curve = 0.55 + 0.45 * (i / (effectiveSubHits - 1));
          const subVelocity = Math.max(0, Math.min(1.5, curve * velocity));
          const hitOpts = { velocity: subVelocity };
          if (effects) hitOpts.effects = effects;
          if (streamTag) hitOpts.streamTag = streamTag;
          currentKit.playSound(sound, subTime, hitOpts);
        }
      }
    }
  }

  function scheduleTriggersUpToHorizon(ctx, currentKit, stepDur, horizon) {
    if (triggerSlots.size === 0 || !playing) return;
    const endStep = stopAfterStep ?? totalSteps;
    const triggerHorizon =
      pendingBpm !== null && pendingBpmAtStep !== null
        ? Math.min(horizon, startTime + pendingBpmAtStep * stepDur)
        : horizon;
    for (const slot of triggerSlots.values()) {
      while (slot.nextRelStep < slot.totalSteps) {
        const absStep = slot.startAbsStep + slot.nextRelStep;
        if (!loop && absStep >= endStep) {
          break;
        }
        const stepTime = startTime + absStep * stepDur;
        if (stepTime >= triggerHorizon) {
          break;
        }
        const isOffbeatEighth = absStep % 4 === 2;
        const swungStepTime = stepTime + (isOffbeatEighth ? swingFraction * 2 * stepDur : 0);
        const late = swungStepTime < ctx.currentTime - 0.02;
        if (!late) {
          const stepEvents = slot.eventsByStep.get(slot.nextRelStep);
          scheduleDrumEvents(
            currentKit,
            stepEvents,
            stepTime,
            swungStepTime,
            stepDur,
            (absStep + 1) % 4 === 2,
            `trigger:${slot.id}`,
          );
        }
        slot.nextRelStep += 1;
      }
    }
  }

  function triggerPattern(triggerId, triggerProgram = {}, opts = {}) {
    const id = String(triggerId ?? '');
    if (!TRIGGER_IDS.includes(id) || !playing) {
      return false;
    }
    const ctx = resolveCtx();
    if (!ctx || ctx.state === 'closed') {
      return false;
    }
    const currentKit = resolveKit(ctx);
    const startMode =
      (opts?.startMode ?? triggerProgram?.startMode) === 'immediately'
        ? 'immediately'
        : 'next_measure';

    const rawLength = Number(triggerProgram?.length);
    const trigTotalSteps = Number.isFinite(rawLength)
      ? Math.max(0, Math.trunc(rawLength))
      : Math.max(0, Number(triggerProgram?.measures) || 0) * STEPS_PER_MEASURE;
    if (trigTotalSteps <= 0) {
      if (triggerSlots.delete(id)) {
        notifyTriggerStates();
      }
      return false;
    }

    const stepDur = computeStepDurationSec(bpm);
    const raw = getRawStepFloat(ctx.currentTime, stepDur);

    let startAbsStep;
    if (startMode === 'immediately') {
      let cand = Math.max(0, Math.ceil(raw - 1e-9));
      if (startTime + cand * stepDur < ctx.currentTime - 1e-9) {
        cand += 1;
      }
      startAbsStep = cand;
    } else {
      const minStep = ctx.currentTime < startTime ? 0 : Math.max(1e-6, raw);
      let cand = Math.ceil(minStep / STEPS_PER_MEASURE) * STEPS_PER_MEASURE;
      if (cand === 0 && nextScheduleStep > 0) {
        cand = STEPS_PER_MEASURE;
      }
      if (startTime + cand * stepDur < ctx.currentTime - 1e-9) {
        cand += STEPS_PER_MEASURE;
      }
      startAbsStep = cand;
    }

    const endStep = stopAfterStep ?? totalSteps;
    if (!loop && startAbsStep >= endStep) {
      return false;
    }

    if (triggerSlots.has(id) && typeof currentKit?.stopTagged === 'function') {
      currentKit.stopTagged(`trigger:${id}`);
    }

    const slot = {
      id,
      state: startMode === 'immediately' ? 'playing' : 'armed',
      startMode,
      eventsByStep: rebuildEventsMap(triggerProgram?.events),
      spans: Array.isArray(triggerProgram?.spans) ? triggerProgram.spans : [],
      blockId: typeof triggerProgram?.blockId === 'string' ? triggerProgram.blockId : null,
      totalSteps: trigTotalSteps,
      startAbsStep,
      nextRelStep: 0,
    };
    triggerSlots.set(id, slot);

    currentKit?.setDelayTimeSec?.(stepDur * 3, Math.max(ctx.currentTime, startTime + startAbsStep * stepDur));
    scheduleTriggersUpToHorizon(ctx, currentKit, stepDur, ctx.currentTime + scheduleAheadSec);
    notifyTriggerStates();
    return true;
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
      const rawVelocity = ev?.velocity;
      const parsedVelocity = rawVelocity === undefined || rawVelocity === null ? 1 : Number(rawVelocity);
      const velocity = Number.isFinite(parsedVelocity)
        ? Math.max(0, Math.min(1.5, parsedVelocity))
        : 1;
      const rawSubHits = Number(ev?.subHits);
      const subHits = Number.isInteger(rawSubHits)
        ? Math.max(1, Math.min(4, rawSubHits))
        : 1;
      const rawEffects = ev?.effects;
      const effects =
        rawEffects && typeof rawEffects === 'object'
          ? {
              volume: rawEffects.volume ?? 'full',
              filter: rawEffects.filter ?? 'off',
              delay: rawEffects.delay ?? 'off',
            }
          : null;
      map.get(step).push({
        sound: ev.sound,
        velocity,
        subHits,
        effects,
      });
    }
    return map;
  }

  function setProgram(programData = {}) {
    const measures = Math.max(1, Number(programData.measures) || 1);
    totalSteps = measures * STEPS_PER_MEASURE;
    eventsByStep = rebuildEventsMap(programData.events);
    spans = Array.isArray(programData.spans) ? programData.spans : [];
    swingFraction = resolveSwingFraction(programData.swing ?? 0);
  }

  function rebuildAccompanimentMap(events, maxSteps) {
    const map = new Map();
    if (!Array.isArray(events) || maxSteps <= 0) return map;
    const chordCountAtStep = new Map();
    for (const ev of events) {
      const step = Number(ev?.step);
      if (!Number.isInteger(step) || step < 0 || step >= maxSteps) continue;
      const stem = typeof ev?.stem === 'string' ? ev.stem : 'chords';
      const voice = typeof ev?.voice === 'string' ? ev.voice : 'rhodes';
      const rawMidi = ev?.midi;
      const midiList = Array.isArray(rawMidi)
        ? rawMidi.map(Number).filter(Number.isFinite)
        : Number.isFinite(Number(rawMidi))
          ? [Number(rawMidi)]
          : [];
      if (midiList.length === 0) continue;

      let effectiveMidi = midiList;
      if (stem === 'chords') {
        const used = chordCountAtStep.get(step) ?? 0;
        const remaining = Math.max(0, 3 - used);
        if (remaining <= 0) continue;
        effectiveMidi = midiList.slice(0, remaining);
        chordCountAtStep.set(step, used + effectiveMidi.length);
      }

      const rawDur = Number(ev?.durSteps ?? ev?.durationSteps ?? 1);
      const durSteps = Number.isFinite(rawDur) && rawDur > 0 ? Math.min(64, rawDur) : 1;
      const rawVel = ev?.vel ?? ev?.velocity ?? 0.8;
      const parsedVel = Number(rawVel);
      const vel = Number.isFinite(parsedVel) ? Math.max(0, Math.min(1.5, parsedVel)) : 0.8;

      if (!map.has(step)) {
        map.set(step, []);
      }
      map.get(step).push({
        stem,
        voice,
        midi: Array.isArray(rawMidi) ? effectiveMidi : effectiveMidi[0],
        durSteps,
        vel,
      });
    }
    return map;
  }

  function setAccompaniment(pieceOrNull, opts = {}) {
    if ((playing || pausedByVisibility || manualPaused) && activeAccompSynth && typeof activeAccompSynth.stopAll === 'function') {
      activeAccompSynth.stopAll();
    }
    if (!pieceOrNull || typeof pieceOrNull !== 'object') {
      accompPiece = null;
      accompEnabled = false;
      accompEventsByStep = new Map();
      accompStepsPerMeasure = STEPS_PER_MEASURE;
      accompMeasures = 0;
      accompTotalSteps = 0;
      notifyState();
      return null;
    }

    const measures = Math.max(1, Math.floor(Number(pieceOrNull.measures) || 1));
    const stepsPerMeasure = Math.max(1, Math.floor(Number(pieceOrNull.stepsPerMeasure) || STEPS_PER_MEASURE));
    const total = measures * stepsPerMeasure;

    accompPiece = pieceOrNull;
    accompMeasures = measures;
    accompStepsPerMeasure = stepsPerMeasure;
    accompTotalSteps = total;
    accompEventsByStep = rebuildAccompanimentMap(pieceOrNull.events, total);
    accompEnabled = opts?.enabled !== undefined ? Boolean(opts.enabled) : true;
    notifyState();
    return accompPiece;
  }

  function setAccompanimentEnabled(nextEnabled) {
    const prev = accompEnabled;
    accompEnabled = Boolean(nextEnabled);
    if (prev && !accompEnabled && activeAccompSynth && typeof activeAccompSynth.stopAll === 'function') {
      activeAccompSynth.stopAll();
    }
    notifyState();
    return Boolean(accompEnabled && accompPiece);
  }

  function setSwing(nextSwing) {
    swingFraction = resolveSwingFraction(nextSwing);
    notifyState();
    return swingFraction;
  }

  function getRawStepFloat(nowTime, currentStepDur = computeStepDurationSec(bpm)) {
    if (transitionBarrier) {
      if (nowTime < transitionBarrier.time) {
        return Math.max(0, (nowTime - transitionBarrier.prevStartTime) / transitionBarrier.prevStepDur);
      }
      transitionBarrier = null;
    }
    return Math.max(0, (nowTime - startTime) / currentStepDur);
  }

  function applyImmediateBpm(nextBpm, nextSpeedId = null) {
    const wasPlaying = playing;
    const ctx = wasPlaying ? resolveCtx() : null;
    const oldStepDur = computeStepDurationSec(bpm);
    let rawFloat = 0;
    if (wasPlaying && ctx) {
      rawFloat = getRawStepFloat(ctx.currentTime, oldStepDur);
    }
    pendingBpm = null;
    pendingBpmAtStep = null;
    transitionBarrier = null;
    bpm = nextBpm;
    speedId = nextSpeedId ?? resolveSpeedIdForBpm(bpm);
    if (wasPlaying && ctx) {
      const now = ctx.currentTime;
      const stepDur = computeStepDurationSec(bpm);
      startTime = now - rawFloat * stepDur;
      nextScheduleStep = Math.max(nextScheduleStep, Math.ceil(rawFloat));
      nextStepTime = startTime + nextScheduleStep * stepDur;
      activeKit?.setDelayTimeSec?.(stepDur * 3, now);
    }
    notifyState();
  }

  function setSpeed(nextSpeedId) {
    const preset = getSpeedPreset(nextSpeedId);
    applyImmediateBpm(preset.bpm, preset.id);
  }

  function setBpm(nextBpm, opts = {}) {
    const numericBpm = Number(nextBpm);
    if (!Number.isFinite(numericBpm) || numericBpm <= 0) {
      return bpm;
    }
    const quantize = opts?.quantize === 'nextMeasure' ? 'nextMeasure' : 'immediate';
    if ((!playing && !pausedByVisibility && !manualPaused) || quantize !== 'nextMeasure') {
      applyImmediateBpm(numericBpm);
      return bpm;
    }

    if (Math.abs(numericBpm - bpm) < 1e-9) {
      pendingBpm = null;
      pendingBpmAtStep = null;
      notifyState();
      return bpm;
    }

    const baseStep =
      (pausedByVisibility || manualPaused) && pausedScheduleStep !== null
        ? pausedScheduleStep
        : nextScheduleStep;
    pendingBpm = numericBpm;
    pendingBpmAtStep = Math.ceil(Math.max(1, baseStep) / STEPS_PER_MEASURE) * STEPS_PER_MEASURE;
    notifyState();
    return bpm;
  }

  function setLoop(nextLoop) {
    loop = Boolean(nextLoop);
    if (playing) {
      if (loop) {
        stopAfterStep = null;
      } else {
        const ctx = resolveCtx();
        const stepDur = computeStepDurationSec(bpm);
        const raw = ctx ? getRawStepFloat(ctx.currentTime, stepDur) : 0;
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
    const raw = getRawStepFloat(nowTime, stepDur);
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
    const stepDur = computeStepDurationSec(bpm);
    const raw = getRawStepFloat(nowTime, stepDur);

    const endStep = stopAfterStep ?? totalSteps;
    if (!loop && raw >= endStep) {
      stop('ended');
      return;
    }

    updateTriggerStatesAtRaw(raw);

    if (typeof onFrame !== 'function') return;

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

    const activeTriggers = {};
    for (const [id, slot] of triggerSlots.entries()) {
      if (slot.state !== 'playing') continue;
      const trigStepFloat = Math.max(0, raw - slot.startAbsStep);
      const trigActiveStep = Math.floor(trigStepFloat);
      const trigSpans = getActiveSpansAtStep(slot.spans, trigActiveStep);
      const trigBlockIds = [];
      for (const span of trigSpans) {
        if (Array.isArray(span.blockIds)) {
          for (const bid of span.blockIds) {
            if (!trigBlockIds.includes(bid)) {
              trigBlockIds.push(bid);
            }
          }
        }
      }
      if (slot.blockId && !trigBlockIds.includes(slot.blockId)) {
        trigBlockIds.push(slot.blockId);
      }
      for (const bid of trigBlockIds) {
        if (!activeBlockIds.includes(bid)) {
          activeBlockIds.push(bid);
        }
      }
      activeTriggers[id] = {
        id,
        stepFloat: trigStepFloat,
        activeStep: trigActiveStep,
        totalSteps: slot.totalSteps,
        activeBlockIds: trigBlockIds,
      };
    }

    const accompActive = Boolean(accompEnabled && accompPiece && accompTotalSteps > 0);
    const rawFloor = Math.max(0, Math.floor(raw));
    const accompStep = accompActive ? rawFloor % accompTotalSteps : -1;
    const accompMeasure = accompActive ? Math.floor(accompStep / accompStepsPerMeasure) + 1 : 0;
    const accompTotalMeasures = accompActive ? accompMeasures : 0;

    onFrame({
      stepFloat,
      activeStep,
      totalSteps,
      activeBlockIds,
      activeSpans,
      activeTriggers,
      accompStep,
      accompMeasure,
      accompTotalMeasures,
    });
  }

  function tick() {
    if (!playing) return;
    const ctx = resolveCtx();
    if (!ctx) return;
    if (ctx.state === 'closed') {
      stop('audio_closed');
      return;
    }
    const currentKit = resolveKit(ctx);

    const horizon = ctx.currentTime + scheduleAheadSec;

    while (playing && nextStepTime < horizon) {
      const endStep = stopAfterStep ?? totalSteps;
      if (!loop && nextScheduleStep >= endStep) {
        break;
      }

      if (pendingBpm !== null && pendingBpmAtStep !== null && nextScheduleStep >= pendingBpmAtStep) {
        const oldStepDur = computeStepDurationSec(bpm);
        const prevStart = startTime;
        bpm = pendingBpm;
        speedId = resolveSpeedIdForBpm(bpm);
        pendingBpm = null;
        pendingBpmAtStep = null;
        const newStepDur = computeStepDurationSec(bpm);
        startTime = nextStepTime - nextScheduleStep * newStepDur;
        if (ctx.currentTime < nextStepTime) {
          transitionBarrier = {
            time: nextStepTime,
            prevStartTime: prevStart,
            prevStepDur: oldStepDur,
          };
        } else {
          transitionBarrier = null;
        }
        notifyState();
      }

      const stepDur = computeStepDurationSec(bpm);
      currentKit?.setDelayTimeSec?.(stepDur * 3, nextStepTime);
      const absoluteStep = nextScheduleStep;
      const wrappedStep = totalSteps > 0 ? absoluteStep % totalSteps : 0;
      const stepTime = nextStepTime;
      const isOffbeatEighth = wrappedStep % 4 === 2;
      const swungStepTime = stepTime + (isOffbeatEighth ? swingFraction * 2 * stepDur : 0);
      const late = swungStepTime < ctx.currentTime - 0.02;

      if (!late) {
        const stepEvents = eventsByStep.get(wrappedStep);
        scheduleDrumEvents(
          currentKit,
          stepEvents,
          stepTime,
          swungStepTime,
          stepDur,
          (wrappedStep + 1) % 4 === 2,
        );
      }

      if (accompEnabled && accompPiece && accompTotalSteps > 0) {
        const accompStep = absoluteStep % accompTotalSteps;
        const accompEvents = accompEventsByStep.get(accompStep);
        if (accompEvents && accompEvents.length > 0) {
          const isAccompOffbeatEighth = accompStep % 4 === 2;
          const swungAccompTime = stepTime + (isAccompOffbeatEighth ? swingFraction * 2 * stepDur : 0);
          const accompLate = swungAccompTime < ctx.currentTime - 0.02;
          if (!accompLate) {
            const accompSynth = resolveAccompSynth(ctx);
            if (accompSynth) {
              for (const aev of accompEvents) {
                const durSec = Math.max(0.02, aev.durSteps * stepDur);
                if (typeof accompSynth.playNote === 'function') {
                  accompSynth.playNote({
                    stem: aev.stem,
                    voice: aev.voice,
                    midi: aev.midi,
                    when: swungAccompTime,
                    durSec,
                    vel: aev.vel,
                  });
                } else if (typeof accompSynth.playEvent === 'function') {
                  accompSynth.playEvent(aev, swungAccompTime, stepDur);
                }
              }
            }
          }
        }
      }

      nextScheduleStep += 1;
      nextStepTime += stepDur;

      if (typeof onStepSchedule === 'function') {
        try {
          onStepSchedule({
            absoluteStep,
            wrappedStep,
            accompStep:
              accompEnabled && accompPiece && accompTotalSteps > 0
                ? absoluteStep % accompTotalSteps
                : -1,
            time: stepTime,
            stepDurationSec: stepDur,
            late,
          });
        } catch (err) {
          stop('error');
          throw err;
        }
      }
    }

    const endStep = stopAfterStep ?? totalSteps;
    const stepDur = computeStepDurationSec(bpm);
    scheduleTriggersUpToHorizon(ctx, currentKit, stepDur, horizon);
    updateTriggerStatesAtRaw(getRawStepFloat(ctx.currentTime, stepDur));
    if (playing && !loop && nextScheduleStep >= endStep && getRawStepFloat(ctx.currentTime, stepDur) >= endStep) {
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

  function startFromStep(
    stepFloat = 0,
    exactScheduleStep = null,
    preserveStopAfterStep = false,
    isVisibilityResume = false,
  ) {
    const ctx = resolveCtx();
    if (!ctx) {
      throw new Error('Scheduler cannot start without an AudioContext.');
    }
    if (ctx.state === 'closed') {
      playing = false;
      manualPaused = false;
      pausedByVisibility = false;
      clearTimers();
      notifyState({ reason: 'audio_closed' });
      return;
    }
    resolveKit(ctx);
    if (accompEnabled && accompPiece) {
      resolveAccompSynth(ctx);
    }

    clearTimers();
    transitionBarrier = null;
    const stepDur = computeStepDurationSec(bpm);
    const now = ctx.currentTime;
    const clampedStep = Math.max(0, stepFloat);

    if (!preserveStopAfterStep) {
      stopAfterStep = loop ? null : totalSteps;
    }
    if (exactScheduleStep !== null) {
      if (exactScheduleStep === 0 && clampedStep === 0) {
        startTime = now + Math.max(0, startLeadInSec);
        nextScheduleStep = 0;
      } else {
        startTime = now - clampedStep * stepDur;
        nextScheduleStep = exactScheduleStep;
      }
    } else if (clampedStep === 0) {
      startTime = now + Math.max(0, startLeadInSec);
      nextScheduleStep = 0;
    } else {
      startTime = now - clampedStep * stepDur;
      nextScheduleStep = Math.ceil(clampedStep);
    }
    nextStepTime = startTime + nextScheduleStep * stepDur;

    playing = true;
    manualPaused = false;
    pausedByVisibility = false;
    pausedRawStep = 0;
    pausedScheduleStep = null;

    if (isVisibilityResume) {
      notifyState({ reason: 'visibility_visible_resuming', resumeTime: now });
    }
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
    const wasPlaying = playing || pausedByVisibility || manualPaused;
    clearTimers();
    cancelTriggers(reason);
    playing = false;
    manualPaused = false;
    pausedByVisibility = false;
    pausedStepFloat = 0;
    pausedRawStep = 0;
    pausedScheduleStep = null;
    pendingBpm = null;
    pendingBpmAtStep = null;
    transitionBarrier = null;

    if (wasPlaying && reason !== 'ended') {
      if (activeKit && typeof activeKit.stopAll === 'function') {
        activeKit.stopAll();
      }
      if (activeAccompSynth && typeof activeAccompSynth.stopAll === 'function') {
        activeAccompSynth.stopAll();
      }
    }

    if (typeof onFrame === 'function') {
      onFrame({
        stepFloat: -1,
        activeStep: -1,
        totalSteps,
        activeBlockIds: [],
        activeSpans: [],
        activeTriggers: {},
        accompStep: -1,
        accompMeasure: 0,
        accompTotalMeasures: accompEnabled && accompPiece ? accompMeasures : 0,
      });
    }

    if (wasPlaying) {
      notifyState({ reason });
      if (typeof onStop === 'function') {
        onStop(reason);
      }
    }
  }

  function capturePauseAnchor() {
    const ctx = resolveCtx();
    if (resumeAnchor === 'absolute') {
      const stepDur = computeStepDurationSec(bpm);
      const raw = ctx ? getRawStepFloat(ctx.currentTime, stepDur) : 0;
      pausedRawStep = raw;
      if (ctx && ctx.currentTime < startTime) {
        pausedScheduleStep = 0;
      } else {
        const floorStep = Math.floor(raw + 1e-9);
        const floorSwungOffset = floorStep % 4 === 2 ? swingFraction * 2 : 0;
        const firstUnstartedStep =
          floorSwungOffset > 0 && floorStep + floorSwungOffset > raw + 1e-9
            ? floorStep
            : floorStep + 1;
        pausedScheduleStep = Math.min(nextScheduleStep, firstUnstartedStep);
      }
      pausedStepFloat = totalSteps > 0 ? raw % totalSteps : 0;
    } else {
      pausedStepFloat = ctx ? getPlaybackStepFloat(ctx.currentTime) : 0;
      pausedRawStep = 0;
      pausedScheduleStep = null;
    }
  }

  function resumeFromPausedAnchor(isVisibilityResume = false) {
    if (resumeAnchor === 'absolute') {
      for (const slot of triggerSlots.values()) {
        if (slot.state === 'playing' || slot.state === 'armed') {
          const anchorStep = pausedScheduleStep ?? Math.ceil(pausedRawStep);
          slot.nextRelStep = Math.max(0, Math.min(slot.totalSteps, anchorStep - slot.startAbsStep));
        }
      }
      startFromStep(pausedRawStep, pausedScheduleStep, true, isVisibilityResume);
    } else {
      cancelTriggers('paused');
      startFromStep(pausedStepFloat, null, false, isVisibilityResume);
      if (pendingBpm !== null) {
        pendingBpmAtStep =
          Math.ceil(Math.max(1, nextScheduleStep) / STEPS_PER_MEASURE) * STEPS_PER_MEASURE;
        notifyState();
      }
    }
  }

  function pause() {
    if (manualPaused) return false;
    if (!playing) {
      if (pausedByVisibility) {
        manualPaused = true;
        cancelTriggers('paused');
        notifyState({ reason: 'user_pause' });
        return true;
      }
      return false;
    }
    capturePauseAnchor();
    clearTimers();
    playing = false;
    manualPaused = true;
    cancelTriggers('paused');
    if (activeKit && typeof activeKit.stopAll === 'function') {
      activeKit.stopAll();
    }
    if (activeAccompSynth && typeof activeAccompSynth.stopAll === 'function') {
      activeAccompSynth.stopAll();
    }
    notifyState({ reason: 'user_pause' });
    return true;
  }

  function resume() {
    const docHidden = Boolean(doc && (doc.hidden === true || doc.visibilityState === 'hidden'));
    if (!manualPaused || pausedByVisibility || docHidden) {
      return false;
    }
    manualPaused = false;
    resumeFromPausedAnchor(true);
    return true;
  }

  function pauseForVisibility() {
    if (!playing) return;
    capturePauseAnchor();
    clearTimers();
    playing = false;
    pausedByVisibility = true;
    if (activeKit && typeof activeKit.stopAll === 'function') {
      activeKit.stopAll();
    }
    if (activeAccompSynth && typeof activeAccompSynth.stopAll === 'function') {
      activeAccompSynth.stopAll();
    }
    notifyState({ reason: 'visibility_hidden' });
  }

  function resyncFromVisibility() {
    if (!pausedByVisibility) return;
    if (manualPaused) {
      pausedByVisibility = false;
      notifyState({ reason: 'visibility_visible' });
      return;
    }
    if (!resumeOnVisible) {
      stop('visibility_hidden');
      return;
    }
    resumeFromPausedAnchor(true);
  }

  function handleVisibilityChange() {
    if (!doc) return;
    const isHidden = doc.hidden === true || doc.visibilityState === 'hidden';
    if (isHidden) {
      if (playing) {
        pauseForVisibility();
      }
    } else if (pausedByVisibility) {
      if (manualPaused) {
        pausedByVisibility = false;
        notifyState({ reason: 'visibility_visible' });
      } else {
        resyncFromVisibility();
      }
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
    setAccompaniment,
    setAccompanimentEnabled,
    setSpeed,
    setBpm,
    setSwing,
    setLoop,
    start,
    stop,
    pause,
    resume,
    tick,
    emitFrameAt,
    pauseForVisibility,
    resyncFromVisibility,
    triggerPattern,
    cancelTriggers,
    getTriggerStates,
    dispose,
    isPlaying: () => playing,
    isPaused: () => manualPaused,
    isPausedByVisibility: () => pausedByVisibility,
    getSpeedId: () => speedId,
    getBpm: () => bpm,
    getPendingBpm: () => pendingBpm,
    getSwing: () => swingFraction,
    getLoop: () => loop,
    getTotalSteps: () => totalSteps,
    getAccompaniment: () => accompPiece,
    isAccompanimentEnabled: () => Boolean(accompEnabled && accompPiece),
    getAccompanimentTotalSteps: () => accompTotalSteps,
    getAccompanimentTotalMeasures: () => accompMeasures,
  };
}
