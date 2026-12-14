import { verifyToken } from '../integration/verifyToken.js';
import {
  AUD,
  BOOT_FRAGMENT_KEY,
  CHANNEL,
  CHANNEL_TIMEOUT_MS,
  ERROR_CODES,
  MESSAGE_TYPES,
  PROTOCOL_VERSION,
  SUPPORTED_VERSIONS,
} from './protocol.js';
import { TECHEXAM_TRUSTED_KEYS } from './trustedKeys.js';

/**
 * Returns true strictly when `?host=gas` is present on `locationLike.search`.
 */
export function hasGasHostHint(locationLike = globalThis.window?.location) {
  try {
    const search = typeof locationLike?.search === 'string' ? locationLike.search : '';
    if (!search) return false;
    return new URLSearchParams(search).get('host') === 'gas';
  } catch {
    return false;
  }
}

/**
 * Reads `#te-boot=<jwt>` synchronously from `locationLike.hash` and strips
 * `#te-boot` via `history.replaceState` while preserving `?host=gas` and pathname.
 */
export function takeTeBootToken(locationLike, historyLike) {
  const hash = typeof locationLike?.hash === 'string' ? locationLike.hash : '';
  if (!hash || hash === '#') {
    return null;
  }
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  const params = new URLSearchParams(raw);
  const token = params.get(BOOT_FRAGMENT_KEY);
  if (!token) {
    return null;
  }
  try {
    if (historyLike && typeof historyLike.replaceState === 'function') {
      params.delete(BOOT_FRAGMENT_KEY);
      const remaining = params.toString();
      const cleanUrl = `${locationLike.pathname ?? '/'}${locationLike.search ?? ''}${remaining ? `#${remaining}` : ''}`;
      historyLike.replaceState(historyLike.state ?? null, '', cleanUrl);
    }
  } catch {
    // Ignore history restrictions in sandboxed environments
  }
  return token;
}

/**
 * Boots the isolated TechExam `blockly-surface-protocol-v1` parent channel.
 * Requires BOTH `?host=gas` AND `#te-boot=<jwt>`. Otherwise returns `null`
 * synchronously with zero timers and zero `postMessage` listeners.
 */
