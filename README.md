# Realm Wars

A single-player, Lords Mobile / Rise of Kingdoms style browser strategy game with human-like bot rivals and zero pay-to-win.

Play: https://adimego.github.io/realm-wars/

## Phase 1 (playable core loop)

- **City**: vibrant cartoon town with Castle, Farm, Lumber Mill, Quarry, Gold Mine, Barracks, Hospital, Academy, Hero Hall and Walls. Click a building to upgrade it (resource costs and real timers) or to train troops, heal the wounded, research, or view heroes.
- **World map**: pan and zoom across a map with your castle, 7 rival bot castles, tiered resource nodes (levels 1–5, four resource types) and monsters and bosses (levels 1–5).
- **Point-to-point marches**: gather, hunt, attack, besiege, reinforce and recall, with animated march lines and timers.
- **Hunting**: a hero leads the hunt and spends hero energy. Wins grant hero XP, loot, gear materials, hero medals and speedups.
- **Heroes**: 4 heroes (1 starter, 3 unlocked with medals), XP and levels, active and passive bonuses, and weapon/armor/boots gear crafted from materials.
- **Hospital**: in fights between lords, 80% of losses among defenders and allied reinforcements are wounded (20% die), while 40% of attackers' losses are wounded (60% die). Monster hunts wound 80% of losses. Wounded troops can be healed; if their owner's Hospital is full, the overflow dies.
- **Sieges**: need siege weight 3+ and 12+ population, last at least 20 real minutes at Standard speed (large towns much longer). Defenders can sally or call for aid, and others can send relief.
- **Bots**: rival castles build, train, gather and hunt on irregular real-world schedules with sleep hours and groggy alert wake-ups. Their behavior is never shown to the player.
- **No pay-to-win**: speedups come only from hunts, quests and conquests.

## Development

```bash
npm ci
npm run dev
npm test
npm run build
```

- `src/game/sim/`: pure TypeScript simulation (no React), timestamp-driven with offline catch-up
- `src/game/config/`: balance data
- `src/game/save/`: localStorage save (`realm-wars-save-v1`)
- `src/ui/`, `src/App.tsx`: React UI
- `public/assets/`: art (see [CREDITS.md](CREDITS.md))

Deployed to GitHub Pages by `.github/workflows/pages.yml`.
