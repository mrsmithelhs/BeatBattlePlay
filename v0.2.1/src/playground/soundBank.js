/**
 * Classroom Playground 24-Voice Hybrid Sound Bank (`site/src/playground/soundBank.js`).
 *
 * Implements the shared `scheduler.js` kit contract (`playSound(soundId, whenTime, options)`, `stopAll()`):
 * - 6 CC0 WAV voices (`kitA_*`, `kitB_*`) with per-voice velocity scaling & instant synth fallback
 * - 18 zero-byte Web Audio synthesized voices (jazz kit, expanded drum kit, Latin/classroom percussion, pitched bass)
 * - Safety headroom master gain + DynamicsCompressorNode limiter so 7 stacked tracks never clip
 */

import { KIT_MANIFEST, prefetchKitBuffers, trimLeadingSilence } from '../audio/kits.js';
import { getSoundMeta } from './soundCatalog.js';

const MAX_VOICE_VELOCITY = 1.5;
const MAX_ACTIVE_NODES = 96;

function clampVelocity(rawVelocity) {
  if (rawVelocity === undefined || rawVelocity === null) return 1;
  const num = Number(rawVelocity);
  if (!Number.isFinite(num)) return 1;
  return Math.max(0, Math.min(MAX_VOICE_VELOCITY, num));
}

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

