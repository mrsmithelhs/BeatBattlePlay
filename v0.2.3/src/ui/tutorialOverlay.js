/**
 * Shared Zero-Reflow Spotlight Tutorial Overlay & Consolidated ? Help Menu.
 *
 * Pure ES module with:
 * - Validated `bb:tutorial-state:v1` persistence via `safeStorage`
 * - `resetAllHelpAndTips(storage)` restoring unseen defaults while preserving
 *   progress, persona wins, themes, workspaces, drafts, and usage logs
 * - `createTutorialOverlay(...)` bottom-middle expanded/collapsed/dismissed card
 *   with non-blocking highlight ring + optional cutout scrim on non-interactive steps
 * - `createHelpMenu(...)` accessible `role="menu"` dropdown for Quick Guide & How to play
 */

import { BATTLE_PROGRESS_STORAGE_KEY, updateBattleProgress } from '../battle/onboarding.js';
import { formatString, getStrings } from '../strings.js';
import { safeStorage } from './safeStorage.js';

export const TUTORIAL_STATE_KEY = 'bb:tutorial-state:v1';
export const VALID_TUTORIAL_SURFACES = Object.freeze(['battle', 'beatblocks', 'playground']);

export function createDefaultSurfaceState() {
  return {
    walkthroughSeen: false,
    welcomeSeen: false,
    collapsed: false,
    dismissedTips: [],
    seenBriefings: [],
  };
}

export function createDefaultTutorialState() {
  return {
    version: 1,
    surfaces: {
      battle: createDefaultSurfaceState(),
      beatblocks: createDefaultSurfaceState(),
      playground: createDefaultSurfaceState(),
    },
  };
}

function normalizeSurfaceState(raw) {
  const base = createDefaultSurfaceState();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return base;
  }
  const dismissedTips = [];
  if (Array.isArray(raw.dismissedTips)) {
    for (const id of raw.dismissedTips) {
      if (typeof id === 'string' && id.trim().length > 0 && !dismissedTips.includes(id)) {
        dismissedTips.push(id);
      }
    }
  }
  const seenBriefings = [];
  if (Array.isArray(raw.seenBriefings)) {
    for (const id of raw.seenBriefings) {
      if (typeof id === 'string' && id.trim().length > 0 && !seenBriefings.includes(id)) {
        seenBriefings.push(id);
      }
    }
  }
  return {
    walkthroughSeen: Boolean(raw.walkthroughSeen),
    welcomeSeen: Boolean(raw.welcomeSeen),
    collapsed: Boolean(raw.collapsed),
    dismissedTips,
    seenBriefings,
  };
}

function readRawTutorialEnvelope(storage) {
  if (!storage || typeof storage.getItem !== 'function') {
    return { status: 'missing', data: null };
  }
  let raw;
  try {
    raw = storage.getItem(TUTORIAL_STATE_KEY);
  } catch {
    return { status: 'error', data: null };
  }
  if (!raw || typeof raw !== 'string') {
    return { status: 'missing', data: null };
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { status: 'corrupt', data: null };
    }
    if (parsed.version !== 1) {
      return { status: 'unsupported_version', data: parsed };
    }
    return { status: 'ok', data: parsed };
  } catch {
    return { status: 'corrupt', data: null };
  }
}

export function loadTutorialState(storage = safeStorage) {
  const env = readRawTutorialEnvelope(storage);
  const defaults = createDefaultTutorialState();
  if (env.status !== 'ok' || !env.data) {
    return defaults;
  }
  const rawSurfaces =
    env.data.surfaces && typeof env.data.surfaces === 'object' && !Array.isArray(env.data.surfaces)
      ? env.data.surfaces
      : {};
  const surfaces = {};
  for (const surfaceId of VALID_TUTORIAL_SURFACES) {
    surfaces[surfaceId] = normalizeSurfaceState(rawSurfaces[surfaceId]);
  }
  return {
    version: 1,
    surfaces,
  };
}

export function getSurfaceTutorialState(storage = safeStorage, surfaceId = 'battle') {
  const state = loadTutorialState(storage);
  return state.surfaces[surfaceId] ?? createDefaultSurfaceState();
}

export function updateTutorialState(storage = safeStorage, mutator) {
  const env = readRawTutorialEnvelope(storage);
  if (env.status === 'unsupported_version') {
    return {
      state: loadTutorialState(storage),
      persisted: false,
      unsupportedVersion: true,
    };
  }

  const current = loadTutorialState(storage);
  const rawSurfaces =
    env.data?.surfaces && typeof env.data.surfaces === 'object' && !Array.isArray(env.data.surfaces)
      ? env.data.surfaces
      : {};
  const baseObj =
    env.status === 'ok' && env.data && typeof env.data === 'object' ? env.data : {};
  const nextSurfaces = { ...rawSurfaces };
  const draft = {
    ...baseObj,
    version: 1,
    surfaces: {
      ...nextSurfaces,
      battle: { ...nextSurfaces.battle, ...current.surfaces.battle, dismissedTips: current.surfaces.battle.dismissedTips.slice(), seenBriefings: current.surfaces.battle.seenBriefings.slice() },
      beatblocks: { ...nextSurfaces.beatblocks, ...current.surfaces.beatblocks, dismissedTips: current.surfaces.beatblocks.dismissedTips.slice(), seenBriefings: current.surfaces.beatblocks.seenBriefings.slice() },
      playground: { ...nextSurfaces.playground, ...current.surfaces.playground, dismissedTips: current.surfaces.playground.dismissedTips.slice(), seenBriefings: current.surfaces.playground.seenBriefings.slice() },
    },
  };

  if (typeof mutator === 'function') {
    mutator(draft);
  }

  const nextState = {
    ...draft,
    version: 1,
    surfaces: { ...(draft.surfaces || {}) },
  };
  for (const surfaceId of VALID_TUTORIAL_SURFACES) {
    nextState.surfaces[surfaceId] = {
      ...(rawSurfaces[surfaceId] && typeof rawSurfaces[surfaceId] === 'object' ? rawSurfaces[surfaceId] : {}),
      ...normalizeSurfaceState(draft.surfaces?.[surfaceId]),
    };
  }

  let persisted = false;
  if (storage && typeof storage.setItem === 'function') {
    try {
      persisted = Boolean(storage.setItem(TUTORIAL_STATE_KEY, JSON.stringify(nextState)));
    } catch {
      persisted = false;
    }
  }
  return {
    state: nextState,
    persisted,
    unsupportedVersion: false,
  };
}

