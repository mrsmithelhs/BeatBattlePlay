# BeatBattlePlay

Public static web client derived from the private BeatBattle repository (allowlisted client files only).

- Pinned tag: `v0.2.3`
- Asset prefix: `v0.2.3/` (cache-safe versioned assets behind clean page URLs)
## Deployment

- Served as a zero-build static ES-module site on GitHub Pages.
- Pages deployment is triggered manually via `.github/workflows/deploy-pages.yml` (`workflow_dispatch`) after inspecting exported commits.

## Licensing & Attribution

- Third-party libraries and audio assets are inventoried in `ASSETS.md`, with license texts stored under `LICENSES/`.
