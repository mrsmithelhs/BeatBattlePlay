import {
  ALLOWED_NAV_PATHS,
  ALLOWED_RPC_METHODS,
  CHANNEL,
  CHANNEL_TIMEOUT_MS,
  MAX_ACCOUNT_LABEL_LENGTH,
  MESSAGE_TYPES,
  PENDING_QUEUE_LIMIT,
  REASONS,
  RPC_TIMEOUT_MS,
} from './protocol.js';

// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;

export function isValidAccountLabel(label) {
  return (
    typeof label === 'string' &&
    label.length >= 1 &&
    label.length <= MAX_ACCOUNT_LABEL_LENGTH &&
    !CONTROL_CHAR_PATTERN.test(label)
  );
}

function makeRequestId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
}

/**
 * Creates a single-bind parent postMessage channel supporting handshake verification,
 * requestId-correlated GAS RPC relays, and verified cross-page shell navigation.
 */
export function createParentChannel({
  windowLike,
  timeoutMs = CHANNEL_TIMEOUT_MS,
  rpcTimeoutMs = RPC_TIMEOUT_MS,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  onBound,
  onFail,
  onMessage,
}) {
  let claims = null;
  let bound = null;
  let closed = false;
  const queue = [];
  const pendingRpcs = new Map();

  const rejectAllPendingRpcs = (reason) => {
    for (const [reqId, entry] of pendingRpcs.entries()) {
      clearTimer(entry.timerId);
      pendingRpcs.delete(reqId);
      entry.reject(new Error(reason));
    }
  };

  const cleanup = (rejectReason = REASONS.DISPOSED) => {
    if (closed) {
      return false;
    }
    closed = true;
    if (timerId !== null) {
      clearTimer(timerId);
      timerId = null;
    }
    queue.length = 0;
    windowLike?.removeEventListener?.('message', handle);
    rejectAllPendingRpcs(rejectReason);
    return true;
  };

  const fail = (reason) => {
    if (!cleanup(reason)) {
      return;
    }
    onFail?.(reason);
  };

  const dispose = () => {
    cleanup(REASONS.DISPOSED);
  };

  const send = (msg) => {
    if (!bound || closed) {
      return false;
    }
    bound.source.postMessage(msg, bound.origin);
    return true;
  };

  const sendMessage = (type, payload = {}) => {
    if (!bound || closed || !claims || typeof type !== 'string' || !type) {
      return false;
    }
    const extra = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
    return send({
      ...extra,
      channel: CHANNEL,
      v: claims.v,
      type,
    });
  };

  const sendRpc = (method, payload = {}, opts = {}) => {
    const rpcMethod = String(method ?? '');
    if (!ALLOWED_RPC_METHODS.includes(rpcMethod)) {
      return Promise.reject(new Error(REASONS.UNSUPPORTED_RPC));
    }
    if (!bound || closed || !claims) {
      return Promise.reject(new Error(REASONS.DISPOSED));
    }
    const requestId = makeRequestId();
    const waitMs = Math.max(100, Number(opts?.timeoutMs) || rpcTimeoutMs);
    return new Promise((resolve, reject) => {
      const rpcTimer = setTimer(() => {
        pendingRpcs.delete(requestId);
        reject(new Error(REASONS.RPC_TIMEOUT));
      }, waitMs);
      pendingRpcs.set(requestId, { resolve, reject, timerId: rpcTimer });
      const sent = send({
        channel: CHANNEL,
        v: claims.v,
        type: MESSAGE_TYPES.RPC_REQUEST,
        requestId,
        method: rpcMethod,
        payload: payload && typeof payload === 'object' ? payload : {},
      });
      if (!sent) {
        clearTimer(rpcTimer);
        pendingRpcs.delete(requestId);
        reject(new Error(REASONS.DISPOSED));
      }
    });
  };

  const requestNavigate = (navPath) => {
    const target = String(navPath ?? '');
    if (!ALLOWED_NAV_PATHS.includes(target) || !bound || closed || !claims) {
      return false;
    }
    return send({
      channel: CHANNEL,
      v: claims.v,
      type: MESSAGE_TYPES.NAVIGATE,
      path: target,
    });
  };

  const consider = (ev) => {
    if (closed || bound || !claims) {
      return;
    }
    const { data, origin, source } = ev;
    if (!data || typeof data !== 'object') {
      return;
    }
    if (data.channel !== CHANNEL || data.type !== MESSAGE_TYPES.CHANNEL_OPEN) {
      return;
    }
    if (data.v !== claims.v || data.nonce !== claims.nonce) {
      return;
    }
    if (typeof origin !== 'string' || origin === 'null' || !claims.org.includes(origin)) {
      fail(REASONS.PARENT_ORIGIN_MISMATCH);
      return;
    }
    if (!isValidAccountLabel(data.accountLabel)) {
      return;
    }

    bound = { source, origin };
    if (timerId !== null) {
      clearTimer(timerId);
      timerId = null;
    }
    queue.length = 0;
    send({
      channel: CHANNEL,
      v: claims.v,
      type: MESSAGE_TYPES.CHANNEL_READY,
    });
    onBound?.({ label: data.accountLabel, origin, issuer: claims.iss });
  };

  function handle(event) {
    if (closed) {
      return;
    }
    if (bound) {
      if (event.source !== bound.source || event.origin !== bound.origin) {
        return;
      }
      const data = event.data;
      if (!data || typeof data !== 'object' || data.channel !== CHANNEL) {
        return;
      }
      if (data.type === MESSAGE_TYPES.CHANNEL_OPEN) {
        return;
      }
      if (data.type === MESSAGE_TYPES.RPC_RESPONSE) {
        const reqId = typeof data.requestId === 'string' ? data.requestId : '';
        const pending = pendingRpcs.get(reqId);
        if (pending) {
          clearTimer(pending.timerId);
          pendingRpcs.delete(reqId);
          if (data.ok) {
            pending.resolve(data.result ?? null);
          } else {
            pending.reject(new Error(data.reason || 'gas-rpc-failed'));
          }
        }
        return;
      }
      onMessage?.(data);
      return;
    }

    if (!windowLike?.parent || windowLike.parent === windowLike || event.source !== windowLike.parent) {
      return;
    }

    if (!claims) {
      if (
        queue.length < PENDING_QUEUE_LIMIT &&
        event.data &&
        typeof event.data === 'object' &&
        event.data.channel === CHANNEL &&
        event.data.type === MESSAGE_TYPES.CHANNEL_OPEN
      ) {
        queue.push({ source: event.source, origin: event.origin, data: event.data });
      }
      return;
    }

    consider(event);
  }

  let timerId = setTimer(() => {
    timerId = null;
    fail(REASONS.CHANNEL_TIMEOUT);
  }, timeoutMs);

  windowLike?.addEventListener?.('message', handle);

  const activate = (verifiedClaims) => {
    if (closed || claims) {
      return;
    }
    claims = verifiedClaims;
    const pending = queue.splice(0);
    for (const ev of pending) {
      if (bound || closed) {
        break;
      }
      consider(ev);
    }
  };

  return {
    activate,
    send,
    sendMessage,
    sendRpc,
    requestNavigate,
    fail,
    dispose,
    isBound: () => bound !== null,
    getBoundOrigin: () => (bound ? bound.origin : null),
  };
}
