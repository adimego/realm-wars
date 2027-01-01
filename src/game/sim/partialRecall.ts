import { recallVassalGuard } from './vassals';
import { UNIT_IDS, UNITS, type UnitId } from '../config/units';
import type { GameState, Troops } from './types';
import { recallLandmarkGarrison, recallStronghold } from './engine';
import { recallStructureGarrison, structureById } from './territory';
import { playerAidAt, recallAllyReinforcement } from './alliances';
import { strongholdById } from './kingdom';
import { landmarksOf } from './landmarks';
import { recallPooledShare } from './defenseReports';

export type RecallKind = 'structure' | 'landmark' | 'stronghold' | 'ally' | 'vassal';

const count = (t: Troops) => UNIT_IDS.reduce((n, u) => n + (t[u] ?? 0), 0);

export function recallableTroops(s: GameState, owner: string, kind: RecallKind, id: string): Troops {
  if (kind === 'vassal') return { ...(s.towns.find((t) => t.id === id)?.vassalGuard?.find((g) => g.owner === owner)?.troops ?? {}) };
  if (kind === 'structure') return { ...(structureById(s, id)?.garrisonBy.find((g) => g.owner === owner)?.troops ?? {}) };
  if (kind === 'ally') {
    const out: Troops = {};
    if (owner === 'player') for (const aid of playerAidAt(s, id)) for (const u of UNIT_IDS) if (aid.troops[u]) out[u] = (out[u] ?? 0) + aid.troops[u]!;
    return out;
  }
  const h = kind === 'landmark' ? landmarksOf(s).find((l) => l.id === id) : strongholdById(s, id)?.sh;
  return h && h.owner === owner ? { ...h.garrison } : {};
}

function validate(selected: Troops, available: Troops): string | null {
  if (!selected || typeof selected !== 'object' || Array.isArray(selected)) return 'Choose at least one troop.';
  let total = 0;
  for (const [key, n] of Object.entries(selected)) {
    if (!(UNIT_IDS as readonly string[]).includes(key)) return 'Unknown troop type.';
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) return 'Troop counts must be non-negative whole numbers.';
    const u = key as UnitId;
    if (n > (available[u] ?? 0)) return 'Not enough ' + UNITS[u].name + ' stationed here (' + (available[u] ?? 0) + ' available).';
    total += n;
  }
  return total > 0 ? null : 'Choose at least one troop.';
}

function split(available: Troops, selected: Troops): { take: Troops; rest: Troops } {
  const take: Troops = {}, rest: Troops = {};
  for (const u of UNIT_IDS) {
    const have = available[u] ?? 0;
    const n = Math.min(have, selected[u] ?? 0);
    if (n > 0) take[u] = n;
    if (have - n > 0) rest[u] = have - n;
  }
  return { take, rest };
}

/** Recall only the selected troops. Ownership and return marches remain those of the ordinary recall. */
export function recallSelectedGarrison(s: GameState, owner: string, kind: RecallKind, id: string, selected: Troops, now: number): string | null {
  const available = recallableTroops(s, owner, kind, id);
  if (kind === 'vassal') {
    const t = s.towns.find((t) => t.id === id);
    const g = t?.vassalGuard?.find((x) => x.owner === owner);
    if (!t || !g || !count(g.troops)) return 'You have no troops stationed here.';
    const bad = validate(selected, available);
    if (bad) return bad;
    const original = g.troops;
    const index = t.vassalGuard!.indexOf(g);
    const { take, rest } = split(original, selected);
    g.troops = take;
    const err = recallVassalGuard(s, owner, id, now);
    if (err) { g.troops = original; return err; }
    if (count(rest)) { g.troops = rest; t.vassalGuard!.splice(Math.min(index, t.vassalGuard!.length), 0, g); }
    return null;
  }

  if (kind === 'structure') {
    const st = structureById(s, id);
    if (!st) return 'Structure not found.';
    const mine = st.garrisonBy.find((g) => g.owner === owner);
    if (!mine || !count(mine.troops)) return 'You have no troops stationed here.';
    const bad = validate(selected, available);
    if (bad) return bad;
    const { take, rest } = split(mine.troops, selected);
    for (const u of UNIT_IDS) if ((st.garrison[u] ?? 0) < (take[u] ?? 0)) return 'The garrison changed. Choose your troops again.';
    const original = mine.troops;
    const index = st.garrisonBy.indexOf(mine);
    mine.troops = take;
    let err: string | null;
    try { err = recallStructureGarrison(s, owner, id, now); }
    catch (e) { mine.troops = original; throw e; }
    if (err) { mine.troops = original; return err; }
    if (count(rest)) {
      mine.troops = rest;
      st.garrisonBy.splice(Math.min(index, st.garrisonBy.length), 0, mine);
    }
    return null;
  }

  if (kind === 'ally') {
    if (owner !== 'player') return 'You have no troops stationed here.';
    const aids = playerAidAt(s, id);
    if (!aids.length) return 'You have no troops stationed here.';
    const bad = validate(selected, available);
    if (bad) return bad;
    const remaining: Troops = { ...selected };
    const a = s.alliance!;
    const originalOrder = [...a.playerAid];
    const saved = aids.map((aid) => ({ aid, original: { ...aid.troops }, rest: {} as Troops }));
    for (const entry of saved) {
      const part = split(entry.aid.troops, remaining);
      entry.aid.troops = part.take;
      entry.rest = part.rest;
      for (const u of UNIT_IDS) remaining[u] = Math.max(0, (remaining[u] ?? 0) - (part.take[u] ?? 0));
    }
    const err = recallAllyReinforcement(s, id, now);
    if (err) {
      for (const entry of saved) entry.aid.troops = entry.original;
      return err;
    }
    for (const entry of saved) entry.aid.troops = entry.rest;
    a.playerAid = originalOrder.filter((aid) => !aids.includes(aid) || count(aid.troops) > 0);
    return null;
  }

  const h = kind === 'landmark' ? landmarksOf(s).find((l) => l.id === id) : strongholdById(s, id)?.sh;
  const recall = () => kind === 'landmark' ? recallLandmarkGarrison(s, owner, id, now) : recallStronghold(s, owner, id, now);
  if (!h || h.owner !== owner || !count(h.garrison)) return recall();
  const bad = validate(selected, available);
  if (bad) return bad;
  const original = h.garrison;
  const { take, rest } = split(original, selected);
  const finishLedger = kind === 'stronghold' ? recallPooledShare(s, strongholdById(s, id)!.sh, owner, take) : null;
  h.garrison = take;
  let err: string | null;
  try { err = recall(); }
  catch (e) { h.garrison = original; throw e; }
  if (err) { h.garrison = original; return err; }
  h.garrison = rest;
  finishLedger?.();
  return null;
}
