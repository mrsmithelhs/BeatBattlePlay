/**
 * Shared grouped <optgroup> selector helper for Playground and BeatBlocks accompaniment dropdowns.
 */

import {
  ACCOMPANIMENT_CATALOG,
  groupAccompanimentCatalog,
} from '../audio/accompanimentCatalog.js';

/**
 * Populates a <select> with a flat "Off" option followed by localized <optgroup> sections
 * in `ACCOMPANIMENT_CATEGORIES` order.
 *
 * @param {HTMLSelectElement|null|undefined} selectEl
 * @param {{
 *   catalog?: ReadonlyArray<object>,
 *   offLabel?: string,
 *   categoryLabels?: Record<string, string>,
 *   formatOptionLabel?: (piece: object) => string,
 *   doc?: Document,
 * }} [options]
 */
export function populateAccompanimentSelect(selectEl, options = {}) {
  if (!selectEl) return;
  const doc = options.doc ?? selectEl.ownerDocument ?? globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') return;

  const catalog = options.catalog ?? ACCOMPANIMENT_CATALOG;
  const offLabel = options.offLabel ?? 'Off (Drums only)';
  const categoryLabels = options.categoryLabels ?? {};
  const formatOptionLabel =
    typeof options.formatOptionLabel === 'function'
      ? options.formatOptionLabel
      : (piece) => `${piece.title} (${piece.measures}m)`;

  selectEl.innerHTML = '';

  const offOpt = doc.createElement('option');
  offOpt.value = '';
  offOpt.textContent = offLabel;
  selectEl.appendChild(offOpt);

  for (const group of groupAccompanimentCatalog(catalog)) {
    const optgroup = doc.createElement('optgroup');
    optgroup.label = categoryLabels[group.category] ?? group.category;
    for (const piece of group.pieces) {
      const opt = doc.createElement('option');
      opt.value = piece.id;
      opt.textContent = formatOptionLabel(piece);
      optgroup.appendChild(opt);
    }
    selectEl.appendChild(optgroup);
  }

  selectEl.value = '';
}
