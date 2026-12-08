# Roadmap
1. Fix anything the first CI run reports (code was not compiled where it was written).
2. Play-test Lichess live play (built on the Board API; unit-tested, not yet run against the live site). Then: challenges to friends, takebacks, chat, claim-victory when the opponent leaves.
3. Auto-updater (Tauri updater plugin + your signing key + release feed).
4. Desktop notifications, language selection, cloud sync (optional Supabase).
5. Pins/skewers/discovered-attack detection; stronger Brilliant detection with a multi-ply exchange search.
6. Larger opening explorer using Lichess opening statistics (downloaded optional pack).
7. Screenshots and installer smoke tests in CI.
