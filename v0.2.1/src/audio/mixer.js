/**
 * Shared Dual-Channel Web Audio Mixer for BeatBlocks and BeatBattle (`site/src/audio/mixer.js`).
 *
 * Graph:
 *   Channel A: gainA -> duckA -> panA ───────────────────┐
 *   Channel B: gainB -> duckB -> filterB -> panB ────────┼─▶ muteGate -> [limiter] -> masterGain -> destination
 *   Stingers:  stingerVoiceBus -> stingerBus ────────────┘
 */

const OPEN_CUTOFF_HZ = 20000;

function resolveWhen(audioCtx, whenTime) {
  const now = Number.isFinite(audioCtx?.currentTime) ? audioCtx.currentTime : 0;
  const parsed = Number(whenTime);
  return Math.max(now, Number.isFinite(parsed) ? parsed : now);
}

function clamp(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function normalizeChannel(channel) {
  const key = typeof channel === 'string' ? channel.trim().toUpperCase() : '';
  if (key !== 'A' && key !== 'B') {
    throw new Error(`Invalid mixer channel "${channel}". Expected "A" or "B".`);
  }
  return key;
}

function setAudioParamImmediate(param, value, when) {
  if (!param) return;
  param.cancelScheduledValues?.(when);
  if (typeof param.setValueAtTime === 'function') {
    param.setValueAtTime(value, when);
  }
  param.value = value;
}

export function createAudioMixer(audioCtx, options = {}) {
  if (!audioCtx || typeof audioCtx.createGain !== 'function') {
    throw new Error('createAudioMixer requires a valid Web Audio AudioContext.');
  }

  const initialMasterGain = clamp(options.masterGain, 0, 2, 0.85);
  const initialFxGain = clamp(options.fxGain, 0, 2, 0.85);
  const configuredSpread = clamp(options.stereoSpread, 0, 1, 0.38);
  const planningCutoffHz = clamp(options.planningCutoffHz, 200, OPEN_CUTOFF_HZ, 2000);
  const hasStereoPanner = typeof audioCtx.createStereoPanner === 'function';
  const hasAnalyser = typeof audioCtx.createAnalyser === 'function';

  const state = {
    masterGain: initialMasterGain,
    fxGain: initialFxGain,
    muted: false,
    isMono: false,
    stereoSpread: configuredSpread,
    planningFilterEnabled: false,
    channelGains: {
      A: 1,
      B: 1,
    },
  };

  const gainA = audioCtx.createGain();
  gainA.gain.value = state.channelGains.A;
  const gainB = audioCtx.createGain();
  gainB.gain.value = state.channelGains.B;

  const duckA = audioCtx.createGain();
  duckA.gain.value = 1;
  const duckB = audioCtx.createGain();
  duckB.gain.value = 1;

  const panA = hasStereoPanner ? audioCtx.createStereoPanner() : audioCtx.createGain();
  const panB = hasStereoPanner ? audioCtx.createStereoPanner() : audioCtx.createGain();
  if (hasStereoPanner) {
    panA.pan.value = -configuredSpread;
    panB.pan.value = configuredSpread;
  } else {
    panA.gain.value = 1;
    panB.gain.value = 1;
  }

  const filterB = audioCtx.createBiquadFilter();
  filterB.type = 'lowpass';
  filterB.frequency.value = OPEN_CUTOFF_HZ;
  if (filterB.Q) {
    filterB.Q.value = 0.707;
  }

  const muteGate = audioCtx.createGain();
  muteGate.gain.value = 1;

  const masterGainNode = audioCtx.createGain();
  masterGainNode.gain.value = state.masterGain;

  const hasLimiter = typeof audioCtx.createDynamicsCompressor === 'function';
  const limiterNode = hasLimiter ? audioCtx.createDynamicsCompressor() : null;
  if (limiterNode) {
    if (limiterNode.threshold) limiterNode.threshold.value = -6;
    if (limiterNode.knee) limiterNode.knee.value = 6;
    if (limiterNode.ratio) limiterNode.ratio.value = 6;
    if (limiterNode.attack) limiterNode.attack.value = 0.002;
    if (limiterNode.release) limiterNode.release.value = 0.08;
  }

  const stingerBus = audioCtx.createGain();
  stingerBus.gain.value = state.fxGain;

  function createStingerVoiceBus() {
    const bus = audioCtx.createGain();
    bus.gain.value = 1;
    bus.connect(stingerBus);
    return bus;
  }

  let stingerVoiceBus = createStingerVoiceBus();
  const activeStingerVoices = new Map();

  // Wire graph: Channel A bypasses filterB; Channel B passes through filterB before panB.
  gainA.connect(duckA);
  duckA.connect(panA);
  panA.connect(muteGate);

  gainB.connect(duckB);
  duckB.connect(filterB);
  filterB.connect(panB);
  panB.connect(muteGate);

  function createChannelTap(panNode) {
    if (!hasAnalyser) return null;
    try {
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      if ('smoothingTimeConstant' in analyser) {
        analyser.smoothingTimeConstant = 0.65;
      }
      panNode.connect(analyser);
      const len = Number.isInteger(analyser.fftSize) && analyser.fftSize > 0 ? analyser.fftSize : 64;
      return {
        analyser,
        floatBuf: new Float32Array(len),
        byteBuf: new Uint8Array(len),
      };
    } catch {
      return null;
    }
  }

  const tapA = createChannelTap(panA);
  const tapB = createChannelTap(panB);

  stingerBus.connect(muteGate);
  if (limiterNode) {
    muteGate.connect(limiterNode);
    limiterNode.connect(masterGainNode);
  } else {
    muteGate.connect(masterGainNode);
  }
  masterGainNode.connect(audioCtx.destination);

  const channelNodes = {
    A: { input: gainA, duck: duckA, pan: panA },
    B: { input: gainB, duck: duckB, pan: panB },
  };

  function applyPanPositions() {
    if (!hasStereoPanner) return;
    const now = resolveWhen(audioCtx);
    const panValA = state.isMono ? 0 : -state.stereoSpread;
    const panValB = state.isMono ? 0 : state.stereoSpread;
    setAudioParamImmediate(panA.pan, panValA, now);
    setAudioParamImmediate(panB.pan, panValB, now);
  }

  function getChannelInput(channel) {
    const key = normalizeChannel(channel);
    return channelNodes[key].input;
  }

  function setMono(isMono) {
    state.isMono = Boolean(isMono);
    applyPanPositions();
  }

  function setChannelGain(channel, gain) {
    const key = normalizeChannel(channel);
    const safeGain = clamp(gain, 0, 2, state.channelGains[key]);
    state.channelGains[key] = safeGain;
    setAudioParamImmediate(channelNodes[key].input.gain, safeGain, resolveWhen(audioCtx));
  }

  function setMasterGain(gain) {
    const safeGain = clamp(gain, 0, 2, state.masterGain);
    state.masterGain = safeGain;
    setAudioParamImmediate(masterGainNode.gain, safeGain, resolveWhen(audioCtx));
  }

  function setFxGain(gain) {
    const safeGain = clamp(gain, 0, 2, state.fxGain);
    state.fxGain = safeGain;
    setAudioParamImmediate(stingerBus.gain, safeGain, resolveWhen(audioCtx));
  }

  function setMuted(muted, whenTime) {
    state.muted = Boolean(muted);
    const targetGain = state.muted ? 0 : 1;
    const when = resolveWhen(audioCtx, whenTime);
    const param = muteGate.gain;
    if (!param) return;

    param.cancelScheduledValues?.(when);
    if (typeof param.setTargetAtTime === 'function') {
      // setTargetAtTime begins exponentially approaching targetGain at `when` without jumping now.
      param.setTargetAtTime(targetGain, when, 0.003);
    } else if (typeof param.linearRampToValueAtTime === 'function') {
      if (typeof param.cancelAndHoldAtTime === 'function') {
        param.cancelAndHoldAtTime(when);
      } else {
        param.setValueAtTime?.(Number.isFinite(param.value) ? param.value : targetGain, when);
      }
      param.linearRampToValueAtTime(targetGain, when + 0.01);
    } else {
      param.value = targetGain;
    }
  }

  function setPlanningFilter(enabled, whenTime) {
    const isEnabled = Boolean(enabled);
    state.planningFilterEnabled = isEnabled;
    const targetHz = isEnabled ? planningCutoffHz : OPEN_CUTOFF_HZ;
    const when = resolveWhen(audioCtx, whenTime);
    const freqParam = filterB.frequency;
    if (!freqParam) return;

    if (typeof freqParam.cancelAndHoldAtTime === 'function') {
      freqParam.cancelAndHoldAtTime(when);
    } else {
      freqParam.cancelScheduledValues?.(when);
      const currentHz =
        Number.isFinite(freqParam.value) && freqParam.value > 0 ? freqParam.value : OPEN_CUTOFF_HZ;
      freqParam.setValueAtTime?.(currentHz, when);
    }
    if (typeof freqParam.exponentialRampToValueAtTime === 'function') {
      freqParam.exponentialRampToValueAtTime(targetHz, when + 0.06);
    } else if (typeof freqParam.linearRampToValueAtTime === 'function') {
      freqParam.linearRampToValueAtTime(targetHz, when + 0.06);
    } else {
      freqParam.value = targetHz;
    }
  }

  function duckChannel(channel, gain = 0.55, durationSec = 0.14, whenTime) {
    const key = normalizeChannel(channel);
    const duckGain = clamp(gain, 0.01, 1, 0.55);
    const dur = clamp(durationSec, 0.03, 2, 0.14);
    const when = resolveWhen(audioCtx, whenTime);
    const duckParam = channelNodes[key].duck.gain;
    if (!duckParam) return;

    const attackEnd = when + Math.min(0.015, dur * 0.25);
    const releaseEnd = when + dur;

    if (typeof duckParam.cancelAndHoldAtTime === 'function') {
      duckParam.cancelAndHoldAtTime(when);
    } else {
      duckParam.cancelScheduledValues?.(when);
      const heldGain = clamp(duckParam.value, 0.01, 1, 1);
      duckParam.setValueAtTime?.(heldGain, when);
    }
    if (typeof duckParam.linearRampToValueAtTime === 'function') {
      duckParam.linearRampToValueAtTime(duckGain, attackEnd);
      duckParam.linearRampToValueAtTime(1, releaseEnd);
    } else {
      duckParam.value = duckGain;
    }
  }

  function scheduleStingerTone({
    oscType = 'sine',
    startFreq,
    endFreq = startFreq,
    peakGain = 0.2,
    startTime,
    durationSec = 0.1,
    envelopeMode = 'stinger',
  }) {
    if (!audioCtx || audioCtx.state === 'closed' || typeof audioCtx.createOscillator !== 'function') {
      return null;
    }

    const osc = audioCtx.createOscillator();
    const env = audioCtx.createGain();
    osc.type = oscType;

    if (osc.frequency) {
      osc.frequency.setValueAtTime?.(startFreq, startTime);
      if (endFreq !== startFreq) {
        if (typeof osc.frequency.exponentialRampToValueAtTime === 'function') {
          osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + durationSec);
        } else {
          osc.frequency.setValueAtTime?.(endFreq, startTime + durationSec * 0.5);
        }
      }
    }

    if (env.gain) {
      env.gain.setValueAtTime?.(0.001, startTime);
      if (envelopeMode === 'swell') {
        const peakTime = startTime + Math.max(0.02, durationSec);
        if (typeof env.gain.exponentialRampToValueAtTime === 'function') {
          env.gain.exponentialRampToValueAtTime(Math.max(0.002, peakGain), peakTime);
        } else {
          env.gain.linearRampToValueAtTime?.(peakGain, peakTime);
        }
        env.gain.linearRampToValueAtTime?.(0.001, startTime + durationSec + 0.03);
      } else {
        env.gain.linearRampToValueAtTime?.(peakGain, startTime + 0.005);
        env.gain.exponentialRampToValueAtTime?.(0.001, startTime + durationSec);
      }
    }

    osc.connect(env);
    env.connect(stingerVoiceBus);

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      activeStingerVoices.delete(osc);
      try {
        osc.disconnect?.();
      } catch {
        // Ignore already-disconnected nodes
      }
      try {
        env.disconnect?.();
      } catch {
        // Ignore already-disconnected envelope gain
      }
    };
    activeStingerVoices.set(osc, cleanup);
    if (typeof osc.addEventListener === 'function') {
      osc.addEventListener('ended', cleanup, { once: true });
    } else {
      osc.onended = cleanup;
    }

    const stopAt = envelopeMode === 'swell' ? startTime + durationSec + 0.04 : startTime + durationSec + 0.01;
    osc.start(startTime);
    osc.stop(stopAt);
    return osc;
  }

  function playStinger(type, whenTime, options = {}) {
    const when = resolveWhen(audioCtx, whenTime);
    const direction = options?.direction;
    const resolvedType =
      type === 'clash' && direction === 'up'
        ? 'clash_win'
        : type === 'clash' && direction === 'down'
          ? 'clash_loss'
          : type === 'clash' && direction === 'neutral'
            ? 'clash_neutral'
            : type;

    switch (resolvedType) {
      case 'clash_win':
        scheduleStingerTone({
          oscType: 'triangle',
          startFreq: 330,
          endFreq: 660,
          peakGain: 0.22,
          startTime: when,
          durationSec: 0.09,
        });
        scheduleStingerTone({
          oscType: 'sine',
          startFreq: 495,
          endFreq: 990,
          peakGain: 0.14,
          startTime: when,
          durationSec: 0.08,
        });
        break;
      case 'clash_neutral':
        scheduleStingerTone({
          oscType: 'triangle',
          startFreq: 440,
          endFreq: 440,
          peakGain: 0.2,
          startTime: when,
          durationSec: 0.085,
        });
        scheduleStingerTone({
          oscType: 'sine',
          startFreq: 660,
          endFreq: 660,
          peakGain: 0.12,
          startTime: when,
          durationSec: 0.075,
        });
        break;
      case 'clash_loss':
      case 'clash':
        scheduleStingerTone({
          oscType: 'triangle',
          startFreq: 540,
          endFreq: 220,
          peakGain: 0.22,
          startTime: when,
          durationSec: 0.09,
        });
        scheduleStingerTone({
          oscType: 'sine',
          startFreq: 810,
          endFreq: 340,
          peakGain: 0.14,
          startTime: when,
          durationSec: 0.08,
        });
        break;
      case 'countin': {
        const accent = Boolean(options?.accent);
        scheduleStingerTone({
          oscType: 'triangle',
          startFreq: accent ? 1900 : 1450,
          endFreq: accent ? 1200 : 950,
          peakGain: accent ? 0.13 : 0.09,
          startTime: when,
          durationSec: 0.032,
        });
        break;
      }
      case 'read':
        scheduleStingerTone({
          oscType: 'sine',
          startFreq: 660,
          endFreq: 660,
          peakGain: 0.18,
          startTime: when,
          durationSec: 0.055,
        });
        scheduleStingerTone({
          oscType: 'sine',
          startFreq: 990,
          endFreq: 990,
          peakGain: 0.2,
          startTime: when + 0.045,
          durationSec: 0.08,
        });
        break;
      case 'counter':
        scheduleStingerTone({
          oscType: 'triangle',
          startFreq: 880,
          endFreq: 330,
          peakGain: 0.2,
          startTime: when,
          durationSec: 0.11,
        });
        break;
      case 'match':
        scheduleStingerTone({
          oscType: 'sine',
          startFreq: 523.25,
          endFreq: 523.25,
          peakGain: 0.16,
          startTime: when,
          durationSec: 0.07,
        });
        scheduleStingerTone({
          oscType: 'sine',
          startFreq: 659.25,
          endFreq: 659.25,
          peakGain: 0.16,
          startTime: when + 0.05,
          durationSec: 0.08,
        });
        scheduleStingerTone({
          oscType: 'sine',
          startFreq: 783.99,
          endFreq: 783.99,
          peakGain: 0.18,
          startTime: when + 0.1,
          durationSec: 0.1,
        });
        break;
      case 'blocked':
      case 'shield_deflect':
        playShieldDeflect(when);
        break;
      case 'fill':
        scheduleStingerTone({
          oscType: 'triangle',
          startFreq: 523.25,
          endFreq: 783.99,
          peakGain: 0.16,
          startTime: when,
          durationSec: 0.065,
        });
        break;
      case 'break':
        scheduleStingerTone({
          oscType: 'sine',
          startFreq: 660,
          endFreq: 330,
          peakGain: 0.17,
          startTime: when,
          durationSec: 0.095,
        });
        break;
      case 'drop':
        scheduleStingerTone({
          oscType: 'triangle',
          startFreq: 110,
          endFreq: 55,
          peakGain: 0.24,
          startTime: when,
          durationSec: 0.14,
        });
        scheduleStingerTone({
          oscType: 'sine',
          startFreq: 440,
          endFreq: 880,
          peakGain: 0.18,
          startTime: when,
          durationSec: 0.12,
        });
        break;
      case 'card':
        scheduleStingerTone({
          oscType: 'triangle',
          startFreq: 587.33,
          endFreq: 587.33,
          peakGain: 0.16,
          startTime: when,
          durationSec: 0.065,
        });
        scheduleStingerTone({
          oscType: 'sine',
          startFreq: 880,
          endFreq: 880,
          peakGain: 0.18,
          startTime: when + 0.05,
          durationSec: 0.1,
        });
        break;
      case 'hot_beat':
        scheduleStingerTone({
          oscType: 'triangle',
          startFreq: 523.25,
          endFreq: 783.99,
          peakGain: 0.16,
          startTime: when,
          durationSec: 0.075,
        });
        break;
      case 'answered':
        scheduleStingerTone({
          oscType: 'sine',
          startFreq: 523.25,
          endFreq: 523.25,
          peakGain: 0.15,
          startTime: when,
          durationSec: 0.06,
        });
        scheduleStingerTone({
          oscType: 'sine',
          startFreq: 659.25,
          endFreq: 659.25,
          peakGain: 0.16,
          startTime: when + 0.045,
          durationSec: 0.08,
        });
        scheduleStingerTone({
          oscType: 'sine',
          startFreq: 783.99,
          endFreq: 783.99,
          peakGain: 0.18,
          startTime: when + 0.09,
          durationSec: 0.11,
        });
        break;
      case 'parrot':
        scheduleStingerTone({
          oscType: 'sine',
          startFreq: 440,
          endFreq: 440,
          peakGain: 0.14,
          startTime: when,
          durationSec: 0.07,
        });
        break;
      default:
        break;
    }
  }

  function playShieldDeflect(whenTime) {
    if (!audioCtx || audioCtx.state === 'closed' || typeof audioCtx.createOscillator !== 'function') {
      return false;
    }
    const when = resolveWhen(audioCtx, whenTime);
    const bodyOsc = scheduleStingerTone({
      oscType: 'triangle',
      startFreq: 1180,
      endFreq: 940,
      peakGain: 0.22,
      startTime: when,
      durationSec: 0.11,
    });
    const ringOsc = scheduleStingerTone({
      oscType: 'sine',
      startFreq: 1770,
      endFreq: 1410,
      peakGain: 0.14,
      startTime: when,
      durationSec: 0.09,
    });
    const pingOsc = scheduleStingerTone({
      oscType: 'sine',
      startFreq: 520,
      endFreq: 780,
      peakGain: 0.14,
      startTime: when,
      durationSec: 0.06,
    });
    return Boolean(bodyOsc || ringOsc || pingOsc);
  }

  function playRiser(startTime, durationSec = 1.6) {
    if (!audioCtx || audioCtx.state === 'closed' || typeof audioCtx.createOscillator !== 'function') {
      return false;
    }
    const when = resolveWhen(audioCtx, startTime);
    const dur = clamp(durationSec, 0.2, 8, 1.6);
    const baseOsc = scheduleStingerTone({
      oscType: 'triangle',
      startFreq: 110,
      endFreq: 880,
      peakGain: 0.16,
      startTime: when,
      durationSec: dur,
      envelopeMode: 'swell',
    });
    const shimmerOsc = scheduleStingerTone({
      oscType: 'sine',
      startFreq: 220,
      endFreq: 1320,
      peakGain: 0.12,
      startTime: when,
      durationSec: dur,
      envelopeMode: 'swell',
    });
    return Boolean(baseOsc || shimmerOsc);
  }

  function stopAll() {
    const now = resolveWhen(audioCtx);
    const oldBus = stingerVoiceBus;
    if (oldBus?.gain) {
      oldBus.gain.cancelScheduledValues?.(now);
      oldBus.gain.setValueAtTime?.(oldBus.gain.value ?? 1, now);
      oldBus.gain.linearRampToValueAtTime?.(0, now + 0.015);
    }
    stingerVoiceBus = createStingerVoiceBus();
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

    const isClosed = audioCtx?.state === 'closed';
    for (const [osc, cleanup] of Array.from(activeStingerVoices.entries())) {
      try {
        osc.stop?.(now + 0.02);
      } catch {
        // Ignore InvalidStateError
      }
      if (isClosed) {
        cleanup();
      }
    }
    if (isClosed) {
      activeStingerVoices.clear();
    }

    for (const duckNode of [duckA, duckB]) {
      const param = duckNode.gain;
      if (!param) continue;
      if (typeof param.cancelAndHoldAtTime === 'function') {
        param.cancelAndHoldAtTime(now);
      } else {
        param.cancelScheduledValues?.(now);
        param.setValueAtTime?.(clamp(param.value, 0.01, 1, 1), now);
      }
      if (typeof param.linearRampToValueAtTime === 'function') {
        param.linearRampToValueAtTime(1, now + 0.01);
      } else {
        param.value = 1;
      }
    }
  }

  function getState() {
    return {
      masterGain: state.masterGain,
      fxGain: state.fxGain,
      muted: state.muted,
      isMono: state.isMono,
      stereoSpread: state.stereoSpread,
      planningFilterEnabled: state.planningFilterEnabled,
      planningCutoffHz: state.planningFilterEnabled ? planningCutoffHz : OPEN_CUTOFF_HZ,
      hasStereoPanner,
      hasLimiter,
      channels: {
        A: {
          gain: state.channelGains.A,
          pan: state.isMono ? 0 : -state.stereoSpread,
        },
        B: {
          gain: state.channelGains.B,
          pan: state.isMono ? 0 : state.stereoSpread,
        },
      },
    };
  }

  function readTapLevel(tap) {
    if (!tap || !tap.analyser) return 0;
    try {
      const { analyser, floatBuf, byteBuf } = tap;
      if (typeof analyser.getFloatTimeDomainData === 'function') {
        analyser.getFloatTimeDomainData(floatBuf);
        let sumSq = 0;
        let peak = 0;
        for (let i = 0; i < floatBuf.length; i += 1) {
          const v = floatBuf[i];
          if (!Number.isFinite(v)) continue;
          const abs = v < 0 ? -v : v;
          if (abs > peak) peak = abs;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / floatBuf.length);
        return Math.max(0, Math.min(1, Math.max(peak, rms * 2.2)));
      }
      if (typeof analyser.getByteTimeDomainData === 'function') {
        analyser.getByteTimeDomainData(byteBuf);
        let sumSq = 0;
        let peak = 0;
        for (let i = 0; i < byteBuf.length; i += 1) {
          const v = (byteBuf[i] - 128) / 128;
          const abs = v < 0 ? -v : v;
          if (abs > peak) peak = abs;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / byteBuf.length);
        return Math.max(0, Math.min(1, Math.max(peak, rms * 2.2)));
      }
    } catch {
      return 0;
    }
    return 0;
  }

  function getChannelLevels() {
    if (state.muted) {
      return { A: 0, B: 0 };
    }
    return {
      A: readTapLevel(tapA),
      B: readTapLevel(tapB),
    };
  }

  return {
    getChannelInput,
    setMono,
    setChannelGain,
    setMasterGain,
    setFxGain,
    setMuted,
    setPlanningFilter,
    duckChannel,
    playStinger,
    playShieldDeflect,
    playRiser,
    stopAll,
    getState,
    getChannelLevels,
  };
}
