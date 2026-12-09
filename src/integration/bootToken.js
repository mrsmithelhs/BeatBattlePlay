import { BOOT_FRAGMENT_KEY } from './protocol.js';

/**
 * Reads `#bb-boot=<token>` synchronously from `locationLike.hash` and strips
 * only the hash fragment via `history.replaceState` while preserving query params.
 *
 * @param {Location | { hash?: string, pathname?: string, search?: string }} locationLike
 * @param {History | { replaceState?: Function, state?: unknown }} [historyLike]
 * @returns {string | null}
 */
export function takeBootToken(locationLike, historyLike) {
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
      const cleanUrl = `${locationLike.pathname ?? '/'}${locationLike.search ?? ''}`;
      historyLike.replaceState(historyLike.state ?? null, '', cleanUrl);
    }
  } catch {
    // Ignore history restrictions in sandboxed environments
  }
  return token;
}
