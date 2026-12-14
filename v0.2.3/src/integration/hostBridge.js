import { takeBootToken } from './bootToken.js';
import { createParentChannel } from './channel.js';
import { ALLOWED_NAV_PATHS, AUD, MESSAGE_TYPES, SUPPORTED_VERSIONS } from './protocol.js';
import { TRUSTED_KEYS } from './trustedKeys.js';
import { verifyToken } from './verifyToken.js';
import { getStrings } from '../strings.js';
import { safeStorage } from '../ui/safeStorage.js';
import {
  loadBeatBlocksProgress,
  normalizeBeatBlocksProgress,
  readBeatBlocksProgressEnvelope,
  saveBeatBlocksProgress,
} from '../beatblocks/ui/starterState.js';

const BATTLE_PROGRESS_KEY = 'bb:battle-progress:v1';
const CANONICAL_PERSONAS = Object.freeze([
  'metronome',
  'hunter_warmup',
  'architect',
  'mirror',
  'hunter',
  'trickster',
]);

let currentStatus = null;
let activeChannel = null;
let activeStorage = safeStorage;
let latestHydratedProgress = null;
const subscribers = new Set();
const progressHydratedListeners = new Set();

function makeOpId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `bb${Date.now().toString(16)}${Math.random().toString(16).slice(2)}000000000000`.slice(0, 24);
}

export function isHostQueryEnabled(locationLike = globalThis.window?.location) {
  try {
    const search = typeof locationLike?.search === 'string' ? locationLike.search : '';
    if (!search) return false;
    return new URLSearchParams(search).get('host') === 'gas';
  } catch {
    return false;
  }
}

function normalizeClassroomProgress(raw) {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const bbNorm = normalizeBeatBlocksProgress({ passedStages: input.passedStages });
  const rawDefeated = Array.isArray(input.defeatedPersonas) ? input.defeatedPersonas : [];
  const defeatedSet = new Set();
  for (const p of rawDefeated) {
    const trimmed = typeof p === 'string' ? p.trim() : '';
    if (CANONICAL_PERSONAS.includes(trimmed)) {
      defeatedSet.add(trimmed);
    }
  }
  const defeatedPersonas = CANONICAL_PERSONAS.filter((p) => defeatedSet.has(p));

  const rawBest =
    input.bestScoreByPersona &&
    typeof input.bestScoreByPersona === 'object' &&
    !Array.isArray(input.bestScoreByPersona)
      ? input.bestScoreByPersona
      : {};
  const bestScoreByPersona = {};
  for (const persona of CANONICAL_PERSONAS) {
    if (Object.hasOwn(rawBest, persona)) {
      const score = Math.round(Number(rawBest[persona]));
      if (Number.isFinite(score) && score > 0) {
        bestScoreByPersona[persona] = Math.min(100000, score);
      }
    }
  }

  return {
    version: 1,
    passedStages: bbNorm.passedStages,
    defeatedPersonas,
    bestScoreByPersona,
  };
}

function readBattleProgressEnvelope(storage = safeStorage) {
  try {
    const raw = storage?.getItem?.(BATTLE_PROGRESS_KEY);
    if (!raw) return { status: 'empty', data: {} };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { status: 'corrupt', data: {} };
    }
    if (Object.hasOwn(parsed, 'version') && parsed.version !== 1) {
      return { status: 'unsupported_version', data: null };
    }
    return { status: 'ok', data: parsed };
  } catch {
    return { status: 'corrupt', data: {} };
  }
}

export function readLocalClassroomProgress(storage = safeStorage) {
  const bb = loadBeatBlocksProgress(storage);
  const battleEnv = readBattleProgressEnvelope(storage);
  const rawBattle = battleEnv.status === 'ok' && battleEnv.data ? battleEnv.data : {};
  return normalizeClassroomProgress({
    passedStages: bb.passedStages,
    defeatedPersonas: rawBattle.defeatedPersonas,
    bestScoreByPersona: rawBattle.bestScoreByPersona,
  });
}

export function mergeClassroomProgress(localSnapshot, cloudSnapshot) {
  const a = normalizeClassroomProgress(localSnapshot);
  const b = normalizeClassroomProgress(cloudSnapshot);
  const bestScoreByPersona = {};
  for (const persona of CANONICAL_PERSONAS) {
    const top = Math.max(a.bestScoreByPersona[persona] ?? 0, b.bestScoreByPersona[persona] ?? 0);
    if (top > 0) {
      bestScoreByPersona[persona] = top;
    }
  }
  return normalizeClassroomProgress({
    passedStages: [...a.passedStages, ...b.passedStages],
    defeatedPersonas: [...a.defeatedPersonas, ...b.defeatedPersonas],
    bestScoreByPersona,
  });
}