export function bootTechExamChannel(options = {}) {
  const win = options.windowLike ?? globalThis.window;
  if (!win?.location) {
    return null;
  }

  const token = takeTeBootToken(win.location, win.history);
  if (!hasGasHostHint(win.location) || !token) {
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
  const subtle =
    options && options.subtle !== undefined
      ? options.subtle
      : globalThis.crypto?.subtle;
  const timeoutMs = Number.isFinite(options.timeoutMs)
    ? Math.max(50, Number(options.timeoutMs))
    : CHANNEL_TIMEOUT_MS;
  const setTimer = options.setTimer ?? setTimeout;
  const clearTimer = options.clearTimer ?? clearTimeout;
  const onBound = typeof options.onBound === 'function' ? options.onBound : null;
  const onMessage = typeof options.onMessage === 'function' ? options.onMessage : null;
  const onFail = typeof options.onFail === 'function' ? options.onFail : null;

  let disposed = false;
  let bound = null;
  let claims = null;
  let handshakeTimerId = null;
  let listenerAttached = false;

  const cleanup = () => {
    if (disposed) return false;
    disposed = true;
    if (handshakeTimerId !== null) {
      clearTimer(handshakeTimerId);
      handshakeTimerId = null;
    }
    if (listenerAttached) {
      win.removeEventListener?.('message', handleMessage);
      listenerAttached = false;
    }
    return true;
  };

  const fail = (reason) => {
    if (!cleanup()) return;
    onFail?.(reason);
  };

  const postTo = (source, targetOrigin, msg) => {
    if (!source || typeof source.postMessage !== 'function' || !targetOrigin) {
      return false;
    }
    source.postMessage(msg, targetOrigin);
    return true;
  };

  const sendError = ({ code, message, recoverable = true, opId } = {}) => {
    if (!bound || disposed) return false;
    const envelope = {
      channel: CHANNEL,
      protocolVersion: PROTOCOL_VERSION,
      type: MESSAGE_TYPES.TE_ERROR,
      ...(typeof opId === 'string' && opId ? { opId } : {}),
      code: typeof code === 'string' && code ? code : ERROR_CODES.MALFORMED,
      message: typeof message === 'string' ? message : 'Protocol error.',
      recoverable: Boolean(recoverable),
    };
    return postTo(bound.source, bound.origin, envelope);
  };

  const sendSubmit = ({ opId, itemId, workspaceJson, neutralProgram, pressLog = [] } = {}) => {
    if (!bound || disposed) return false;
    return postTo(bound.source, bound.origin, {
      channel: CHANNEL,
      protocolVersion: PROTOCOL_VERSION,
      type: MESSAGE_TYPES.TE_SUBMIT,
      opId,
      itemId,
      workspaceJson,
      neutralProgram,
      pressLog: Array.isArray(pressLog) ? pressLog : [],
    });
  };

  function handleMessage(event) {
    if (disposed || !claims) return;
    const data = event?.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return;
    }
    if (data.channel !== CHANNEL) {
      return;
    }

    if (!bound) {
      if (!win.parent || win.parent === win || event.source !== win.parent) {
        return;
      }
      if (typeof event.origin !== 'string' || event.origin === 'null' || !claims.org.includes(event.origin)) {
        return;
      }
      if (!SUPPORTED_VERSIONS.includes(data.protocolVersion)) {
        postTo(event.source, event.origin, {
          channel: CHANNEL,
          protocolVersion: PROTOCOL_VERSION,
          type: MESSAGE_TYPES.TE_ERROR,
          code: ERROR_CODES.UNSUPPORTED_VERSION,
          message: `Unsupported protocol version: ${String(data.protocolVersion)}`,
          recoverable: false,
        });
        fail(ERROR_CODES.UNSUPPORTED_VERSION);
        return;
      }
      if (data.type !== MESSAGE_TYPES.TE_CHANNEL_OPEN || data.nonce !== claims.nonce) {
        return;
      }

      bound = { source: event.source, origin: event.origin };
      if (handshakeTimerId !== null) {
        clearTimer(handshakeTimerId);
        handshakeTimerId = null;
      }
      onBound?.({
        origin: bound.origin,
        issuer: claims.iss,
        nonce: claims.nonce,
      });
      return;
    }

    if (event.source !== bound.source || event.origin !== bound.origin) {
      return;
    }

    if (!SUPPORTED_VERSIONS.includes(data.protocolVersion)) {
      sendError({
        code: ERROR_CODES.UNSUPPORTED_VERSION,
        message: `Unsupported protocol version: ${String(data.protocolVersion)}`,
        recoverable: false,
      });
      fail(ERROR_CODES.UNSUPPORTED_VERSION);
      return;
    }

    if (data.type === MESSAGE_TYPES.TE_CHANNEL_OPEN) {
      return;
    }

    onMessage?.(data);
  }

  const readyPromise = (async () => {
    const keys = [...TECHEXAM_TRUSTED_KEYS, ...extraKeys];
    const result = await verifyToken(token, {
      keys,
      now: nowSeconds(),
      aud: AUD,
      supportedVersions: SUPPORTED_VERSIONS,
      allowLoopbackHttpOrigins,
      subtle,
    });

    if (disposed) return;

    if (!result.ok) {
      fail(result.reason);
      return;
    }

    if (typeof result.claims.iss !== 'string' || result.claims.iss.trim().length === 0) {
      fail(ERROR_CODES.MALFORMED);
      return;
    }

    if (!win.parent || win.parent === win || typeof win.parent.postMessage !== 'function') {
      fail(ERROR_CODES.PARENT_ORIGIN_MISMATCH);
      return;
    }

    claims = result.claims;
    win.addEventListener?.('message', handleMessage);
    listenerAttached = true;

    handshakeTimerId = setTimer(() => {
      handshakeTimerId = null;
      fail(ERROR_CODES.CHANNEL_TIMEOUT);
    }, timeoutMs);

    const readyPayload = {
      channel: CHANNEL,
      protocolVersion: PROTOCOL_VERSION,
      type: MESSAGE_TYPES.TE_READY,
      nonce: claims.nonce,
      capabilities: {
        blockly: true,
        pressLog: false,
      },
    };

    for (const targetOrigin of new Set(claims.org)) {
      if (disposed || bound) break;
      try {
        win.parent.postMessage(readyPayload, targetOrigin);
      } catch {
        // Ignore cross-origin postMessage errors for non-matching org entries
      }
    }
  })();

  return {
    ready: readyPromise,
    dispose: () => cleanup(),
    isBound: () => bound !== null && !disposed,
    getBoundOrigin: () => (bound && !disposed ? bound.origin : null),
    sendSubmit,
    sendError,
  };
}
