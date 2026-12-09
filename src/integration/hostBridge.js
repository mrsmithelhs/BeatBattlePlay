import { takeBootToken } from './bootToken.js';
import { createParentChannel } from './channel.js';
import { ALLOWED_NAV_PATHS, AUD, SUPPORTED_VERSIONS } from './protocol.js';
import { TRUSTED_KEYS } from './trustedKeys.js';
import { verifyToken } from './verifyToken.js';
import { getStrings } from '../strings.js';

let currentStatus = null;
let activeChannel = null;
const subscribers = new Set();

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
  currentStatus = null;
  subscribers.clear();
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

  activeChannel?.dispose?.();
  activeChannel = null;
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
    hasSubtle,
    hasWebRtc,
    audioState,
  };
}

/**
 * Mounts inner Classroom pill + modal UI ONLY when verified GAS host binding succeeds.
 * Also intercepts internal sub-app links so multi-page hops stay bound via `BB_NAVIGATE`.
 */
export function mountHostChrome({
  slotEl,
  insertBeforeEl = null,
  doc = globalThis.document,
  win = globalThis.window,
  strings = getStrings('en'),
  safeStorage = null,
  onConnected = null,
} = {}) {
  if (!doc || !win) {
    return { dispose: () => {} };
  }

  let pillBtn = null;
  let backdropEl = null;
  let navBound = false;
  let latestStatus = getHostConnectionStatus();

  function closeModal({ restoreFocus = false } = {}) {
    if (!backdropEl) return;
    backdropEl.remove();
    backdropEl = null;
    if (restoreFocus) {
      pillBtn?.focus?.();
    }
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

  function openModal() {
    if (backdropEl || latestStatus?.state !== 'connected') {
      return;
    }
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
        const probe = await runChromebookCapabilityProbe({ win, safeStorage });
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

  function renderForStatus(status) {
    latestStatus = status;
    if (status?.state === 'connected' && slotEl) {
      if (!pillBtn) {
        pillBtn = doc.createElement('button');
        pillBtn.type = 'button';
        pillBtn.id = 'bbHostPillBtn';
        pillBtn.className = 'app-btn app-btn-sm app-host-pill';
        const dot = doc.createElement('span');
        dot.className = 'app-host-dot';
        dot.setAttribute('aria-hidden', 'true');
        const label = doc.createElement('span');
        label.textContent = strings.hostPillLabel;
        pillBtn.appendChild(dot);
        pillBtn.appendChild(label);
        pillBtn.addEventListener('click', openModal);
        if (insertBeforeEl && insertBeforeEl.parentNode === slotEl) {
          slotEl.insertBefore(pillBtn, insertBeforeEl);
        } else {
          slotEl.appendChild(pillBtn);
        }
      }
      pillBtn.title = `${strings.hostModalTitle} (${status.label})`;
      pillBtn.setAttribute('aria-label', `${strings.hostPillLabel}: ${status.label}`);
      if (!navBound) {
        doc.addEventListener('click', handleDocClick);
        doc.addEventListener('keydown', handleDocKeydown);
        navBound = true;
      }
      onConnected?.(status);
    } else if (pillBtn) {
      closeModal();
      pillBtn.remove();
      pillBtn = null;
    }
  }

  const unsub = subscribeHostConnection(renderForStatus);
  if (latestStatus?.state === 'connected') {
    renderForStatus(latestStatus);
  }

  return {
    dispose() {
      unsub();
      closeModal();
      if (pillBtn) {
        pillBtn.remove();
        pillBtn = null;
      }
      if (navBound) {
        doc.removeEventListener('click', handleDocClick);
        doc.removeEventListener('keydown', handleDocKeydown);
        navBound = false;
      }
    },
  };
}