export function applyCloudProgressToStorage(storage = safeStorage, cloudProgress = {}) {
  const local = readLocalClassroomProgress(storage);
  const cloud = normalizeClassroomProgress(cloudProgress);
  const merged = mergeClassroomProgress(local, cloud);

  if (readBeatBlocksProgressEnvelope(storage).status !== 'unsupported_version') {
    saveBeatBlocksProgress(storage, { passedStages: merged.passedStages });
  }

  const battleEnv = readBattleProgressEnvelope(storage);
  if (battleEnv.status !== 'unsupported_version') {
    const existingBattle = battleEnv.status === 'ok' && battleEnv.data ? battleEnv.data : {};
    try {
      storage?.setItem?.(
        BATTLE_PROGRESS_KEY,
        JSON.stringify({
          ...existingBattle,
          version: 1,
          defeatedPersonas: merged.defeatedPersonas,
          bestScoreByPersona: merged.bestScoreByPersona,
        }),
      );
    } catch {
      // non-fatal under restricted storage
    }
  }

  const cloudStageSet = new Set(cloud.passedStages);
  const cloudDefeatedSet = new Set(cloud.defeatedPersonas);
  const localHadNewer =
    local.passedStages.some((id) => !cloudStageSet.has(id)) ||
    local.defeatedPersonas.some((p) => !cloudDefeatedSet.has(p)) ||
    CANONICAL_PERSONAS.some(
      (p) => (local.bestScoreByPersona[p] ?? 0) > (cloud.bestScoreByPersona[p] ?? 0),
    );

  return { merged, localHadNewer };
}

export function subscribeProgressHydrated(listener) {
  if (typeof listener !== 'function') {
    return () => {};
  }
  progressHydratedListeners.add(listener);
  return () => {
    progressHydratedListeners.delete(listener);
  };
}

export function notifyHostMilestone(kind, detail = {}, storage = activeStorage) {
  if (!activeChannel || !activeChannel.isBound()) {
    return false;
  }
  const progress = readLocalClassroomProgress(storage);
  const opId = makeOpId();
  return activeChannel.sendMessage(MESSAGE_TYPES.MILESTONE_EVENT, {
    opId,
    kind: typeof kind === 'string' && kind ? kind : 'milestone',
    detail: detail && typeof detail === 'object' && !Array.isArray(detail) ? detail : {},
    progress,
  });
}

function notifyStatus(nextStatus) {
  currentStatus = nextStatus;
  for (const listener of [...subscribers]) {
    listener(currentStatus);
  }
}

/**
 * Returns the module-memory classroom host status, or `null` when running directly
 * outside a GAS shell (zero `#bb-boot=` URL fragment).
 */
export function getHostConnectionStatus() {
  return currentStatus;
}

export function subscribeHostConnection(listener) {
  if (typeof listener !== 'function') {
    return () => {};
  }
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}

export function callHostRpc(method, payload = {}, opts = {}) {
  if (!activeChannel || !activeChannel.isBound()) {
    return Promise.reject(new Error('host-not-connected'));
  }
  return activeChannel.sendRpc(method, payload, opts);
}

export function navigateViaHost(navPath) {
  if (!activeChannel || !activeChannel.isBound()) {
    return false;
  }
  return activeChannel.requestNavigate(navPath);
}

export function resetHostBridgeForTests(docLike = globalThis.document) {
  activeChannel?.dispose?.();
  activeChannel = null;
  activeStorage = safeStorage;
  latestHydratedProgress = null;
  currentStatus = null;
  subscribers.clear();
  progressHydratedListeners.clear();
  if (docLike?.documentElement?.dataset) {
    delete docLike.documentElement.dataset.hostMode;
  }
}

/**
 * Boots the parent host bridge ONLY if `#bb-boot=<jwt>` is present at load.
 * In direct standalone mode, returns `null` synchronously with zero timers or listeners.
 */
