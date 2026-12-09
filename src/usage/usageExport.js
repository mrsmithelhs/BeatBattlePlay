/**
 * Pure usage document projector and local JSON download helper (`site/src/usage/usageExport.js`).
 *
 * `buildUsageDocument` is pure (zero DOM, zero Web Audio, zero network, zero wall-clock reads).
 * `downloadUsageDocument` triggers a transient `<a download>` from a `Blob` and always
 * revokes the object URL inside `finally`.
 */

import {
  CATALOG_VERSIONS,
  COVERAGE_INCOMPLETE_REASON,
  isForbiddenUsageKey,
  isValidCatalogVersion,
  projectSession,
} from './eventLog.js';

export const USAGE_DOCUMENT_FORMAT = 'beatbattle-usage';
export const USAGE_DOCUMENT_SCHEMA_VERSION = 1;

function assertNoForbiddenUsageKeys(node, path = 'root') {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) {
      assertNoForbiddenUsageKeys(node[i], `${path}[${i}]`);
    }
    return;
  }
  for (const [key, value] of Object.entries(node)) {
    if (isForbiddenUsageKey(key)) {
      throw new Error(`Forbidden usage key "${key}" detected at ${path}.${key}`);
    }
    assertNoForbiddenUsageKeys(value, `${path}.${key}`);
  }
}

function resolveCatalogVersion(explicitCatalogVersion, internalSessions) {
  if (typeof explicitCatalogVersion === 'string') {
    const trimmed = explicitCatalogVersion.trim();
    if (!isValidCatalogVersion(trimmed)) {
      throw new Error(`Invalid catalogVersion override "${trimmed}"`);
    }
    return trimmed;
  }
  if (
    explicitCatalogVersion &&
    typeof explicitCatalogVersion === 'object' &&
    !Array.isArray(explicitCatalogVersion)
  ) {
    const out = {};
    for (const mode of ['beatblocks', 'beatbattle']) {
      if (typeof explicitCatalogVersion[mode] === 'string') {
        const trimmed = explicitCatalogVersion[mode].trim();
        if (!isValidCatalogVersion(trimmed)) {
          throw new Error(`Invalid catalogVersion override for ${mode}: "${trimmed}"`);
        }
        out[mode] = trimmed;
      }
    }
    if (Object.keys(out).length > 0) {
      return out;
    }
  }

  const byMode = new Map();
  for (const s of internalSessions) {
    if (!s || !s.mode) continue;
    const ver = s.catalogVersion || CATALOG_VERSIONS[s.mode];
    const prev = byMode.get(s.mode);
    if (prev === undefined) {
      byMode.set(s.mode, ver);
    } else if (prev !== ver) {
      byMode.set(s.mode, 'mixed');
    }
  }

  if (byMode.size === 1) {
    return Array.from(byMode.values())[0];
  }

  return {
    beatblocks: byMode.get('beatblocks') ?? CATALOG_VERSIONS.beatblocks,
    beatbattle: byMode.get('beatbattle') ?? CATALOG_VERSIONS.beatbattle,
  };
}

/**
 * Projects a raw or stored usage history snapshot into the canonical,
 * allowlist-projected, zero-PII, zero-timestamp `beatbattle-usage` v1 document.
 *
 * @param {object | Array<object> | null | undefined} historySnapshot
 * @param {{ catalogVersion?: string | { beatblocks?: string, beatbattle?: string } }} [options]
 */
export function buildUsageDocument(historySnapshot, { catalogVersion } = {}) {
  const rawSessions = Array.isArray(historySnapshot)
    ? historySnapshot
    : Array.isArray(historySnapshot?.sessions)
      ? historySnapshot.sessions
      : [];

  const internalProjected = [];
  for (const rawSession of rawSessions) {
    const projected = projectSession(rawSession, { includeCatalogVersion: true });
    if (projected) {
      internalProjected.push(projected);
    }
  }

  const resolvedCatalogVersion = resolveCatalogVersion(catalogVersion, internalProjected);

  const sessions = internalProjected.map((s) => ({
    sessionId: s.sessionId,
    mode: s.mode,
    status: s.status,
    evidence: {
      completeness: s.evidence.completeness,
      timelineOmitted: s.evidence.timelineOmitted,
      chainDigest: s.evidence.chainDigest,
    },
    summary: { ...s.summary },
    events: s.events.map((ev) => ({ ...ev })),
  }));

  const doc = {
    format: USAGE_DOCUMENT_FORMAT,
    schemaVersion: USAGE_DOCUMENT_SCHEMA_VERSION,
    catalogVersion: resolvedCatalogVersion,
    coverage: {
      complete: false,
      reason: COVERAGE_INCOMPLETE_REASON,
    },
    sessions,
  };

  assertNoForbiddenUsageKeys(doc);
  return doc;
}

/**
 * Triggers a local browser file download for a built usage document.
 * Always revokes the created object URL inside `finally`.
 */
export function downloadUsageDocument(
  doc,
  {
    filename = 'beatbattle-usage.json',
    docRef = typeof globalThis.document !== 'undefined' ? globalThis.document : null,
    urlRef = typeof globalThis.URL !== 'undefined' ? globalThis.URL : null,
    blobCtor = typeof globalThis.Blob !== 'undefined' ? globalThis.Blob : null,
  } = {},
) {
  if (!docRef || typeof docRef.createElement !== 'function') {
    throw new Error('Document reference with createElement is required to download usage JSON.');
  }
  if (
    !urlRef ||
    typeof urlRef.createObjectURL !== 'function' ||
    typeof urlRef.revokeObjectURL !== 'function'
  ) {
    throw new Error('URL reference with createObjectURL and revokeObjectURL is required.');
  }
  if (typeof blobCtor !== 'function') {
    throw new Error('Blob constructor is required to download usage JSON.');
  }

  const jsonText = `${JSON.stringify(doc, null, 2)}\n`;
  const blob = new blobCtor([jsonText], { type: 'application/json' });
  const objectUrl = urlRef.createObjectURL(blob);
  let link = null;

  try {
    try {
      link = docRef.createElement('a');
      link.href = objectUrl;
      link.download = filename;
      link.rel = 'noopener';
      if (link.style) {
        link.style.display = 'none';
      }
      if (docRef.body && typeof docRef.body.appendChild === 'function') {
        docRef.body.appendChild(link);
      }
      if (typeof link.click === 'function') {
        link.click();
      }
    } finally {
      if (link && link.parentNode && typeof link.parentNode.removeChild === 'function') {
        link.parentNode.removeChild(link);
      }
    }
  } finally {
    urlRef.revokeObjectURL(objectUrl);
  }
}