function decodeAudioBuffer(audioCtx, arrayBuffer) {
  if (!audioCtx || typeof audioCtx.decodeAudioData !== 'function') {
    return Promise.reject(new Error('AudioContext.decodeAudioData is unavailable.'));
  }
  if (!arrayBuffer || typeof arrayBuffer.slice !== 'function') {
    return Promise.reject(new Error('Invalid ArrayBuffer for decodeAudioData.'));
  }

  const detachedSafeCopy = arrayBuffer.slice(0);
  return new Promise((resolve, reject) => {
    let settled = false;
    const settleOk = (decoded) => {
      if (!settled) {
        settled = true;
        resolve(decoded);
      }
    };
    const settleErr = (err) => {
      if (!settled) {
        settled = true;
        reject(err instanceof Error ? err : new Error(String(err || 'decodeAudioData failed')));
      }
    };

    try {
      const maybePromise = audioCtx.decodeAudioData(detachedSafeCopy, settleOk, settleErr);
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(settleOk, settleErr);
      }
    } catch (err) {
      settleErr(err);
    }
  });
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

  function createSampleKitSlot(kitId, buffersOverride) {
    const slot = {
      kitId,
      mode: 'fallback',
      decodedBuffers: null,
      inFlightLoad: null,
    };

    async function loadAndDecode(override) {
      try {
        const entry = KIT_MANIFEST[kitId];
        if (!entry) return { mode: 'fallback', kitId };

        const rawBuffers = override
          ? typeof override.then === 'function'
            ? await override
            : override
          : await prefetchKitBuffers(kitId, { fetchFn });
        if (!rawBuffers) return { mode: 'fallback', kitId };

        const lanes = Object.keys(entry.sounds);
        for (const lane of lanes) {
          if (!rawBuffers[lane]) return { mode: 'fallback', kitId };
        }

        const decodedList = await Promise.all(
          lanes.map(async (lane) => {
            const decoded = await decodeAudioBuffer(audioCtx, rawBuffers[lane]);
            if (!decoded) throw new Error(`Decoded buffer for "${lane}" is empty.`);
            return trimLeadingSilence(audioCtx, decoded);
          }),
        );

        const nextBuffers = {};
        for (let i = 0; i < lanes.length; i += 1) {
          nextBuffers[lanes[i]] = decodedList[i];
        }
        slot.decodedBuffers = nextBuffers;
        slot.mode = 'wav';
        return { mode: 'wav', kitId };
      } catch {
        slot.mode = 'fallback';
        slot.decodedBuffers = null;
        return { mode: 'fallback', kitId };
      }
    }

    function startLoad(override) {
      const p = loadAndDecode(override).finally(() => {
        if (slot.inFlightLoad === p) {
          slot.inFlightLoad = null;
        }
      });
      slot.inFlightLoad = p;
      return p;
    }

    startLoad(buffersOverride);

    slot.retryLoad = () => {
      if (slot.mode === 'wav') return Promise.resolve({ mode: 'wav', kitId });
      if (slot.inFlightLoad) return slot.inFlightLoad;
      return startLoad(null);
    };

    return slot;
  }

  const kitSlots = {
    kitA: createSampleKitSlot('kitA', prefetchedKitA),
    kitB: createSampleKitSlot('kitB', prefetchedKitB),
  };

  function createVoiceBus() {
    const bus = audioCtx.createGain();
    bus.gain.value = 1;
    bus.connect(masterGain);
    return bus;
  }

  let voiceBus = createVoiceBus();
  let muted = false;
  const noiseBuffer = createNoiseBuffer(audioCtx);
  const activeNodes = new Map();

  function createSharedCleanup(node, refCount) {
    let remaining = refCount;
    return () => {
      remaining -= 1;
      if (remaining <= 0) {
        try {
          node?.disconnect?.();
        } catch {
          // Ignore already-disconnected shared filter
        }
      }
    };
  }

  function trackNode(node, extraNodes = [], fadeGainNode = null) {
    if (activeNodes.size >= MAX_ACTIVE_NODES) {
      const oldest = activeNodes.entries().next().value;
      if (oldest) {
        const [oldNode, oldMeta] = oldest;
        const now = Number.isFinite(audioCtx.currentTime) ? audioCtx.currentTime : 0;
        if (oldMeta.fadeGainNode?.gain) {
          oldMeta.fadeGainNode.gain.cancelScheduledValues?.(now);
          oldMeta.fadeGainNode.gain.setValueAtTime?.(oldMeta.fadeGainNode.gain.value ?? 0, now);
          oldMeta.fadeGainNode.gain.linearRampToValueAtTime?.(0, now + 0.005);
        }
        try {
          oldNode.stop?.(now + 0.006);
        } catch {
          // Ignore stop error on already-finished oldest node
        }
        oldMeta.cleanup();
      }
    }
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
        if (typeof extra === 'function') {
          extra();
        } else {
          try {
            extra?.disconnect?.();
          } catch {
            // Ignore already-disconnected auxiliary nodes
          }
        }
      }
    };
    activeNodes.set(node, { cleanup, fadeGainNode });
    if (typeof node.addEventListener === 'function') {
      node.addEventListener('ended', cleanup, { once: true });
    } else {
      node.onended = cleanup;
    }
  }

  function spawnOsc({
    type = 'sine',
    freqStart,
    freqEnd = null,
    freqRampSec = 0.08,
    peak = 0.5,
    attackSec = 0.002,
    decaySec = 0.14,
    when,
    target = voiceBus,
    extraNodes = [],
  }) {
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
      env.gain.linearRampToValueAtTime?.(Math.max(0.0001, peak), when + attackSec);
      if (typeof env.gain.exponentialRampToValueAtTime === 'function') {
        env.gain.exponentialRampToValueAtTime(0.0001, when + decaySec);
      } else {
        env.gain.linearRampToValueAtTime?.(0, when + decaySec);
      }
    }

    osc.connect(env);
    env.connect(target);
    trackNode(osc, [env, ...extraNodes], env);
    osc.start(when);
    osc.stop(when + decaySec + 0.02);
  }

  function spawnNoise({
    filterType = 'bandpass',
    freq = 2000,
    freqEnd = null,
    freqRampSec = 0.12,
    q = 1,
    peak = 0.4,
    attackSec = 0.002,
    decaySec = 0.12,
    when,
    target = voiceBus,
    extraNodes = [],
  }) {
    const src = audioCtx.createBufferSource();
    src.buffer = noiseBuffer;

    const filter = audioCtx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency?.setValueAtTime?.(freq, when);
    if (freqEnd !== null && freqEnd !== freq) {
      if (typeof filter.frequency?.exponentialRampToValueAtTime === 'function' && freqEnd > 0) {
        filter.frequency.exponentialRampToValueAtTime(freqEnd, when + freqRampSec);
      } else {
        filter.frequency?.linearRampToValueAtTime?.(freqEnd, when + freqRampSec);
      }
    }
    filter.Q?.setValueAtTime?.(q, when);

    const env = audioCtx.createGain();
    if (env.gain) {
      env.gain.setValueAtTime?.(0.0001, when);
      env.gain.linearRampToValueAtTime?.(Math.max(0.0001, peak), when + attackSec);
      if (typeof env.gain.exponentialRampToValueAtTime === 'function') {
        env.gain.exponentialRampToValueAtTime(0.0001, when + decaySec);
      } else {
        env.gain.linearRampToValueAtTime?.(0, when + decaySec);
      }
    }

    src.connect(filter);
    filter.connect(env);
    env.connect(target);
    trackNode(src, [filter, env, ...extraNodes], env);
    src.start(when);
    src.stop(when + decaySec + 0.02);
  }

  function playSampleFallback(kitId, lane, when, velocity) {
    const isElectro = kitId === 'kitB';
    if (lane === 'kick') {
      spawnOsc({
        type: 'sine',
        freqStart: isElectro ? 165 : 148,
        freqEnd: isElectro ? 38 : 42,
        freqRampSec: 0.12,
        peak: 0.85 * velocity,
        attackSec: 0.003,
        decaySec: 0.22,
        when,
      });
      return;
    }
    if (lane === 'snare') {
      spawnNoise({
        filterType: 'bandpass',
        freq: isElectro ? 2250 : 1900,
        q: 0.9,
        peak: 0.6 * velocity,
        attackSec: 0.002,
        decaySec: 0.15,
        when,
      });
      spawnOsc({
        type: 'triangle',
        freqStart: isElectro ? 210 : 190,
        freqEnd: 112,
        freqRampSec: 0.075,
        peak: 0.38 * velocity,
        attackSec: 0.002,
        decaySec: 0.09,
        when,
      });
      return;
    }
    if (lane === 'hat') {
      spawnNoise({
        filterType: 'highpass',
        freq: isElectro ? 7400 : 6800,
        q: 0.8,
        peak: 0.34 * velocity,
        attackSec: 0.002,
        decaySec: 0.055,
        when,
      });
    }
  }

  function playKitVoice(kitId, lane, when, velocity) {
    const slot = kitSlots[kitId];
    if (!slot || slot.mode !== 'wav' || !slot.decodedBuffers || !Object.hasOwn(slot.decodedBuffers, lane)) {
      playSampleFallback(kitId, lane, when, velocity);
      return;
    }

    const source = audioCtx.createBufferSource();
    source.buffer = slot.decodedBuffers[lane];

    const env = audioCtx.createGain();
    if (env.gain) {
      env.gain.setValueAtTime?.(0.92 * velocity, when);
    }

    source.connect(env);
    env.connect(voiceBus);
    trackNode(source, [env]);
    source.start(when);
  }

  function playSynthVoice(soundId, when, velocity) {
    switch (soundId) {
      case 'open_hat': {
        spawnNoise({
          filterType: 'highpass',
          freq: 6600,
          q: 0.7,
          peak: 0.36 * velocity,
          attackSec: 0.002,
          decaySec: 0.25,
          when,
        });
        spawnNoise({
          filterType: 'bandpass',
          freq: 9800,
          q: 2.2,
          peak: 0.18 * velocity,
          attackSec: 0.002,
          decaySec: 0.22,
          when,
        });
        break;
      }
      case 'clap': {
        spawnNoise({ filterType: 'bandpass', freq: 1450, q: 1.4, peak: 0.44 * velocity, attackSec: 0.001, decaySec: 0.022, when });
        spawnNoise({ filterType: 'bandpass', freq: 1550, q: 1.4, peak: 0.42 * velocity, attackSec: 0.001, decaySec: 0.022, when: when + 0.011 });
        spawnNoise({ filterType: 'bandpass', freq: 1400, q: 1.4, peak: 0.4 * velocity, attackSec: 0.001, decaySec: 0.025, when: when + 0.022 });
        spawnNoise({ filterType: 'bandpass', freq: 1350, q: 1.1, peak: 0.52 * velocity, attackSec: 0.002, decaySec: 0.16, when: when + 0.03 });
        break;
      }
      case 'rimshot': {
        spawnOsc({ type: 'triangle', freqStart: 470, freqEnd: 330, freqRampSec: 0.025, peak: 0.5 * velocity, attackSec: 0.001, decaySec: 0.045, when });
        spawnNoise({ filterType: 'bandpass', freq: 1950, q: 3.4, peak: 0.42 * velocity, attackSec: 0.001, decaySec: 0.028, when });
        break;
      }
      case 'low_tom': {
        spawnOsc({ type: 'sine', freqStart: 138, freqEnd: 66, freqRampSec: 0.15, peak: 0.78 * velocity, attackSec: 0.003, decaySec: 0.24, when });
        spawnOsc({ type: 'triangle', freqStart: 210, freqEnd: 95, freqRampSec: 0.06, peak: 0.2 * velocity, attackSec: 0.002, decaySec: 0.08, when });
        break;
      }
      case 'high_tom': {
        spawnOsc({ type: 'sine', freqStart: 245, freqEnd: 126, freqRampSec: 0.12, peak: 0.72 * velocity, attackSec: 0.003, decaySec: 0.19, when });
        spawnOsc({ type: 'triangle', freqStart: 360, freqEnd: 180, freqRampSec: 0.05, peak: 0.18 * velocity, attackSec: 0.002, decaySec: 0.07, when });
        break;
      }
      case 'crash_ride': {
        const hp = audioCtx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency?.setValueAtTime?.(3900, when);
        hp.connect(voiceBus);
        const releaseHp = createSharedCleanup(hp, 3);
        spawnOsc({ type: 'square', freqStart: 311, peak: 0.09 * velocity, attackSec: 0.002, decaySec: 0.34, when, target: hp, extraNodes: [releaseHp] });
        spawnOsc({ type: 'square', freqStart: 467, peak: 0.08 * velocity, attackSec: 0.002, decaySec: 0.32, when, target: hp, extraNodes: [releaseHp] });
        spawnOsc({ type: 'triangle', freqStart: 719, peak: 0.08 * velocity, attackSec: 0.002, decaySec: 0.28, when, target: hp, extraNodes: [releaseHp] });
        spawnNoise({ filterType: 'highpass', freq: 5400, q: 0.8, peak: 0.32 * velocity, attackSec: 0.003, decaySec: 0.38, when });
        break;
      }
      case 'jazz_ride': {
        // Crisp stick-on-bronze ping + resonant bandpass partials + warm shimmer tail
        spawnOsc({ type: 'triangle', freqStart: 2850, freqEnd: 2620, freqRampSec: 0.018, peak: 0.22 * velocity, attackSec: 0.001, decaySec: 0.09, when });
        const bp = audioCtx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency?.setValueAtTime?.(5200, when);
        bp.Q?.setValueAtTime?.(1.8, when);
        bp.connect(voiceBus);
        const releaseBp = createSharedCleanup(bp, 3);
        spawnOsc({ type: 'square', freqStart: 587, peak: 0.08 * velocity, attackSec: 0.001, decaySec: 0.42, when, target: bp, extraNodes: [releaseBp] });
        spawnOsc({ type: 'square', freqStart: 845, peak: 0.07 * velocity, attackSec: 0.001, decaySec: 0.36, when, target: bp, extraNodes: [releaseBp] });
        spawnOsc({ type: 'triangle', freqStart: 1240, peak: 0.08 * velocity, attackSec: 0.001, decaySec: 0.32, when, target: bp, extraNodes: [releaseBp] });
        spawnNoise({ filterType: 'bandpass', freq: 6800, q: 1.4, peak: 0.22 * velocity, attackSec: 0.003, decaySec: 0.44, when });
        break;
      }
      case 'foot_hat_chick': {
        // Tight short pedal "chick" transient tailored for beats 2 & 4
        spawnNoise({ filterType: 'highpass', freq: 7200, q: 1.2, peak: 0.38 * velocity, attackSec: 0.001, decaySec: 0.042, when });
        spawnNoise({ filterType: 'bandpass', freq: 4400, q: 2.5, peak: 0.24 * velocity, attackSec: 0.001, decaySec: 0.032, when });
        spawnOsc({ type: 'triangle', freqStart: 320, freqEnd: 160, freqRampSec: 0.015, peak: 0.14 * velocity, attackSec: 0.001, decaySec: 0.025, when });
        break;
      }
      case 'brush_snare': {
        // Swept soft bandpassed noise swish + gentle transient
        spawnNoise({
          filterType: 'bandpass',
          freq: 2200,
          freqEnd: 3900,
          freqRampSec: 0.14,
          q: 0.85,
          peak: 0.36 * velocity,
          attackSec: 0.014,
          decaySec: 0.19,
          when,
        });
        spawnNoise({ filterType: 'bandpass', freq: 1700, q: 1.2, peak: 0.2 * velocity, attackSec: 0.002, decaySec: 0.055, when });
        spawnOsc({ type: 'sine', freqStart: 175, freqEnd: 130, freqRampSec: 0.04, peak: 0.18 * velocity, attackSec: 0.002, decaySec: 0.07, when });
        break;
      }
      case 'clave': {
        spawnOsc({ type: 'sine', freqStart: 2460, freqEnd: 2360, freqRampSec: 0.025, peak: 0.5 * velocity, attackSec: 0.001, decaySec: 0.044, when });
        spawnOsc({ type: 'triangle', freqStart: 1230, freqEnd: 1190, freqRampSec: 0.025, peak: 0.22 * velocity, attackSec: 0.001, decaySec: 0.038, when });
        break;
      }
      case 'cowbell': {
        const bp = audioCtx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency?.setValueAtTime?.(760, when);
        bp.Q?.setValueAtTime?.(2.6, when);
        bp.connect(voiceBus);
        const releaseBp = createSharedCleanup(bp, 2);
        spawnOsc({ type: 'square', freqStart: 540, peak: 0.36 * velocity, attackSec: 0.002, decaySec: 0.14, when, target: bp, extraNodes: [releaseBp] });
        spawnOsc({ type: 'square', freqStart: 800, peak: 0.3 * velocity, attackSec: 0.002, decaySec: 0.14, when, target: bp, extraNodes: [releaseBp] });
        break;
      }
      case 'shaker': {
        spawnNoise({ filterType: 'bandpass', freq: 5600, q: 1.7, peak: 0.28 * velocity, attackSec: 0.009, decaySec: 0.068, when });
        break;
      }
      case 'conga_high': {
        spawnOsc({ type: 'sine', freqStart: 330, freqEnd: 235, freqRampSec: 0.055, peak: 0.72 * velocity, attackSec: 0.002, decaySec: 0.19, when });
        spawnOsc({ type: 'triangle', freqStart: 495, freqEnd: 350, freqRampSec: 0.035, peak: 0.18 * velocity, attackSec: 0.002, decaySec: 0.08, when });
        spawnNoise({ filterType: 'bandpass', freq: 1400, q: 1.6, peak: 0.18 * velocity, attackSec: 0.001, decaySec: 0.022, when });
        break;
      }
      case 'conga_low': {
        spawnOsc({ type: 'sine', freqStart: 225, freqEnd: 150, freqRampSec: 0.075, peak: 0.78 * velocity, attackSec: 0.003, decaySec: 0.24, when });
        spawnOsc({ type: 'triangle', freqStart: 335, freqEnd: 220, freqRampSec: 0.045, peak: 0.18 * velocity, attackSec: 0.002, decaySec: 0.09, when });
        spawnNoise({ filterType: 'bandpass', freq: 1050, q: 1.4, peak: 0.14 * velocity, attackSec: 0.001, decaySec: 0.024, when });
        break;
      }
      case 'tambourine': {
        spawnOsc({ type: 'triangle', freqStart: 390, freqEnd: 240, freqRampSec: 0.02, peak: 0.24 * velocity, attackSec: 0.001, decaySec: 0.045, when });
        spawnNoise({ filterType: 'highpass', freq: 7600, q: 0.9, peak: 0.34 * velocity, attackSec: 0.002, decaySec: 0.11, when });
        spawnNoise({ filterType: 'bandpass', freq: 10400, q: 2.0, peak: 0.26 * velocity, attackSec: 0.004, decaySec: 0.13, when: when + 0.012 });
        break;
      }
      case 'metronome_click': {
        spawnOsc({ type: 'triangle', freqStart: 1520, freqEnd: 1120, freqRampSec: 0.018, peak: 0.45 * velocity, attackSec: 0.001, decaySec: 0.03, when });
        break;
      }
      case 'sub_bass_c2': {
        // C2 = 65.41 Hz
        spawnOsc({ type: 'sine', freqStart: 92, freqEnd: 65.41, freqRampSec: 0.028, peak: 0.78 * velocity, attackSec: 0.005, decaySec: 0.28, when });
        spawnOsc({ type: 'triangle', freqStart: 130.81, freqEnd: 130.81, freqRampSec: 0.01, peak: 0.12 * velocity, attackSec: 0.005, decaySec: 0.16, when });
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
        const releaseLpf = createSharedCleanup(lpf, 2);
        spawnOsc({ type: 'sawtooth', freqStart: 98.0, peak: 0.48 * velocity, attackSec: 0.003, decaySec: 0.22, when, target: lpf, extraNodes: [releaseLpf] });
        spawnOsc({ type: 'triangle', freqStart: 98.0, peak: 0.28 * velocity, attackSec: 0.003, decaySec: 0.22, when, target: lpf, extraNodes: [releaseLpf] });
        break;
      }
      default:
        break;
    }
  }

  function playSound(soundId, whenTime, playOptions = {}) {
    const meta = getSoundMeta(soundId);
    if (!meta) return;
    const velocity = clampVelocity(playOptions?.velocity);
    if (velocity <= 0) return;

    const now = Number.isFinite(audioCtx.currentTime) ? audioCtx.currentTime : 0;
    const parsedWhen = Number(whenTime);
    const when = Math.max(now, Number.isFinite(parsedWhen) ? parsedWhen : now);

    if (meta.source === 'kitA' || meta.source === 'kitB') {
      playKitVoice(meta.source, meta.kitLane, when, velocity);
      return;
    }
    playSynthVoice(soundId, when, velocity);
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

    for (const [node, meta] of Array.from(activeNodes.entries())) {
      try {
        node.stop?.(now + 0.02);
      } catch {
        // Ignore InvalidStateError if already stopped
      }
      meta.cleanup();
    }
    activeNodes.clear();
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
    return Promise.all([kitSlots.kitA.retryLoad(), kitSlots.kitB.retryLoad()]);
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
      kitA: kitSlots.kitA.mode,
      kitB: kitSlots.kitB.mode,
    }),
  };
}
