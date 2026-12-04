# Third-Party Licenses (`LICENSES/`)

This directory stores full license texts and attribution records for every third-party library under `site/vendor/` and every audio asset under `site/`. It is exported verbatim to `BeatBattlePlay` alongside `ASSETS.md`.

## Conventions

1. **Matching `ASSETS.md` rows:** Every file under `site/vendor/` and every audio file under `site/` must be registered in root `ASSETS.md`, and its `License File` column must resolve to a file inside `LICENSES/` (for example, `Apache-2.0.txt` or `CC0-1.0.txt`).
2. **Audio assets:** Only `CC0` (`CC0-1.0`) or `Unlicense` audio assets are permitted (`docs/charter/charter.md`). Include source attribution/provenance details in the license or notes file when helpful even when not legally required by CC0.
3. **Vendored libraries:** Libraries such as Blockly 12 (`Apache-2.0`) or other permissive OSI-licensed packages must include their upstream `LICENSE` text file here (for example, `LICENSES/Apache-2.0-blockly.txt`).
4. **Never commit unlicensed files:** `scripts/publish/export-beatbattleplay.js` blocks any export if a `site/vendor/**` or audio file is missing an `ASSETS.md` entry or its referenced file in `LICENSES/` does not exist.