export function shouldAutoShowWalkthrough(storage = safeStorage, surfaceId) {
  return !getSurfaceTutorialState(storage, surfaceId).walkthroughSeen;
}

export function shouldAutoShowWelcome(storage = safeStorage, surfaceId = 'battle') {
  return !getSurfaceTutorialState(storage, surfaceId).welcomeSeen;
}

export function markWelcomeDismissed(storage = safeStorage, surfaceId = 'battle') {
  if (!VALID_TUTORIAL_SURFACES.includes(surfaceId)) return null;
  return updateTutorialState(storage, (draft) => {
    draft.surfaces[surfaceId].welcomeSeen = true;
  });
}

export function hasSeenBriefing(storage = safeStorage, surfaceId = 'battle', personaId = '') {
  if (!personaId || typeof personaId !== 'string') return false;
  return getSurfaceTutorialState(storage, surfaceId).seenBriefings.includes(personaId);
}

export function markBriefingSeen(storage = safeStorage, surfaceId = 'battle', personaId = '') {
  if (!VALID_TUTORIAL_SURFACES.includes(surfaceId) || typeof personaId !== 'string' || !personaId) {
    return null;
  }
  return updateTutorialState(storage, (draft) => {
    const list = draft.surfaces[surfaceId].seenBriefings;
    if (!list.includes(personaId)) {
      list.push(personaId);
    }
  });
}

export function isTipDismissed(storage = safeStorage, surfaceId, tipId) {
  if (!tipId) return false;
  return getSurfaceTutorialState(storage, surfaceId).dismissedTips.includes(tipId);
}

export function markWalkthroughCollapsed(storage = safeStorage, surfaceId, collapsed) {
  if (!VALID_TUTORIAL_SURFACES.includes(surfaceId)) return null;
  return updateTutorialState(storage, (draft) => {
    draft.surfaces[surfaceId].collapsed = Boolean(collapsed);
  });
}

export function markWalkthroughDismissed(storage = safeStorage, surfaceId) {
  if (!VALID_TUTORIAL_SURFACES.includes(surfaceId)) return null;
  return updateTutorialState(storage, (draft) => {
    draft.surfaces[surfaceId].walkthroughSeen = true;
    draft.surfaces[surfaceId].collapsed = false;
  });
}

export function markWalkthroughExpanded(storage = safeStorage, surfaceId) {
  if (!VALID_TUTORIAL_SURFACES.includes(surfaceId)) return null;
  return updateTutorialState(storage, (draft) => {
    draft.surfaces[surfaceId].collapsed = false;
  });
}

export function markTipDismissed(storage = safeStorage, surfaceId, tipId) {
  if (!VALID_TUTORIAL_SURFACES.includes(surfaceId) || typeof tipId !== 'string' || !tipId) {
    return null;
  }
  return updateTutorialState(storage, (draft) => {
    const list = draft.surfaces[surfaceId].dismissedTips;
    if (!list.includes(tipId)) {
      list.push(tipId);
    }
  });
}

/**
 * Resets all help walkthroughs and strategy tips across BeatBattle, BeatBlocks,
 * and Classroom Playground while preserving persona wins, personal bests,
 * matchesCompleted, themes, reduced-motion, saved workspaces, drafts, and usage logs.
 *
 * @param {object} [storage]
 */
export function resetAllHelpAndTips(storage = safeStorage) {
  let tutorialCleared = false;
  const env = readRawTutorialEnvelope(storage);
  if (env.status !== 'unsupported_version') {
    if (storage && typeof storage.removeItem === 'function') {
      try {
        tutorialCleared = Boolean(storage.removeItem(TUTORIAL_STATE_KEY));
      } catch {
        tutorialCleared = false;
      }
    }
    if (!tutorialCleared && storage && typeof storage.setItem === 'function') {
      try {
        tutorialCleared = Boolean(
          storage.setItem(TUTORIAL_STATE_KEY, JSON.stringify(createDefaultTutorialState())),
        );
      } catch {
        tutorialCleared = false;
      }
    }
  }

  let battleProgressUpdated = false;
  let hasBattleProgressKey = false;
  if (storage && typeof storage.getItem === 'function') {
    try {
      hasBattleProgressKey = Boolean(storage.getItem(BATTLE_PROGRESS_STORAGE_KEY));
    } catch {
      hasBattleProgressKey = false;
    }
  }

  const res = updateBattleProgress(storage, (existing) => {
    const nextEpoch =
      Number.isInteger(existing.helpResetEpoch) && existing.helpResetEpoch >= 0
        ? existing.helpResetEpoch + 1
        : 1;
    const curMatches =
      Number.isInteger(existing.matchesCompleted) && existing.matchesCompleted >= 0
        ? Math.min(9999, existing.matchesCompleted)
        : 0;
    return {
      onboarded: false,
      dismissedPrompts: [],
      helpResetEpoch: nextEpoch,
      promptReplayFromMatch: curMatches,
    };
  });
  battleProgressUpdated = Boolean(res?.persisted) || !hasBattleProgressKey;

  return {
    tutorialCleared,
    battleProgressUpdated,
  };
}

