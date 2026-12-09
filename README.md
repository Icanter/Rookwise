# ROOKWISE: Think smarter. Play better.

A lightweight Windows 10/11 x64 chess desktop app: play, analyse, train, and import your Chess.com and Lichess games.
Tauri v2 + Rust + React + TypeScript + Tailwind, native Stockfish sidecar, SQLite. No Electron.

## Build it on GitHub (no local setup)

1. Create a GitHub repository and push this folder to the `main` branch.
2. Open the **Actions** tab. The workflow **Build ROOKWISE (Windows x64)** runs automatically on every push.
   (First run: allow workflows if GitHub asks.)
3. When it finishes, open the run and download the artifact **ROOKWISE-windows-x64**. It contains the
   installer (`ROOKWISE_0.1.0_x64-setup.exe`) and `size-report.json`.
4. To publish a release: `git tag v0.1.0 && git push --tags`. The installer is attached to the GitHub Release.

The pipeline: **data** (builds the puzzle and opening packs on Linux) -> **test** (TypeScript + Rust tests) ->
**build** (downloads Stockfish, builds the NSIS installer, runs the size check). The build **fails if the
installer or installed footprint is 100 MB or more.**

### If the size check fails
Stockfish's newest builds embed large neural nets. Run the workflow manually (Actions > Run workflow) and set
`stockfish_tag` to an older/smaller release (for example `sf_16.1`), or set `STOCKFISH_ASSET` to a smaller
binary variant. The size report lists the largest files so you can see exactly what to trim.

## Build locally (Windows)

Prerequisites: Node 22+, Rust (stable, MSVC toolchain), Visual Studio Build Tools (C++), `zstd` on PATH for puzzles.

```
npm ci
npm run build:data          # puzzle + opening packs (downloads ~40 MB; add --skip-puzzles to skip it)
npx tauri icon icon-source.svg
npm run fetch:stockfish     # downloads Stockfish into src-tauri/binaries
npm run tauri build
npm run size                # real installer + installed-footprint report
```
`npm run tauri dev` runs the app in development. `npm test` and `cargo test --manifest-path src-tauri/Cargo.toml` run the tests.

## What is in the app

| Area | Status |
|---|---|
| Full legal chess (chess.js), clocks and custom time controls, undo/redo, flip, drag + click, legal-move dots, animation, sound, FEN/PGN import/export | Done |
| Play: local two-player, vs Stockfish with strength levels, auto-save, hint | Done |
| Analysis board: live multi-line Stockfish, eval bar, best-move arrow, opening names, explorer, tabs, annotations, resizable and rearrangeable panels | Done |
| Game review: move classes (Brilliant to Blunder), accuracy, eval graph, phases, batch analysis, offline coach explanations, optional AI explanations | Done |
| Puzzles: rated, daily, Rush, Survival, saved, themes, rating and streaks | Done. Ships with 392 built-in mate puzzles (`scripts/gen-puzzles.mjs`); the CI build replaces them with the large Lichess set |
| Openings: explorer, repertoire, practice and test | Done (needs the data pack) |
| Endgame trainer, Guess the Move, Replay Battle | Done |
| Personal Chess Memory: weaknesses, recommendations, weekly report, training plan | Done |
| Lichess: OAuth2 PKCE in-app sign-in, token in Windows Credential Manager, game import, incremental sync | Done |
| Lichess live play (Online tab): seek casual/rated games, clocks, resign/abort/draw, finished games imported automatically; no engine help during games | Done, untested against the live site |
| Chess.com: public-API import and stats by username, sync with rate-limit handling | Done (see limits) |
| Statistics, rating history, platform comparison, CSV export, backups and restore | Done |

## Honest limits (read this)

- **Chess.com live play inside ROOKWISE's own board is not possible.** Chess.com offers no official live-play API or OAuth
  to third-party apps, and scraping/automation is out of bounds. Instead the Online tab opens chess.com in your Google Chrome (own profile, optional Board focus that shows only the board)
  or, without Chrome, in a built-in window (no scripts, no access to the app) and imports your games when you close it. ROOKWISE links by
  username and imports games and public stats.
- **Lichess live play covers standard real-time games only.** No correspondence, variants, challenges to friends, chat or
  takebacks yet. It needs the `board:play` permission, so sign out and in again if you signed in with an older build.
  Lichess forbids engine help in these games, so the live screen has no engine, hints or explorer by design.
  It follows the official Board API but has not been run against the live site yet: try a casual game first.
- **Not implemented yet:** auto-updater (needs your signing key), desktop notifications, language selection,
  cloud sync, tactical pins/skewers detection (forks, mates, hanging pieces are detected), a Chess.com in-app sign-in.
- **This code was written without being compiled in the authoring sandbox** (no Rust toolchain or network there).
  Only the pure scoring logic was executed. Expect to fix a few compile errors on the first CI run; paste the log back
  and they are quick to fix.
- Installer and installed size can only be verified by the real CI build. Estimates are in `docs/SIZE_BUDGET.md`.

## Docs
`docs/ARCHITECTURE.md`, `docs/API_INTEGRATION.md`, `docs/DATABASE.md`, `docs/SIZE_BUDGET.md`, `docs/ROADMAP.md`.

## Licence
Stockfish is GPLv3, so ROOKWISE is distributed under GPL-3.0-or-later. Puzzle data: Lichess (CC0). Openings: lichess-org/chess-openings (CC0).
Stockfish source: https://github.com/official-stockfish/Stockfish
