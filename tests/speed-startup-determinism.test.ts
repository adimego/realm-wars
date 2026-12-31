import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadGame, serialize } from '../src/game/save/save';
import {
  deserializeMultiplayerWorld, migrateMultiplayerWorld, serializeMultiplayerWorld,
  tickMultiplayerWorld, projectStateForPlayer,
} from '../src/game/sim/multiplayer';
import { applyDelta, deltaPayloadOf, diffValue } from '../src/game/net/stateDelta';

/**
 * Outcomes recorded on main 4725c8a from real saves. The saves themselves are private and are not
 * committed: put save.json and world.json in a directory and set REALM_WARS_SAVE_DIR to run.
 */
const dir = process.env.REALM_WARS_SAVE_DIR;
const hash = (x: string) => createHash('sha256').update(x).digest('hex').slice(0, 16);

describe.skipIf(!dir)('determinism on real saves', () => {
  const solo: Record<string, string> = {
    '0': '2a515595c91262e2',
    '900000': '1cdb6e745b233d39',
    '7200000': '59d6ab7a0778b5c4',
    '9600000': '4efb2ce3972b0a00',
    '93600000': 'de4e801b8bb982e9',
  };
  it.each(Object.entries(solo))('Solo catch-up after %s ms matches the previous version', (age, want) => {
    const raw = readFileSync(join(dir!, 'save.json'), 'utf8');
    const base = JSON.parse(raw);
    const r = loadGame({ getItem: () => raw, setItem() {}, removeItem() {} }, base.lastTick + Number(age));
    expect(hash(serialize(r.state))).toBe(want);
  }, 120000);

  it('Multiplayer ticks and catch-up match the previous version, and deltas rebuild every projection', () => {
    const raw = readFileSync(join(dir!, 'world.json'), 'utf8');
    const w = deserializeMultiplayerWorld(raw);
    migrateMultiplayerWorld(w, w.state.lastTick);
    const ids = Object.keys(w.players);
    const project = () => JSON.parse(JSON.stringify(deltaPayloadOf({ state: projectStateForPlayer(w, ids[0]) })));
    let client = project();
    const hashes: string[] = [];
    for (let i = 0; i < 600; i++) {
      tickMultiplayerWorld(w, 1);
      if (i % 60 === 59) {
        hashes.push(hash(serializeMultiplayerWorld(w)));
        const next = project();
        const d = diffValue(client, next);
        if (d) client = applyDelta(client, JSON.parse(JSON.stringify(d)));
        expect(client).toEqual(next);
      }
    }
    expect(hashes).toEqual([
      '61c44f1243f19680', 'f738919d6f847392', '8b9e8ca30adee525', '08b4e74a3c12d189', 'fdb412d0c1822829',
      'ed1018c4ebe37012', '41cf3e6458e38915', 'fc8e173d31a9f3e3', '8e5230efb72b9cf0', '020cc91bbc3f46e6',
    ]);
    expect(ids.map((id) => hash(JSON.stringify(projectStateForPlayer(w, id))))).toEqual([
      '13247f8c3ac9560a', '4c59eac837a60cdf', 'fb3c476bba5a6a06', '15335ba4774e3158', '4ecdd7c1de983b6c',
    ]);
    const expected: Record<number, string> = { 1: '6a768a75335ce73d', 6: '792dd230c713b247' };
    for (const hrs of [1, 6]) {
      const w2 = deserializeMultiplayerWorld(raw);
      migrateMultiplayerWorld(w2, w2.state.lastTick);
      tickMultiplayerWorld(w2, hrs * 3600);
      expect(hash(serializeMultiplayerWorld(w2))).toBe(expected[hrs]);
    }
  }, 120000);
});
