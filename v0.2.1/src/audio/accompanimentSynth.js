/**
 * Lightweight Web Audio Melodic Accompaniment Synthesizer (`site/src/audio/accompanimentSynth.js`).
 *
 * Tuned for low-end Chromebook / laptop speakers:
 * - Bass voices (`upright_bass`, `electric_bass`, `sub_808_bass`, `acid_synth_bass`) include
 *   explicit 2nd/3rd harmonics or harmonic saturation so 55-160 Hz basslines stay audible
 *   even where small speakers roll off fundamentals.
 * - Chord voices (`rhodes` 2-op FM, `soft_pad`, `house_piano`, `synth_pluck`, `supersaw_stab`)
 *   enforce a strict 3-note chord polyphony cap.
 * - Lead voices (`brass_lead`, `sax_lead`, `synth_pluck`, `supersaw_stab`) add vibrato or crisp
 *   envelope shaping.
 * - Routed through per-stem gains (`bass`, `chords`, `lead`), safety limiter, and master volume
 *   scaled comfortably beneath percussion stems.
 */

export const ACCOMPANIMENT_STEMS = Object.freeze(['bass', 'chords', 'lead']);

export const ACCOMPANIMENT_VOICES = Object.freeze([
  'upright_bass',
  'electric_bass',
  'sub_808_bass',
  'acid_synth_bass',
  'rhodes',
  'soft_pad',
  'house_piano',
  'synth_pluck',
  'supersaw_stab',
  'brass_lead',
  'sax_lead',
]);

export const MAX_CHORD_POLYPHONY = 3;
export const MAX_ACTIVE_NODES = 72;
const SAFE_EXP_MIN = 0.001;

const STEM_HEADROOM_GAIN = Object.freeze({
  bass: 0.48,
  chords: 0.35,
  lead: 0.38,
});

