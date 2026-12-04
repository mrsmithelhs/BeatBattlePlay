/**
 * Classroom Playground 18-Voice Hybrid Sound Bank (`site/src/playground/soundBank.js`).
 *
 * Implements the shared `scheduler.js` kit contract (`playSound(soundId, whenTime)`, `stopAll()`):
 * - 6 CC0 WAV voices via `createSampleKit` (`kitA_*`, `kitB_*`) with instant synth fallback
 * - 12 zero-byte Web Audio synthesized voices (expanded kit, classroom percussion, pitched bass)
 * - Safety headroom master gain + DynamicsCompressorNode limiter so 7 stacked tracks never clip
 */

import { createSampleKit, prefetchKitBuffers } from '../audio/kits.js';
import { getSoundMeta } from './soundCatalog.js';

function createNoiseBuffer(audioCtx) {
  const sampleRate = audioCtx.sampleRate || 44100;
  const length = Math.max(1, Math.floor(sampleRate * 0.7));
  const buffer = audioCtx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  let seed = 0x2468ace1;
  for (let i = 0; i < length; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = (seed / 0xffffffff) * 2 - 1;
  }
  return buffer;
}

export async function prefetchPlaygroundAudio(options = {}) {
  const [kitA, kitB] = await Promise.all([
    prefetchKitBuffers('kitA', options),
    prefetchKitBuffers('kitB', options),
  ]);
  return { kitA, kitB };
}

