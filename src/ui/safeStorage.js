/**
 * Guarded localStorage wrapper with in-memory Map fallback.
 * Works cleanly when localStorage is blocked by browser/Chromebook policy,
 * throws QuotaExceededError, or is absent in a non-DOM environment.
 */

const PROBE_KEY = '__bb_storage_probe__';

function resolveDefaultStorage() {
  try {
    if (typeof globalThis === 'undefined') return null;
    // Avoid triggering Node's --localstorage-file ExperimentalWarning outside browsers.
    if (typeof globalThis.window === 'undefined') return null;
    return 'localStorage' in globalThis ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

export function createSafeStorage(backingStorageOrGetter = resolveDefaultStorage) {
  const memory = new Map();
  const listeners = new Set();
  let persistent = false;
  let hadPersistentBackend = false;
  let storageRef = null;

  function getBackingStorage() {
    if (typeof backingStorageOrGetter === 'function') {
      try {
        return backingStorageOrGetter() ?? null;
      } catch {
        return null;
      }
    }
    return backingStorageOrGetter ?? null;
  }

  function setPersistent(nextValue) {
    if (persistent !== nextValue) {
      persistent = nextValue;
      for (const listener of listeners) {
        try {
          listener(persistent);
        } catch {
          // Ignore listener errors so storage stays safe.
        }
      }
    }
  }

  function probe() {
    const candidate = getBackingStorage();
    if (
      !candidate ||
      typeof candidate.getItem !== 'function' ||
      typeof candidate.setItem !== 'function' ||
      typeof candidate.removeItem !== 'function'
    ) {
      storageRef = null;
      setPersistent(false);
      return false;
    }

    try {
      candidate.setItem(PROBE_KEY, '1');
      const roundTrip = candidate.getItem(PROBE_KEY);
      candidate.removeItem(PROBE_KEY);
      if (roundTrip !== '1') {
        storageRef = null;
        setPersistent(false);
        return false;
      }
      storageRef = candidate;
      hadPersistentBackend = true;
      setPersistent(true);
      return true;
    } catch {
      storageRef = null;
      setPersistent(false);
      return false;
    }
  }

  probe();

  function fallbackToMemory(key, valueIfSet) {
    storageRef = null;
    setPersistent(false);
    if (valueIfSet !== undefined) {
      memory.set(key, String(valueIfSet));
    }
  }

  return {
    isPersistent() {
      return persistent;
    },

    getItem(key) {
      const k = String(key);
      if (storageRef) {
        try {
          const value = storageRef.getItem(k);
          if (value !== null && value !== undefined) {
            memory.set(k, String(value));
            return String(value);
          }
          memory.delete(k);
          return null;
        } catch {
          fallbackToMemory(k);
        }
      }
      return memory.has(k) ? memory.get(k) : null;
    },

    setItem(key, value) {
      const k = String(key);
      const v = String(value);
      memory.set(k, v);
      if (!storageRef && hadPersistentBackend) {
        probe();
      }
      if (storageRef) {
        try {
          storageRef.setItem(k, v);
          return true;
        } catch {
          fallbackToMemory(k, v);
          return false;
        }
      }
      return false;
    },

    removeItem(key) {
      const k = String(key);
      memory.delete(k);
      if (storageRef) {
        try {
          storageRef.removeItem(k);
          return true;
        } catch {
          fallbackToMemory(k);
          return false;
        }
      }
      return false;
    },

    subscribe(listener) {
      if (typeof listener !== 'function') return () => {};
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    reprobe() {
      return probe();
    },
  };
}

export const safeStorage = createSafeStorage();