function clamp(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

export function midiToFreq(midi) {
  const safeMidi = clamp(midi, 21, 108, 60);
  return 440 * Math.pow(2, (safeMidi - 69) / 12);
}

function setParamSmooth(param, target, now, timeConstant = 0.005) {
  if (!param) return;
  param.cancelScheduledValues?.(now);
  if (typeof param.setTargetAtTime === 'function') {
    param.setTargetAtTime(target, now, timeConstant);
  } else if (typeof param.linearRampToValueAtTime === 'function') {
    param.setValueAtTime?.(Number.isFinite(param.value) ? param.value : target, now);
    param.linearRampToValueAtTime(target, now + 0.01);
  } else {
    param.value = target;
  }
}

export function createAccompanimentSynth(audioCtx, options = {}) {
  if (!audioCtx || typeof audioCtx.createGain !== 'function' || typeof audioCtx.createOscillator !== 'function') {
    throw new Error('createAccompanimentSynth requires a valid Web Audio AudioContext.');
  }

  const destination = options.destination ?? audioCtx.destination;

  let volume = clamp(options.volume, 0, 1, 0.7);
  let muted = Boolean(options.muted);
  const stemMuted = {
    bass: false,
    chords: false,
    lead: false,
  };

  const masterGain = audioCtx.createGain();
  masterGain.gain.value = volume * 0.72;

  const muteGate = audioCtx.createGain();
  muteGate.gain.value = muted ? 0 : 1;

  const hasLimiter = typeof audioCtx.createDynamicsCompressor === 'function';
  const limiter = hasLimiter ? audioCtx.createDynamicsCompressor() : null;
  if (limiter) {
    if (limiter.threshold) limiter.threshold.value = -10;
    if (limiter.knee) limiter.knee.value = 6;
    if (limiter.ratio) limiter.ratio.value = 4;
    if (limiter.attack) limiter.attack.value = 0.003;
    if (limiter.release) limiter.release.value = 0.09;
  }

  if (limiter) {
    limiter.connect(masterGain);
    masterGain.connect(muteGate);
  } else {
    masterGain.connect(muteGate);
  }
  muteGate.connect(destination);

  const busRoot = limiter ?? masterGain;
  const stemGains = {};
  let stemVoiceBuses = {};

  function createVoiceBusForStem(stem) {
    const bus = audioCtx.createGain();
    bus.gain.value = 1;
    bus.connect(stemGains[stem]);
    return bus;
  }

  for (const stem of ACCOMPANIMENT_STEMS) {
    const g = audioCtx.createGain();
    g.gain.value = STEM_HEADROOM_GAIN[stem];
    g.connect(busRoot);
    stemGains[stem] = g;
    stemVoiceBuses[stem] = createVoiceBusForStem(stem);
  }

  const activeNodes = new Map();
  const chordSlotCounts = new Map();

  function createSharedCleanup(node, refCount) {
    let remaining = refCount;
    return () => {
      remaining -= 1;
      if (remaining <= 0) {
        try {
          node?.disconnect?.();
        } catch {
          // Ignore already-disconnected shared node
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
          // Ignore stop error on finished node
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
        // Ignore already-disconnected node
      }
      for (const extra of extraNodes) {
        if (typeof extra === 'function') {
          extra();
        } else {
          try {
            extra?.disconnect?.();
          } catch {
            // Ignore already-disconnected auxiliary node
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

  function scheduleEnvelope(envParam, { when, attackSec, durSec, peak }) {
    if (!envParam) return;
    const safePeak = Math.max(SAFE_EXP_MIN * 2, peak);
    const safeAttack = Math.max(0.002, Math.min(attackSec, durSec * 0.45));
    const endTime = when + Math.max(safeAttack + 0.02, durSec);
    envParam.setValueAtTime?.(SAFE_EXP_MIN, when);
    envParam.linearRampToValueAtTime?.(safePeak, when + safeAttack);
    if (typeof envParam.exponentialRampToValueAtTime === 'function') {
      envParam.exponentialRampToValueAtTime(SAFE_EXP_MIN, endTime);
    } else {
      envParam.linearRampToValueAtTime?.(0, endTime);
    }
  }

  function spawnFilteredOsc({
    type = 'sine',
    freq,
    peak,
    attackSec = 0.004,
    durSec = 0.25,
    when,
    target,
    extraNodes = [],
  }) {
    const osc = audioCtx.createOscillator();
    const env = audioCtx.createGain();
    osc.type = type;
    osc.frequency?.setValueAtTime?.(freq, when);
    scheduleEnvelope(env.gain, { when, attackSec, durSec, peak });

    osc.connect(env);
    env.connect(target);
    trackNode(osc, [env, ...extraNodes], env);
    osc.start(when);
    osc.stop(when + durSec + 0.03);
    return osc;
  }

  function addDelayedVibrato(oscOrOscs, baseFreq, when, durSec, rateHz, depthRatio) {
    if (durSec < 0.16) return;
    const targets = Array.isArray(oscOrOscs) ? oscOrOscs : [oscOrOscs];
    const lfo = audioCtx.createOscillator();
    const lfoGain = audioCtx.createGain();
    lfo.type = 'sine';
    lfo.frequency?.setValueAtTime?.(rateHz, when);

    const delayEnd = when + Math.min(0.11, durSec * 0.45);
    const maxDepth = Math.max(0.5, baseFreq * depthRatio);
    if (lfoGain.gain) {
      lfoGain.gain.setValueAtTime?.(SAFE_EXP_MIN, when);
      lfoGain.gain.linearRampToValueAtTime?.(maxDepth, delayEnd);
    }

    lfo.connect(lfoGain);
    for (const osc of targets) {
      if (osc?.frequency) {
        lfoGain.connect(osc.frequency);
      }
    }
    trackNode(lfo, [lfoGain]);
    lfo.start(when);
    lfo.stop(when + durSec + 0.03);
  }

  function playSingleVoice(voice, freq, when, durSec, vel, targetBus) {
    switch (voice) {
      case 'upright_bass': {
        const lpf = audioCtx.createBiquadFilter();
        lpf.type = 'lowpass';
        const startCutoff = Math.min(6000, Math.max(400, freq * 4.5));
        const endCutoff = Math.max(110, freq * 1.45);
        lpf.frequency?.setValueAtTime?.(startCutoff, when);
        if (typeof lpf.frequency?.exponentialRampToValueAtTime === 'function') {
          lpf.frequency.exponentialRampToValueAtTime(endCutoff, when + Math.min(0.18, durSec * 0.65));
        } else {
          lpf.frequency?.linearRampToValueAtTime?.(endCutoff, when + Math.min(0.18, durSec * 0.65));
        }
        lpf.Q?.setValueAtTime?.(3.2, when);
        lpf.connect(targetBus);

        const releaseLpf = createSharedCleanup(lpf, 2);
        const mainDur = Math.min(0.75, Math.max(0.12, durSec));
        const woodDur = Math.min(0.32, Math.max(0.08, durSec * 0.7));
        spawnFilteredOsc({
          type: 'sawtooth',
          freq,
          peak: 0.42 * vel,
          attackSec: 0.004,
          durSec: mainDur,
          when,
          target: lpf,
          extraNodes: [releaseLpf],
        });
        // Explicit +12 st (2nd harmonic) warmth for Chromebook speaker fundamental perception
        spawnFilteredOsc({
          type: 'triangle',
          freq: freq * 2,
          peak: 0.28 * vel,
          attackSec: 0.003,
          durSec: woodDur,
          when,
          target: lpf,
          extraNodes: [releaseLpf],
        });
        break;
      }

      case 'electric_bass': {
        const isGhost = vel <= 0.3 || durSec <= 0.09;
        const effectiveDur = isGhost ? 0.055 : Math.min(0.65, Math.max(0.1, durSec));
        const lpf = audioCtx.createBiquadFilter();
        lpf.type = 'lowpass';
        const startCutoff = isGhost ? 950 : 2200;
        const endCutoff = Math.max(140, freq * 1.85);
        lpf.frequency?.setValueAtTime?.(startCutoff, when);
        if (typeof lpf.frequency?.exponentialRampToValueAtTime === 'function') {
          lpf.frequency.exponentialRampToValueAtTime(endCutoff, when + Math.min(0.16, effectiveDur * 0.7));
        } else {
          lpf.frequency?.linearRampToValueAtTime?.(endCutoff, when + Math.min(0.16, effectiveDur * 0.7));
        }
        lpf.Q?.setValueAtTime?.(4.0, when);
        lpf.connect(targetBus);

        const releaseLpf = createSharedCleanup(lpf, 2);
        spawnFilteredOsc({
          type: 'sawtooth',
          freq,
          peak: 0.40 * vel,
          attackSec: 0.003,
          durSec: effectiveDur,
          when,
          target: lpf,
          extraNodes: [releaseLpf],
        });
        // Explicit 2nd harmonic square layer so laptop speakers keep pitch locked
        spawnFilteredOsc({
          type: 'square',
          freq: freq * 2,
          peak: 0.18 * vel,
          attackSec: 0.002,
          durSec: Math.max(0.04, effectiveDur * 0.68),
          when,
          target: lpf,
          extraNodes: [releaseLpf],
        });
        break;
      }

      case 'acid_synth_bass': {
        const effectiveDur = Math.min(0.75, Math.max(0.08, durSec));
        const lpf = audioCtx.createBiquadFilter();
        lpf.type = 'lowpass';
        const startCutoff = Math.min(4800, Math.max(600, freq * 8.5));
        const endCutoff = Math.max(120, freq * 1.4);
        lpf.frequency?.setValueAtTime?.(startCutoff, when);
        if (typeof lpf.frequency?.exponentialRampToValueAtTime === 'function') {
          lpf.frequency.exponentialRampToValueAtTime(endCutoff, when + Math.min(0.2, effectiveDur * 0.72));
        } else {
          lpf.frequency?.linearRampToValueAtTime?.(endCutoff, when + Math.min(0.2, effectiveDur * 0.72));
        }
        lpf.Q?.setValueAtTime?.(7.5, when);
        lpf.connect(targetBus);

        const releaseLpf = createSharedCleanup(lpf, 2);
        spawnFilteredOsc({
          type: 'sawtooth',
          freq,
          peak: 0.34 * vel,
          attackSec: 0.003,
          durSec: effectiveDur,
          when,
          target: lpf,
          extraNodes: [releaseLpf],
        });
        spawnFilteredOsc({
          type: 'square',
          freq,
          peak: 0.16 * vel,
          attackSec: 0.003,
          durSec: Math.max(0.04, effectiveDur * 0.85),
          when,
          target: lpf,
          extraNodes: [releaseLpf],
        });
        break;
      }

      case 'sub_808_bass': {
        const effectiveDur = Math.min(0.95, Math.max(0.14, durSec));
        const lpf = audioCtx.createBiquadFilter();
        lpf.type = 'lowpass';
        lpf.frequency?.setValueAtTime?.(Math.min(1600, Math.max(240, freq * 4.5)), when);
        lpf.Q?.setValueAtTime?.(1.0, when);
        lpf.connect(targetBus);

        const releaseLpf = createSharedCleanup(lpf, 2);
        const subOsc = spawnFilteredOsc({
          type: 'sine',
          freq,
          peak: 0.48 * vel,
          attackSec: 0.003,
          durSec: effectiveDur,
          when,
          target: lpf,
          extraNodes: [releaseLpf],
        });
        const pitchStart = Math.min(440, Math.max(freq * 1.75, freq + 20));
        const pitchEnd = Math.max(25, freq);
        subOsc.frequency?.setValueAtTime?.(pitchStart, when);
        if (typeof subOsc.frequency?.exponentialRampToValueAtTime === 'function') {
          subOsc.frequency.exponentialRampToValueAtTime(pitchEnd, when + 0.028);
        } else {
          subOsc.frequency?.linearRampToValueAtTime?.(pitchEnd, when + 0.028);
        }
        // Explicit +12 st (2nd harmonic) layer so 808 pitch stays audible on Chromebook speakers
        spawnFilteredOsc({
          type: 'triangle',
          freq: freq * 2,
          peak: 0.24 * vel,
          attackSec: 0.003,
          durSec: Math.min(0.45, effectiveDur * 0.72),
          when,
          target: lpf,
          extraNodes: [releaseLpf],
        });
        break;
      }

      case 'rhodes': {
        // 2-op FM Electric Piano: modulator sine (2*freq) -> modGain -> carrier sine (freq)
        const carrier = audioCtx.createOscillator();
        const mod = audioCtx.createOscillator();
        const modGain = audioCtx.createGain();
        const env = audioCtx.createGain();

        carrier.type = 'sine';
        carrier.frequency?.setValueAtTime?.(freq, when);
        mod.type = 'sine';
        mod.frequency?.setValueAtTime?.(freq * 2, when);

        const modStart = Math.max(1, 1.4 * freq);
        const modEnd = Math.max(0.5, 0.06 * freq);
        const modDecay = Math.min(0.22, durSec);
        if (modGain.gain) {
          modGain.gain.setValueAtTime?.(modStart, when);
          if (typeof modGain.gain.exponentialRampToValueAtTime === 'function') {
            modGain.gain.exponentialRampToValueAtTime(modEnd, when + modDecay);
          } else {
            modGain.gain.linearRampToValueAtTime?.(modEnd, when + modDecay);
          }
        }

        const effectiveDur = Math.min(0.95, Math.max(0.14, durSec * 1.1));
        scheduleEnvelope(env.gain, {
          when,
          attackSec: 0.004,
          durSec: effectiveDur,
          peak: 0.36 * vel,
        });

        mod.connect(modGain);
        modGain.connect(carrier.frequency);
        carrier.connect(env);
        env.connect(targetBus);

        trackNode(carrier, [env, modGain], env);
        trackNode(mod, [modGain]);
        carrier.start(when);
        mod.start(when);
        carrier.stop(when + effectiveDur + 0.03);
        mod.stop(when + effectiveDur + 0.03);
        break;
      }

      case 'soft_pad': {
        const lpf = audioCtx.createBiquadFilter();
        lpf.type = 'lowpass';
        lpf.frequency?.setValueAtTime?.(Math.min(3200, Math.max(700, freq * 3.5)), when);
        lpf.Q?.setValueAtTime?.(0.75, when);
        lpf.connect(targetBus);

        const effectiveDur = Math.min(1.6, Math.max(0.2, durSec * 1.1));
        const releaseLpf = createSharedCleanup(lpf, 2);
        spawnFilteredOsc({
          type: 'triangle',
          freq,
          peak: 0.22 * vel,
          attackSec: 0.035,
          durSec: effectiveDur,
          when,
          target: lpf,
          extraNodes: [releaseLpf],
        });
        spawnFilteredOsc({
          type: 'sine',
          freq: freq * 1.003,
          peak: 0.16 * vel,
          attackSec: 0.04,
          durSec: effectiveDur,
          when,
          target: lpf,
          extraNodes: [releaseLpf],
        });
        break;
      }

      case 'house_piano': {
        const effectiveDur = Math.min(0.65, Math.max(0.09, durSec));
        const lpf = audioCtx.createBiquadFilter();
        lpf.type = 'lowpass';
        const startCutoff = Math.min(7200, Math.max(1800, freq * 7.5));
        const endCutoff = Math.max(480, freq * 2.1);
        lpf.frequency?.setValueAtTime?.(startCutoff, when);
        if (typeof lpf.frequency?.exponentialRampToValueAtTime === 'function') {
          lpf.frequency.exponentialRampToValueAtTime(endCutoff, when + Math.min(0.14, effectiveDur * 0.55));
        } else {
          lpf.frequency?.linearRampToValueAtTime?.(endCutoff, when + Math.min(0.14, effectiveDur * 0.55));
        }
        lpf.Q?.setValueAtTime?.(1.4, when);
        lpf.connect(targetBus);

        const releaseLpf = createSharedCleanup(lpf, 2);
        spawnFilteredOsc({
          type: 'triangle',
          freq,
          peak: 0.32 * vel,
          attackSec: 0.002,
          durSec: effectiveDur,
          when,
          target: lpf,
          extraNodes: [releaseLpf],
        });
        spawnFilteredOsc({
          type: 'sawtooth',
          freq: freq * 2.002,
          peak: 0.15 * vel,
          attackSec: 0.002,
          durSec: Math.max(0.05, effectiveDur * 0.45),
          when,
          target: lpf,
          extraNodes: [releaseLpf],
        });
        break;
      }

      case 'synth_pluck': {
        const effectiveDur = Math.min(0.55, Math.max(0.06, durSec));
        const lpf = audioCtx.createBiquadFilter();
        lpf.type = 'lowpass';
        const startCutoff = Math.min(6800, Math.max(1400, freq * 7.0));
        const endCutoff = Math.max(260, freq * 1.5);
        lpf.frequency?.setValueAtTime?.(startCutoff, when);
        if (typeof lpf.frequency?.exponentialRampToValueAtTime === 'function') {
          lpf.frequency.exponentialRampToValueAtTime(endCutoff, when + Math.min(0.11, effectiveDur * 0.6));
        } else {
          lpf.frequency?.linearRampToValueAtTime?.(endCutoff, when + Math.min(0.11, effectiveDur * 0.6));
        }
        lpf.Q?.setValueAtTime?.(2.0, when);
        lpf.connect(targetBus);

        const releaseLpf = createSharedCleanup(lpf, 2);
        spawnFilteredOsc({
          type: 'sawtooth',
          freq,
          peak: 0.3 * vel,
          attackSec: 0.002,
          durSec: effectiveDur,
          when,
          target: lpf,
          extraNodes: [releaseLpf],
        });
        spawnFilteredOsc({
          type: 'triangle',
          freq: freq * 1.003,
          peak: 0.2 * vel,
          attackSec: 0.002,
          durSec: Math.max(0.04, effectiveDur * 0.85),
          when,
          target: lpf,
          extraNodes: [releaseLpf],
        });
        break;
      }

      case 'supersaw_stab': {
        const effectiveDur = Math.min(1.1, Math.max(0.1, durSec));
        const lpf = audioCtx.createBiquadFilter();
        lpf.type = 'lowpass';
        const startCutoff = Math.min(6400, Math.max(1600, freq * 6.5));
        const endCutoff = Math.max(420, freq * 2.2);
        lpf.frequency?.setValueAtTime?.(startCutoff, when);
        if (typeof lpf.frequency?.exponentialRampToValueAtTime === 'function') {
          lpf.frequency.exponentialRampToValueAtTime(endCutoff, when + Math.min(0.18, effectiveDur * 0.6));
        } else {
          lpf.frequency?.linearRampToValueAtTime?.(endCutoff, when + Math.min(0.18, effectiveDur * 0.6));
        }
        lpf.Q?.setValueAtTime?.(1.6, when);
        lpf.connect(targetBus);

        // Lean 2-oscillator detuned dual-saw so 3-note chords use only 6 active nodes
        const releaseLpf = createSharedCleanup(lpf, 2);
        spawnFilteredOsc({
          type: 'sawtooth',
          freq: freq * 0.994,
          peak: 0.22 * vel,
          attackSec: 0.004,
          durSec: effectiveDur,
          when,
          target: lpf,
          extraNodes: [releaseLpf],
        });
        spawnFilteredOsc({
          type: 'sawtooth',
          freq: freq * 1.006,
          peak: 0.22 * vel,
          attackSec: 0.004,
          durSec: effectiveDur,
          when,
          target: lpf,
          extraNodes: [releaseLpf],
        });
        break;
      }

      case 'brass_lead': {
        const bp = audioCtx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency?.setValueAtTime?.(Math.min(2600, Math.max(1100, freq * 3.2)), when);
        bp.Q?.setValueAtTime?.(2.2, when);
        bp.connect(targetBus);

        const effectiveDur = Math.min(1.2, Math.max(0.12, durSec));
        const releaseBp = createSharedCleanup(bp, 1);
        const osc = spawnFilteredOsc({
          type: 'sawtooth',
          freq,
          peak: 0.36 * vel,
          attackSec: 0.025,
          durSec: effectiveDur,
          when,
          target: bp,
          extraNodes: [releaseBp],
        });
        addDelayedVibrato(osc, freq, when, effectiveDur, 5.0, 0.012);
        break;
      }

      case 'sax_lead': {
        const lpf = audioCtx.createBiquadFilter();
        lpf.type = 'lowpass';
        lpf.frequency?.setValueAtTime?.(450, when);
        if (typeof lpf.frequency?.exponentialRampToValueAtTime === 'function') {
          lpf.frequency.exponentialRampToValueAtTime(2100, when + Math.min(0.09, durSec * 0.45));
        } else {
          lpf.frequency?.linearRampToValueAtTime?.(2100, when + Math.min(0.09, durSec * 0.45));
        }
        lpf.Q?.setValueAtTime?.(2.2, when);
        lpf.connect(targetBus);

        const effectiveDur = Math.min(1.2, Math.max(0.14, durSec));
        const releaseLpf = createSharedCleanup(lpf, 2);
        const osc1 = spawnFilteredOsc({
          type: 'sawtooth',
          freq,
          peak: 0.28 * vel,
          attackSec: 0.038,
          durSec: effectiveDur,
          when,
          target: lpf,
          extraNodes: [releaseLpf],
        });
        const osc2 = spawnFilteredOsc({
          type: 'square',
          freq,
          peak: 0.11 * vel,
          attackSec: 0.04,
          durSec: effectiveDur,
          when,
          target: lpf,
          extraNodes: [releaseLpf],
        });
        addDelayedVibrato([osc1, osc2], freq, when, effectiveDur, 5.5, 0.013);
        break;
      }

      default:
        break;
    }
  }

  function reserveChordPolyphonySlots(when, requestedCount) {
    const bucket = Math.round(when * 1000);
    if (chordSlotCounts.size > 32) {
      const oldestKey = chordSlotCounts.keys().next().value;
      if (oldestKey !== undefined && oldestKey < bucket - 2000) {
        chordSlotCounts.delete(oldestKey);
      }
    }
    const used = chordSlotCounts.get(bucket) ?? 0;
    const remaining = Math.max(0, MAX_CHORD_POLYPHONY - used);
    const granted = Math.min(requestedCount, remaining);
    if (granted > 0) {
      chordSlotCounts.set(bucket, used + granted);
    }
    return granted;
  }

  function playNote({
    stem = 'chords',
    voice = 'rhodes',
    midi,
    when: rawWhen,
    durSec: rawDurSec = 0.25,
    vel: rawVel = 0.8,
  } = {}) {
    if (audioCtx.state === 'closed') return 0;
    const safeStem = ACCOMPANIMENT_STEMS.includes(stem) ? stem : 'chords';
    const safeVoice = ACCOMPANIMENT_VOICES.includes(voice) ? voice : 'rhodes';
    const vel = clamp(rawVel, 0, 1.5, 0.8);
    if (vel <= 0) return 0;

    const now = Number.isFinite(audioCtx.currentTime) ? audioCtx.currentTime : 0;
    const parsedWhen = Number(rawWhen);
    const when = Math.max(now, Number.isFinite(parsedWhen) ? parsedWhen : now);
    const durSec = clamp(rawDurSec, 0.03, 4.0, 0.25);

    const rawNotes = Array.isArray(midi) ? midi : [midi];
    const validNotes = rawNotes
      .map((m) => Number(m))
      .filter((m) => Number.isFinite(m))
      .slice(0, MAX_CHORD_POLYPHONY);

    if (validNotes.length === 0) return 0;

    let notesToPlay = validNotes;
    if (safeStem === 'chords') {
      const allowed = reserveChordPolyphonySlots(when, validNotes.length);
      if (allowed <= 0) return 0;
      notesToPlay = validNotes.slice(0, allowed);
    }

    const chordGainScale = notesToPlay.length > 1 ? 1 / Math.sqrt(notesToPlay.length) : 1;
    const targetBus = stemVoiceBuses[safeStem];

    for (const noteMidi of notesToPlay) {
      playSingleVoice(safeVoice, midiToFreq(noteMidi), when, durSec, vel * chordGainScale, targetBus);
    }
    return notesToPlay.length;
  }

  function playEvent(ev, when, stepDurationSec = 0.15) {
    if (!ev || typeof ev !== 'object') return 0;
    const durSteps = clamp(ev.durSteps ?? ev.durationSteps ?? 1, 0.1, 64, 1);
    const durSec = durSteps * clamp(stepDurationSec, 0.02, 2.0, 0.15);
    return playNote({
      stem: ev.stem,
      voice: ev.voice,
      midi: ev.midi,
      when,
      durSec,
      vel: ev.vel ?? ev.velocity ?? 0.8,
    });
  }

  function setVolume(nextVolume) {
    volume = clamp(nextVolume, 0, 1, volume);
    const now = Number.isFinite(audioCtx.currentTime) ? audioCtx.currentTime : 0;
    setParamSmooth(masterGain.gain, volume * 0.72, now, 0.008);
    return volume;
  }

  function setMuted(nextMuted) {
    muted = Boolean(nextMuted);
    const now = Number.isFinite(audioCtx.currentTime) ? audioCtx.currentTime : 0;
    setParamSmooth(muteGate.gain, muted ? 0 : 1, now, 0.003);
    return muted;
  }

  function setStemMuted(stem, isMuted) {
    if (!ACCOMPANIMENT_STEMS.includes(stem)) return false;
    stemMuted[stem] = Boolean(isMuted);
    const now = Number.isFinite(audioCtx.currentTime) ? audioCtx.currentTime : 0;
    const target = stemMuted[stem] ? 0 : STEM_HEADROOM_GAIN[stem];
    setParamSmooth(stemGains[stem].gain, target, now, 0.005);
    return stemMuted[stem];
  }

  function stopAll() {
    const now = Number.isFinite(audioCtx.currentTime) ? audioCtx.currentTime : 0;
    const oldBuses = Object.values(stemVoiceBuses);
    for (const oldBus of oldBuses) {
      if (oldBus?.gain) {
        oldBus.gain.cancelScheduledValues?.(now);
        oldBus.gain.setValueAtTime?.(oldBus.gain.value ?? 1, now);
        oldBus.gain.linearRampToValueAtTime?.(0, now + 0.015);
      }
    }

    const nextBuses = {};
    for (const stem of ACCOMPANIMENT_STEMS) {
      nextBuses[stem] = createVoiceBusForStem(stem);
    }
    stemVoiceBuses = nextBuses;

    if (typeof globalThis.setTimeout === 'function') {
      const cleanupTimer = globalThis.setTimeout(() => {
        for (const oldBus of oldBuses) {
          try {
            oldBus?.disconnect?.();
          } catch {
            // Ignore already-disconnected bus
          }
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
    chordSlotCounts.clear();
  }

  return {
    id: 'accompaniment-synth',
    hasLimiter,
    masterGain,
    playNote,
    playEvent,
    setVolume,
    getVolume: () => volume,
    setMuted,
    isMuted: () => muted,
    setStemMuted,
    isStemMuted: (stem) => Boolean(stemMuted[stem]),
    getStemMutes: () => ({ ...stemMuted }),
    stopAll,
    getActiveNodeCount: () => activeNodes.size,
  };
}
