/**
 * BeatBattle Application Controller (`site/src/battle/main.js`).
 *
 * Manages:
 * - Background WAV prefetch (`kitA`, `kitB`) with zero pre-gesture `AudioContext`
 * - First-gesture `AudioContext`, `createAudioMixer({ stereoSpread: 0.35 })`,
 *   Player A (`kitB`, Electronic -> Ch A), Opponent B (`kitA`, Studio -> Ch B)
 * - `visibility_hidden` cleanup (`kitA.stopAll()`, `kitB.stopAll()`, `mixer.stopAll()`)
 * - Fresh CSPRNG match seeds (`crypto.getRandomValues`)
 * - Local-only validated progress under `bb:battle-progress:v1` (`safeStorage`)
 * - Wiring `matchDriver.js`, `gridView.js`, `gestures.js`, and `hudView.js`
 */

import { CPU_PERSONAS, CPU_PERSONA_ORDER } from '../ai/cpuEngine.js';
import { createSampleKit, prefetchKitBuffers } from '../audio/kits.js';
import { createAudioMixer } from '../audio/mixer.js';
import { createScheduler } from '../audio/scheduler.js';
import {
  DEFAULT_GRID_STEPS,
  DEFAULT_SPEED_ID,
  MAX_NOTES_PER_PLAYER,
  SOUND_LANES,
  STARTER_GROOVES,
  STARTER_GROOVE_ORDER,
} from '../config.js';
import { createEmptyPattern } from '../engine/edits.js';
import { getStrings } from '../strings.js';
import { createLocalCpuTransport } from '../transport/localCpuTransport.js';
import { safeStorage } from '../ui/safeStorage.js';
import { attachBattleGestures } from './gestures.js';
import { buildGridModel } from './gridModel.js';
import { createGridView } from './gridView.js';
import { createHudView } from './hudView.js';
import { createMatchDriver } from './matchDriver.js';

export const BATTLE_PROGRESS_KEY = 'bb:battle-progress:v1';
export const BATTLE_PREFS_KEY = 'bb:battle-prefs:v1';
export const VALID_COLOR_MODES = Object.freeze(['owner', 'lane']);

export function createDefaultBattlePrefs() {
  return {
    version: 1,
    colorMode: 'owner',
  };
}

export function loadBattlePrefs(storage = safeStorage) {
  const defaults = createDefaultBattlePrefs();
  if (!storage || typeof storage.getItem !== 'function') return defaults;

  let raw;
  try {
    raw = storage.getItem(BATTLE_PREFS_KEY);
  } catch {
    return defaults;
  }
  if (!raw || typeof raw !== 'string') return defaults;

  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.version !== 1) {
      return defaults;
    }
    const colorMode = VALID_COLOR_MODES.includes(parsed.colorMode) ? parsed.colorMode : 'owner';
    return {
      version: 1,
      colorMode,
    };
  } catch {
    return defaults;
  }
}

export function saveBattlePrefs(storage = safeStorage, prefs = {}) {
  const colorMode = VALID_COLOR_MODES.includes(prefs?.colorMode) ? prefs.colorMode : 'owner';
  const nextPrefs = {
    version: 1,
    colorMode,
  };
  let persisted = false;
  if (storage && typeof storage.setItem === 'function') {
    try {
      persisted = Boolean(storage.setItem(BATTLE_PREFS_KEY, JSON.stringify(nextPrefs)));
    } catch {
      persisted = false;
    }
  }
  return { prefs: nextPrefs, persisted };
}

let fallbackSeedCounter = 1;

export function generateMatchSeed() {
  try {
    const g = globalThis.crypto;
    if (g && typeof g.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      g.getRandomValues(buf);
      return buf[0] >>> 0;
    }
  } catch {
    // Fall through to counter fallback when Web Crypto is unavailable
  }
  fallbackSeedCounter = (fallbackSeedCounter + 0x9e3779b9) >>> 0;
  return fallbackSeedCounter;
}

export function createDefaultProgress() {
  return {
    version: 1,
    defeatedPersonas: [],
    bestScoreByPersona: {},
  };
}