function resolveVisibleTarget(targetSelector) {
  if (typeof document === 'undefined' || !targetSelector) return null;
  const selectors = Array.isArray(targetSelector) ? targetSelector : [targetSelector];
  for (const sel of selectors) {
    if (typeof sel !== 'string' || !sel.trim()) continue;
    const el = document.querySelector(sel);
    if (!el || typeof el.getBoundingClientRect !== 'function') continue;
    const rect = el.getBoundingClientRect();
    if (rect && rect.width > 0 && rect.height > 0) {
      return { el, rect };
    }
  }
  return null;
}

function isFocusInside(container) {
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  if (!active || !container) return false;
  if (typeof container.contains === 'function') return container.contains(active);
  let cur = active;
  while (cur) {
    if (cur === container) return true;
    cur = cur.parentNode ?? null;
  }
  return false;
}

function getOverlapArea(a, b) {
  const x = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const y = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return x * y;
}

/**
 * Creates a reusable bottom-middle zero-reflow spotlight tutorial overlay.
 * Supports declarative internal step progression (BeatBlocks / Playground) and
 * externally driven step/tip rendering (BeatBattle).
 */
export function createTutorialOverlay({
  surfaceId,
  storage = safeStorage,
  strings = getStrings('en'),
  steps = [],
  rootParent = typeof document !== 'undefined' ? document.body : null,
  bottomOffset = null,
  focusRestoreEl = null,
  autoOpen = false,
  onPrevStep,
  onNextStep,
  onDismiss,
  onFinish,
  onCollapseChange,
} = {}) {
  if (typeof document === 'undefined' || !rootParent) {
    return {
      open() {},
      showTip() {},
      renderExternalStep() {},
      renderExternalTip() {},
      collapse() {},
      expand() {},
      forceExpand() {},
      hide() {},
      setSuspended() {},
      refreshSpotlight() {},
      scheduleSpotlightRefresh() {},
      getState: () => ({ visible: false, state: 'hidden', mode: 'walkthrough', stepIndex: 0 }),
      destroy() {},
    };
  }

  let internalSteps = Array.isArray(steps) ? steps.slice() : [];
  let currentStepIndex = 0;
  let currentMode = 'walkthrough'; // 'walkthrough' | 'tip'
  let viewState = 'hidden'; // 'hidden' | 'expanded' | 'collapsed'
  let suspended = false;
  let externalDescriptor = null;
  let activeTipId = null;
  const collapsedTipIds = new Set();
  let lastAnnouncementKey = '';
  let pendingFocusCard = false;
  let observedTargetEl = null;
  let rafId = null;

  const rootEl = document.createElement('div');
  rootEl.className = 'bb-tut-root';
  rootEl.dataset.surface = surfaceId || 'battle';
  rootEl.dataset.mode = 'walkthrough';
  rootEl.dataset.state = 'hidden';
  rootEl.dataset.dock = 'bottom';
  rootEl.hidden = true;
  if (bottomOffset) {
    rootEl.style.setProperty('--bb-tut-bottom', bottomOffset);
  }

  const scrimEl = document.createElement('div');
  scrimEl.className = 'bb-tut-scrim';
  scrimEl.setAttribute('aria-hidden', 'true');
  scrimEl.hidden = true;
  const scrimPanes = {};
  for (const side of ['top', 'right', 'bottom', 'left']) {
    const pane = document.createElement('div');
    pane.className = 'bb-tut-scrim-pane';
    pane.dataset.pane = side;
    scrimEl.appendChild(pane);
    scrimPanes[side] = pane;
  }

  const spotlightEl = document.createElement('div');
  spotlightEl.className = 'bb-tut-spotlight';
  spotlightEl.setAttribute('aria-hidden', 'true');
  spotlightEl.hidden = true;

  const cardEl = document.createElement('section');
  cardEl.className = 'bb-tut-card';
  cardEl.setAttribute('role', 'region');
  cardEl.setAttribute('aria-label', strings.tutRegionAria);
  cardEl.hidden = true;

  const headEl = document.createElement('div');
  headEl.className = 'bb-tut-head';
  const headLeftEl = document.createElement('div');
  headLeftEl.className = 'bb-tut-head-left';

  const badgeEl = document.createElement('span');
  badgeEl.className = 'bb-tut-badge';
  const titleEl = document.createElement('strong');
  titleEl.className = 'bb-tut-title';
  headLeftEl.appendChild(badgeEl);
  headLeftEl.appendChild(titleEl);

  const winControlsEl = document.createElement('div');
  winControlsEl.className = 'bb-tut-win-controls';

  const collapseBtnEl = document.createElement('button');
  collapseBtnEl.type = 'button';
  collapseBtnEl.className = 'bb-tut-icon-btn';
  collapseBtnEl.dataset.tutAction = 'collapse';
  collapseBtnEl.textContent = '▾';
  collapseBtnEl.setAttribute('aria-label', strings.tutCollapseLabel);
  collapseBtnEl.title = strings.tutCollapseLabel;

  const dismissIconBtnEl = document.createElement('button');
  dismissIconBtnEl.type = 'button';
  dismissIconBtnEl.className = 'bb-tut-icon-btn';
  dismissIconBtnEl.dataset.tutAction = 'dismiss';
  dismissIconBtnEl.textContent = '✕';
  dismissIconBtnEl.setAttribute('aria-label', strings.tutDismissLabel);
  dismissIconBtnEl.title = strings.tutDismissLabel;

  winControlsEl.appendChild(collapseBtnEl);
  winControlsEl.appendChild(dismissIconBtnEl);
  headEl.appendChild(headLeftEl);
  headEl.appendChild(winControlsEl);

  const bodyEl = document.createElement('p');
  bodyEl.className = 'bb-tut-body';

  const chipsEl = document.createElement('div');
  chipsEl.className = 'bb-tut-chips';
  chipsEl.hidden = true;

  const actionsEl = document.createElement('div');
  actionsEl.className = 'bb-tut-actions';

  const backBtnEl = document.createElement('button');
  backBtnEl.type = 'button';
  backBtnEl.className = 'bb-tut-btn';
  backBtnEl.dataset.tutAction = 'back';
  backBtnEl.textContent = strings.tutBackLabel;

  const actionsRightEl = document.createElement('div');
  actionsRightEl.className = 'bb-tut-actions-right';

  const nextBtnEl = document.createElement('button');
  nextBtnEl.type = 'button';
  nextBtnEl.className = 'bb-tut-btn bb-tut-btn-primary';
  nextBtnEl.dataset.tutAction = 'next';
  nextBtnEl.textContent = strings.tutNextLabel;

  actionsRightEl.appendChild(nextBtnEl);
  actionsEl.appendChild(backBtnEl);
  actionsEl.appendChild(actionsRightEl);

  cardEl.appendChild(headEl);
  cardEl.appendChild(bodyEl);
  cardEl.appendChild(chipsEl);
  cardEl.appendChild(actionsEl);

  const pillEl = document.createElement('div');
  pillEl.className = 'bb-tut-pill';
  pillEl.setAttribute('role', 'region');
  pillEl.setAttribute('aria-label', strings.tutPillRegionAria);
  pillEl.hidden = true;

  const pillBadgeEl = document.createElement('span');
  pillBadgeEl.className = 'bb-tut-badge';
  const pillTitleEl = document.createElement('span');
  pillTitleEl.className = 'bb-tut-pill-title';

  const expandBtnEl = document.createElement('button');
  expandBtnEl.type = 'button';
  expandBtnEl.className = 'bb-tut-icon-btn';
  expandBtnEl.dataset.tutAction = 'expand';
  expandBtnEl.textContent = '▴';
  expandBtnEl.setAttribute('aria-label', strings.tutExpandLabel);
  expandBtnEl.title = strings.tutExpandLabel;

  const pillDismissBtnEl = document.createElement('button');
  pillDismissBtnEl.type = 'button';
  pillDismissBtnEl.className = 'bb-tut-icon-btn';
  pillDismissBtnEl.dataset.tutAction = 'dismiss';
  pillDismissBtnEl.textContent = '✕';
  pillDismissBtnEl.setAttribute('aria-label', strings.tutDismissLabel);
  pillDismissBtnEl.title = strings.tutDismissLabel;

  pillEl.appendChild(pillBadgeEl);
  pillEl.appendChild(pillTitleEl);
  pillEl.appendChild(expandBtnEl);
  pillEl.appendChild(pillDismissBtnEl);

  const liveAnnouncerEl = document.createElement('div');
  liveAnnouncerEl.className = 'bb-tut-sr';
  liveAnnouncerEl.setAttribute('role', 'status');
  liveAnnouncerEl.setAttribute('aria-live', 'polite');
  liveAnnouncerEl.setAttribute('aria-atomic', 'true');

  rootEl.appendChild(scrimEl);
  rootEl.appendChild(spotlightEl);
  rootEl.appendChild(cardEl);
  rootEl.appendChild(pillEl);
  rootEl.appendChild(liveAnnouncerEl);
  rootParent.appendChild(rootEl);

  const targetObserver =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => {
          scheduleSpotlightRefresh();
        })
      : null;

  try {
    targetObserver?.observe?.(rootParent);
  } catch {
    // Ignore observe failure in mock environments
  }

  function setObservedTarget(el) {
    if (!targetObserver) return;
    if (observedTargetEl === el) return;
    if (observedTargetEl) {
      try {
        targetObserver.unobserve(observedTargetEl);
      } catch {
        // Ignore unobserve errors on detached elements
      }
    }
    observedTargetEl = el;
    if (observedTargetEl) {
      try {
        targetObserver.observe(observedTargetEl);
      } catch {
        observedTargetEl = null;
      }
    }
  }

  function getActiveDescriptor() {
    if (externalDescriptor) return externalDescriptor;
    if (internalSteps.length === 0) return null;
    const clampedIdx = Math.max(0, Math.min(internalSteps.length - 1, currentStepIndex));
    return internalSteps[clampedIdx];
  }

  function hideSpotlightAndScrim() {
    spotlightEl.hidden = true;
    scrimEl.hidden = true;
    setObservedTarget(null);
  }

  function updateSpotlightRect() {
    if (suspended || viewState !== 'expanded') {
      hideSpotlightAndScrim();
      return;
    }
    const step = getActiveDescriptor();
    if (!step) {
      hideSpotlightAndScrim();
      return;
    }

    const found = resolveVisibleTarget(step.targetSelector);
    if (!found) {
      hideSpotlightAndScrim();
      return;
    }

    setObservedTarget(found.el);
    const { rect } = found;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1366;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 650;
    const pad = 4;
    const left = Math.max(2, Math.round(rect.left - pad));
    const top = Math.max(2, Math.round(rect.top - pad));
    const right = Math.min(vw - 2, Math.round(rect.right + pad));
    const bottom = Math.min(vh - 2, Math.round(rect.bottom + pad));
    const width = Math.max(0, right - left);
    const height = Math.max(0, bottom - top);

    if (width <= 0 || height <= 0) {
      hideSpotlightAndScrim();
      return;
    }

    spotlightEl.style.left = `${left}px`;
    spotlightEl.style.top = `${top}px`;
    spotlightEl.style.width = `${width}px`;
    spotlightEl.style.height = `${height}px`;
    spotlightEl.hidden = false;

    // Auto-dodge to top only when a small target lies underneath the bottom-middle card
    let nextDock = 'bottom';
    const cardW = Math.min(440, vw - 24);
    const cardH = cardEl.offsetHeight || 116;
    const bottomOffsetPx = Number.parseInt(String(bottomOffset || '54'), 10) || 54;
    const bottomCardBox = {
      left: (vw - cardW) / 2,
      right: (vw + cardW) / 2,
      top: vh - bottomOffsetPx - cardH,
      bottom: vh - bottomOffsetPx,
    };
    const targetBox = { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    const overlapArea = getOverlapArea(bottomCardBox, targetBox);
    const verticalOverlap = Math.max(0, Math.min(bottomCardBox.bottom, targetBox.bottom) - Math.max(bottomCardBox.top, targetBox.top));
    const targetArea = Math.max(1, rect.width * rect.height);
    if (
      rect.height <= 140 &&
      overlapArea > 0 &&
      (verticalOverlap / Math.max(1, rect.height) >= 0.5 || overlapArea / targetArea >= 0.25)
    ) {
      nextDock = 'top';
    }
    rootEl.dataset.dock = nextDock;

    const showScrim = step.interactive === false;
    scrimEl.hidden = !showScrim;
    if (showScrim) {
      scrimPanes.top.style.left = '0px';
      scrimPanes.top.style.top = '0px';
      scrimPanes.top.style.right = '0px';
      scrimPanes.top.style.height = `${top}px`;

      scrimPanes.bottom.style.left = '0px';
      scrimPanes.bottom.style.top = `${bottom}px`;
      scrimPanes.bottom.style.right = '0px';
      scrimPanes.bottom.style.bottom = '0px';

      scrimPanes.left.style.left = '0px';
      scrimPanes.left.style.top = `${top}px`;
      scrimPanes.left.style.width = `${left}px`;
      scrimPanes.left.style.height = `${height}px`;

      scrimPanes.right.style.left = `${right}px`;
      scrimPanes.right.style.top = `${top}px`;
      scrimPanes.right.style.right = '0px';
      scrimPanes.right.style.height = `${height}px`;
    }
  }

  function scheduleSpotlightRefresh() {
    if (typeof requestAnimationFrame === 'function') {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        updateSpotlightRect();
      });
    } else {
      updateSpotlightRect();
    }
  }

  function render() {
    const desc = getActiveDescriptor();
    const isVisible = !suspended && viewState !== 'hidden' && Boolean(desc);
    rootEl.hidden = !isVisible;
    rootEl.dataset.mode = currentMode;
    rootEl.dataset.state = isVisible ? viewState : 'hidden';

    if (!isVisible || !desc) {
      cardEl.hidden = true;
      pillEl.hidden = true;
      rootEl.dataset.dock = 'bottom';
      if (lastAnnouncementKey !== '') {
        lastAnnouncementKey = '';
        liveAnnouncerEl.textContent = '';
      }
      hideSpotlightAndScrim();
      return;
    }

    const total = Number.isInteger(desc.totalSteps) ? desc.totalSteps : internalSteps.length;
    const stepNum = Number.isInteger(desc.stepNumber) ? desc.stepNumber : currentStepIndex + 1;
    const defaultBadge =
      currentMode === 'tip'
        ? desc.badge || ''
        : desc.badge || formatString(strings.tutStepBadge, { step: stepNum, total: Math.max(1, total) });

    badgeEl.textContent = defaultBadge;
    titleEl.textContent = desc.title || '';
    bodyEl.textContent = desc.body || '';
    pillBadgeEl.textContent = defaultBadge;
    pillTitleEl.textContent = desc.title || '';

    const chips = Array.isArray(desc.chips) ? desc.chips : [];
    chipsEl.innerHTML = '';
    chipsEl.hidden = chips.length === 0;
    for (const chip of chips) {
      const span = document.createElement('span');
      span.className = 'bb-tut-chip';
      span.textContent = typeof chip === 'string' ? chip : chip?.text ?? '';
      chipsEl.appendChild(span);
    }

    if (currentMode === 'tip') {
      backBtnEl.hidden = true;
      nextBtnEl.textContent = desc.dismissLabel || strings.tutGotItLabel;
      nextBtnEl.dataset.tutAction = 'dismiss';
    } else {
      const canBack = desc.canBack !== undefined ? Boolean(desc.canBack) : currentStepIndex > 0;
      const isLast =
        desc.isLastStep !== undefined
          ? Boolean(desc.isLastStep)
          : internalSteps.length > 0 && currentStepIndex >= internalSteps.length - 1;
      backBtnEl.hidden = Boolean(desc.hideBack);
      backBtnEl.disabled = !canBack;
      nextBtnEl.dataset.tutAction = 'next';
      nextBtnEl.textContent = desc.nextLabel || (isLast ? strings.tutFinishLabel : strings.tutNextLabel);
    }

    cardEl.hidden = viewState !== 'expanded';
    pillEl.hidden = viewState !== 'collapsed';

    if (
      backBtnEl.disabled &&
      typeof document !== 'undefined' &&
      document.activeElement === backBtnEl
    ) {
      nextBtnEl.focus?.();
    }
    if (pendingFocusCard && viewState === 'expanded' && !suspended && !cardEl.hidden) {
      pendingFocusCard = false;
      nextBtnEl.focus?.();
    }

    const nextAnnounceKey = `${currentMode}:${viewState}:${defaultBadge}:${desc.title || ''}:${desc.body || ''}`;
    if (nextAnnounceKey !== lastAnnouncementKey) {
      lastAnnouncementKey = nextAnnounceKey;
      liveAnnouncerEl.textContent =
        viewState === 'expanded'
          ? `${defaultBadge} ${desc.title || ''}. ${desc.body || ''}`.trim()
          : `${defaultBadge} ${desc.title || ''}`.trim();
    }

    updateSpotlightRect();
  }

  function collapse() {
    if (viewState === 'hidden') return;
    const moveFocus = isFocusInside(cardEl);
    viewState = 'collapsed';
    if (currentMode === 'tip' && activeTipId) {
      collapsedTipIds.add(activeTipId);
    } else {
      markWalkthroughCollapsed(storage, surfaceId, true);
    }
    render();
    if (moveFocus) {
      expandBtnEl.focus?.();
    }
    onCollapseChange?.({ collapsed: true, state: viewState });
  }

  function expand() {
    if (viewState === 'hidden') return;
    const moveFocus = isFocusInside(pillEl);
    viewState = 'expanded';
    if (currentMode === 'tip' && activeTipId) {
      collapsedTipIds.delete(activeTipId);
    } else {
      markWalkthroughCollapsed(storage, surfaceId, false);
    }
    render();
    if (moveFocus) {
      collapseBtnEl.focus?.();
    }
    onCollapseChange?.({ collapsed: false, state: viewState });
  }

  function forceExpand({ focusCard = false } = {}) {
    if (currentMode === 'tip' && activeTipId) {
      collapsedTipIds.delete(activeTipId);
    } else {
      markWalkthroughExpanded(storage, surfaceId);
    }
    if (viewState === 'collapsed' || viewState === 'hidden') {
      viewState = 'expanded';
    }
    if (focusCard) {
      pendingFocusCard = true;
    }
    render();
  }

  function dismiss(reason = 'dismiss') {
    const desc = getActiveDescriptor();
    const prevMode = currentMode;
    const hadFocus = isFocusInside(rootEl);
    if (externalDescriptor) {
      externalDescriptor = null;
    }
    if (prevMode === 'tip') {
      const tipId = activeTipId || desc?.id;
      if (tipId) {
        collapsedTipIds.delete(tipId);
        markTipDismissed(storage, surfaceId, tipId);
      }
      activeTipId = null;
    } else {
      markWalkthroughDismissed(storage, surfaceId);
    }
    viewState = 'hidden';
    render();
    if (hadFocus && focusRestoreEl && typeof focusRestoreEl.focus === 'function') {
      focusRestoreEl.focus();
    }
    onDismiss?.({ mode: prevMode, tipId: desc?.id ?? null, stepIndex: currentStepIndex, step: desc, reason, hadFocus });
  }

  function open({ stepIndex = 0, forceExpand: shouldForce = false, steps: nextSteps = null } = {}) {
    if (Array.isArray(nextSteps)) {
      internalSteps = nextSteps.slice();
    }
    externalDescriptor = null;
    activeTipId = null;
    currentMode = 'walkthrough';
    currentStepIndex = Math.max(0, Math.min(Math.max(0, internalSteps.length - 1), stepIndex));
    if (shouldForce) {
      markWalkthroughExpanded(storage, surfaceId);
      viewState = 'expanded';
    } else {
      const saved = getSurfaceTutorialState(storage, surfaceId);
      viewState = saved.collapsed ? 'collapsed' : 'expanded';
    }
    render();
    if (shouldForce && !suspended) {
      nextBtnEl.focus?.();
    }
  }

  function showTip(tipDescriptor, { forceExpand: shouldForce = false } = {}) {
    if (!tipDescriptor) {
      hide();
      return;
    }
    if (!shouldForce && tipDescriptor.id && isTipDismissed(storage, surfaceId, tipDescriptor.id)) {
      hide();
      return;
    }
    currentMode = 'tip';
    activeTipId = tipDescriptor.id ?? null;
    externalDescriptor = { ...tipDescriptor, mode: 'tip' };
    if (shouldForce || !activeTipId) {
      if (activeTipId) collapsedTipIds.delete(activeTipId);
      viewState = 'expanded';
    } else {
      viewState = collapsedTipIds.has(activeTipId) ? 'collapsed' : 'expanded';
    }
    render();
  }

  function renderExternalStep(stepDescriptor) {
    if (!stepDescriptor) {
      hide();
      return;
    }
    const modeChanged = currentMode !== 'walkthrough';
    const wasHidden = viewState === 'hidden';
    currentMode = 'walkthrough';
    activeTipId = null;
    externalDescriptor = stepDescriptor;
    if (wasHidden || modeChanged) {
      const saved = getSurfaceTutorialState(storage, surfaceId);
      viewState = saved.collapsed ? 'collapsed' : 'expanded';
    }
    render();
  }

  function renderExternalTip(tipDescriptor) {
    if (!tipDescriptor) {
      hide();
      return;
    }
    const tipChanged = activeTipId !== (tipDescriptor.id ?? null) || currentMode !== 'tip';
    const wasHidden = viewState === 'hidden';
    if (tipDescriptor.id && isTipDismissed(storage, surfaceId, tipDescriptor.id)) {
      hide();
      return;
    }
    currentMode = 'tip';
    activeTipId = tipDescriptor.id ?? null;
    externalDescriptor = { ...tipDescriptor, mode: 'tip' };
    if (wasHidden || tipChanged) {
      // Unseen tips always open expanded by default unless collapsed in this session for the same tipId.
      viewState = activeTipId && collapsedTipIds.has(activeTipId) ? 'collapsed' : 'expanded';
    }
    render();
  }

  function hide() {
    externalDescriptor = null;
    activeTipId = null;
    viewState = 'hidden';
    render();
  }

  function setSuspended(nextSuspended) {
    const next = Boolean(nextSuspended);
    if (suspended === next) return;
    suspended = next;
    rootEl.inert = suspended;
    render();
  }

  backBtnEl.addEventListener('click', () => {
    if (externalDescriptor) {
      onPrevStep?.({ stepIndex: currentStepIndex, step: externalDescriptor });
      return;
    }
    if (currentStepIndex > 0) {
      currentStepIndex -= 1;
      render();
      onPrevStep?.({ stepIndex: currentStepIndex, step: getActiveDescriptor() });
    }
  });

  nextBtnEl.addEventListener('click', () => {
    if (currentMode === 'tip' || nextBtnEl.dataset.tutAction === 'dismiss') {
      dismiss('got_it');
      return;
    }
    if (externalDescriptor) {
      onNextStep?.({ stepIndex: currentStepIndex, step: externalDescriptor });
      return;
    }
    if (currentStepIndex < internalSteps.length - 1) {
      currentStepIndex += 1;
      render();
      onNextStep?.({ stepIndex: currentStepIndex, step: getActiveDescriptor() });
    } else {
      const finishedStep = getActiveDescriptor();
      const hadFocus = isFocusInside(rootEl);
      markWalkthroughDismissed(storage, surfaceId);
      viewState = 'hidden';
      render();
      if (hadFocus && focusRestoreEl && typeof focusRestoreEl.focus === 'function') {
        focusRestoreEl.focus();
      }
      onFinish?.({ stepIndex: currentStepIndex, step: finishedStep, hadFocus });
    }
  });

  collapseBtnEl.addEventListener('click', collapse);
  expandBtnEl.addEventListener('click', expand);
  dismissIconBtnEl.addEventListener('click', () => dismiss('close_icon'));
  pillDismissBtnEl.addEventListener('click', () => dismiss('pill_close'));

  function handleWindowResize() {
    scheduleSpotlightRefresh();
  }

  function handleDocScroll() {
    if (viewState === 'expanded' && !suspended) {
      scheduleSpotlightRefresh();
    }
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('resize', handleWindowResize);
  }
  document.addEventListener('scroll', handleDocScroll, true);

  if (autoOpen && internalSteps.length > 0 && shouldAutoShowWalkthrough(storage, surfaceId)) {
    open({ stepIndex: 0, forceExpand: false });
  }

  return {
    open,
    showTip,
    renderExternalStep,
    renderExternalTip,
    collapse,
    expand,
    forceExpand,
    hide,
    setSuspended,
    refreshSpotlight: updateSpotlightRect,
    scheduleSpotlightRefresh,
    hasFocus: () => isFocusInside(rootEl),
    restoreFocus: () => {
      if (focusRestoreEl && typeof focusRestoreEl.focus === 'function') {
        focusRestoreEl.focus();
      }
    },
    getState: () => ({
      visible: !suspended && viewState !== 'hidden',
      state: viewState,
      mode: currentMode,
      dock: rootEl.dataset.dock || 'bottom',
      stepIndex: currentStepIndex,
      suspended,
    }),
    elements: {
      rootEl,
      scrimEl,
      spotlightEl,
      cardEl,
      pillEl,
      backBtnEl,
      nextBtnEl,
      collapseBtnEl,
      expandBtnEl,
      dismissIconBtnEl,
      pillDismissBtnEl,
    },
    destroy() {
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      setObservedTarget(null);
      targetObserver?.disconnect?.();
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', handleWindowResize);
      }
      document.removeEventListener('scroll', handleDocScroll, true);
      rootEl.remove();
    },
  };
}

