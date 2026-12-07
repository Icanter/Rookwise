# Roadmap
1. Fix anything the first CI run reports (code was not compiled where it was written).
2. Lichess Board API live play (stream events, make moves, clocks) over the existing OAuth token (add `board:play` scope).
3. Auto-updater (Tauri updater plugin + your signing key + release feed).
4. Desktop notifications, language selection, cloud sync (optional Supabase).
5. Pins/skewers/discovered-attack detection; stronger Brilliant detection with a multi-ply exchange search.
6. Larger opening explorer using Lichess opening statistics (downloaded optional pack).
7. Screenshots and installer smoke tests in CI.