export function createPlaygroundSoundBank(audioCtx, options = {}) {
  if (!audioCtx || typeof audioCtx.createGain !== 'function' || typeof audioCtx.createOscillator !== 'function') {
    throw new Error('createPlaygroundSoundBank requires a valid Web Audio AudioContext.');
  }

  const destination = options.destination ?? audioCtx.destination;
  const fetchFn = options.fetchFn ?? globalThis.fetch;

  const masterGain = audioCtx.createGain();
  masterGain.gain.value = typeof options.gain === 'number' ? options.gain : 0.56;

  const muteGate = audioCtx.createGain();
  muteGate.gain.value = 1;

  const hasLimiter = typeof audioCtx.createDynamicsCompressor === 'function';
  const limiter = hasLimiter ? audioCtx.createDynamicsCompressor() : null;
  if (limiter) {
    if (limiter.threshold) limiter.threshold.value = -6;
    if (limiter.knee) limiter.knee.value = 6;
    if (limiter.ratio) limiter.ratio.value = 4;
    if (limiter.attack) limiter.attack.value = 0.003;
    if (limiter.release) limiter.release.value = 0.09;
  }

  masterGain.connect(muteGate);
  if (limiter) {
    muteGate.connect(limiter);
    limiter.connect(destination);
  } else {
    muteGate.connect(destination);
  }

  const prefetchedAll = options.prefetched ?? null;
  const prefetchedKitA =
    options.prefetchedKitA ??
    (prefetchedAll && typeof prefetchedAll.then === 'function'
      ? prefetchedAll.then((res) => res?.kitA ?? null)
      : prefetchedAll?.kitA ?? null);
  const prefetchedKitB =
    options.prefetchedKitB ??
    (prefetchedAll && typeof prefetchedAll.then === 'function'
      ? prefetchedAll.then((res) => res?.kitB ?? null)
      : prefetchedAll?.kitB ?? null);

  const kitA = createSampleKit(audioCtx, {
    kitId: 'kitA',
    destination: masterGain,
    gain: 0.92,
    fetchFn,
    prefetchedBuffers: prefetchedKitA,
  });

  const kitB = createSampleKit(audioCtx, {
    kitId: 'kitB',
    destination: masterGain,
    gain: 0.92,
    fetchFn,
    prefetchedBuffers: prefetchedKitB,
  });

  function createVoiceBus() {
    const bus = audioCtx.createGain();
    bus.gain.value = 1;
    bus.connect(masterGain);
    return bus;
  }

  let voiceBus = createVoiceBus();
  let muted = false;
  const noiseBuffer = createNoiseBuffer(audioCtx);
  const activeNodes = new Set();

  function trackNode(node, extraNodes = []) {
    activeNodes.add(node);
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      activeNodes.delete(node);
      try {
        node.disconnect?.();
      } catch {
        // Ignore already-disconnected nodes
      }
      for (const extra of extraNodes) {
        try {
          extra?.disconnect?.();
        } catch {
          // Ignore already-disconnected auxiliary nodes
        }
      }
    };
    if (typeof node.addEventListener === 'function') {
      node.addEventListener('ended', cleanup, { once: true });
    } else {
      node.onended = cleanup;
    }
  }

  function spawnOsc({ type = 'sine', freqStart, freqEnd = null, freqRampSec = 0.08, peak = 0.5, attackSec = 0.002, decaySec = 0.14, when, target = voiceBus, extraNodes = [] }) {
    const osc = audioCtx.createOscillator();
    const env = audioCtx.createGain();
    osc.type = type;

    if (osc.frequency) {
      osc.frequency.setValueAtTime?.(freqStart, when);
      if (freqEnd !== null && freqEnd !== freqStart) {
        if (typeof osc.frequency.exponentialRampToValueAtTime === 'function' && freqEnd > 0) {
          osc.frequency.exponentialRampToValueAtTime(freqEnd, when + freqRampSec);
        } else {
          osc.frequency.linearRampToValueAtTime?.(freqEnd, when + freqRampSec);
        }
      }
    }

    if (env.gain) {
      env.gain.setValueAtTime?.(0.0001, when);
      env.gain.linearRampToValueAtTime?.(peak, when + attackSec);
      if (typeof env.gain.exponentialRampToValueAtTime === 'function') {
        env.gain.exponentialRampToValueAtTime(0.0001, when + decaySec);
      } else {
        env.gain.linearRampToValueAtTime?.(0, when + decaySec);
      }
    }

    osc.connect(env);
    env.connect(target);
    trackNode(osc, [env, ...extraNodes]);
    osc.start(when);
    osc.stop(when + decaySec + 0.02);
  }

  function spawnNoise({ filterType = 'bandpass', freq = 2000, q = 1, peak = 0.4, attackSec = 0.002, decaySec = 0.12, when, target = voiceBus }) {
    const src = audioCtx.createBufferSource();
    src.buffer = noiseBuffer;

    const filter = audioCtx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency?.setValueAtTime?.(freq, when);
    filter.Q?.setValueAtTime?.(q, when);

    const env = audioCtx.createGain();
    if (env.gain) {
      env.gain.setValueAtTime?.(0.0001, when);
      env.gain.linearRampToValueAtTime?.(peak, when + attackSec);
      if (typeof env.gain.exponentialRampToValueAtTime === 'function') {
        env.gain.exponentialRampToValueAtTime(0.0001, when + decaySec);
      } else {
        env.gain.linearRampToValueAtTime?.(0, when + decaySec);
      }
    }

    src.connect(filter);
    filter.connect(env);
    env.connect(target);
    trackNode(src, [filter, env]);
    src.start(when);
    src.stop(when + decaySec + 0.02);
  }

  function playSynthVoice(soundId, when) {
    switch (soundId) {
      case 'open_hat': {
        spawnNoise({
          filterType: 'highpass',
          freq: 6600,
          q: 0.7,
          peak: 0.36,
          attackSec: 0.002,
          decaySec: 0.25,
          when,
        });
        spawnNoise({
          filterType: 'bandpass',
          freq: 9800,
          q: 2.2,
          peak: 0.18,
          attackSec: 0.002,
          decaySec: 0.22,
          when,
        });
        break;
      }
      case 'clap': {
        // 3 tight micro-bursts + diffused tail
        spawnNoise({ filterType: 'bandpass', freq: 1450, q: 1.4, peak: 0.44, attackSec: 0.001, decaySec: 0.022, when });
        spawnNoise({ filterType: 'bandpass', freq: 1550, q: 1.4, peak: 0.42, attackSec: 0.001, decaySec: 0.022, when: when + 0.011 });
        spawnNoise({ filterType: 'bandpass', freq: 1400, q: 1.4, peak: 0.4, attackSec: 0.001, decaySec: 0.025, when: when + 0.022 });
        spawnNoise({ filterType: 'bandpass', freq: 1350, q: 1.1, peak: 0.52, attackSec: 0.002, decaySec: 0.16, when: when + 0.03 });
        break;
      }
      case 'rimshot': {
        spawnOsc({ type: 'triangle', freqStart: 470, freqEnd: 330, freqRampSec: 0.025, peak: 0.5, attackSec: 0.001, decaySec: 0.045, when });
        spawnNoise({ filterType: 'bandpass', freq: 1950, q: 3.4, peak: 0.42, attackSec: 0.001, decaySec: 0.028, when });
        break;
      }
      case 'low_tom': {
        spawnOsc({ type: 'sine', freqStart: 138, freqEnd: 66, freqRampSec: 0.15, peak: 0.78, attackSec: 0.003, decaySec: 0.24, when });
        spawnOsc({ type: 'triangle', freqStart: 210, freqEnd: 95, freqRampSec: 0.06, peak: 0.2, attackSec: 0.002, decaySec: 0.08, when });
        break;
      }
      case 'high_tom': {
        spawnOsc({ type: 'sine', freqStart: 245, freqEnd: 126, freqRampSec: 0.12, peak: 0.72, attackSec: 0.003, decaySec: 0.19, when });
        spawnOsc({ type: 'triangle', freqStart: 360, freqEnd: 180, freqRampSec: 0.05, peak: 0.18, attackSec: 0.002, decaySec: 0.07, when });
        break;
      }
      case 'crash_ride': {
        const hp = audioCtx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency?.setValueAtTime?.(3900, when);
        hp.connect(voiceBus);
        spawnOsc({ type: 'square', freqStart: 311, peak: 0.09, attackSec: 0.002, decaySec: 0.34, when, target: hp, extraNodes: [hp] });
        spawnOsc({ type: 'square', freqStart: 467, peak: 0.08, attackSec: 0.002, decaySec: 0.32, when, target: hp });
        spawnOsc({ type: 'triangle', freqStart: 719, peak: 0.08, attackSec: 0.002, decaySec: 0.28, when, target: hp });
        spawnNoise({ filterType: 'highpass', freq: 5400, q: 0.8, peak: 0.32, attackSec: 0.003, decaySec: 0.38, when });
        break;
      }
      case 'clave': {
        spawnOsc({ type: 'sine', freqStart: 2460, freqEnd: 2360, freqRampSec: 0.025, peak: 0.5, attackSec: 0.001, decaySec: 0.044, when });
        spawnOsc({ type: 'triangle', freqStart: 1230, freqEnd: 1190, freqRampSec: 0.025, peak: 0.22, attackSec: 0.001, decaySec: 0.038, when });
        break;
      }
      case 'cowbell': {
        const bp = audioCtx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency?.setValueAtTime?.(760, when);
        bp.Q?.setValueAtTime?.(2.6, when);
        bp.connect(voiceBus);
        spawnOsc({ type: 'square', freqStart: 540, peak: 0.36, attackSec: 0.002, decaySec: 0.14, when, target: bp, extraNodes: [bp] });
        spawnOsc({ type: 'square', freqStart: 800, peak: 0.3, attackSec: 0.002, decaySec: 0.14, when, target: bp });
        break;
      }
      case 'shaker': {
        spawnNoise({ filterType: 'bandpass', freq: 5600, q: 1.7, peak: 0.28, attackSec: 0.009, decaySec: 0.068, when });
        break;
      }
      case 'metronome_click': {
        spawnOsc({ type: 'triangle', freqStart: 1520, freqEnd: 1120, freqRampSec: 0.018, peak: 0.45, attackSec: 0.001, decaySec: 0.03, when });
        break;
      }
      case 'sub_bass_c2': {
        // C2 = 65.41 Hz
        spawnOsc({ type: 'sine', freqStart: 92, freqEnd: 65.41, freqRampSec: 0.028, peak: 0.78, attackSec: 0.005, decaySec: 0.28, when });
        spawnOsc({ type: 'triangle', freqStart: 130.81, freqEnd: 130.81, freqRampSec: 0.01, peak: 0.12, attackSec: 0.005, decaySec: 0.16, when });
        break;
      }
      case 'bass_pluck_g2': {
        // G2 = 98.00 Hz through resonant lowpass sweep
        const lpf = audioCtx.createBiquadFilter();
        lpf.type = 'lowpass';
        lpf.frequency?.setValueAtTime?.(980, when);
        if (typeof lpf.frequency?.exponentialRampToValueAtTime === 'function') {
          lpf.frequency.exponentialRampToValueAtTime(220, when + 0.14);
        } else {
          lpf.frequency?.linearRampToValueAtTime?.(220, when + 0.14);
        }
        lpf.Q?.setValueAtTime?.(2.0, when);
        lpf.connect(voiceBus);
        spawnOsc({ type: 'sawtooth', freqStart: 98.0, peak: 0.48, attackSec: 0.003, decaySec: 0.22, when, target: lpf, extraNodes: [lpf] });
        spawnOsc({ type: 'triangle', freqStart: 98.0, peak: 0.28, attackSec: 0.003, decaySec: 0.22, when, target: lpf });
        break;
      }
      default:
        break;
    }
  }

  function playSound(soundId, whenTime) {
    const meta = getSoundMeta(soundId);
    if (!meta) return;
    const now = Number.isFinite(audioCtx.currentTime) ? audioCtx.currentTime : 0;
    const parsedWhen = Number(whenTime);
    const when = Math.max(now, Number.isFinite(parsedWhen) ? parsedWhen : now);

    if (meta.source === 'kitA') {
      kitA.playSound(meta.kitLane, when);
      return;
    }
    if (meta.source === 'kitB') {
      kitB.playSound(meta.kitLane, when);
      return;
    }
    playSynthVoice(soundId, when);
  }

  function stopAll() {
    const now = Number.isFinite(audioCtx.currentTime) ? audioCtx.currentTime : 0;
    const oldBus = voiceBus;
    if (oldBus?.gain) {
      oldBus.gain.cancelScheduledValues?.(now);
      oldBus.gain.setValueAtTime?.(oldBus.gain.value ?? 1, now);
      oldBus.gain.linearRampToValueAtTime?.(0, now + 0.015);
    }
    voiceBus = createVoiceBus();
    if (typeof oldBus?.disconnect === 'function' && typeof globalThis.setTimeout === 'function') {
      const cleanupTimer = globalThis.setTimeout(() => {
        try {
          oldBus.disconnect();
        } catch {
          // Ignore already-disconnected bus
        }
      }, 70);
      cleanupTimer?.unref?.();
    }

    for (const node of activeNodes) {
      try {
        node.stop?.(now + 0.02);
      } catch {
        // Ignore InvalidStateError if already stopped
      }
    }
    activeNodes.clear();
    kitA.stopAll();
    kitB.stopAll();
  }

  function setMuted(nextMuted) {
    muted = Boolean(nextMuted);
    const now = Number.isFinite(audioCtx.currentTime) ? audioCtx.currentTime : 0;
    const target = muted ? 0 : 1;
    const param = muteGate.gain;
    if (!param) return;
    param.cancelScheduledValues?.(now);
    if (typeof param.setTargetAtTime === 'function') {
      param.setTargetAtTime(target, now, 0.003);
    } else if (typeof param.linearRampToValueAtTime === 'function') {
      param.setValueAtTime?.(Number.isFinite(param.value) ? param.value : target, now);
      param.linearRampToValueAtTime(target, now + 0.01);
    } else {
      param.value = target;
    }
  }

  function retryLoad() {
    return Promise.all([kitA.retryLoad(), kitB.retryLoad()]);
  }

  return {
    id: 'playground-hybrid',
    ready: true,
    masterGain,
    hasLimiter,
    playSound,
    stopAll,
    setMuted,
    isMuted: () => muted,
    retryLoad,
    getKitModes: () => ({
      kitA: kitA.getMode(),
      kitB: kitB.getMode(),
    }),
  };
}
