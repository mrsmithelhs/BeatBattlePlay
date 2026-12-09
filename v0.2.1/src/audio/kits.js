/**
 * Shared CC0-1.0 WAV Drum Kit Loader & Instant Synth Fallback (`site/src/audio/kits.js`).
 *
 * Implements the shared `scheduler.js` kit interface (`playSound(sound, whenTime)`, `stopAll()`),
 * immediately backed by `createSynthKit` while WAV bytes fetch & decode asynchronously so
 * first-click playback never stalls or fails offline.
 */

import { SOUND_LANES } from '../config.js';
import { createSynthKit } from './synthKit.js';
import {
  EFFECT_VOLUME_GAINS,
  EFFECT_FILTER_PRESETS,
  EFFECT_DELAY_PRESETS,
  setParamAtTime,
  createDelayController,
} from './kitEffects.js';

export const KIT_MANIFEST = Object.freeze({
  kitA: Object.freeze({
    id: 'kitA',
    label: 'Kit A (Studio)',
    sounds: Object.freeze({
      kick: new URL('../../assets/audio/kit-a-kick.wav', import.meta.url).href,
      snare: new URL('../../assets/audio/kit-a-snare.wav', import.meta.url).href,
      hat: new URL('../../assets/audio/kit-a-hat.wav', import.meta.url).href,
    }),
  }),
  kitB: Object.freeze({
    id: 'kitB',
    label: 'Kit B (Electronic)',
    sounds: Object.freeze({
      kick: new URL('../../assets/audio/kit-b-kick.wav', import.meta.url).href,
      snare: new URL('../../assets/audio/kit-b-snare.wav', import.meta.url).href,
      hat: new URL('../../assets/audio/kit-b-hat.wav', import.meta.url).href,
    }),
  }),
});

// Cache raw ArrayBuffers per fetchFn reference so browser sessions deduplicate across calls
// while isolated mock fetch functions in unit tests remain independent.
const fetchCachesByFn = new WeakMap();
const fallbackUrlCache = new Map();

function getUrlCache(fetchFn) {
  if (typeof fetchFn === 'function') {
    let cache = fetchCachesByFn.get(fetchFn);
    if (!cache) {
      cache = new Map();
      fetchCachesByFn.set(fetchFn, cache);
    }
    return cache;
  }
  return fallbackUrlCache;
}

export function clearPrefetchCache(fetchFn = null) {
  if (typeof fetchFn === 'function') {
    fetchCachesByFn.delete(fetchFn);
  } else {
    fallbackUrlCache.clear();
  }
}

/**
 * Scans channel 0 for the first sample with `Math.abs(sample) >= threshold` and returns
 * a trimmed `AudioBuffer` (or the original buffer if already non-silent at sample 0,
 * completely silent, or if `audioCtx.createBuffer` is unavailable in a minimal mock).
 */
export function trimLeadingSilence(audioCtx, audioBuffer, threshold = 0.005) {
  if (!audioBuffer || typeof audioBuffer.getChannelData !== 'function' || !audioBuffer.length) {
    return audioBuffer;
  }

  const ch0 = audioBuffer.getChannelData(0);
  if (!ch0 || typeof ch0.length !== 'number') {
    return audioBuffer;
  }

  const safeThreshold = Number.isFinite(threshold) && threshold >= 0 ? threshold : 0.005;
  let offset = -1;
  for (let i = 0; i < audioBuffer.length; i++) {
    if (Math.abs(ch0[i]) >= safeThreshold) {
      offset = i;
      break;
    }
  }

  if (offset <= 0 || offset >= audioBuffer.length) {
    return audioBuffer;
  }

  if (!audioCtx || typeof audioCtx.createBuffer !== 'function') {
    return audioBuffer;
  }

  const numChannels = Math.max(1, Number(audioBuffer.numberOfChannels) || 1);
  const trimmedLength = audioBuffer.length - offset;
  const sampleRate = Number(audioBuffer.sampleRate) || Number(audioCtx.sampleRate) || 22050;
  const trimmed = audioCtx.createBuffer(numChannels, trimmedLength, sampleRate);

  for (let ch = 0; ch < numChannels; ch++) {
    const src = audioBuffer.getChannelData(ch);
    const dst = trimmed.getChannelData(ch);
    if (typeof dst.set === 'function' && typeof src.subarray === 'function') {
      dst.set(src.subarray(offset));
    } else {
      for (let i = 0; i < trimmedLength; i++) {
        dst[i] = src[offset + i];
      }
    }
  }

  return trimmed;
}

async function fetchSingleAudioBuffer(url, fetchFn, urlCache) {
  if (!url || typeof fetchFn !== 'function') {
    return null;
  }

  if (urlCache.has(url)) {
    return urlCache.get(url);
  }

  const pending = (async () => {
    try {
      // Yield once before calling fetchFn so `urlCache.set(url, pending)` runs first
      // even if a synchronous mock fetchFn throws immediately.
      await Promise.resolve();
      const response = await fetchFn(url);
      if (!response || !response.ok || typeof response.arrayBuffer !== 'function') {
        urlCache.delete(url);
        return null;
      }
      const arrayBuffer = await response.arrayBuffer();
      if (!arrayBuffer || typeof arrayBuffer.slice !== 'function' || arrayBuffer.byteLength === 0) {
        urlCache.delete(url);
        return null;
      }
      return arrayBuffer;
    } catch {
      urlCache.delete(url);
      return null;
    }
  })();

  urlCache.set(url, pending);
  return pending;
}

