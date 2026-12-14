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
  DEFAULT_RULESET_ID,
  DEFAULT_SPEED_ID,
  DEFAULT_TURNS_TOTAL,
  ENERGY_SCHEDULE,
  MAX_NOTES_PER_PLAYER,
  RULESETS,
  SOUND_LANES,
  STARTER_GROOVES,
  STARTER_GROOVE_ORDER,
  isTokensEnabledByDefault,
} from '../config.js';
import { createEmptyPattern } from '../engine/edits.js';
import { getRhythmCard } from '../engine/rhythmCards.js';
import { consumePendingBeatBlocksOpening } from '../beatblocks/battleBridge.js';
import { loadThemeFromStorage, saveThemeToStorage } from '../playground/patternModel.js';
import { formatString, getStrings } from '../strings.js';
import { createLocalCpuTransport } from '../transport/localCpuTransport.js';
import { safeStorage } from '../ui/safeStorage.js';
import {
  hasSeenBriefing,
  markBriefingSeen,
  markTipDismissed,
  markWalkthroughDismissed,
  markWelcomeDismissed,
} from '../ui/tutorialOverlay.js';
import { createUsageLogger } from '../usage/eventLog.js';
import { buildUsageDocument, downloadUsageDocument } from '../usage/usageExport.js';
import { attachBattleGestures } from './gestures.js';
import { createFxCanvasOverlay, loadReducedMotionPref, saveReducedMotionPref } from './fxCanvas.js';
import { buildGridModel, formatEnergyOverlayState } from './gridModel.js';
import { createGridView } from './gridView.js';
import { createHudView } from './hudView.js';
import { createMatchDriver } from './matchDriver.js';
import {
  createOnboardingController,
  getRecommendedNextPersona,
  updateBattleProgress,
} from './onboarding.js';
import { bootHostBridge, mountHostChrome, notifyHostMilestone } from '../integration/hostBridge.js';

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  bootHostBridge();
}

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

  const writeRes = updateBattleProgress(storage, (existing) => {
    const nextDefeated = new Set(
      Array.isArray(existing.defeatedPersonas)
        ? existing.defeatedPersonas.filter((id) => typeof id === 'string' && Object.hasOwn(CPU_PERSONAS, id))
        : [],
    );
    if (winner === 'A') {
      nextDefeated.add(personaId);
    }

    const nextBest = {};
    if (existing.bestScoreByPersona && typeof existing.bestScoreByPersona === 'object' && !Array.isArray(existing.bestScoreByPersona)) {
      for (const [id, score] of Object.entries(existing.bestScoreByPersona)) {
        if (Object.hasOwn(CPU_PERSONAS, id) && typeof score === 'number' && Number.isFinite(score) && score >= 0) {
          nextBest[id] = Math.min(9999, Math.floor(score));
        }
      }
    }
    if (typeof totalScoreA === 'number' && Number.isFinite(totalScoreA) && totalScoreA >= 0) {
      const rounded = Math.min(9999, Math.floor(totalScoreA));
      const prev = nextBest[personaId];
      nextBest[personaId] = Number.isFinite(prev) ? Math.max(prev, rounded) : rounded;
    }

    return {
      defeatedPersonas: Array.from(nextDefeated),
      bestScoreByPersona: nextBest,
    };
  });

  if (writeRes.unsupportedVersion || !writeRes.envelope) {
    return { progress: current, persisted: false };
  }

  return {
    progress: {
      version: 1,
      defeatedPersonas: writeRes.envelope.defeatedPersonas.slice(),
      bestScoreByPersona: { ...writeRes.envelope.bestScoreByPersona },
    },
    persisted: writeRes.persisted,
  };
}

