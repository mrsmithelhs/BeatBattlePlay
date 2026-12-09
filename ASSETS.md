# Third-Party Assets & Audio Registry

This file is the authoritative inventory of every third-party library under `site/vendor/` and every audio asset shipped in `site/` (and exported to `BeatBattlePlay`).

## Rules (Enforced Before Export)

`scripts/publish/export-beatbattleplay.js` validates `site/` against this registry and `LICENSES/` before staging or committing anything to `BeatBattlePlay`:

1. **Audio assets (`CC0` / `Unlicense` only):** Every audio file (`.wav`, `.ogg`, `.flac`, `.m4a`) under `site/` must have an exact matching row in the table below with license `CC0`, `CC0-1.0`, or `Unlicense` and a valid license record under `LICENSES/` (`docs/charter/charter.md`, `DECISION-012`).
2. **Never MP3:** `.mp3` files are rejected unconditionally (`docs/architecture/technical_architecture.md` §2). Pre-decoded mono WAV buffers (< 60 KB total transfer size) or synthesized Web Audio kits only.
3. **Note-event musical arrangements (`CC0` / `PD` / `CC-BY` / `CC-BY-SA` / `CPDL`):** Compact JSON/JS note-event accompaniment arrangements (`src/audio/accompanimentCatalog.js`, `assets/accompaniment/`) must be registered in the table below with an approved license (`CC0-1.0`, `PD / CC0-1.0`, `Unlicense`, `CC-BY-4.0`, `CC-BY-SA-4.0`, or `CPDL`), a valid record under `LICENSES/`, and complete attribution displayed on `site/credits/index.html` (`DECISION-020`).
4. **Vendored libraries (`site/vendor/`):** Every file under `site/vendor/` must be covered by a matching row (exact path or directory prefix ending in `/` or `/**`, such as `vendor/blockly/`) with a permissive OSI-approved license (e.g., `Apache-2.0`, `MIT`, `BSD-2-Clause`, `BSD-3-Clause`, `ISC`, `CC0-1.0`, `Unlicense`) and a valid license file under `LICENSES/`.
5. **Paths:** Write `Asset Path` relative to `site/` (for example, `vendor/blockly/` or `audio/kick.wav`) and `License File` relative to `LICENSES/` (for example, `Apache-2.0.txt` or `CC0-1.0.txt`).

## Registered Assets

| Asset Path | Version / Source | License | License File | Notes |
|---|---|---|---|---|
| `vendor/blockly/keyboard-navigation.js` | `@blockly/keyboard-navigation` 3.0.5 (UMD `dist/index.js`) | `Apache-2.0` | `Apache-2.0-blockly-keyboard-navigation.txt` | Optional zero-build Blockly keyboard navigation plugin (time-boxed check in `plan-03`). |
| `vendor/blockly/` | `blockly` 12.5.1 (prebuilt `blockly_compressed.js`, `blocks_compressed.js`, `msg/en.js`, filtered `media/` `.svg`/`.png`/`.gif`) | `Apache-2.0` | `Apache-2.0-blockly.txt` | `.mp3` audio files, `.cur` cursors, `.map`, and `.d.ts` omitted per export rules (`sounds: false`). |
| `assets/audio/kit-a-kick.wav` | Generated deterministic mono 16-bit 22,050 Hz PCM WAV (`scripts/dev/generate-drum-wavs.mjs`) | `CC0-1.0` | `CC0-1.0.txt` | Kit A tight warm studio kick (~170 ms, 7,542 B). |
| `assets/audio/kit-a-snare.wav` | Generated deterministic mono 16-bit 22,050 Hz PCM WAV (`scripts/dev/generate-drum-wavs.mjs`) | `CC0-1.0` | `CC0-1.0.txt` | Kit A 185 Hz shell + wire snare (~160 ms, 7,100 B). |
| `assets/audio/kit-a-hat.wav` | Generated deterministic mono 16-bit 22,050 Hz PCM WAV (`scripts/dev/generate-drum-wavs.mjs`) | `CC0-1.0` | `CC0-1.0.txt` | Kit A metallic 6-partial closed hat (~75 ms, 3,352 B). |
| `assets/audio/kit-b-kick.wav` | Generated deterministic mono 16-bit 22,050 Hz PCM WAV (`scripts/dev/generate-drum-wavs.mjs`) | `CC0-1.0` | `CC0-1.0.txt` | Kit B tight electronic punch kick (~155 ms, 6,880 B). |
| `assets/audio/kit-b-snare.wav` | Generated deterministic mono 16-bit 22,050 Hz PCM WAV (`scripts/dev/generate-drum-wavs.mjs`) | `CC0-1.0` | `CC0-1.0.txt` | Kit B 235 Hz woody/crisp snare (~150 ms, 6,660 B). |
| `assets/audio/kit-b-hat.wav` | Generated deterministic mono 16-bit 22,050 Hz PCM WAV (`scripts/dev/generate-drum-wavs.mjs`) | `CC0-1.0` | `CC0-1.0.txt` | Kit B bright metallic closed hat (~65 ms, 2,910 B). |
| `src/audio/accompanimentCatalog.js` | 13 self-authored CC0 grooves + 2 original PD arrangements (Scott Joplin 1902, J.S. Bach 1722) | `PD / CC0-1.0` | `CC0-1.0.txt` | Zero-byte note-event arrangements; full composer/source credits rendered dynamically on `site/credits/index.html` (`DECISION-020`). |
