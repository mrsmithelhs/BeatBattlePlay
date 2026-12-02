/**
 * Synthesized Web Audio drum kit for BeatBlocks Slice 1 (DECISION-013).
 * Implements the shared kit interface `playSound(sound, whenTime)` so
 * pre-decoded CC0 WAV buffers drop in seamlessly in Slice 2.
 */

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

  const noiseBuffer = createNoiseBuffer(audioCtx);

  function triggerKick(when) {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(148, when);
    osc.frequency.exponentialRampToValueAtTime(42, when + 0.12);

    gain.gain.setValueAtTime(0.001, when);
    gain.gain.linearRampToValueAtTime(0.95, when + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.001, when + 0.23);

    osc.connect(gain);
    gain.connect(voiceBus);

    osc.start(when);
    osc.stop(when + 0.25);
  }

  function triggerSnare(when) {
    const noise = audioCtx.createBufferSource();
    noise.buffer = noiseBuffer;

    const filter = audioCtx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1900, when);
    filter.Q.setValueAtTime(0.9, when);

    const noiseGain = audioCtx.createGain();
    noiseGain.gain.setValueAtTime(0.001, when);
    noiseGain.gain.linearRampToValueAtTime(0.65, when + 0.002);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, when + 0.15);

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(voiceBus);
    noise.start(when);
    noise.stop(when + 0.16);

    const tone = audioCtx.createOscillator();
    const toneGain = audioCtx.createGain();
    tone.type = 'triangle';
    tone.frequency.setValueAtTime(190, when);
    tone.frequency.exponentialRampToValueAtTime(112, when + 0.075);

    toneGain.gain.setValueAtTime(0.001, when);
    toneGain.gain.linearRampToValueAtTime(0.42, when + 0.002);
    toneGain.gain.exponentialRampToValueAtTime(0.001, when + 0.09);

    tone.connect(toneGain);
    toneGain.connect(voiceBus);
    tone.start(when);
    tone.stop(when + 0.1);
  }

  function triggerHat(when) {
    const noise = audioCtx.createBufferSource();
    noise.buffer = noiseBuffer;

    const highpass = audioCtx.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.setValueAtTime(6800, when);

    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0.001, when);
    gain.gain.linearRampToValueAtTime(0.36, when + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.001, when + 0.055);

    noise.connect(highpass);
    highpass.connect(gain);
    gain.connect(voiceBus);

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
  }

  return {
    id: 'synth',
    ready: true,
    masterGain,
    stopAll,
    playSound(sound, whenTime) {
      const when = Math.max(audioCtx.currentTime, Number(whenTime) || audioCtx.currentTime);
      switch (sound) {
        case 'kick':
          triggerKick(when);
          break;
        case 'snare':
          triggerSnare(when);
          break;
        case 'hat':
          triggerHat(when);
          break;
        default:
          break;
      }
    },
  };
}