/**
 * Fetches raw WAV `ArrayBuffer` bytes for a kit without instantiating any `AudioContext`.
 * Deduplicates in-flight fetches and caches successful downloads in memory.
 * Never throws; failed sounds resolve to `null`.
 */
export async function prefetchKitBuffers(kitId = 'kitA', { fetchFn = globalThis.fetch } = {}) {
  const entry = KIT_MANIFEST[kitId];
  const result = {};

  if (!entry) {
    for (const lane of SOUND_LANES) {
      result[lane] = null;
    }
    return result;
  }

  const urlCache = getUrlCache(fetchFn);
  const lanes = Object.keys(entry.sounds);
  const fetched = await Promise.all(
    lanes.map((lane) => fetchSingleAudioBuffer(entry.sounds[lane], fetchFn, urlCache)),
  );

  for (let i = 0; i < lanes.length; i++) {
    result[lanes[i]] = fetched[i] ?? null;
  }
  return result;
}

/**
 * Decodes an `ArrayBuffer` safely using a detached-safe `.slice(0)` copy,
 * supporting both modern Promise-returning and legacy Safari callback-style `decodeAudioData`.
 */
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

/**
 * Creates a WAV drum kit with instant `createSynthKit` fallback on frame 1.
 * Seamlessly promotes to pre-decoded trimmed `AudioBuffer` playback once all 3 sounds decode.
 */
