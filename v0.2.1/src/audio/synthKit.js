/**
 * Synthesized Web Audio drum kit for BeatBlocks Slice 1 (DECISION-013).
 * Implements the shared kit interface `playSound(sound, whenTime)` so
 * pre-decoded CC0 WAV buffers drop in seamlessly in Slice 2.
 */

import {
  EFFECT_VOLUME_GAINS,
  EFFECT_FILTER_PRESETS,
  EFFECT_DELAY_PRESETS,
  setParamAtTime,
  createDelayController,
} from './kitEffects.js';

function attachCleanup(node, nodesToDisconnect, onEndedExtra = null) {
  if (!node) return;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    for (const extra of nodesToDisconnect || []) {
      try {
        extra.disconnect?.();
      } catch {
        // Ignore already-disconnected nodes
      }
    }
    onEndedExtra?.();
  };
  if (typeof node.addEventListener === 'function') {
    node.addEventListener('ended', cleanup, { once: true });
  } else {
    node.onended = cleanup;
  }
}

function createNoiseBuffer(audioCtx) {
  const sampleRate = audioCtx.sampleRate || 44100;
  const length = Math.max(1, Math.floor(sampleRate * 0.5));
  const buffer = audioCtx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  // Deterministic linear-congruential noise avoids Math.random variability
  // while producing an even white-noise spectrum once at kit creation.
  let seed = 0x13579bdf;
  for (let i = 0; i < length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = (seed / 0xffffffff) * 2 - 1;
  }
  return buffer;
}