/**
 * Creates an accessible `role="menu"` dropdown anchored to a single `?` trigger button
 * with Quick Guide and How to play entries.
 */
export function createHelpMenu({
  triggerEl,
  strings = getStrings('en'),
  quickGuideLabel = strings.helpMenuQuickGuide,
  howToPlayLabel = strings.helpMenuHowToPlay,
  strategyLabel = '',
  diagnosticsLabel = '',
  onQuickGuide,
  onHowToPlay,
  onStrategyGuide = null,
  onDiagnostics = null,
  menuContainer = typeof document !== 'undefined' ? document.body : null,
} = {}) {
  if (typeof document === 'undefined' || !triggerEl || !menuContainer) {
    return {
      open() {},
      close() {},
      isOpen: () => false,
      setStrategyLabel() {},
      setStrategyVisible() {},
      setDiagnosticsVisible() {},
      destroy() {},
      elements: null,
    };
  }

  triggerEl.setAttribute('aria-haspopup', 'menu');
  triggerEl.setAttribute('aria-expanded', 'false');

  const menuEl = document.createElement('div');
  menuEl.className = 'bb-help-menu';
  menuEl.setAttribute('role', 'menu');
  menuEl.setAttribute('aria-label', strings.helpButtonLabel);
  menuEl.hidden = true;

  const quickItem = document.createElement('button');
  quickItem.type = 'button';
  quickItem.className = 'bb-help-menu-item';
  quickItem.setAttribute('role', 'menuitem');
  quickItem.dataset.helpAction = 'quick-guide';
  quickItem.textContent = quickGuideLabel;

  const tourItem = document.createElement('button');
  tourItem.type = 'button';
  tourItem.className = 'bb-help-menu-item';
  tourItem.setAttribute('role', 'menuitem');
  tourItem.dataset.helpAction = 'how-to-play';
  tourItem.textContent = howToPlayLabel;

  const items = [quickItem, tourItem];
  menuEl.appendChild(quickItem);
  menuEl.appendChild(tourItem);

  let strategyItem = null;
  if (typeof onStrategyGuide === 'function') {
    strategyItem = document.createElement('button');
    strategyItem.type = 'button';
    strategyItem.className = 'bb-help-menu-item';
    strategyItem.setAttribute('role', 'menuitem');
    strategyItem.dataset.helpAction = 'strategy-guide';
    strategyItem.textContent = strategyLabel || strings.battleOppStrategyGuideBtn;
    items.push(strategyItem);
    menuEl.appendChild(strategyItem);
  }
  let diagItem = null;
  if (typeof onDiagnostics === 'function') {
    diagItem = document.createElement('button');
    diagItem.type = 'button';
    diagItem.className = 'bb-help-menu-item';
    diagItem.setAttribute('role', 'menuitem');
    diagItem.dataset.helpAction = 'host-diagnostics';
    diagItem.textContent = diagnosticsLabel || strings.hostDiagMenuLabel;
    diagItem.hidden = true;
    items.push(diagItem);
    menuEl.appendChild(diagItem);
  }
  menuContainer.appendChild(menuEl);

  let openState = false;

  function positionMenu() {
    if (!openState || typeof triggerEl.getBoundingClientRect !== 'function') return;
    const rect = triggerEl.getBoundingClientRect();
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1366;
    const menuWidth = Math.max(172, menuEl.offsetWidth || 172);
    const left = Math.max(8, Math.min(vw - menuWidth - 8, Math.round(rect.right - menuWidth)));
    const top = Math.round(rect.bottom + 6);
    menuEl.style.left = `${left}px`;
    menuEl.style.top = `${top}px`;
  }

  function close({ restoreFocus = false } = {}) {
    if (!openState) return;
    openState = false;
    menuEl.hidden = true;
    triggerEl.setAttribute('aria-expanded', 'false');
    if (restoreFocus) {
      triggerEl.focus?.();
    }
  }

  function open({ focusFirst = true } = {}) {
    if (openState) return;
    openState = true;
    menuEl.hidden = false;
    triggerEl.setAttribute('aria-expanded', 'true');
    positionMenu();
    if (focusFirst) {
      quickItem.focus?.();
    }
  }

  function handleTriggerClick(e) {
    e.stopPropagation();
    if (openState) {
      close({ restoreFocus: false });
    } else {
      open({ focusFirst: true });
    }
  }

  function visibleItems() {
    return items.filter((item) => !item.hidden);
  }

  function handleTriggerKeyDown(e) {
    const visible = visibleItems();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!openState) {
        open({ focusFirst: false });
      }
      const targetItem = e.key === 'ArrowUp' ? visible[visible.length - 1] : visible[0];
      targetItem?.focus?.();
    } else if (e.key === 'Escape' && openState) {
      e.preventDefault();
      e.stopPropagation();
      close({ restoreFocus: true });
    }
  }

  function handleMenuKeyDown(e) {
    if (!openState) return;
    const visible = visibleItems();
    const idx = visible.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      visible[(idx + 1) % visible.length]?.focus?.();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      visible[idx <= 0 ? visible.length - 1 : idx - 1]?.focus?.();
    } else if (e.key === 'Home') {
      e.preventDefault();
      visible[0]?.focus?.();
    } else if (e.key === 'End') {
      e.preventDefault();
      visible[visible.length - 1]?.focus?.();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close({ restoreFocus: true });
    } else if (e.key === 'Tab') {
      close({ restoreFocus: true });
    }
  }

  function handleDocPointerDown(e) {
    if (!openState) return;
    const target = e.target;
    if (menuEl.contains(target) || triggerEl.contains(target)) return;
    close({ restoreFocus: false });
  }

  function handleResize() {
    if (openState) positionMenu();
  }

  quickItem.addEventListener('click', () => {
    close({ restoreFocus: false });
    onQuickGuide?.();
  });

  tourItem.addEventListener('click', () => {
    close({ restoreFocus: false });
    onHowToPlay?.();
  });

  if (strategyItem) {
    strategyItem.addEventListener('click', () => {
      close({ restoreFocus: false });
      onStrategyGuide?.();
    });
  }

  if (diagItem) {
    diagItem.addEventListener('click', () => {
      close({ restoreFocus: false });
      onDiagnostics?.();
    });
  }

  triggerEl.addEventListener('click', handleTriggerClick);
  triggerEl.addEventListener('keydown', handleTriggerKeyDown);
  menuEl.addEventListener('keydown', handleMenuKeyDown);
  document.addEventListener('pointerdown', handleDocPointerDown);
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', handleResize);
  }

  return {
    open,
    close,
    isOpen: () => openState,
    setStrategyLabel(label) {
      if (strategyItem && typeof label === 'string') {
        strategyItem.textContent = label;
      }
    },
    setStrategyVisible(visible) {
      if (strategyItem) {
        strategyItem.hidden = !visible;
      }
    },
    setDiagnosticsVisible(visible) {
      if (diagItem) {
        diagItem.hidden = !visible;
      }
    },
    elements: { menuEl, quickItem, tourItem, strategyItem, diagItem },
    destroy() {
      triggerEl.removeEventListener('click', handleTriggerClick);
      triggerEl.removeEventListener('keydown', handleTriggerKeyDown);
      menuEl.removeEventListener('keydown', handleMenuKeyDown);
      document.removeEventListener('pointerdown', handleDocPointerDown);
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', handleResize);
      }
      menuEl.remove();
    },
  };
}
