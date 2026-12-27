// Player-facing view of the world. Bot minds (personalities, schedules, alert habits) are
// deliberately NOT part of this view, so the UI can never reveal hidden bot behavior.
import type { GameState, Town, Node, Monster, March, Siege, Report, Hero, Quest } from './types';

export interface PublicTown {
  id: string; owner: string; name: string; x: number; y: number;
  castleLevel: number; wallLevel: number; besieged: boolean; isPlayer: boolean;
}

export interface PublicView {
  now: number;
  towns: PublicTown[];
  nodes: Node[];
  monsters: Monster[];
  marches: March[];
  sieges: Siege[];
  reports: Report[];
  heroes: Hero[];
  quests: Quest[];
  player: Town;
}

/** Map internal owner ids to anonymous public ids so bot identities/links are not exposed. */
function anon(owner: string): string { return owner === 'player' ? 'player' : 'rival'; }

export function publicView(s: GameState): PublicView {
  const townAlias = new Map<string, string>();
  s.towns.forEach((t, i) => townAlias.set(t.id, t.owner === 'player' ? 'town_player' : 'town_rival_' + i));
  const aliasTown = (id: string) => townAlias.get(id) ?? id;
  return {
    now: s.lastTick,
    towns: s.towns.map((t) => ({ id: aliasTown(t.id), owner: anon(t.owner), name: t.name, x: t.x, y: t.y, castleLevel: t.buildings.castle, wallLevel: t.buildings.walls, besieged: !!t.siegeId, isPlayer: t.owner === 'player' })),
    nodes: s.nodes,
    monsters: s.monsters,
    marches: s.marches.map((m) => ({ ...m, owner: anon(m.owner), ...(m.rallyAllies ? { rallyAllies: m.rallyAllies.map((j) => ({ ...j, owner: anon(j.owner) })) } : {}), fromTownId: aliasTown(m.fromTownId), targetId: m.targetType === 'town' ? aliasTown(m.targetId) : m.targetId })),
    sieges: s.sieges.map((g) => ({ ...g, id: 'siege', attackerMarchId: '', attacker: anon(g.attacker), targetTownId: aliasTown(g.targetTownId), relief: g.relief.map((r) => ({ ...r, owner: anon(r.owner) })) })),
    reports: s.reports,
    heroes: s.heroes,
    quests: s.quests,
    player: s.towns.find((t) => t.owner === 'player')!,
  };
}