export function loadBattleProgress(storage = safeStorage) {
  const empty = createDefaultProgress();
  if (!storage || typeof storage.getItem !== 'function') return empty;

  let raw;
  try {
    raw = storage.getItem(BATTLE_PROGRESS_KEY);
  } catch {
    return empty;
  }
  if (!raw || typeof raw !== 'string') return empty;

  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.version !== 1) {
      return empty;
    }

    const defeatedSet = new Set();
    if (Array.isArray(parsed.defeatedPersonas)) {
      for (const id of parsed.defeatedPersonas) {
        if (typeof id === 'string' && id.length > 0 && Object.hasOwn(CPU_PERSONAS, id)) {
          defeatedSet.add(id);
        }
      }
    }

    const bestScoreByPersona = {};
    if (
      parsed.bestScoreByPersona &&
      typeof parsed.bestScoreByPersona === 'object' &&
      !Array.isArray(parsed.bestScoreByPersona)
    ) {
      for (const [id, score] of Object.entries(parsed.bestScoreByPersona)) {
        if (Object.hasOwn(CPU_PERSONAS, id) && typeof score === 'number' && Number.isFinite(score) && score >= 0) {
          bestScoreByPersona[id] = Math.min(9999, Math.floor(score));
        }
      }
    }

    return {
      version: 1,
      defeatedPersonas: Array.from(defeatedSet),
      bestScoreByPersona,
    };
  } catch {
    return empty;
  }
}

export function recordMatchOutcome(storage = safeStorage, { personaId, totalScoreA, winner } = {}) {
  const current = loadBattleProgress(storage);
  if (typeof personaId !== 'string' || !Object.hasOwn(CPU_PERSONAS, personaId)) {
    return { progress: current, persisted: false };
  }

  const nextDefeated = new Set(current.defeatedPersonas);
  if (winner === 'A') {
    nextDefeated.add(personaId);
  }

  const nextBest = { ...current.bestScoreByPersona };
  if (typeof totalScoreA === 'number' && Number.isFinite(totalScoreA) && totalScoreA >= 0) {
    const rounded = Math.min(9999, Math.floor(totalScoreA));
    const prev = nextBest[personaId];
    nextBest[personaId] = Number.isFinite(prev) ? Math.max(prev, rounded) : rounded;
  }

  const nextProgress = {
    version: 1,
    defeatedPersonas: Array.from(nextDefeated),
    bestScoreByPersona: nextBest,
  };

  let persisted = false;
  if (storage && typeof storage.setItem === 'function') {
    try {
      persisted = Boolean(storage.setItem(BATTLE_PROGRESS_KEY, JSON.stringify(nextProgress)));
    } catch {
      persisted = false;
    }
  }
  return { progress: nextProgress, persisted };
}

export function computeEndSummary(resolutions, finalResolution) {
  const parts = {
    clash: { A: 0, B: 0 },
    uncontested: { A: 0, B: 0 },
    synergy: { A: 0, B: 0 },
    variety: { A: 0, B: 0 },
    syncopation: { A: 0, B: 0 },
    consistency: { A: 0, B: 0 },
  };

  let bestA = null;
  let bestB = null;

  for (const res of resolutions) {
    if (!res) continue;
    for (const col of res.columns ?? []) {
      parts.clash.A += col.netA ?? 0;
      parts.clash.B += col.netB ?? 0;
      parts.uncontested.A += col.uncontestedA ?? 0;
      parts.uncontested.B += col.uncontestedB ?? 0;
      parts.synergy.A += col.synergyA ?? 0;
      parts.synergy.B += col.synergyB ?? 0;

      const ptsA = (col.netA ?? 0) + (col.uncontestedA ?? 0) + (col.synergyA ?? 0);
      const ptsB = (col.netB ?? 0) + (col.uncontestedB ?? 0) + (col.synergyB ?? 0);
      const marginA = ptsA - ptsB;
      const marginB = ptsB - ptsA;

      if (marginA > 0 && (!bestA || marginA > bestA.margin)) {
        const detailParts = [];
        if (col.netA > 0) detailParts.push(`+${col.netA} clash`);
        if (col.uncontestedA > 0) detailParts.push(`+${col.uncontestedA} uncontested`);
        if (col.synergyA > 0) detailParts.push(`+${col.synergyA} synergy`);
        bestA = {
          winner: 'A',
          turn: res.turn,
          step: col.step,
          margin: marginA,
          detail: detailParts.join(', '),
        };
      }
      if (marginB > 0 && (!bestB || marginB > bestB.margin)) {
        bestB = {
          winner: 'B',
          turn: res.turn,
          step: col.step,
          margin: marginB,
          detail: `+${marginB}`,
        };
      }
    }

    parts.variety.A += res.musicality?.A?.variety ?? 0;
    parts.variety.B += res.musicality?.B?.variety ?? 0;
    parts.syncopation.A += res.musicality?.A?.syncopation ?? 0;
    parts.syncopation.B += res.musicality?.B?.syncopation ?? 0;
    parts.consistency.A += res.musicality?.A?.consistency ?? 0;
    parts.consistency.B += res.musicality?.B?.consistency ?? 0;
  }

  const totals = {
    A: finalResolution?.totalScore?.A ?? 0,
    B: finalResolution?.totalScore?.B ?? 0,
  };

  let decisiveColumn = null;
  if (finalResolution?.winner === 'B' && bestB) {
    decisiveColumn = bestB;
  } else if (bestA) {
    decisiveColumn = bestA;
  } else if (bestB) {
    decisiveColumn = bestB;
  }

  return {
    parts,
    totals,
    decisiveColumn,
  };
}

