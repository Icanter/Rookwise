# Size budget (limit: installer < 100 MB, installed < 100 MB)

| Item | Estimate |
|---|---|
| ROOKWISE exe (Rust, LTO, opt-level s, strip) | 8-12 MB |
| Frontend (React, chess.js, SVG pieces, no fonts/images) | ~1 MB |
| Stockfish sidecar | 5-85 MB depending on the release: builds from SF 17 embed ~80 MB of neural nets; SF 16.x are smaller |
| Puzzle + opening packs | ~1-2 MB |
| WebView2 runtime | Not bundled: Windows 10/11 provide it; installer uses the small bootstrapper if missing |

The NSIS installer compresses with LZMA, so it is smaller than the installed size. **The CI build measures reality and fails over 100 MB**
(`scripts/size-report.mjs` -> `size-report.json`). If it fails, choose a smaller Stockfish tag (see README).
