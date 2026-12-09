# Third-Party Licenses (`LICENSES/`)

This directory stores full license texts and attribution records for every third-party library under `site/vendor/`, every audio asset under `site/`, and verified note-event accompaniment arrangements exported to `BeatBattlePlay`. It is exported verbatim to `BeatBattlePlay` alongside `ASSETS.md`.

## Conventions

1. **Matching `ASSETS.md` rows:** Every file under `site/vendor/`, every audio file under `site/`, and note-event arrangement catalogs under `site/src/audio/accompanimentCatalog.js` or `site/assets/accompaniment/` must be registered in root `ASSETS.md`, and its `License File` column must resolve to a file inside `LICENSES/` (for example, `Apache-2.0.txt`, `CC0-1.0.txt`, `CC-BY-4.0.txt`, `CC-BY-SA-4.0.txt`, or `CPDL.txt`).
2. **Audio assets (`CC0` / `Unlicense` only):** Only `CC0` (`CC0-1.0`) or `Unlicense` audio assets are permitted (`docs/charter/charter.md`, `DECISION-012`, `DECISION-020`). Include source attribution/provenance details in the license or notes file when helpful even when not legally required by CC0.
3. **Note-event musical arrangements (`CC0` / `PD` / `CC-BY` / `CC-BY-SA` / `CPDL`):** Verified note-event accompaniment data (`beatbattle-accompaniment-v1`) may also use `CC-BY-4.0`, `CC-BY-SA-4.0`, `CPDL`, or Public Domain (`PD` / `CC0-1.0`) when a matching license record exists in `LICENSES/` and full composer/arranger/source attribution is rendered on `site/credits/index.html` (`DECISION-020`).
4. **Vendored libraries:** Libraries such as Blockly 12 (`Apache-2.0`) or other permissive OSI-licensed packages must include their upstream `LICENSE` text file here (for example, `LICENSES/Apache-2.0-blockly.txt`).
5. **Never commit unlicensed files:** `scripts/publish/export-beatbattleplay.js` blocks any export if a `site/vendor/**`, audio file, or accompaniment arrangement is missing an `ASSETS.md` entry, references a missing file in `LICENSES/`, or omits `site/credits/index.html`.
