/**
 * Shared zero-byte Web Audio drum effect presets and lazy per-level delay bus controller
 * used identically by both CC0 WAV kits (`kits.js`) and synthesized kits (`synthKit.js`).
 */

export const EFFECT_VOLUME_GAINS = Object.freeze({
  full: 1.0,
  medium: 0.55,
  low: 0.25,
});

export const EFFECT_FILTER_PRESETS = Object.freeze({
  medium: Object.freeze({ frequency: 1400, q: 0.9 }),
  low: Object.freeze({ frequency: 500, q: 1.1 }),
});

export const EFFECT_DELAY_PRESETS = Object.freeze({
  low: Object.freeze({ sendGain: 0.3, feedback: 0.22 }),
  high: Object.freeze({ sendGain: 0.58, feedback: 0.44 }),
});

export const MAX_DELAY_FEEDBACK = 0.5;
export const DELAY_DAMPING_HZ = 3200;

export function setParamAtTime(param, value, when) {
  if (!param) return;
  if (typeof param.setValueAtTime === 'function') {
    param.setValueAtTime(value, when);
  } else {
    param.value = value;
  }
}

function disposeSingleDelayBus(bus, now) {
  if (!bus) return;
  for (const gainNode of [bus.feedback, bus.wetReturn]) {
    if (gainNode?.gain) {
      gainNode.gain.cancelScheduledValues?.(now);
      gainNode.gain.setValueAtTime?.(gainNode.gain.value ?? 0, now);
      gainNode.gain.linearRampToValueAtTime?.(0, now + 0.015);
    }
  }
  if (typeof globalThis.setTimeout === 'function') {
    const cleanupTimer = globalThis.setTimeout(() => {
      for (const node of [bus.input, bus.delayNode, bus.dampingFilter, bus.feedback, bus.wetReturn]) {
        try {
          node.disconnect?.();
        } catch {
          // Ignore already-disconnected nodes
        }
      }
    }, 60);
    cleanupTimer?.unref?.();
  }
}

export function createDelayController(audioCtx, masterGain, { initialDelayTimeSec = 0.75 } = {}) {
  let currentDelayTimeSec = initialDelayTimeSec;
  const busesByLevel = new Map();

  function setDelayTimeSec(sec, whenTime = null) {
    const num = Number(sec);
    if (!Number.isFinite(num) || num <= 0) return currentDelayTimeSec;
    const clamped = Math.max(0.06, Math.min(1.5, num));
    if (Math.abs(clamped - currentDelayTimeSec) < 1e-6) {
      return currentDelayTimeSec;
    }
    currentDelayTimeSec = clamped;
    const now = Number.isFinite(audioCtx?.currentTime) ? audioCtx.currentTime : 0;
    const t =
      whenTime !== null && Number.isFinite(Number(whenTime))
        ? Math.max(now, Number(whenTime))
        : now;
    for (const bus of busesByLevel.values()) {
      if (bus?.delayNode?.delayTime) {
        setParamAtTime(bus.delayNode.delayTime, currentDelayTimeSec, t);
      }
    }
    return currentDelayTimeSec;
  }

  function ensureBusForLevel(level) {
    const preset = EFFECT_DELAY_PRESETS[level];
    if (!preset) return null;
    if (busesByLevel.has(level)) {
      return busesByLevel.get(level);
    }
    if (typeof audioCtx?.createDelay !== 'function') return null;

    const input = audioCtx.createGain();
    input.gain.value = 1;

    const delayNode = audioCtx.createDelay(2.0);
    if (delayNode.delayTime) {
      delayNode.delayTime.value = currentDelayTimeSec;
    }

    const dampingFilter = audioCtx.createBiquadFilter();
    dampingFilter.type = 'lowpass';
    if (dampingFilter.frequency) dampingFilter.frequency.value = DELAY_DAMPING_HZ;
    if (dampingFilter.Q) dampingFilter.Q.value = 0.707;

    const feedback = audioCtx.createGain();
    feedback.gain.value = Math.min(MAX_DELAY_FEEDBACK, preset.feedback);

    const wetReturn = audioCtx.createGain();
    wetReturn.gain.value = 1;

    input.connect(delayNode);
    delayNode.connect(dampingFilter);
    dampingFilter.connect(feedback);
    feedback.connect(delayNode);
    dampingFilter.connect(wetReturn);
    wetReturn.connect(masterGain);

    const bus = { input, delayNode, dampingFilter, feedback, wetReturn, level };
    busesByLevel.set(level, bus);
    return bus;
  }

  function disposeAll(now) {
    if (busesByLevel.size === 0) return;
    const active = Array.from(busesByLevel.values());
    busesByLevel.clear();
    for (const bus of active) {
      disposeSingleDelayBus(bus, now);
    }
  }

  return {
    getDelayTimeSec: () => currentDelayTimeSec,
    setDelayTimeSec,
    ensureBusForLevel,
    disposeAll,
  };
}