export function createSampleKit(audioCtx, options = {}) {
  const {
    kitId = 'kitA',
    destination = audioCtx?.destination,
    fetchFn = globalThis.fetch,
    prefetchedBuffers = null,
  } = options;

  const fallbackKit = createSynthKit(audioCtx, { destination });

  const masterGain = audioCtx.createGain();
  // Headroom 0.62 prevents clipping on 3-drum chords and 6-drum BeatBattle clashes.
  masterGain.gain.value = typeof options.gain === 'number' ? options.gain : 0.62;
  masterGain.connect(destination ?? audioCtx.destination);

  function createVoiceBus() {
    const bus = audioCtx.createGain();
    bus.gain.value = 1;
    bus.connect(masterGain);
    return bus;
  }

  let voiceBus = createVoiceBus();
  const delayController = createDelayController(audioCtx, masterGain);
  let mode = 'fallback';
  let decodedBuffers = null;
  const MAX_ACTIVE_NODES = 60;
  const activeVoices = new Set();
  let activeNodeCount = 0;

  function setDelayTimeSec(sec, whenTime = null) {
    fallbackKit.setDelayTimeSec?.(sec, whenTime);
    return delayController.setDelayTimeSec(sec, whenTime);
  }

  async function loadAndDecode(buffersOverride) {
    try {
      const entry = KIT_MANIFEST[kitId];
      if (!entry) {
        return { mode: 'fallback', kitId };
      }

      const rawBuffers = buffersOverride
        ? typeof buffersOverride.then === 'function'
          ? await buffersOverride
          : buffersOverride
        : await prefetchKitBuffers(kitId, { fetchFn });

      if (!rawBuffers) {
        return { mode: 'fallback', kitId };
      }

      const lanes = Object.keys(entry.sounds);
      for (const lane of lanes) {
        if (!rawBuffers[lane]) {
          return { mode: 'fallback', kitId };
        }
      }

      const decodedList = await Promise.all(
        lanes.map(async (lane) => {
          const decoded = await decodeAudioBuffer(audioCtx, rawBuffers[lane]);
          if (!decoded) {
            throw new Error(`Decoded buffer for "${lane}" is empty.`);
          }
          return trimLeadingSilence(audioCtx, decoded);
        }),
      );

      const nextBuffers = {};
      for (let i = 0; i < lanes.length; i++) {
        nextBuffers[lanes[i]] = decodedList[i];
      }

      decodedBuffers = nextBuffers;
      mode = 'wav';
      return { mode: 'wav', kitId };
    } catch {
      mode = 'fallback';
      decodedBuffers = null;
      return { mode: 'fallback', kitId };
    }
  }

  let inFlightLoad = null;
  function startLoad(buffersOverride) {
    const p = loadAndDecode(buffersOverride).finally(() => {
      if (inFlightLoad === p) {
        inFlightLoad = null;
      }
    });
    inFlightLoad = p;
    return p;
  }

  const readyPromise = startLoad(prefetchedBuffers);

  function retryLoad() {
    if (mode === 'wav') {
      return Promise.resolve({ mode: 'wav', kitId });
    }
    if (inFlightLoad) {
      return inFlightLoad;
    }
    return startLoad(null);
  }

  function trackSource(source, extraNodes = null, tag = null) {
    let cleaned = false;
    const nodesList = Array.isArray(extraNodes)
      ? extraNodes.filter(Boolean)
      : extraNodes
        ? [extraNodes]
        : [];
    const nodesCost = 1 + nodesList.length;

    while (activeNodeCount + nodesCost > MAX_ACTIVE_NODES && activeVoices.size > 0) {
      const oldest = activeVoices.values().next().value;
      oldest.cancel();
    }

    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      activeVoices.delete(entry);
      activeNodeCount = Math.max(0, activeNodeCount - nodesCost);
      try {
        source.disconnect?.();
      } catch {
        // Ignore already-disconnected nodes
      }
      for (const extraNode of nodesList) {
        try {
          extraNode.disconnect?.();
        } catch {
          // Ignore already-disconnected node
        }
      }
    };

    const entry = {
      source,
      tag: tag ? String(tag) : null,
      nodesCost,
      cleanup,
      cancel() {
        const now = Number.isFinite(audioCtx.currentTime) ? audioCtx.currentTime : 0;
        try {
          source.stop?.(now);
        } catch {
          // Ignore InvalidStateError if already stopped or not started
        }
        cleanup();
      },
    };

    activeVoices.add(entry);
    activeNodeCount += nodesCost;

    if (typeof source.addEventListener === 'function') {
      source.addEventListener('ended', cleanup, { once: true });
    } else {
      source.onended = cleanup;
    }
  }

  function stopTagged(tag) {
    const key = tag ? String(tag) : null;
    if (!key) return;
    for (const entry of [...activeVoices]) {
      if (entry.tag === key) {
        entry.cancel();
      }
    }
    fallbackKit.stopTagged?.(key);
  }

  function playSound(sound, whenTime, options = {}) {
    const now = Number.isFinite(audioCtx.currentTime) ? audioCtx.currentTime : 0;
    const parsedWhen = Number(whenTime);
    const when = Math.max(now, Number.isFinite(parsedWhen) ? parsedWhen : now);
    const rawGain = options?.gain ?? options?.velocity ?? 1;
    const parsedGain = Number(rawGain);
    const baseGain = Number.isFinite(parsedGain) ? Math.max(0, Math.min(2, parsedGain)) : 1;
    const effects = options?.effects;
    const streamTag = options?.streamTag ?? null;

    if (mode !== 'wav' || !decodedBuffers || !Object.hasOwn(decodedBuffers, sound)) {
      if (baseGain === 1 && !effects && !streamTag) {
        fallbackKit.playSound(sound, when);
      } else {
        fallbackKit.playSound(sound, when, {
          ...(baseGain !== 1 ? { gain: baseGain } : {}),
          ...(effects ? { effects } : {}),
          ...(streamTag ? { streamTag } : {}),
        });
      }
      return;
    }

    const volScale = EFFECT_VOLUME_GAINS[effects?.volume] ?? 1.0;
    const totalGain = Math.max(0, Math.min(2, baseGain * volScale));
    const filterPreset = EFFECT_FILTER_PRESETS[effects?.filter] ?? null;
    const delayPreset = EFFECT_DELAY_PRESETS[effects?.delay] ?? null;

    const source = audioCtx.createBufferSource();
    source.buffer = decodedBuffers[sound];
    let currentNode = source;
    const cleanupNodes = [];

    if (totalGain !== 1 && typeof audioCtx.createGain === 'function') {
      const noteGain = audioCtx.createGain();
      setParamAtTime(noteGain.gain, totalGain, when);
      currentNode.connect(noteGain);
      currentNode = noteGain;
      cleanupNodes.push(noteGain);
    }

    if (filterPreset && typeof audioCtx.createBiquadFilter === 'function') {
      const filterNode = audioCtx.createBiquadFilter();
      filterNode.type = 'lowpass';
      setParamAtTime(filterNode.frequency, filterPreset.frequency, when);
      setParamAtTime(filterNode.Q, filterPreset.q, when);
      currentNode.connect(filterNode);
      currentNode = filterNode;
      cleanupNodes.push(filterNode);
    }

    currentNode.connect(voiceBus);

    if (delayPreset) {
      const bus = delayController.ensureBusForLevel(effects?.delay);
      if (bus) {
        const sendGain = audioCtx.createGain();
        setParamAtTime(sendGain.gain, delayPreset.sendGain, when);
        currentNode.connect(sendGain);
        sendGain.connect(bus.input);
        cleanupNodes.push(sendGain);
      }
    }

    trackSource(source, cleanupNodes, streamTag);
    source.start(when);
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
      }, 60);
      cleanupTimer?.unref?.();
    }

    delayController.disposeAll(now);

    for (const entry of [...activeVoices]) {
      try {
        entry.source.stop?.(now + 0.02);
      } catch {
        // Ignore InvalidStateError if source already stopped or not yet started
      }
    }
    activeVoices.clear();
    activeNodeCount = 0;
    fallbackKit.stopAll();
  }

  return {
    id: 'wav',
    kitId,
    ready: true,
    readyPromise,
    retryLoad,
    getMode: () => mode,
    masterGain,
    setDelayTimeSec,
    stopTagged,
    playSound,
    stopAll,
  };
}
