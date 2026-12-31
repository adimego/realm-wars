// Fixtures for tests whose alliances need real membership and connected territory under the alliance rules.
import type { GameState } from '../src/game/sim/types';
import { allianceKeyOf } from '../src/game/sim/kingdom';
import { allianceOf } from '../src/game/sim/alliances';
import { territoryState, previewStructure, type TerritoryStructure } from '../src/game/sim/territory';
import { isAllianceKey } from '../src/game/sim/humanAlliances';

/** Give an independent lord a minimal alliance without adding territory. */
export function giveAlliance(s: GameState, owner = 'player'): string {
  if (owner === 'player') {
    const a = allianceOf(s);
    if (!a.founded) { a.founded = true; a.name ||= 'Test Alliance'; a.tag ||= 'TST'; }
    return 'player';
  }
  const key = allianceKeyOf(s, owner);
  if (key && isAllianceKey(s, key)) return key;
  const id = 'ai_fixture_' + owner;
  s.kingdom!.aiAlliances.push({ id, name: 'Fixture League', tag: 'FIX', members: [owner], organic: true });
  return id;
}

/** Connect each target to the alliance's network, building linked fixture structures. */
export function connectHoldings(s: GameState, key: string, targets: { x: number; y: number }[]): void {
  const ts = territoryState(s);
  let a = ts.alliances.find((x) => x.allianceKey === key);
  if (!a) {
    a = { allianceKey: key, treasury: { wood: 0, stone: 0, gold: 0 }, structures: [], incomeAt: s.lastTick, breaches: [] };
    ts.alliances.push(a);
  }
  ts.gateRingsV1 ??= true;
  const add = (kind: 'fortress' | 'watchpost', x: number, y: number): TerritoryStructure => {
    const st = previewStructure(key, kind, x, y);
    st.id = 'fixture_' + key + '_' + a!.structures.length;
    a!.structures.push(st);
    return st;
  };
  for (const t of targets) {
    let fort = a.structures.find((x) => x.kind === 'fortress');
    if (!fort) { add('fortress', t.x, t.y); continue; }
    let from = a.structures.reduce((b, q) => Math.hypot(q.x - t.x, q.y - t.y) < Math.hypot(b.x - t.x, b.y - t.y) ? q : b, fort);
    const len = Math.hypot(t.x - from.x, t.y - from.y);
    if (len <= 300) continue;
    const steps = Math.ceil(len / 500);
    const x0 = from.x, y0 = from.y;
    for (let i = 1; i <= steps; i++) add('watchpost', x0 + (t.x - x0) * i / steps, y0 + (t.y - y0) * i / steps);
  }
}