function buildOpeningPayload(openingId, customOpenings = []) {
  const custom = Array.isArray(customOpenings)
    ? customOpenings.find((o) => o && o.id === openingId && o.pattern)
    : null;
  if (custom) {
    return { pattern: custom.pattern };
  }
  if (openingId === 'empty' || !Object.hasOwn(STARTER_GROOVES, openingId)) {
    return { start: 'empty' };
  }
  return { starter: openingId };
}

function getPreviewOwnPattern(openingId, customOpenings = []) {
  const custom = Array.isArray(customOpenings)
    ? customOpenings.find((o) => o && o.id === openingId && o.pattern)
    : null;
  if (custom) {
    return custom.pattern;
  }
  if (openingId === 'empty' || !Object.hasOwn(STARTER_GROOVES, openingId)) {
    return createEmptyPattern({ lanes: SOUND_LANES });
  }
  return STARTER_GROOVES[openingId].pattern;
}

export function initBeatBattleApp() {
  const strings = getStrings('en');

  // Prefetch both kits in background on page load with zero pre-gesture AudioContext instantiation.
  const prefetchedKitA = prefetchKitBuffers('kitA');
  const prefetchedKitB = prefetchKitBuffers('kitB');

  let customOpenings = [];
  let selectedPersonaId = CPU_PERSONA_ORDER[0];
  let selectedSpeedId = DEFAULT_SPEED_ID;
  let selectedOpeningId = STARTER_GROOVE_ORDER[0];
  let hoveredOpeningId = null;
  let playWhenReady = false;
  let cursor = { lane: SOUND_LANES[0], step: 0 };
  let progress = loadBattleProgress(safeStorage);
  let battlePrefs = loadBattlePrefs(safeStorage);
  let noticeText = safeStorage.isPersistent() ? '' : strings.battleStorageBlocked;

  const audioPrefs = {
    muted: false,
    isMono: false,
    gainA: 1,
    gainB: 1,
    gainFx: 0.85,
  };

  let audioCtx = null;
  let mixer = null;
  let kitA = null;
  let kitB = null;
  let scheduler = null;
  let driver = null;
  const transport = createLocalCpuTransport();

  let latestSnapshot = null;
  let recordedMatchToken = 0;
  let activeMatchToken = 0;
  let activePersonaForMatch = selectedPersonaId;
  const collectedResolutions = new Map();
  let cachedEndSummaryKey = '';
  let cachedEndSummary = null;
  let endDismissed = false;

  const dom = {
    appEl: document.getElementById('btApp'),
    homeLinkEl: document.getElementById('btHomeLink'),
    blocksLinkEl: document.getElementById('btBlocksLink'),
    playgroundLinkEl: document.getElementById('btPlaygroundLink'),
    logoEl: document.getElementById('btLogo'),
    setupBtnEl: document.getElementById('btSetupBtn'),
    setupStripEl: document.getElementById('btSetupStrip'),
    setupTellPreviewEl: document.getElementById('btSetupTellPreview'),
    pwrBadgeEl: document.getElementById('btPwrBadge'),
    opponentLabelEl: document.getElementById('btOpponentLabel'),
    personaGroupEl: document.getElementById('btPersonaGroup'),
    speedLabelEl: document.getElementById('btSpeedLabel'),
    speedGroupEl: document.getElementById('btSpeedGroup'),
    openingLabelEl: document.getElementById('btOpeningLabel'),
    openingBtnEl: document.getElementById('btOpeningBtn'),
    openingBtnNameEl: document.getElementById('btOpeningBtnName'),
    openingBtnMiniEl: document.getElementById('btOpeningBtnMini'),
    openingPopoverEl: document.getElementById('btOpeningPopover'),
    playWhenReadyBtnEl: document.getElementById('btPlayWhenReadyBtn'),
    playWhenReadyDescEl: document.getElementById('btPlayWhenReadyDesc'),
    startBtnEl: document.getElementById('btStartBtn'),
    muteBtnEl: document.getElementById('btMuteBtn'),
    helpBtnEl: document.getElementById('btHelpBtn'),
    settingsBtnEl: document.getElementById('btSettingsBtn'),
    monoBtnEl: document.getElementById('btMonoBtn'),
    gainALabelEl: document.getElementById('btGainALabel'),
    gainBLabelEl: document.getElementById('btGainBLabel'),
    gainFxLabelEl: document.getElementById('btGainFxLabel'),
    gainAEl: document.getElementById('btGainA'),
    gainBEl: document.getElementById('btGainB'),
    gainFxEl: document.getElementById('btGainFx'),
    noticeBannerEl: document.getElementById('btNoticeBanner'),
    oppInfoBtnEl: document.getElementById('btOppInfoBtn'),
    oppInfoPopoverEl: document.getElementById('btOppInfoPopover'),
    oppEmblemEl: document.getElementById('btOppEmblem'),
    oppPopoverEmblemEl: document.getElementById('btOppPopoverEmblem'),
    oppNameEl: document.getElementById('btOppName'),
    oppInfoTitleEl: document.getElementById('btOppInfoTitle'),
    oppStyleEl: document.getElementById('btOppStyle'),
    oppDefeatedBadgeEl: document.getElementById('btOppDefeatedBadge'),
    oppBestEl: document.getElementById('btOppBest'),
    oppTellEl: document.getElementById('btOppTell'),
    roundTextEl: document.getElementById('btRoundText'),
    phaseBadgeEl: document.getElementById('btPhaseBadge'),
    countInGroupEl: document.getElementById('btCountInGroup'),
    countInLabelEl: document.getElementById('btCountInLabel'),
    countInDotsEl: document.getElementById('btCountInDots'),
    scoreAEl: document.getElementById('btScoreA'),
    scoreBEl: document.getElementById('btScoreB'),
    leadFillEl: document.getElementById('btLeadFill'),
    youEnergyLabelEl: document.getElementById('btYouEnergyLabel'),
    cpuEnergyLabelEl: document.getElementById('btCpuEnergyLabel'),
    pipsAEl: document.getElementById('btPipsA'),
    pipsBEl: document.getElementById('btPipsB'),
    energyTextAEl: document.getElementById('btEnergyTextA'),
    energyCarryAEl: document.getElementById('btEnergyCarryA'),
    energyTextBEl: document.getElementById('btEnergyTextB'),
    lockAEl: document.getElementById('btLockA'),
    lockBEl: document.getElementById('btLockB'),
    meterAEl: document.getElementById('btMeterA'),
    meterBEl: document.getElementById('btMeterB'),
    errorBannerEl: document.getElementById('btErrorBanner'),
    nudgeLeftBtnEl: document.getElementById('btNudgeLeftBtn'),
    nudgeRightBtnEl: document.getElementById('btNudgeRightBtn'),
    noteCountEl: document.getElementById('btNoteCount'),
    showEndBtnEl: document.getElementById('btShowEndBtn'),
    revertBtnEl: document.getElementById('btRevertBtn'),
    lockInBtnEl: document.getElementById('btLockInBtn'),
    verdictLabelEl: document.getElementById('btVerdictLabel'),
    settingsOverlayEl: document.getElementById('btSettingsOverlay'),
    settingsTitleEl: document.getElementById('btSettingsTitle'),
    settingsCloseBtnEl: document.getElementById('btSettingsCloseBtn'),
    colorModeHeadingEl: document.getElementById('btColorModeHeading'),
    colorModeOwnerBtnEl: document.getElementById('btColorModeOwnerBtn'),
    colorModeOwnerLabelEl: document.getElementById('btColorModeOwnerLabel'),
    colorModeOwnerDescEl: document.getElementById('btColorModeOwnerDesc'),
    colorModeLaneBtnEl: document.getElementById('btColorModeLaneBtn'),
    colorModeLaneLabelEl: document.getElementById('btColorModeLaneLabel'),
    colorModeLaneDescEl: document.getElementById('btColorModeLaneDesc'),
    audioMixHeadingEl: document.getElementById('btAudioMixHeading'),
    gameplayHeadingEl: document.getElementById('btGameplayHeading'),
    helpOverlayEl: document.getElementById('btHelpOverlay'),
    helpTitleEl: document.getElementById('btHelpTitle'),
    helpSubtitleEl: document.getElementById('btHelpSubtitle'),
    helpCloseBtnEl: document.getElementById('btHelpCloseBtn'),
    helpSplitHeadingEl: document.getElementById('btHelpSplitHeading'),
    helpSplitDescEl: document.getElementById('btHelpSplitDesc'),
    helpDraftHeadingEl: document.getElementById('btHelpDraftHeading'),
    helpDraftDescEl: document.getElementById('btHelpDraftDesc'),
    helpRpsHeadingEl: document.getElementById('btHelpRpsHeading'),
    helpRpsDescEl: document.getElementById('btHelpRpsDesc'),
    helpKeysHeadingEl: document.getElementById('btHelpKeysHeading'),
    helpKeysDescEl: document.getElementById('btHelpKeysDesc'),
    endOverlayEl: document.getElementById('btEndOverlay'),
    endTitleEl: document.getElementById('btEndTitle'),
    endSubtitleEl: document.getElementById('btEndSubtitle'),
    endDefeatedBadgeEl: document.getElementById('btEndDefeatedBadge'),
    endBestBadgeEl: document.getElementById('btEndBestBadge'),
    endFinalScoresEl: document.getElementById('btEndFinalScores'),
    endColCategoryEl: document.getElementById('btEndColCategory'),
    endColAEl: document.getElementById('btEndColA'),
    endColBEl: document.getElementById('btEndColB'),
    endBreakdownBodyEl: document.getElementById('btEndBreakdownBody'),
    endDecisiveEl: document.getElementById('btEndDecisive'),
    endTipEl: document.getElementById('btEndTip'),
    rematchBtnEl: document.getElementById('btRematchBtn'),
    nextOpponentBtnEl: document.getElementById('btNextOpponentBtn'),
    inspectGridBtnEl: document.getElementById('btInspectGridBtn'),
  };

  function applyColorMode(mode) {
    const safeMode = mode === 'lane' ? 'lane' : 'owner';
    if (dom.appEl) dom.appEl.dataset.colorMode = safeMode;
    if (document.body) document.body.dataset.colorMode = safeMode;
  }
  applyColorMode(battlePrefs.colorMode);

  const gridView = createGridView(
    {
      stepHeadersEl: document.getElementById('btStepHeaders'),
      gridRowsEl: document.getElementById('btGridRows'),
      verdictRowEl: document.getElementById('btVerdictRow'),
      verdictStripEl: document.getElementById('btVerdictStrip'),
      playheadOverlayEl: document.getElementById('btPlayheadOverlay'),
      playheadEl: document.getElementById('btPlayhead'),
      threatTextEl: document.getElementById('btThreatText'),
    },
    strings,
  );

  function buildIdleSnapshot() {
    const previewId = hoveredOpeningId ?? selectedOpeningId;
    return {
      active: false,
      speed: selectedSpeedId,
      playWhenReady,
      phase: 'idle',
      clockPhase: 'idle',
      turn: 0,
      scheduledTurn: 0,
      isSuddenDeath: false,
      step: -1,
      countIn: false,
      locked: { A: false, B: false },
      ownPattern: getPreviewOwnPattern(previewId, customOpenings),
      oppPattern: createEmptyPattern({ lanes: SOUND_LANES }),
      ownEnergy: 0,
      oppEnergy: 0,
      draftEdits: [],
      announcedTargetColumns: [],
      lastResolution: null,
      submissionInFlight: false,
      lastError: null,
    };
  }

  function getCurrentSnapshotAndModel() {
    const snapshot = driver ? driver.getSnapshot() : buildIdleSnapshot();
    const model = driver
      ? driver.getGridModel(cursor)
      : buildGridModel({
          ownPattern: snapshot.ownPattern,
          oppPattern: snapshot.oppPattern,
          draftEdits: [],
          ownEnergy: 0,
          lastResolution: null,
          announcedTargetColumns: [],
          gridSteps: DEFAULT_GRID_STEPS,
          lanes: SOUND_LANES,
          maxNotesPerPlayer: MAX_NOTES_PER_PLAYER,
          cursor,
        });
    return { snapshot, model };
  }

  function render() {
    const { snapshot, model } = getCurrentSnapshotAndModel();
    latestSnapshot = snapshot;

    if (snapshot.lastResolution && Number.isInteger(snapshot.lastResolution.turn)) {
      collectedResolutions.set(snapshot.lastResolution.turn, snapshot.lastResolution);
      for (let t = 1; t <= snapshot.lastResolution.turn; t += 1) {
        if (!collectedResolutions.has(t)) {
          const resolved = driver?.getResolvedTurn?.(t);
          if (resolved) collectedResolutions.set(t, resolved);
        }
      }
    }

    const isMatchComplete =
      snapshot.phase === 'match_over' && Boolean(snapshot.lastResolution?.matchOver);

    if (isMatchComplete && recordedMatchToken !== activeMatchToken) {
      recordedMatchToken = activeMatchToken;
      const outcome = recordMatchOutcome(safeStorage, {
        personaId: activePersonaForMatch,
        totalScoreA: snapshot.lastResolution.totalScore?.A ?? 0,
        winner: snapshot.lastResolution.winner,
      });
      progress = outcome.progress;
    }

    let endSummary = null;
    if (isMatchComplete) {
      const summaryKey = `${activeMatchToken}:${snapshot.lastResolution.turn}`;
      if (summaryKey !== cachedEndSummaryKey) {
        const ordered = Array.from(collectedResolutions.values()).sort((a, b) => a.turn - b.turn);
        cachedEndSummary = computeEndSummary(ordered, snapshot.lastResolution);
        cachedEndSummaryKey = summaryKey;
      }
      endSummary = cachedEndSummary;
    }

    gridView.update(model, snapshot, cursor);
    hudView.update({
      matchToken: activeMatchToken,
      snapshot,
      model,
      cursor,
      selectedPersonaId,
      displayPersonaId: snapshot.phase === 'idle' ? selectedPersonaId : activePersonaForMatch,
      selectedSpeedId,
      selectedOpeningId,
      customOpenings,
      colorMode: battlePrefs.colorMode,
      playWhenReady,
      audioPrefs,
      progress,
      noticeText,
      endSummary,
      endDismissed,
    });
  }

  function applyAudioPrefsToMixer() {
    if (!mixer) return;
    mixer.setMuted(audioPrefs.muted);
    mixer.setMono(audioPrefs.isMono);
    mixer.setChannelGain('A', audioPrefs.gainA);
    mixer.setChannelGain('B', audioPrefs.gainB);
    mixer.setFxGain(audioPrefs.gainFx);
  }

  function ensureAudioUnlocked() {
    if (!audioCtx) {
      const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (typeof AudioCtx !== 'function') {
        throw new Error('Web Audio AudioContext is not supported in this browser.');
      }
      audioCtx = new AudioCtx();
      mixer = createAudioMixer(audioCtx, { stereoSpread: 0.35 });
      // Player A uses kitB (Electronic -> Ch A); Opponent B uses kitA (Studio -> Ch B).
      kitB = createSampleKit(audioCtx, {
        kitId: 'kitB',
        destination: mixer.getChannelInput('A'),
        prefetchedBuffers: prefetchedKitB,
      });
      kitA = createSampleKit(audioCtx, {
        kitId: 'kitA',
        destination: mixer.getChannelInput('B'),
        prefetchedBuffers: prefetchedKitA,
      });
      applyAudioPrefsToMixer();
    }

    if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
      audioCtx.resume().catch(() => {});
    }

    if (!scheduler) {
      scheduler = createScheduler({
        getAudioContext: () => audioCtx,
        kit: null,
        resumeAnchor: 'absolute',
        onStepSchedule: (info) => driver?.onStepSchedule(info),
        onFrame: (frame) => {
          if (audioCtx && driver) {
            driver.onFrame(audioCtx.currentTime);
          }
          const phase = latestSnapshot?.phase ?? 'idle';
          gridView.setPlayhead(frame.stepFloat, phase);
          if (mixer && !audioPrefs.muted && phase !== 'idle') {
            hudView.setAudioLevels(mixer.getChannelLevels(), {
              muted: audioPrefs.muted,
              phase,
            });
          }
        },
        onStateChange: (state) => {
          if (state?.reason === 'visibility_hidden') {
            kitA?.stopAll?.();
            kitB?.stopAll?.();
            mixer?.stopAll?.();
          } else if (state?.reason === 'audio_blocked') {
            noticeText = strings.battleAudioBlocked;
            render();
          }
        },
      });
    }

    if (!driver) {
      driver = createMatchDriver({
        scheduler,
        mixer,
        kits: {
          player: kitB,
          opponent: kitA,
        },
        transport,
        getAudioTime: () => audioCtx?.currentTime ?? 0,
        onVisualEvent: (ev) => {
          if (ev?.resolution && Number.isInteger(ev.resolution.turn)) {
            collectedResolutions.set(ev.resolution.turn, ev.resolution);
          }
        },
        onStateChange: () => render(),
      });
    }
  }

  async function startMatchWithCurrentSetup() {
    try {
      ensureAudioUnlocked();
      if (noticeText === strings.battleAudioBlocked) {
        noticeText = safeStorage.isPersistent() ? '' : strings.battleStorageBlocked;
      }

      kitA?.stopAll?.();
      kitB?.stopAll?.();
      hoveredOpeningId = null;
      activeMatchToken += 1;
      activePersonaForMatch = selectedPersonaId;
      collectedResolutions.clear();
      cachedEndSummaryKey = '';
      cachedEndSummary = null;
      endDismissed = false;

      const seed = generateMatchSeed();
      await driver.startMatch({
        seed,
        personaId: selectedPersonaId,
        speed: selectedSpeedId,
        playWhenReady,
        openingA: buildOpeningPayload(selectedOpeningId, customOpenings),
      });
      render();
      gridView.focusCell(cursor.lane, cursor.step);
    } catch (err) {
      if (err?.message?.includes('not supported')) {
        noticeText = strings.battleAudioUnsupported;
      } else if (err?.message?.includes('AudioContext')) {
        noticeText = strings.battleAudioBlocked;
      } else {
        noticeText = strings.battleStartFailed;
      }
      render();
    }
  }

  function rematchCurrentMatch() {
    selectedPersonaId = activePersonaForMatch || selectedPersonaId;
    startMatchWithCurrentSetup();
  }

  const hudView = createHudView(dom, strings, {
    onSelectPersona(personaId) {
      selectedPersonaId = personaId;
      render();
    },
    onSelectSpeed(speedId) {
      selectedSpeedId = speedId;
      render();
    },
    onSelectOpening(openingId) {
      selectedOpeningId = openingId;
      hoveredOpeningId = null;
      render();
    },
    onPreviewOpening(openingId) {
      const phase = driver ? driver.getSnapshot().phase : 'idle';
      if (phase !== 'idle') {
        hoveredOpeningId = null;
        return;
      }
      hoveredOpeningId = openingId;
      render();
    },
    onSetColorMode(mode) {
      const next = saveBattlePrefs(safeStorage, { colorMode: mode });
      battlePrefs = next.prefs;
      applyColorMode(battlePrefs.colorMode);
      render();
    },
    onTogglePlayWhenReady() {
      playWhenReady = !playWhenReady;
      render();
    },
    onStartMatch() {
      startMatchWithCurrentSetup();
    },
    onToggleMute() {
      audioPrefs.muted = !audioPrefs.muted;
      applyAudioPrefsToMixer();
      render();
    },
    onToggleMono() {
      audioPrefs.isMono = !audioPrefs.isMono;
      applyAudioPrefsToMixer();
      render();
    },
    onRevert() {
      driver?.revertDraft();
    },
    onLockIn() {
      driver?.lockIn();
    },
    onRematch() {
      rematchCurrentMatch();
    },
    onNextOpponent() {
      const basePersona = activePersonaForMatch || selectedPersonaId;
      const idx = CPU_PERSONA_ORDER.indexOf(basePersona);
      const nextIdx = idx >= 0 ? (idx + 1) % CPU_PERSONA_ORDER.length : 0;
      selectedPersonaId = CPU_PERSONA_ORDER[nextIdx];
      startMatchWithCurrentSetup();
    },
    onToggleInspectEnd(dismiss) {
      endDismissed = Boolean(dismiss);
      render();
    },
  });

  // Gain sliders
  dom.gainAEl?.addEventListener('input', () => {
    audioPrefs.gainA = Number(dom.gainAEl.value) / 100;
    applyAudioPrefsToMixer();
  });
  dom.gainBEl?.addEventListener('input', () => {
    audioPrefs.gainB = Number(dom.gainBEl.value) / 100;
    applyAudioPrefsToMixer();
  });
  dom.gainFxEl?.addEventListener('input', () => {
    audioPrefs.gainFx = Number(dom.gainFxEl.value) / 100;
    applyAudioPrefsToMixer();
  });

  attachBattleGestures({
    gridRowsEl: document.getElementById('btGridRows'),
    nudgeLeftBtn: dom.nudgeLeftBtnEl,
    nudgeRightBtn: dom.nudgeRightBtnEl,
    gridView,
    getState: () => ({
      ...getCurrentSnapshotAndModel(),
      cursor,
      endDismissed,
    }),
    onCursorChange(nextCursor) {
      cursor = nextCursor;
      render();
    },
    onToggleCell(lane, step) {
      if (!driver) return { ok: false };
      return driver.toggleCell(lane, step);
    },
    onSlideNote(lane, fromStep, direction) {
      if (!driver) return { ok: false };
      const res = driver.slideNote(lane, fromStep, direction);
      if (res?.ok && kitB && audioCtx) {
        kitB.playSound(lane, audioCtx.currentTime);
      }
      return res;
    },
    onRevert() {
      driver?.revertDraft();
    },
    onLockIn() {
      driver?.lockIn();
    },
    onRematch() {
      rematchCurrentMatch();
    },
    onInspectGrid() {
      endDismissed = true;
      render();
    },
  });

  safeStorage.subscribe((persistent) => {
    if (!persistent) {
      noticeText = strings.battleStorageBlocked;
    } else if (noticeText === strings.battleStorageBlocked) {
      noticeText = '';
    }
    render();
  });

  render();

  return {
    setCustomOpenings(nextCustomOpenings = []) {
      customOpenings = Array.isArray(nextCustomOpenings)
        ? nextCustomOpenings.filter(
            (o) =>
              o &&
              typeof o.id === 'string' &&
              o.id !== 'empty' &&
              !Object.hasOwn(STARTER_GROOVES, o.id) &&
              o.pattern,
          )
        : [];
      render();
    },
    destroy() {
      driver?.dispose();
      scheduler?.dispose();
      gridView.destroy();
      hudView.destroy();
    },
  };
}

if (typeof globalThis.document !== 'undefined') {
  initBeatBattleApp();
}
