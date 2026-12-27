// Test helper: give a lord's alliance a Fortress and connected Watchposts reaching every gate and landmark,
// so capture tests satisfy the alliance-territory assault rule.
// Watchposts are spaced ~800 px apart (link range is 840 px) and shared between chains, keeping the
// structure count small so connectivity checks stay fast.
import type { GameState } from '../src/game/sim/types';
import { playerTown, createAlliance, bootstrapTerritory, allianceTerritory, gatesOf, landmarksOf, processTerritory } from '../src/game/sim/engine';
import { allianceKeyOf, zoneAt } from '../src/game/sim/kingdom';

const STEP = 800;

export function grantAssaultRights(s: GameState, owner = 'player') {
  if (owner === 'player' && !s.alliance?.founded) {
    const p = playerTown(s);
    p.buildings.embassy = Math.max(p.buildings.embassy ?? 0, 5);
    p.buildings.castle = Math.max(p.buildings.castle, 6);
    createAlliance(s, 'Test Alliance', 'TST', s.lastTick);
  }
  bootstrapTerritory(s, s.lastTick);
  const key = allianceKeyOf(s, owner);
  const a = key ? allianceTerritory(s, key) : undefined;
  if (!a || !key) return;
  let fort = a.structures.find((x) => x.kind === 'fortress');
  if (!fort) {
    const lead = s.towns.find((t) => t.owner === owner)!;
    fort = mk(s, key, 'fortress', lead.x + 350, lead.y + 350);
    a.structures.push(fort);
  }
  fort.status = 'intact';
  const near = (x: number, y: number, r: number) => a.structures.some((q) => Math.hypot(q.x - x, q.y - y) < r);
  let n = 0;
  for (const t of [...gatesOf(s), ...landmarksOf(s)]) {
    // Start each chain from the alliance structure nearest the target, then walk toward it.
    let from = a.structures.reduce((b, q) => (Math.hypot(q.x - t.x, q.y - t.y) < Math.hypot(b.x - t.x, b.y - t.y) ? q : b), fort);
    let guard = 0;
    while (Math.hypot(from.x - t.x, from.y - t.y) > 460 + 120 - 20 && guard++ < 60) {
      const dx = t.x - from.x, dy = t.y - from.y;
      const len = Math.hypot(dx, dy) || 1;
      const step = Math.min(STEP, len);
      const nx = from.x + (dx / len) * step, ny = from.y + (dy / len) * step;
      // Final post sits beside the target (structures keep clearance from gates / landmarks).
      const last = step === len;
      const px = last ? t.x + 60 : nx, py = last ? t.y : ny;
      const existing = a.structures.find((q) => Math.hypot(q.x - px, q.y - py) < (last ? 300 : STEP * 0.6));
      if (existing && existing !== from) { from = existing; continue; }
      if (!existing) {
        const post = mk(s, key, 'watchpost', px, py, n++);
        a.structures.push(post);
        from = post;
      } else break;
    }
    void near;
  }
  processTerritory(s, s.lastTick);
}

function mk(s: GameState, key: string, kind: 'fortress' | 'watchpost', x: number, y: number, n = 0) {
  return {
    id: 'test_' + key + '_' + kind + '_' + (s.nextId++) + '_' + n, allianceKey: key, kind, x, y, zone: zoneAt(x, y), status: 'intact' as const,
    buildStartedAt: 0, buildEndsAt: 0, builders: [], garrison: {}, garrisonBy: [], burnEndsAt: null, burnStartedAt: null,
    disconnectedAt: null, footholdUntil: null, linkedGateId: null, cost: { wood: 0, stone: 0, gold: 0 }, placedAt: 0,
  };
}