export function createSynthKit(audioCtx, options = {}) {
  if (!audioCtx || typeof audioCtx.createOscillator !== 'function') {
    throw new Error('createSynthKit requires a valid Web Audio AudioContext.');
  }

  const masterGain = audioCtx.createGain();
  masterGain.gain.value = typeof options.gain === 'number' ? options.gain : 0.85;
  masterGain.connect(options.destination ?? audioCtx.destination);

  function createVoiceBus() {
    const bus = audioCtx.createGain();
    bus.gain.value = 1;
    bus.connect(masterGain);
    return bus;
  }

  let voiceBus = createVoiceBus();
  const delayController = createDelayController(audioCtx, masterGain);
  const MAX_ACTIVE_NODES = 60;
  const activeVoices = new Set();
  let activeNodeCount = 0;

  function reserveVoice(nodesCost, stopSources, cleanupNodes, streamTag) {
    while (activeNodeCount + nodesCost > MAX_ACTIVE_NODES && activeVoices.size > 0) {
      const oldest = activeVoices.values().next().value;
      oldest.cancel();
    }
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      activeVoices.delete(entry);
      activeNodeCount = Math.max(0, activeNodeCount - nodesCost);
    };
    const entry = {
      tag: streamTag ? String(streamTag) : null,
      nodesCost,
      cancel() {
        const now = Number.isFinite(audioCtx.currentTime) ? audioCtx.currentTime : 0;
        for (const src of stopSources) {
          try {
            src.stop?.(now);
            src.disconnect?.();
          } catch {
            // Ignore InvalidStateError if already stopped or not started
          }
        }
        for (const extra of cleanupNodes || []) {
          try {
            extra.disconnect?.();
          } catch {
            // Ignore already-disconnected nodes
          }
        }
        release();
      },
      release,
    };
    activeVoices.add(entry);
    activeNodeCount += nodesCost;
    return entry;
  }

  function stopTagged(tag) {
    const key = tag ? String(tag) : null;
    if (!key) return;
    for (const entry of [...activeVoices]) {
      if (entry.tag === key) {
        entry.cancel();
      }
    }
  }

  const noiseBuffer = createNoiseBuffer(audioCtx);

  function triggerKick(when, velocity = 1, targetBus = voiceBus, cleanupNodes = null, streamTag = null) {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    const voice = reserveVoice(2 + (cleanupNodes?.length || 0), [osc], cleanupNodes, streamTag);

    osc.type = 'sine';
    osc.frequency.setValueAtTime(148, when);
    osc.frequency.exponentialRampToValueAtTime(42, when + 0.12);

    gain.gain.setValueAtTime(0.001, when);
    gain.gain.linearRampToValueAtTime(0.95 * velocity, when + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.001, when + 0.23);

    osc.connect(gain);
    gain.connect(targetBus);
    attachCleanup(osc, [...(cleanupNodes || []), gain], voice.release);

    osc.start(when);
    osc.stop(when + 0.25);
  }

  function triggerSnare(when, velocity = 1, targetBus = voiceBus, cleanupNodes = null, streamTag = null) {
    const noise = audioCtx.createBufferSource();
    noise.buffer = noiseBuffer;

    const filter = audioCtx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1900, when);
    filter.Q.setValueAtTime(0.9, when);

    const noiseGain = audioCtx.createGain();
    noiseGain.gain.setValueAtTime(0.001, when);
    noiseGain.gain.linearRampToValueAtTime(0.65 * velocity, when + 0.002);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, when + 0.15);

    const tone = audioCtx.createOscillator();
    const toneGain = audioCtx.createGain();
    tone.type = 'triangle';
    tone.frequency.setValueAtTime(190, when);
    tone.frequency.exponentialRampToValueAtTime(112, when + 0.075);

    toneGain.gain.setValueAtTime(0.001, when);
    toneGain.gain.linearRampToValueAtTime(0.42 * velocity, when + 0.002);
    toneGain.gain.exponentialRampToValueAtTime(0.001, when + 0.09);

    const voice = reserveVoice(
      5 + (cleanupNodes?.length || 0),
      [noise, tone],
      cleanupNodes,
      streamTag,
    );

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(targetBus);
    attachCleanup(noise, [...(cleanupNodes || []), filter, noiseGain, toneGain], voice.release);
    noise.start(when);
    noise.stop(when + 0.16);

    tone.connect(toneGain);
    toneGain.connect(targetBus);
    tone.start(when);
    tone.stop(when + 0.1);
  }

  function triggerHat(when, velocity = 1, targetBus = voiceBus, cleanupNodes = null, streamTag = null) {
    const noise = audioCtx.createBufferSource();
    noise.buffer = noiseBuffer;

    const highpass = audioCtx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.setValueAtTime(6800, when);

    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0.001, when);
    gain.gain.linearRampToValueAtTime(0.36 * velocity, when + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.001, when + 0.055);

    const voice = reserveVoice(3 + (cleanupNodes?.length || 0), [noise], cleanupNodes, streamTag);

    noise.connect(highpass);
    highpass.connect(gain);
    gain.connect(targetBus);
    attachCleanup(noise, [...(cleanupNodes || []), highpass, gain], voice.release);

    noise.start(when);
    noise.stop(when + 0.065);
  }

  function stopAll() {
    const oldBus = voiceBus;
    const now = Number.isFinite(audioCtx.currentTime) ? audioCtx.currentTime : 0;
    if (oldBus?.gain) {
      oldBus.gain.cancelScheduledValues?.(now);
      oldBus.gain.setValueAtTime(oldBus.gain.value ?? 1, now);
      oldBus.gain.linearRampToValueAtTime(0, now + 0.015);
    }
    voiceBus = createVoiceBus();

    delayController.disposeAll(now);
    activeVoices.clear();
    activeNodeCount = 0;
  }

  return {
    id: 'synth',
    ready: true,
    masterGain,
    setDelayTimeSec: delayController.setDelayTimeSec,
    stopTagged,
    stopAll,
    playSound(sound, whenTime, options = {}) {
      if (sound !== 'kick' && sound !== 'snare' && sound !== 'hat') return;
      const when = Math.max(audioCtx.currentTime, Number(whenTime) || audioCtx.currentTime);
      const rawGain = options?.gain ?? options?.velocity ?? 1;
      const parsed = Number(rawGain);
      const baseVelocity = Number.isFinite(parsed) ? Math.max(0, Math.min(2, parsed)) : 1;
      const effects = options?.effects;
      const streamTag = options?.streamTag ?? null;
      const volScale = EFFECT_VOLUME_GAINS[effects?.volume] ?? 1.0;
      const velocity = Math.max(0, Math.min(2, baseVelocity * volScale));

      const filterPreset = EFFECT_FILTER_PRESETS[effects?.filter] ?? null;
      const delayPreset = EFFECT_DELAY_PRESETS[effects?.delay] ?? null;

      let targetBus = voiceBus;
      const cleanupNodes = [];

      if (filterPreset && typeof audioCtx.createBiquadFilter === 'function') {
        const hitFilter = audioCtx.createBiquadFilter();
        hitFilter.type = 'lowpass';
        setParamAtTime(hitFilter.frequency, filterPreset.frequency, when);
        setParamAtTime(hitFilter.Q, filterPreset.q, when);
        hitFilter.connect(voiceBus);
        targetBus = hitFilter;
        cleanupNodes.push(hitFilter);
      }

      if (delayPreset) {
        const bus = delayController.ensureBusForLevel(effects?.delay);
        if (bus) {
          if (targetBus === voiceBus) {
            const hitTap = audioCtx.createGain();
            hitTap.gain.value = 1;
            hitTap.connect(voiceBus);
            targetBus = hitTap;
            cleanupNodes.push(hitTap);
          }
          const sendGain = audioCtx.createGain();
          setParamAtTime(sendGain.gain, delayPreset.sendGain, when);
          targetBus.connect(sendGain);
          sendGain.connect(bus.input);
          cleanupNodes.push(sendGain);
        }
      }

      switch (sound) {
        case 'kick':
          triggerKick(when, velocity, targetBus, cleanupNodes, streamTag);
          break;
        case 'snare':
          triggerSnare(when, velocity, targetBus, cleanupNodes, streamTag);
          break;
        case 'hat':
          triggerHat(when, velocity, targetBus, cleanupNodes, streamTag);
          break;
        default:
          break;
      }
    },
  };
}