export function bootHostBridge(options = {}) {
  const win = options.windowLike ?? globalThis.window;
  const doc = options.doc ?? win?.document ?? globalThis.document;
  if (!win?.location) {
    return null;
  }

  const token = takeBootToken(win.location, win.history);
  if (!token) {
    return null;
  }

  const extraKeys = Array.isArray(options.extraKeys) ? options.extraKeys : [];
  const isLocalHttpChild =
    win.location.protocol === 'http:' &&
    (win.location.hostname === 'localhost' || win.location.hostname === '127.0.0.1');
  const allowLoopbackHttpOrigins =
    typeof options.allowLoopbackHttpOrigins === 'boolean'
      ? options.allowLoopbackHttpOrigins
      : isLocalHttpChild;
  const nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1000));
  const subtle = Object.prototype.hasOwnProperty.call(options, 'subtle')
    ? options.subtle
    : globalThis.crypto?.subtle;
  const storage = Object.prototype.hasOwnProperty.call(options, 'storage')
    ? options.storage
    : safeStorage;

  activeChannel?.dispose?.();
  activeChannel = null;
  activeStorage = storage;
  latestHydratedProgress = null;
  let settled = false;
  notifyStatus({ state: 'checking' });

  const channel = createParentChannel({
    windowLike: win,
    setTimer: options.setTimer,
    clearTimer: options.clearTimer,
    onBound: ({ label, origin, issuer }) => {
      if (settled || activeChannel !== channel) {
        return;
      }
      settled = true;
      if (doc?.documentElement?.dataset) {
        doc.documentElement.dataset.hostMode = 'gas';
      }
      notifyStatus({ state: 'connected', label, origin, issuer });
    },
    onMessage: (data) => {
      if (!data || typeof data !== 'object' || activeChannel !== channel) {
        return;
      }
      if (data.type === MESSAGE_TYPES.PROGRESS_HYDRATE) {
        const { merged, localHadNewer } = applyCloudProgressToStorage(storage, data.progress);
        latestHydratedProgress = merged;
        channel.sendMessage(MESSAGE_TYPES.PROGRESS_SYNC, {
          progress: merged,
          needsSave: localHadNewer,
        });
        for (const listener of [...progressHydratedListeners]) {
          listener(merged);
        }
        return;
      }
      if (data.type === MESSAGE_TYPES.REQUEST_PROGRESS) {
        const current = readLocalClassroomProgress(storage);
        channel.sendMessage(MESSAGE_TYPES.PROGRESS_RESPONSE, {
          opId: typeof data.opId === 'string' ? data.opId : '',
          progress: current,
        });
      }
    },
    onFail: (reason) => {
      if (settled || activeChannel !== channel) {
        return;
      }
      settled = true;
      if (doc?.documentElement?.dataset) {
        delete doc.documentElement.dataset.hostMode;
      }
      notifyStatus({ state: 'not-connected', reason });
    },
  });
  activeChannel = channel;

  (async () => {
    const keys = [...TRUSTED_KEYS, ...extraKeys];
    const result = await verifyToken(token, {
      keys,
      now: nowSeconds(),
      aud: AUD,
      supportedVersions: SUPPORTED_VERSIONS,
      allowLoopbackHttpOrigins,
      subtle,
    });

    if (settled || activeChannel !== channel) {
      return;
    }

    if (!result.ok) {
      channel.fail(result.reason);
      return;
    }

    channel.activate(result.claims);
  })();

  return channel;
}

