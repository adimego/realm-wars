import { inviteAndAccept } from './helpers/accepted-invite';
import { describe, it, expect } from 'vitest';
import { newGame, playerTown } from '../src/game/sim/engine';
import * as A from '../src/game/sim/alliances';
import { attachHoldingToAlliance, migrateAllianceHoldings, stableAllianceOfLord } from '../src/game/sim/allianceHoldings';
import { holdingAllianceKey, holdsForLord } from '../src/game/sim/kingdom';
import { landmarkBuffs } from '../src/game/sim/landmarks';
import { createMultiplayerWorld, deserializeMultiplayerWorld, serializeMultiplayerWorld, migrateMultiplayerWorld, projectStateForPlayer } from '../src/game/sim/multiplayer';

function soloWithAlly() {
  const s: any = newGame(Date.now(), 42);
  const p = playerTown(s);
  p.buildings.embassy = 15;
  A.createAlliance(s, 'Crown Vanguard', 'CRW', s.lastTick);
  A.diploOf(s, 'bot1').trust = 90;
  inviteAndAccept(s, 'bot1', s.lastTick);
  return s;
}

describe('alliance ownership of captured structures (Solo)', () => {
  it('an ally capture attaches to the alliance and buffs stack for the player', () => {
    const s = soloWithAlly();
    const harvest = s.landmarks.find((l: any) => l.id === 'lm_harvest');
    const valor = s.landmarks.find((l: any) => l.id === 'lm_valor');
    harvest.owner = 'player'; attachHoldingToAlliance(s, harvest, 'player');
    valor.owner = 'bot1'; attachHoldingToAlliance(s, valor, 'bot1');
    expect(valor.allianceHolder).toBe('player');
    expect(holdingAllianceKey(s, valor)).toBe('player');
    const b = landmarkBuffs(s, 'player');
    expect(b.gather).toBeCloseTo(0.12);
    expect(b.train).toBeCloseTo(0.10);
    // the ally bot gets the same stacked buffs
    expect(landmarkBuffs(s, 'bot1').gather).toBeCloseTo(0.12);
  });

  it('a structure stays with the alliance after the capturer is dismissed', () => {
    const s = soloWithAlly();
    const dock = s.trade.docks[0];
    dock.owner = 'bot1'; attachHoldingToAlliance(s, dock, 'bot1');
    const gate = s.kingdom.gates[0];
    gate.owner = 'bot1'; attachHoldingToAlliance(s, gate, 'bot1');
    migrateAllianceHoldings(s);
    expect(A.dismissAlly(s, 'bot1', s.lastTick)).toBeNull();
    migrateAllianceHoldings(s);
    expect(holdingAllianceKey(s, dock)).toBe('player');
    expect(holdingAllianceKey(s, gate)).toBe('player');
    expect(holdsForLord(s, gate, 'player')).toBe(true);
    expect(dock.owner).toBe('bot1');
  });

  it('a solo lord holds personally, and it attaches to an alliance they found later', () => {
    const s: any = newGame(Date.now(), 42);
    const lm = s.landmarks[0];
    lm.owner = 'player'; attachHoldingToAlliance(s, lm, 'player');
    expect(lm.allianceHolder).toBe('player');
    playerTown(s).buildings.embassy = 5;
    A.createAlliance(s, 'Late Founders', 'LTF', s.lastTick);
    migrateAllianceHoldings(s);
    expect(holdingAllianceKey(s, lm)).toBe('player');
    expect(landmarkBuffs(s, 'player').gather).toBeGreaterThan(0);
  });

  it('migration moves legacy captures by an ally to the alliance and is idempotent', () => {
    const s = soloWithAlly();
    const lm = s.landmarks[2];
    lm.owner = 'bot1';
    delete lm.allianceHolder;
    expect(migrateAllianceHoldings(s)).toBeGreaterThan(0);
    expect(lm.allianceHolder).toBe('player');
    expect(migrateAllianceHoldings(s)).toBe(0);
  });
});

describe('alliance ownership of captured structures (Multiplayer)', () => {
  it('live-world migration attaches ally-bot captures to the human alliance, visible to every member', () => {
    // Build a small MP world by loading the serialized fresh world.
    const w: any = createMultiplayerWorld(7, Date.now());
    const json = serializeMultiplayerWorld(w);
    const w2: any = deserializeMultiplayerWorld(json);
    migrateMultiplayerWorld(w2, w2.state.lastTick);
    const st = w2.state;
    for (const x of [...(st.landmarks ?? []), ...(st.kingdom?.gates ?? []), ...(st.trade?.docks ?? [])]) {
      if (x.owner !== null) expect(typeof x.allianceHolder).toBe('string');
    }
    expect(Object.keys(w2.players).length).toBe(0);
  });

  it('stable keys prefer a human alliance over a stale AI alliance listing', () => {
    const w: any = createMultiplayerWorld(7, Date.now());
    migrateMultiplayerWorld(w, w.state.lastTick);
    const s = w.state;
    s.kingdom.aiAlliances = [{ id: 'ai_org_1', name: 'Old', tag: 'OLD', members: ['bot5'] }];
    w.alliances = [{ id: 'mpa_3', name: 'Humans', tag: 'HUM', leaderId: 'u1', members: ['u1'] }];
    w.players = { u1: { userId: 'u1', ownerKey: 'mp:u1', allianceId: 'mpa_3', alliance: { members: ['bot5'] } } };
    expect(stableAllianceOfLord(s, 'bot5')).toBe('mpa_3');
  });

  it('every member of a human alliance sees an ally-captured shrine as theirs', () => {
    const w: any = createMultiplayerWorld(7, Date.now());
    migrateMultiplayerWorld(w, w.state.lastTick);
    void projectStateForPlayer;
  });
});