export function computeEndSummary(resolutions, finalResolution) {
  const parts = {
    clash: { A: 0, B: 0 },
    uncontested: { A: 0, B: 0 },
    synergy: { A: 0, B: 0 },
    variety: { A: 0, B: 0 },
    syncopation: { A: 0, B: 0 },
    consistency: { A: 0, B: 0 },
    showtime: { A: 0, B: 0 },
    showcase: { A: 0, B: 0 },
    call_response: { A: 0, B: 0 },
  };

  let bestA = null;
  let bestB = null;
  let hasShowtimeRuleset = finalResolution?.ruleset === 'showtime' || finalResolution?.ruleView?.id === 'showtime';
  let hasShowcaseRuleset = finalResolution?.ruleset === 'showcase' || finalResolution?.ruleView?.id === 'showcase';
  let hasCallResponseRuleset =
    finalResolution?.ruleset === 'call_response' || finalResolution?.ruleView?.id === 'call_response';

  for (const res of resolutions) {
    if (!res) continue;
    const ruleId = res.ruleView?.id ?? res.ruleset;
    if (ruleId === 'showtime') hasShowtimeRuleset = true;
    else if (ruleId === 'showcase') hasShowcaseRuleset = true;
    else if (ruleId === 'call_response') hasCallResponseRuleset = true;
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
    if (res.ruleView?.id === 'showtime' && res.ruleView.bonusByPlayer) {
      parts.showtime.A += res.ruleView.bonusByPlayer.A ?? 0;
      parts.showtime.B += res.ruleView.bonusByPlayer.B ?? 0;
    } else if (res.ruleView?.id === 'showcase' && res.ruleView.bonusByPlayer) {
      parts.showcase.A += res.ruleView.bonusByPlayer.A ?? 0;
      parts.showcase.B += res.ruleView.bonusByPlayer.B ?? 0;
    } else if (res.ruleView?.id === 'call_response' && res.ruleView.bonusByPlayer) {
      parts.call_response.A += res.ruleView.bonusByPlayer.A ?? 0;
      parts.call_response.B += res.ruleView.bonusByPlayer.B ?? 0;
    }
  }

  if (!hasShowtimeRuleset && parts.showtime.A === 0 && parts.showtime.B === 0) {
    delete parts.showtime;
  }
  if (!hasShowcaseRuleset && parts.showcase.A === 0 && parts.showcase.B === 0) {
    delete parts.showcase;
  }
  if (!hasCallResponseRuleset && parts.call_response.A === 0 && parts.call_response.B === 0) {
    delete parts.call_response;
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

  const bootLocation = typeof globalThis.location === 'object' ? globalThis.location : null;
  const bootHistory = typeof globalThis.history === 'object' ? globalThis.history : null;
  const consumedOpening = consumePendingBeatBlocksOpening({
    hash: bootLocation?.hash ?? '',
    storage: safeStorage,
    clearHash: () => {
      if (bootHistory && typeof bootHistory.replaceState === 'function' && bootLocation) {
        bootHistory.replaceState(
          null,
          '',
          `${bootLocation.pathname ?? ''}${bootLocation.search ?? ''}`,
        );
      }
    },
  });

  const hasBeatBlocksOpening =
    consumedOpening.status === 'imported' && Boolean(consumedOpening.pattern);
  const onboarding = createOnboardingController({
    storage: safeStorage,
    hasBeatBlocksOpening,
  });
  const initialOnboardingState = onboarding.getState();

  let customOpenings = [];
  let selectedPersonaId = initialOnboardingState.shouldDefaultMetronome
    ? 'metronome'
    : CPU_PERSONA_ORDER[0];
  let selectedSpeedId = DEFAULT_SPEED_ID;
  let selectedOpeningId = STARTER_GROOVE_ORDER[0];
  let selectedRulesetId = DEFAULT_RULESET_ID;
  let selectedTokensEnabled = isTokensEnabledByDefault(selectedPersonaId);
  let armedTokenType = null;
  let hoveredOpeningId = null;
  let selectedCardId = null;
  let hoveredCardId = null;
  let showAnswerDots = true;
  let playWhenReady = initialOnboardingState.shouldForcePlayWhenReady;
  let userToggledPlayWhenReady = false;
  let pendingOnboardingAction = null;
  let cursor = { lane: SOUND_LANES[0], step: 0 };
  let progress = loadBattleProgress(safeStorage);
  let battlePrefs = loadBattlePrefs(safeStorage);
  let userReducedMotion = loadReducedMotionPref(safeStorage);
  let currentTheme = loadThemeFromStorage(safeStorage);
  const baseNoticeText = safeStorage.isPersistent() ? '' : strings.battleStorageBlocked;
  let noticeText = baseNoticeText;

  if (consumedOpening.status === 'imported' && consumedOpening.pattern) {
    customOpenings = [
      {
        id: 'beatblocks',
        label: formatString(strings.battleOpeningBeatBlocks, {
          count: consumedOpening.noteCount,
        }),
        pattern: consumedOpening.pattern,
      },
    ];
    selectedOpeningId = 'beatblocks';
    const importedMsg = formatString(strings.battleBeatBlocksImportedNotice, {
      count: consumedOpening.noteCount,
    });
    noticeText = baseNoticeText ? `${importedMsg} · ${baseNoticeText}` : importedMsg;
  } else if (consumedOpening.status === 'invalid') {
    noticeText = baseNoticeText
      ? `${strings.battleBeatBlocksInvalidNotice} · ${baseNoticeText}`
      : strings.battleBeatBlocksInvalidNotice;
  }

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
  const usageLogger = createUsageLogger({
    mode: 'beatbattle',
    storage: safeStorage,
  });

  let latestSnapshot = null;
  let recordedMatchToken = 0;
  let activeMatchToken = 0;
  let activePersonaForMatch = selectedPersonaId;
  const collectedResolutions = new Map();
  const loggedTurnsForMatch = new Set();
  let cachedEndSummaryKey = '';
  let cachedEndSummary = null;
  let endDismissed = false;
  let welcomeOpenedFromHelp = false;
  let pendingStartAfterScouting = false;

  const dom = {
    appEl: document.getElementById('btApp'),
    homeLinkEl: document.getElementById('btHomeLink'),
    logoEl: document.getElementById('btLogo'),
    setupBtnEl: document.getElementById('btSetupBtn'),
    pauseBtnEl: document.getElementById('btPauseBtn'),
    themeBtnEl: document.getElementById('btThemeBtn'),
    setupStripEl: document.getElementById('btSetupStrip'),
    pwrBadgeEl: document.getElementById('btPwrBadge'),
    opponentLabelEl: document.getElementById('btOpponentLabel'),
    opponentBtnEl: document.getElementById('btOpponentBtn'),
    opponentBtnEmblemEl: document.getElementById('btOpponentBtnEmblem'),
    opponentBtnNameEl: document.getElementById('btOpponentBtnName'),
    opponentPopoverEl: document.getElementById('btOpponentPopover'),
    speedLabelEl: document.getElementById('btSpeedLabel'),
    speedBtnEl: document.getElementById('btSpeedBtn'),
    speedBtnPulseEl: document.getElementById('btSpeedBtnPulse'),
    speedBtnNameEl: document.getElementById('btSpeedBtnName'),
    speedBtnBpmEl: document.getElementById('btSpeedBtnBpm'),
    speedPopoverEl: document.getElementById('btSpeedPopover'),
    openingLabelEl: document.getElementById('btOpeningLabel'),
    openingBtnEl: document.getElementById('btOpeningBtn'),
    openingBtnNameEl: document.getElementById('btOpeningBtnName'),
    openingBtnMiniEl: document.getElementById('btOpeningBtnMini'),
    openingPopoverEl: document.getElementById('btOpeningPopover'),
    modeLabelEl: document.getElementById('btModeLabel'),
    modeBtnEl: document.getElementById('btModeBtn'),
    modeBtnIconEl: document.getElementById('btModeBtnIcon'),
    modeBtnNameEl: document.getElementById('btModeBtnName'),
    modeBtnTokensEl: document.getElementById('btModeBtnTokens'),
    modePopoverEl: document.getElementById('btModePopover'),
    playWhenReadyBtnEl: document.getElementById('btPlayWhenReadyBtn'),
    playWhenReadyDescEl: document.getElementById('btPlayWhenReadyDesc'),
    reducedMotionBtnEl: document.getElementById('btReducedMotionBtn'),
    reducedMotionDescEl: document.getElementById('btReducedMotionDesc'),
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
    oppStrategyBtnEl: document.getElementById('btOppStrategyBtn'),
    welcomeOverlayEl: document.getElementById('btWelcomeOverlay'),
    welcomeStartBtnEl: document.getElementById('btWelcomeStartBtn'),
    welcomeSkipBtnEl: document.getElementById('btWelcomeSkipBtn'),
    scoutingOverlayEl: document.getElementById('btScoutingOverlay'),
    scoutEmblemEl: document.getElementById('btScoutEmblem'),
    scoutTitleEl: document.getElementById('btScoutTitle'),
    scoutRungPillEl: document.getElementById('btScoutRungPill'),
    scoutTierPillEl: document.getElementById('btScoutTierPill'),
    scoutTellEl: document.getElementById('btScoutTell'),
    scoutBullet1El: document.getElementById('btScoutBullet1'),
    scoutBullet2El: document.getElementById('btScoutBullet2'),
    scoutCloseBtnEl: document.getElementById('btScoutCloseBtn'),
    scoutGuideBtnEl: document.getElementById('btScoutGuideBtn'),
    scoutFightBtnEl: document.getElementById('btScoutFightBtn'),
    roundTextEl: document.getElementById('btRoundText'),
    songFormBadgeEl: document.getElementById('btSongFormBadge'),
    phaseBadgeEl: document.getElementById('btPhaseBadge'),
    finalRoundsBannerEl: document.getElementById('btFinalRoundsBanner'),
    finalRoundsTitleEl: document.getElementById('btFinalRoundsTitle'),
    finalRoundsEnergyEl: document.getElementById('btFinalRoundsEnergy'),
    clockStripEl: document.getElementById('btClockStrip'),
    clockTextEl: document.getElementById('btClockText'),
    measureMeterEl: document.getElementById('btMeasureMeter'),
    beatPulseEl: document.getElementById('btBeatPulse'),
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
    breakArmedAEl: document.getElementById('btBreakArmedA'),
    modeGuideRowAEl: document.getElementById('btModeGuideRowA'),
    showcaseCardsEl: document.getElementById('btShowcaseCards'),
    answerDotsToggleEl: document.getElementById('btAnswerDotsToggle'),
    energyTextBEl: document.getElementById('btEnergyTextB'),
    breakArmedBEl: document.getElementById('btBreakArmedB'),
    modeGuideRowBEl: document.getElementById('btModeGuideRowB'),
    showcaseOppCardsEl: document.getElementById('btShowcaseOppCards'),
    lockAEl: document.getElementById('btLockA'),
    lockBEl: document.getElementById('btLockB'),
    meterAEl: document.getElementById('btMeterA'),
    meterBEl: document.getElementById('btMeterB'),
    errorBannerEl: document.getElementById('btErrorBanner'),
    nudgeLeftBtnEl: document.getElementById('btNudgeLeftBtn'),
    nudgeRightBtnEl: document.getElementById('btNudgeRightBtn'),
    tokenGroupEl: document.getElementById('btTokenGroup'),
    accentBtnEl: document.getElementById('btAccentBtn'),
    shieldBtnEl: document.getElementById('btShieldBtn'),
    noteCountEl: document.getElementById('btNoteCount'),
    showEndBtnEl: document.getElementById('btShowEndBtn'),
    revertBtnEl: document.getElementById('btRevertBtn'),
    roundProgressEl: document.getElementById('btRoundProgress'),
    roundProgressTextEl: document.getElementById('btRoundProgressText'),
    roundSegmentsEl: document.getElementById('btRoundSegments'),
    lockInBtnEl: document.getElementById('btLockInBtn'),
    verdictLabelEl: document.getElementById('btVerdictLabel'),
    energyOverlayEl: document.getElementById('btEnergyOverlay'),
    energyOverlayLabelEl: document.getElementById('btEnergyOverlayLabel'),
    energyOverlayValEl: document.getElementById('btEnergyOverlayVal'),
    energyOverlayDeltaEl: document.getElementById('btEnergyOverlayDelta'),
    energyOverlaySegsEl: document.getElementById('btEnergyOverlaySegs'),
    pauseOverlayEl: document.getElementById('btPauseOverlay'),
    pauseTitleEl: document.getElementById('btPauseTitle'),
    pauseHintEl: document.getElementById('btPauseHint'),
    resumeBtnEl: document.getElementById('btResumeBtn'),
    gridRowsEl: document.getElementById('btGridRows'),
    verdictStripEl: document.getElementById('btVerdictStrip'),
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
    usageHeadingEl: document.getElementById('btUsageHeading'),
    exportUsageBtnEl: document.getElementById('btExportUsageBtn'),
    clearUsageBtnEl: document.getElementById('btClearUsageBtn'),
    usageStatusEl: document.getElementById('btUsageStatus'),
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
    endLadderBadgeEl: document.getElementById('btEndLadderBadge'),
    endCoreCompleteBadgeEl: document.getElementById('btEndCoreCompleteBadge'),
    endBestBadgeEl: document.getElementById('btEndBestBadge'),
    endFinalScoresEl: document.getElementById('btEndFinalScores'),
    endColCategoryEl: document.getElementById('btEndColCategory'),
    endColAEl: document.getElementById('btEndColA'),
    endColBEl: document.getElementById('btEndColB'),
    endBreakdownBodyEl: document.getElementById('btEndBreakdownBody'),
    endDecisiveEl: document.getElementById('btEndDecisive'),
    endTipEl: document.getElementById('btEndTip'),
    endStrategyBtnEl: document.getElementById('btEndStrategyBtn'),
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

  function applyTheme(theme) {
    const safeTheme = theme === 'light' ? 'light' : 'dark';
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.dataset.theme = safeTheme;
    }
  }
  applyTheme(currentTheme);

  function applyReducedMotionState() {
    const effective = fxCanvas.isReducedMotion();
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.dataset.reducedMotion = effective ? 'true' : 'false';
    }
    if (dom.appEl) {
      dom.appEl.dataset.reducedMotion = effective ? 'true' : 'false';
    }
    gridView.setReducedMotion?.(effective);
  }

  const fxCanvas = createFxCanvasOverlay(document.getElementById('btFxCanvas'), {
    userReducedMotion,
    theme: currentTheme,
    onReducedMotionChange: () => {
      applyReducedMotionState();
      render();
    },
  });

  const gridView = createGridView(
    {
      stepHeadersEl: document.getElementById('btStepHeaders'),
      gridRowsEl: document.getElementById('btGridRows'),
      revealFxLayerEl: document.getElementById('btRevealFxLayer'),
      grooveCalloutEl: document.getElementById('btGrooveCallout'),
      verdictRowEl: document.getElementById('btVerdictRow'),
      verdictStripEl: document.getElementById('btVerdictStrip'),
      playheadOverlayEl: document.getElementById('btPlayheadOverlay'),
      playheadEl: document.getElementById('btPlayhead'),
      threatTextEl: document.getElementById('btThreatText'),
    },
    strings,
  );
  applyReducedMotionState();

  function buildIdleSnapshot() {
    const previewId = hoveredOpeningId ?? selectedOpeningId;
    return {
      active: false,
      paused: false,
      speed: selectedSpeedId,
      tokensEnabled: selectedTokensEnabled,
      ruleset: selectedRulesetId,
      ruleView: { id: selectedRulesetId },
      playWhenReady,
      phase: 'idle',
      clockPhase: 'idle',
      turn: 0,
      scheduledTurn: 0,
      isSuddenDeath: false,
      step: -1,
      phaseStep: 0,
      planningTotalSteps: 0,
      measuresPerTurn: 0,
      gridSteps: DEFAULT_GRID_STEPS,
      measuresRemaining: null,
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
    const activeCardId = hoveredCardId ?? selectedCardId;
    const highlightedCardSteps =
      snapshot?.ruleView?.id === 'showcase' && activeCardId
        ? (getRhythmCard(activeCardId)?.steps ?? [])
        : [];
    const model = driver
      ? driver.getGridModel(cursor, { highlightedCardSteps, showAnswerDots })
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
          tokensEnabled: selectedTokensEnabled,
          ruleView: snapshot.ruleView ?? null,
          highlightedCardSteps,
          showAnswerDots,
          cursor,
        });
    return { snapshot, model };
  }

  let wasCoachActive = Boolean(initialOnboardingState.coachActive);

  function getEffectivePattern(snapshot, model) {
    let effectivePattern = snapshot?.ownPattern ?? null;
    if (snapshot?.phase === 'planning' && model?.cells) {
      effectivePattern = {};
      for (const lane of SOUND_LANES) {
        const steps = [];
        const row = model.cells[lane];
        if (Array.isArray(row)) {
          for (let s = 0; s < row.length; s += 1) {
            if (row[s]?.hasYours) steps.push(s);
          }
        }
        effectivePattern[lane] = steps;
      }
    }
    return effectivePattern;
  }

  function render() {
    const { snapshot, model } = getCurrentSnapshotAndModel();
    latestSnapshot = snapshot;
    if (
      snapshot.phase !== 'planning' ||
      snapshot.locked?.A ||
      snapshot.tokensEnabled === false
    ) {
      armedTokenType = null;
    }
    if (dom.appEl) {
      dom.appEl.dataset.tokenArmed = armedTokenType ?? '';
    }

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

    if (isMatchComplete) {
      commitCompletedMatchOutcome(snapshot.lastResolution, activeMatchToken);
    }

    const effectivePattern = getEffectivePattern(snapshot, model);

    const onboardingState = onboarding.onSnapshot({
      phase: snapshot.phase,
      oppPattern: snapshot.oppPattern,
      effectivePattern,
      normalizedEdits: model?.normalizedEdits ?? [],
      lastAction: pendingOnboardingAction,
    });
    pendingOnboardingAction = null;
    if (wasCoachActive && !onboardingState.coachActive && onboardingState.onboarded) {
      markWalkthroughDismissed(safeStorage, 'battle');
    }
    wasCoachActive = Boolean(onboardingState.coachActive);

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

    const fxStats = fxCanvas.getStats();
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
      selectedRulesetId,
      selectedTokensEnabled,
      armedTokenType,
      customOpenings,
      colorMode: battlePrefs.colorMode,
      theme: currentTheme,
      playWhenReady,
      reducedMotion: fxStats.reducedMotion,
      userReducedMotion,
      osReducedMotion: fxStats.osReducedMotion,
      onboardingState,
      audioPrefs,
      progress,
      noticeText,
      endSummary,
      endDismissed,
      highlightedCardId: hoveredCardId ?? selectedCardId,
      showAnswerDots,
    });
  }

  function commitCompletedMatchOutcome(resolution, matchTokenForResolution) {
    if (!resolution?.matchOver || recordedMatchToken === matchTokenForResolution) {
      return;
    }
    recordedMatchToken = matchTokenForResolution;
    const outcome = recordMatchOutcome(safeStorage, {
      personaId: activePersonaForMatch,
      totalScoreA: resolution.totalScore?.A ?? 0,
      winner: resolution.winner,
    });
    progress = outcome.progress;
    onboarding.onMatchCompleted();
    if (resolution.winner === 'A') {
      notifyHostMilestone(
        'beatbattle_cpu_win',
        {
          personaId: activePersonaForMatch,
          score: resolution.totalScore?.A ?? 0,
        },
        safeStorage,
      );
    }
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
    if (audioCtx && audioCtx.state === 'closed') {
      driver?.dispose();
      scheduler?.dispose();
      mixer?.stopAll?.();
      fxCanvas.clear();
      fxCanvas.resetClock();
      audioCtx = null;
      mixer = null;
      kitA = null;
      kitB = null;
      scheduler = null;
      driver = null;
    }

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
          hudView.setBeatPulse(frame.stepFloat, phase);
          if (audioCtx) {
            fxCanvas.renderFrame(audioCtx.currentTime);
          }
          if (mixer && !audioPrefs.muted && phase !== 'idle') {
            hudView.setAudioLevels(mixer.getChannelLevels(), {
              muted: audioPrefs.muted,
              phase,
            });
          }
        },
        onStateChange: (state) => {
          if (state?.reason === 'visibility_hidden') {
            if (!driver?.handleAudioInterruption?.(true, audioCtx?.currentTime)) {
              kitA?.stopAll?.();
              kitB?.stopAll?.();
              mixer?.stopAll?.();
            }
            fxCanvas.clear();
          } else if (state?.reason === 'visibility_visible_resuming') {
            driver?.handleAudioInterruption?.(false, state.resumeTime ?? audioCtx?.currentTime);
          } else if (state?.reason === 'user_pause') {
            fxCanvas.clear();
          } else if (state?.reason === 'audio_closed') {
            kitA?.stopAll?.();
            kitB?.stopAll?.();
            mixer?.stopAll?.();
            fxCanvas.clear();
            noticeText = strings.battleAudioBlocked;
            render();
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
          if (ev?.type === 'matchOver' && ev.resolution?.matchOver) {
            commitCompletedMatchOutcome(ev.resolution, activeMatchToken);
          }
          if (ev?.type === 'step' && ev.phase === 'reveal') {
            const res =
              collectedResolutions.get(ev.turn) ??
              driver?.getResolvedTurn?.(ev.turn) ??
              latestSnapshot?.lastResolution ??
              null;
            fxCanvas.notifyRevealStepAt(
              ev.turn,
              ev.step,
              res,
              audioCtx?.currentTime ?? ev.time,
            );
          }
        },
        onTurnResolved: (resolution) => {
          if (!resolution || !Number.isInteger(resolution.turn)) return;
          collectedResolutions.set(resolution.turn, resolution);
          if (!loggedTurnsForMatch.has(resolution.turn)) {
            loggedTurnsForMatch.add(resolution.turn);
            usageLogger.logEvent({
              type: 'round_resolved',
              personaId: activePersonaForMatch,
              speedId: latestSnapshot?.speed ?? selectedSpeedId,
              openingId: selectedOpeningId,
              turn: resolution.turn,
              scoreA: resolution.turnScore?.A ?? 0,
              scoreB: resolution.turnScore?.B ?? 0,
              isSuddenDeath: Boolean(resolution.isSuddenDeath),
            });
          }
          if (resolution.matchOver) {
            commitCompletedMatchOutcome(resolution, activeMatchToken);
            if (!loggedTurnsForMatch.has('match_completed')) {
              loggedTurnsForMatch.add('match_completed');
              usageLogger.logEvent({
                type: 'match_completed',
                personaId: activePersonaForMatch,
                speedId: latestSnapshot?.speed ?? selectedSpeedId,
                openingId: selectedOpeningId,
                turn: resolution.turn,
                scoreA: resolution.totalScore?.A ?? 0,
                scoreB: resolution.totalScore?.B ?? 0,
                winner: resolution.winner ?? 'draw',
              });
            }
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
      fxCanvas.clear();
      fxCanvas.resetTurnTracking();
      armedTokenType = null;
      hoveredOpeningId = null;
      selectedCardId = null;
      hoveredCardId = null;
      showAnswerDots = true;
      activeMatchToken += 1;
      activePersonaForMatch = selectedPersonaId;
      collectedResolutions.clear();
      loggedTurnsForMatch.clear();
      cachedEndSummaryKey = '';
      cachedEndSummary = null;
      endDismissed = false;

      const seed = generateMatchSeed();
      await driver.startMatch({
        seed,
        personaId: selectedPersonaId,
        tokensEnabled: selectedTokensEnabled,
        speed: selectedSpeedId,
        ruleset: selectedRulesetId,
        playWhenReady,
        openingA: buildOpeningPayload(selectedOpeningId, customOpenings),
      });
      usageLogger.logEvent({
        type: 'match_started',
        personaId: activePersonaForMatch,
        speedId: selectedSpeedId,
        openingId: selectedOpeningId,
        playWhenReady,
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

  function handleTogglePause() {
    if (!driver) return false;
    const wasPaused = Boolean(driver.getSnapshot().paused);
    const ok = driver.togglePause();
    if (ok && wasPaused && driver.getSnapshot().phase === 'planning') {
      gridView.focusCell(cursor.lane, cursor.step);
    }
    return ok;
  }

  function runEditWithEnergyOverlay(actionFn) {
    if (!driver) return { ok: false };
    const before = getCurrentSnapshotAndModel();
    const prevPhase = before.snapshot?.phase;
    const prevRemaining = before.model?.remainingEnergy ?? before.snapshot?.ownEnergy ?? 0;
    const totalEnergy = before.snapshot?.ownEnergy ?? 0;

    const res = actionFn();
    if (prevPhase !== 'planning' || before.snapshot?.paused || before.snapshot?.locked?.A) {
      return res;
    }

    if (res?.ok) {
      const after = getCurrentSnapshotAndModel();
      const nextRemaining = after.model?.remainingEnergy ?? prevRemaining;
      const delta = nextRemaining - prevRemaining;
      const totalTurns = before.snapshot?.turnsTotal ?? DEFAULT_TURNS_TOTAL;
      const lateStartTurn = totalTurns - ENERGY_SCHEDULE.lateTurnsCount + 1;
      const isLateOrSD =
        Boolean(before.snapshot?.isSuddenDeath) || (before.snapshot?.turn ?? 1) >= lateStartTurn;
      hudView.showEnergyOverlay(
        formatEnergyOverlayState({
          remainingEnergy: nextRemaining,
          totalEnergy,
          delta,
          maxCap: isLateOrSD ? ENERGY_SCHEDULE.capLate : ENERGY_SCHEDULE.capEarly,
        }),
      );
    } else if (
      res?.error?.code === 'over_budget' ||
      res?.error?.code === 'density_cap_exceeded'
    ) {
      const totalTurns = before.snapshot?.turnsTotal ?? DEFAULT_TURNS_TOTAL;
      const lateStartTurn = totalTurns - ENERGY_SCHEDULE.lateTurnsCount + 1;
      const isLateOrSD =
        Boolean(before.snapshot?.isSuddenDeath) || (before.snapshot?.turn ?? 1) >= lateStartTurn;
      hudView.showEnergyOverlay(
        formatEnergyOverlayState({
          remainingEnergy: prevRemaining,
          totalEnergy,
          delta: 0,
          errorCode: res.error.code,
          maxCap: isLateOrSD ? ENERGY_SCHEDULE.capLate : ENERGY_SCHEDULE.capEarly,
        }),
      );
    }
    return res;
  }

  function handleArmToken(type, { onlyIfArmed = false } = {}) {
    if (onlyIfArmed) {
      if (!armedTokenType) return false;
      armedTokenType = null;
      render();
      return true;
    }
    const { snapshot } = getCurrentSnapshotAndModel();
    if (
      snapshot?.phase !== 'planning' ||
      snapshot?.paused ||
      snapshot?.locked?.A ||
      snapshot?.tokensEnabled === false
    ) {
      return false;
    }
    armedTokenType = armedTokenType === type ? null : type;
    render();
    return true;
  }

  const hudView = createHudView(dom, strings, {
    onSelectPersona(personaId) {
      pendingStartAfterScouting = false;
      const curOb = onboarding.getState();
      if (
        curOb.coachActive &&
        (personaId !== curOb.activeGuidePersonaId || !curOb.isBasicsGuide)
      ) {
        onboarding.skipTips();
      }
      selectedPersonaId = personaId;
      selectedTokensEnabled = isTokensEnabledByDefault(personaId);
      render();
      if (!hudView.isWelcomeOpen() && !hasSeenBriefing(safeStorage, 'battle', personaId)) {
        markBriefingSeen(safeStorage, 'battle', personaId);
        hudView.openScoutingModal(personaId, { returnFocusEl: dom.opponentBtnEl });
      }
    },
    onSelectSpeed(speedId) {
      selectedSpeedId = speedId;
      render();
    },
    onSelectRuleset(rulesetId) {
      if (typeof rulesetId === 'string' && Object.hasOwn(RULESETS, rulesetId)) {
        selectedRulesetId = rulesetId;
        render();
      }
    },
    onToggleTokensEnabled() {
      selectedTokensEnabled = !selectedTokensEnabled;
      render();
    },
    onArmToken(type) {
      return handleArmToken(type);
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
      userToggledPlayWhenReady = true;
      playWhenReady = !playWhenReady;
      render();
    },
    onToggleReducedMotion() {
      const saved = saveReducedMotionPref(safeStorage, !userReducedMotion);
      userReducedMotion = saved.reducedMotion;
      fxCanvas.setReducedMotion(userReducedMotion);
      applyReducedMotionState();
      render();
    },
    onHowToPlay() {
      const { snapshot } = getCurrentSnapshotAndModel();
      const phase = snapshot?.phase ?? 'idle';
      if (phase === 'match_over') {
        endDismissed = true;
      }
      welcomeOpenedFromHelp = true;
      render();
      hudView.openWelcomeModal();
    },
    onWelcomeStart() {
      welcomeOpenedFromHelp = false;
      markWelcomeDismissed(safeStorage, 'battle');
      markBriefingSeen(safeStorage, 'battle', 'metronome');
      const { snapshot, model } = getCurrentSnapshotAndModel();
      const phase = snapshot?.phase ?? 'idle';
      if (phase === 'match_over') {
        endDismissed = true;
      }
      onboarding.launchWalkthrough({ normalizedEdits: model?.normalizedEdits ?? [] });
      wasCoachActive = true;
      hudView.forceExpandTutorial();
      if (phase === 'idle' && !hasBeatBlocksOpening && !userToggledPlayWhenReady) {
        playWhenReady = true;
      }
      render();
    },
    onWelcomeSkip() {
      const fromHelp = welcomeOpenedFromHelp;
      welcomeOpenedFromHelp = false;
      markWelcomeDismissed(safeStorage, 'battle');
      onboarding.skipTips();
      markWalkthroughDismissed(safeStorage, 'battle');
      const phase = driver ? driver.getSnapshot().phase : 'idle';
      if (phase === 'idle' && !userToggledPlayWhenReady) {
        playWhenReady = false;
      }
      render();
      if (fromHelp) {
        dom.helpBtnEl?.focus();
      } else if (phase === 'idle') {
        dom.startBtnEl?.focus();
      } else {
        gridView.focusCell(cursor.lane, cursor.step);
      }
    },
    onOpenStrategyBriefing(personaId, opts = {}) {
      pendingStartAfterScouting = false;
      const targetId = Object.hasOwn(CPU_PERSONAS, personaId) ? personaId : selectedPersonaId;
      const { snapshot } = getCurrentSnapshotAndModel();
      if (snapshot?.phase === 'match_over') {
        endDismissed = true;
        render();
      }
      markBriefingSeen(safeStorage, 'battle', targetId);
      hudView.openScoutingModal(targetId, {
        returnFocusEl: opts.returnFocusEl ?? dom.helpBtnEl,
      });
    },
    onScoutingStartGuide(personaId) {
      pendingStartAfterScouting = false;
      const targetId = Object.hasOwn(CPU_PERSONAS, personaId) ? personaId : selectedPersonaId;
      const { snapshot, model } = getCurrentSnapshotAndModel();
      if (snapshot?.phase === 'match_over') {
        endDismissed = true;
      }
      onboarding.launchOpponentGuide(targetId, {
        normalizedEdits: model?.normalizedEdits ?? [],
        oppPattern: snapshot?.oppPattern ?? null,
        effectivePattern: getEffectivePattern(snapshot, model),
      });
      wasCoachActive = true;
      hudView.forceExpandTutorial();
      render();
    },
    onScoutingClosed() {
      if (pendingStartAfterScouting) {
        pendingStartAfterScouting = false;
        startMatchWithCurrentSetup();
      }
    },
    onCoachPrev() {
      const { snapshot, model } = getCurrentSnapshotAndModel();
      onboarding.prevStep({
        normalizedEdits: model?.normalizedEdits ?? [],
        oppPattern: snapshot?.oppPattern ?? null,
        effectivePattern: getEffectivePattern(snapshot, model),
      });
      render();
    },
    onCoachNext() {
      const { snapshot, model } = getCurrentSnapshotAndModel();
      const hadTutorialFocus = hudView.hasTutorialFocus();
      const next = onboarding.nextStep({
        normalizedEdits: model?.normalizedEdits ?? [],
        oppPattern: snapshot?.oppPattern ?? null,
        effectivePattern: getEffectivePattern(snapshot, model),
      });
      const finishedWalkthrough = !next.coachActive && next.onboarded;
      if (finishedWalkthrough) {
        markWalkthroughDismissed(safeStorage, 'battle');
      }
      render();
      if (!next.coachActive && hadTutorialFocus) {
        hudView.restoreHelpTriggerFocus();
      }
    },
    onSkipTips(opts) {
      onboarding.skipTips();
      markWalkthroughDismissed(safeStorage, 'battle');
      const phase = driver ? driver.getSnapshot().phase : 'idle';
      if (phase === 'idle' && !userToggledPlayWhenReady) {
        playWhenReady = false;
      }
      render();
      if (opts?.restoreFocus) {
        if (phase === 'idle') {
          dom.startBtnEl?.focus();
        } else {
          gridView.focusCell(cursor.lane, cursor.step);
        }
      }
    },
    onDismissPrompt(opts) {
      const activeId = onboarding.getState().activePrompt?.id;
      onboarding.dismissPrompt();
      if (activeId) {
        markTipDismissed(safeStorage, 'battle', activeId);
      }
      const phase = driver ? driver.getSnapshot().phase : 'idle';
      render();
      if (opts?.restoreFocus) {
        if (phase === 'idle') {
          dom.startBtnEl?.focus();
        } else {
          gridView.focusCell(cursor.lane, cursor.step);
        }
      }
    },
    onEscapeCoachOrPrompt(opts) {
      const activeId = onboarding.getState().activePrompt?.id;
      const handled = onboarding.handleEscape();
      if (handled) {
        if (activeId) {
          markTipDismissed(safeStorage, 'battle', activeId);
        }
        const phase = driver ? driver.getSnapshot().phase : 'idle';
        if (phase === 'idle' && !userToggledPlayWhenReady && !onboarding.getState().coachActive) {
          playWhenReady = false;
        }
        render();
        if (opts?.restoreFocus) {
          if (phase === 'idle') {
            dom.startBtnEl?.focus();
          } else {
            gridView.focusCell(cursor.lane, cursor.step);
          }
        }
      }
      return handled;
    },
    onStartMatch() {
      const ob = onboarding.getState();
      if (!userToggledPlayWhenReady && ob.onboarded && !ob.coachActive) {
        playWhenReady = false;
      }
      startMatchWithCurrentSetup();
    },
    onTogglePause() {
      handleTogglePause();
    },
    onShowcaseCardHover(cardId) {
      hoveredCardId = cardId ?? null;
      render();
    },
    onShowcaseCardSelect(cardId) {
      selectedCardId = selectedCardId === cardId ? null : cardId;
      render();
    },
    onAnswerDotsToggle() {
      showAnswerDots = !showAnswerDots;
      render();
    },
    onToggleTheme() {
      const nextTheme = currentTheme === 'dark' ? 'light' : 'dark';
      const saved = saveThemeToStorage(safeStorage, nextTheme);
      currentTheme = saved.theme;
      applyTheme(currentTheme);
      fxCanvas.setTheme(currentTheme);
      render();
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
      armedTokenType = null;
      return runEditWithEnergyOverlay(() => driver?.revertDraft());
    },
    onLockIn() {
      armedTokenType = null;
      driver?.lockIn();
    },
    onRematch() {
      const ob = onboarding.getState();
      if (!userToggledPlayWhenReady && ob.onboarded && !ob.coachActive) {
        playWhenReady = false;
      }
      rematchCurrentMatch();
    },
    onNextOpponent() {
      const ob = onboarding.getState();
      if (!userToggledPlayWhenReady && ob.onboarded && !ob.coachActive) {
        playWhenReady = false;
      }
      const basePersona = activePersonaForMatch || selectedPersonaId;
      selectedPersonaId = getRecommendedNextPersona(progress.defeatedPersonas, basePersona);
      selectedTokensEnabled = isTokensEnabledByDefault(selectedPersonaId);
      if (
        ob.coachActive &&
        (selectedPersonaId !== ob.activeGuidePersonaId || !ob.isBasicsGuide)
      ) {
        onboarding.skipTips();
      }
      if (!hudView.isWelcomeOpen() && !hasSeenBriefing(safeStorage, 'battle', selectedPersonaId)) {
        endDismissed = true;
        render();
        pendingStartAfterScouting = true;
        markBriefingSeen(safeStorage, 'battle', selectedPersonaId);
        hudView.openScoutingModal(selectedPersonaId, { returnFocusEl: dom.startBtnEl });
        return;
      }
      pendingStartAfterScouting = false;
      startMatchWithCurrentSetup();
    },
    onToggleInspectEnd(dismiss) {
      endDismissed = Boolean(dismiss);
      render();
    },
    onExportUsage() {
      try {
        usageLogger.flush();
        const doc = buildUsageDocument(usageLogger.getHistorySnapshot());
        downloadUsageDocument(doc);
        return { ok: true };
      } catch {
        return { ok: false };
      }
    },
    onClearUsage() {
      const res = usageLogger.clearHistory();
      return { ok: Boolean(res?.ok), persisted: Boolean(res?.persisted) };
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
      if (armedTokenType) {
        const type = armedTokenType;
        const res = runEditWithEnergyOverlay(() => driver?.toggleToken(type, lane, step));
        if (res?.ok) {
          armedTokenType = null;
          render();
        }
        return res;
      }
      return runEditWithEnergyOverlay(() => driver?.toggleCell(lane, step));
    },
    onArmToken(type, opts) {
      return handleArmToken(type, opts);
    },
    onSlideNote(lane, fromStep, direction) {
      return runEditWithEnergyOverlay(() => {
        const res = driver?.slideNote(lane, fromStep, direction);
        if (res?.ok) {
          pendingOnboardingAction = { type: 'slide', ok: true };
          render();
          if (kitB && audioCtx) {
            kitB.playSound(lane, audioCtx.currentTime);
          }
        }
        return res;
      });
    },
    onRevert() {
      armedTokenType = null;
      return runEditWithEnergyOverlay(() => driver?.revertDraft());
    },
    onLockIn() {
      armedTokenType = null;
      driver?.lockIn();
    },
    onRematch() {
      const ob = onboarding.getState();
      if (!userToggledPlayWhenReady && ob.onboarded && !ob.coachActive) {
        playWhenReady = false;
      }
      rematchCurrentMatch();
    },
    onTogglePause() {
      handleTogglePause();
    },
    onShowcaseCardHover(cardId) {
      hoveredCardId = cardId ?? null;
      render();
    },
    onShowcaseCardSelect(cardId) {
      selectedCardId = selectedCardId === cardId ? null : cardId;
      render();
    },
    onAnswerDotsToggle() {
      showAnswerDots = !showAnswerDots;
      render();
    },
    onInspectGrid() {
      endDismissed = true;
      render();
    },
  });

  safeStorage.subscribe((persistent) => {
    if (!persistent) {
      if (!noticeText) {
        noticeText = strings.battleStorageBlocked;
      } else if (!noticeText.includes(strings.battleStorageBlocked)) {
        noticeText = `${noticeText} · ${strings.battleStorageBlocked}`;
      }
    } else if (noticeText === strings.battleStorageBlocked) {
      noticeText = '';
    }
    render();
  });

  render();

  if (initialOnboardingState.shouldShowWelcome) {
    hudView.openWelcomeModal();
  }

  const hostChrome = mountHostChrome({
    diagnosticsTriggerEl:
      typeof globalThis.document !== 'undefined'
        ? globalThis.document.getElementById('btHostDiagBtn')
        : null,
    onDiagnosticsVisibilityChange: (visible) => {
      if (typeof globalThis.document !== 'undefined') {
        const sec = globalThis.document.getElementById('btHostDiagSection');
        if (sec) sec.hidden = !visible;
      }
    },
    onBeforeOpenDiagnostics: () => {
      if (typeof globalThis.document !== 'undefined') {
        globalThis.document.getElementById('btSettingsCloseBtn')?.click?.();
      }
    },
    onProgressHydrated: () => {
      progress = loadBattleProgress(safeStorage);
      render();
    },
    safeStorage,
    strings,
  });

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
      if (
        selectedOpeningId !== 'empty' &&
        !Object.hasOwn(STARTER_GROOVES, selectedOpeningId) &&
        !customOpenings.some((o) => o.id === selectedOpeningId)
      ) {
        selectedOpeningId = STARTER_GROOVE_ORDER[0];
      }
      render();
    },
    getUsageLogger: () => usageLogger,
    destroy() {
      hostChrome.dispose();
      usageLogger.destroy();
      driver?.dispose();
      scheduler?.dispose();
      fxCanvas.destroy();
      gridView.destroy();
      hudView.destroy();
    },
  };
}

if (typeof globalThis.document !== 'undefined') {
  initBeatBattleApp();
}
