# Realm Wars

Browser strategy game with Solo Kingdom and a shared Multiplayer Realm. Code locally in a separate branch or worktree, without Cursor, and keep the project in Adam's GitHub repository `adimego/realm-wars`. Batch related changes onto one update branch.

## Game rules
- There is no pay-to-win; speedups come from hunts, quests and conquests.
- Cities build, train troops and research over time. Solo games catch up on offline time when loaded.
- Armies march between points to gather, hunt, attack, besiege, reinforce or return.
- The nine-zone world has impassable mountains, rivers and forests. Armies cross between zones through gates.
- Alliances project territory from Fortresses and Watchposts, and from captured gates, Docks and Shrines. Captured gates, Docks and Shrines belong to the capturer's alliance even if that member later leaves.
- Gameplay rules must be the same in both modes. Computer opponents look like other players; their hidden behavior must never be revealed.

## File layout
- `src/App.tsx`: main application, start menu and mode switching. `src/ui/`: React screens and panels; `src/ui/pixi/`: map rendering.
- `src/game/sim/`: shared pure TypeScript simulation. Start with `engine.ts` for Solo, `multiplayer.ts` for Multiplayer, `territory.ts` for territory and `allianceHoldings.ts` for captured structure ownership. Don't import `engine.ts` from modules that would create cycles.
- `src/game/config/`: balance and map data. Patch notes: `src/game/config/patchNotes.ts`.
- `src/game/save/`: local and cloud saves. `src/game/net/`: Multiplayer client. `server/`: Multiplayer server (Fly.io); Supabase stores worlds and cloud saves.
- `tests/` and `src/game/sim/__tests__/`: Vitest tests.

## Art
- Runtime art is in `public/assets/`: `city/`, `heroes/`, `icons/`, `map/`, `monsters/`, `nodes/`, `world/`. See `CREDITS.md`.
- Preview images go in `/workspace/realm-wars/map-previews/<branch>/` on Adam's workspace.
- Reuse and edit existing art with scripts. Agree on one sample before making a full set, and send one combined preview per update.

## Commands
- `node scripts/test-changed.mjs`: run targeted tests for changed files (`--dry-run` lists them).
- `bash scripts/build.sh`: typecheck and build client and server.
- `node scripts/screenshots.mjs --out <dir> [--save <solo-save.json>] [--no-build]`: desktop and mobile menu, city and map screenshots, plus `combined.png`.
- `python3 scripts/release.py backup|check|publish`: read-only backup of the live world, combined deployment check, or an approved release.
- Use timeouts on tests and exports. Run targeted tests while editing and the full suite (`npm test`) once before release. If the same test or art change fails twice, save progress and report.

## Release process
1. Work on a new branch from the latest `origin/main`. Pushing a work branch is fine; do not push to `main` or deploy without approval.
2. Show Adam a combined preview of UI and graphic changes and draft patch notes.
3. After approval, add the approved entry to the top of `PATCH_NOTES` in `src/game/config/patchNotes.ts`.
4. Run `python3 scripts/release.py publish --approved --name <release>`. It runs the full tests and build, backs up the live world, pushes to `main`, and checks both deployments.
5. To do the steps separately, back up first with `scripts/release.py backup`, push with `env -u GITHUB_TOKEN git push origin HEAD:refs/heads/main`, then run `scripts/release.py check --commit <sha> --backup <file>`.
6. Pushing to `main` deploys the client to GitHub Pages and, for game or server changes, the server to Fly.io. Rerun Fly once only if a known flaky test fails. Verify server health and that the live world is intact.

## Adam's standing rules
- Adam approves all screen and art previews and all patch notes before deployment. Every update needs patch notes.
- Never show pixel or map-unit distances in player-facing text.
- Keep Solo and Multiplayer in parity: updates must work in both.
- Never reset the live Multiplayer world. Back it up before every release and preserve existing players and castles.
- Never mention bots in patch notes or other player-facing text.