function resolveNavPathForHref(href, currentLocation) {
  if (!href || typeof href !== 'string' || !currentLocation) {
    return null;
  }
  try {
    const targetUrl = new URL(href, currentLocation.href);
    if (targetUrl.origin !== currentLocation.origin) {
      return null;
    }
    const parts = targetUrl.pathname.split('/').filter(Boolean);
    const tail = parts.at(-1) ?? '';
    const candidate = ['beatblocks', 'battle', 'playground', 'credits'].includes(tail)
      ? `${tail}/`
      : '';
    return ALLOWED_NAV_PATHS.includes(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

async function runChromebookCapabilityProbe({ win, safeStorage }) {
  const hasSubtle = Boolean(globalThis.crypto?.subtle);
  const hasWebRtc = typeof win?.RTCPeerConnection === 'function';
  const viewport = `${win?.innerWidth ?? 0} × ${win?.innerHeight ?? 0}`;
  const storageMode = safeStorage?.isPersistent?.() ? 'Persistent' : 'Memory fallback';

  let sessionMode = 'Unavailable';
  try {
    const key = '__bb_spike1_sess__';
    win?.sessionStorage?.setItem(key, '1');
    const ok = win?.sessionStorage?.getItem(key) === '1';
    win?.sessionStorage?.removeItem(key);
    sessionMode = ok ? 'Writable' : 'No-op';
  } catch {
    sessionMode = 'Blocked';
  }

  let audioState = 'Unavailable';
  const Ctor = win?.AudioContext || win?.webkitAudioContext;
  if (Ctor) {
    let ctx = null;
    try {
      ctx = new Ctor();
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        await ctx.resume();
      }
      audioState = `Unlocked (${ctx.state})`;
    } catch {
      audioState = 'Blocked';
    } finally {
      try {
        await ctx?.close?.();
      } catch {
        // Ignore close error
      }
    }
  }

  return {
    viewport,
    storageMode,
    sessionMode,
    hostQueryFlag: isHostQueryEnabled(win?.location),
    hasSubtle,
    hasWebRtc,
    audioState,
  };
}

/**
 * Binds verified GAS host navigation + tucked diagnostics modal (no top-bar pill)
 * ONLY when verified GAS host binding succeeds.
 */
export function mountHostChrome({
  diagnosticsTriggerEl = null,
  onDiagnosticsVisibilityChange = null,
  onProgressHydrated = null,
  onBeforeOpenDiagnostics = null,
  doc = globalThis.document,
  win = globalThis.window,
  strings = getStrings('en'),
  safeStorage: storageArg = safeStorage,
  onConnected = null,
} = {}) {
  if (!doc || !win) {
    return { openDiagnostics: () => {}, dispose: () => {} };
  }

  let backdropEl = null;
  let returnFocusEl = null;
  let navBound = false;
  let latestStatus = getHostConnectionStatus();

  if (diagnosticsTriggerEl) {
    diagnosticsTriggerEl.hidden = true;
  }

  function closeModal({ restoreFocus = false } = {}) {
    if (!backdropEl) return;
    backdropEl.remove();
    backdropEl = null;
    if (restoreFocus) {
      (returnFocusEl || diagnosticsTriggerEl)?.focus?.();
    }
    returnFocusEl = null;
  }

  function handleDocKeydown(e) {
    if (e.key === 'Escape' && backdropEl) {
      e.preventDefault();
      closeModal({ restoreFocus: true });
    }
  }

  function handleDocClick(e) {
    const anchor = e.target?.closest?.('a[href]');
    if (!anchor || getHostConnectionStatus()?.state !== 'connected') {
      return;
    }
    const href = anchor.getAttribute('href');
    if (!href || href.startsWith('#') || /^[a-z]+:/i.test(href)) {
      return;
    }
    const navPath = resolveNavPathForHref(href, win.location);
    if (navPath !== null && navigateViaHost(navPath)) {
      e.preventDefault();
    }
  }

  function openModal(triggerOverride = null) {
    if (backdropEl || latestStatus?.state !== 'connected') {
      return;
    }
    onBeforeOpenDiagnostics?.();
    returnFocusEl = triggerOverride || diagnosticsTriggerEl || doc.activeElement || null;
    backdropEl = doc.createElement('div');
    backdropEl.className = 'app-host-modal-backdrop';
    backdropEl.id = 'bbHostModalBackdrop';

    const dialog = doc.createElement('div');
    dialog.className = 'app-host-modal';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'bbHostModalTitle');

    const header = doc.createElement('div');
    header.className = 'app-host-modal-header';
    const title = doc.createElement('h2');
    title.id = 'bbHostModalTitle';
    title.className = 'app-host-modal-title';
    title.textContent = strings.hostModalTitle;
    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'app-btn app-btn-icon';
    closeBtn.setAttribute('aria-label', strings.hostCloseLabel);
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => closeModal({ restoreFocus: true }));
    header.appendChild(title);
    header.appendChild(closeBtn);
    dialog.appendChild(header);

    const rows = doc.createElement('dl');
    rows.className = 'app-host-kv';
    const addKv = (k, v) => {
      const dt = doc.createElement('dt');
      dt.textContent = k;
      const dd = doc.createElement('dd');
      dd.textContent = v || '—';
      rows.appendChild(dt);
      rows.appendChild(dd);
    };
    addKv(strings.hostAccountLabel, latestStatus.label);
    addKv(strings.hostIssuerLabel, latestStatus.issuer);
    addKv(strings.hostParentOriginLabel, latestStatus.origin);
    dialog.appendChild(rows);

    const actions = doc.createElement('div');
    actions.className = 'app-host-modal-actions';

    const pingBtn = doc.createElement('button');
    pingBtn.type = 'button';
    pingBtn.id = 'bbHostPingBtn';
    pingBtn.className = 'app-btn app-btn-sm';
    pingBtn.textContent = strings.hostPingBtn;

    const probeBtn = doc.createElement('button');
    probeBtn.type = 'button';
    probeBtn.id = 'bbHostProbeBtn';
    probeBtn.className = 'app-btn app-btn-sm';
    probeBtn.textContent = strings.hostProbeBtn;

    actions.appendChild(pingBtn);
    actions.appendChild(probeBtn);
    dialog.appendChild(actions);

    const outputPre = doc.createElement('pre');
    outputPre.id = 'bbHostProbeOutput';
    outputPre.className = 'app-host-output';
    outputPre.setAttribute('aria-live', 'polite');
    outputPre.textContent = strings.hostProbeIdle;
    dialog.appendChild(outputPre);

    pingBtn.addEventListener('click', async () => {
      pingBtn.disabled = true;
      const started = performance.now();
      outputPre.textContent = strings.hostPingPending;
      try {
        const res = await callHostRpc('ping', { clientTimeIso: new Date().toISOString() });
        const elapsedMs = Math.round(performance.now() - started);
        outputPre.textContent = JSON.stringify(
          {
            ok: true,
            rttMs: elapsedMs,
            serverTimeIso: res?.serverTimeIso ?? null,
            cacheOk: Boolean(res?.cacheOk),
            capabilities: res?.capabilities ?? [],
          },
          null,
          2,
        );
      } catch (err) {
        outputPre.textContent = `RPC failed: ${err?.message || 'unknown'}`;
      } finally {
        pingBtn.disabled = false;
      }
    });

    probeBtn.addEventListener('click', async () => {
      probeBtn.disabled = true;
      outputPre.textContent = strings.hostProbePending;
      try {
        const probe = await runChromebookCapabilityProbe({ win, safeStorage: storageArg });
        outputPre.textContent = JSON.stringify(probe, null, 2);
      } finally {
        probeBtn.disabled = false;
      }
    });

    backdropEl.addEventListener('click', (e) => {
      if (e.target === backdropEl) {
        closeModal({ restoreFocus: true });
      }
    });

    backdropEl.appendChild(dialog);
    doc.body.appendChild(backdropEl);
    closeBtn.focus();
  }

  function handleDiagTriggerClick() {
    openModal(diagnosticsTriggerEl);
  }

  if (diagnosticsTriggerEl) {
    diagnosticsTriggerEl.addEventListener('click', handleDiagTriggerClick);
  }

  function renderForStatus(status) {
    latestStatus = status;
    const isConnected = status?.state === 'connected';
    if (isConnected) {
      if (diagnosticsTriggerEl) {
        diagnosticsTriggerEl.hidden = false;
        diagnosticsTriggerEl.title = `${strings.hostModalTitle} (${status.label})`;
      }
      onDiagnosticsVisibilityChange?.(true);
      if (!navBound) {
        doc.addEventListener('click', handleDocClick);
        doc.addEventListener('keydown', handleDocKeydown);
        navBound = true;
      }
      onConnected?.(status);
    } else {
      closeModal();
      if (diagnosticsTriggerEl) {
        diagnosticsTriggerEl.hidden = true;
      }
      onDiagnosticsVisibilityChange?.(false);
    }
  }

  const unsub = subscribeHostConnection(renderForStatus);
  const unsubHydrate = subscribeProgressHydrated((progress) => {
    onProgressHydrated?.(progress);
  });
  if (latestStatus?.state === 'connected') {
    renderForStatus(latestStatus);
  }
  if (latestHydratedProgress) {
    onProgressHydrated?.(latestHydratedProgress);
  }

  return {
    openDiagnostics: () => openModal(diagnosticsTriggerEl),
    dispose() {
      unsub();
      unsubHydrate();
      closeModal();
      if (diagnosticsTriggerEl) {
        diagnosticsTriggerEl.removeEventListener('click', handleDiagTriggerClick);
        diagnosticsTriggerEl.hidden = true;
      }
      onDiagnosticsVisibilityChange?.(false);
      if (navBound) {
        doc.removeEventListener('click', handleDocClick);
        doc.removeEventListener('keydown', handleDocKeydown);
        navBound = false;
      }
    },
  };
}
