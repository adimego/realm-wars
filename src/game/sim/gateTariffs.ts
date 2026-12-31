import { holdingAllianceKey, holdsForLord } from './kingdom';
// Gate trade tariffs. Separate from army passage rules: armies still need control of gates.
import type { GameState, Res } from './types';
import { allianceKeyOf, gateById, gatesOf, type Gate } from './kingdom';
import { allianceTerritory, bootstrapTerritory } from './territory';
import type { TradeRoute } from './tradeRoutes';

export const GATE_TARIFF_DEFAULT = 2;
export const GATE_TARIFF_MIN = 0;
export const GATE_TARIFF_MAX = 5;
/** Total Dock or gate tariff deducted from one delivery. */
export const TRADE_TARIFF_CAP_PCT = 15;

export interface GateTariffState {
  owner: string;
  alliance: string | null;
  capturedAt: number | null;
  pct: number;
  collected: { wood: number; stone: number; gold: number };
}

export interface TariffCharge {
  type: 'dock' | 'gate';
  id: string;
  name: string;
  owner: string | null;
  pct: number;
  amount: number;
}

export interface RouteTariff {
  charges: TariffCharge[];
  totalPct: number;
  total: number;
  capped: boolean;
}

function currentState(s: GameState, g: Gate): GateTariffState | undefined {
  const v = s.trade?.gateTariffs?.[g.id];
  if (!v || g.owner === null) return undefined;
  if (v.capturedAt !== g.capturedAt) return undefined;
  if (v.owner !== g.owner && (v.alliance === null || v.alliance !== holdingAllianceKey(s, g))) return undefined;
  return v;
}

function ensureState(s: GameState, g: Gate, pct: number): GateTariffState {
  const existing = currentState(s, g);
  if (existing) return existing;
  const v: GateTariffState = {
    owner: g.owner!, alliance: holdingAllianceKey(s, g), capturedAt: g.capturedAt,
    pct, collected: { wood: 0, stone: 0, gold: 0 },
  };
  if (s.trade) (s.trade.gateTariffs ??= {})[g.id] = v;
  return v;
}

export function effectiveGateTariffPct(s: GameState, g: Gate): number {
  if (g.owner === null) return 0;
  const pct = currentState(s, g)?.pct ?? (!s.multiplayer ? botTariff(s, g) ?? GATE_TARIFF_DEFAULT : GATE_TARIFF_DEFAULT);
  return Number.isFinite(pct) ? Math.max(GATE_TARIFF_MIN, Math.min(GATE_TARIFF_MAX, pct)) : GATE_TARIFF_DEFAULT;
}

export function canSetGateTariff(s: GameState, actor: string, g: Gate): boolean {
  if (g.owner === null || !holdsForLord(s, g, actor)) return false;
  if (actor === 'player') {
    if (s.multiplayer) return s.mpIsAllianceLeader ?? true;
    return true;
  }
  if (!s.multiplayer) return false;
  return s.mpIsAllianceLeader === true && g.owner === actor;
}

export function setGateTariff(s: GameState, actor: string, gateId: string, pct: number): string | null {
  const g = gateById(s, gateId);
  if (!g) return 'Gate not found.';
  if (g.owner === null) return 'This gate is not held by any alliance.';
  if (!holdsForLord(s, g, actor)) return 'Your alliance does not hold this gate.';
  if (!canSetGateTariff(s, actor, g)) return 'Only the alliance leader can change this gate tariff.';
  if (!Number.isInteger(pct) || pct < GATE_TARIFF_MIN || pct > GATE_TARIFF_MAX) return 'Gate tariff must be a whole number from 0% to 5%.';
  if (!s.trade) return 'Trade is not available.';
  ensureState(s, g, pct).pct = pct;
  return null;
}

/** Charges are calculated on the goods offered; several gates share the per-delivery cap proportionally. */
export function routeGateTariff(s: GameState, route: TradeRoute, resAmount: number): RouteTariff {
  const charges: TariffCharge[] = [];
  if (route.kind === 'land') {
    for (const step of route.gates ?? []) {
      const g = gateById(s, step.id);
      if (!g) continue;
      charges.push({ type: 'gate', id: g.id, name: g.name, owner: g.owner, pct: effectiveGateTariffPct(s, g), amount: 0 });
    }
  }
  const raw = charges.reduce((n, c) => n + c.pct, 0);
  const totalPct = Math.min(TRADE_TARIFF_CAP_PCT, raw);
  for (const c of charges) {
    if (raw > TRADE_TARIFF_CAP_PCT) c.pct = c.pct * TRADE_TARIFF_CAP_PCT / raw;
  }
  // Distribute one rounded total so several small gate charges do not each incur a minimum of 1.
  const total = totalPct > 0 ? Math.max(1, Math.floor(resAmount * totalPct / 100 + 1e-9)) : 0;
  let assigned = 0, cumulative = 0;
  const paying = charges.filter((c) => c.pct > 0);
  for (let i = 0; i < paying.length; i++) {
    const c = paying[i];
    cumulative += c.pct;
    const upto = i === paying.length - 1 ? total : Math.floor(total * cumulative / totalPct + 1e-9);
    c.amount = upto - assigned;
    assigned = upto;
  }
  return { charges, totalPct, total, capped: raw > TRADE_TARIFF_CAP_PCT };
}

/** Pay only the holding alliances; no tithe multiplier applies to trade tariffs. */
export function collectGateTariffs(s: GameState, charges: TariffCharge[], res: keyof Res, now: number): void {
  for (const c of charges) {
    if (c.type !== 'gate' || c.owner === null || c.amount <= 0) continue;
    const key = allianceKeyOf(s, c.owner);
    if (!key) continue;
    let a = allianceTerritory(s, key);
    if (!a) { bootstrapTerritory(s, now); a = allianceTerritory(s, key); }
    if (!a) continue;
    const treasuryRes = res === 'food' ? 'gold' : res;
    const amount = res === 'food' ? Math.max(1, Math.round(c.amount / 2)) : c.amount;
    a.treasury[treasuryRes] += amount;
    const g = gateById(s, c.id);
    if (g && g.owner !== null && s.trade) {
      ensureState(s, g, effectiveGateTariffPct(s, g)).collected[treasuryRes] += amount;
    }
  }
}

/** Silent bot decision; stored publicly so redacted Multiplayer views show the same tariff. */
function botTariff(s: GameState, g: Gate): number | null {
  if (g.owner === null || !s.kingdom) return null;
  const ai = s.kingdom.aiAlliances.find((a) => a.members.includes(g.owner!));
  const playerAlliance = g.owner === 'player' || s.alliance?.members.includes(g.owner);
  if (playerAlliance) return null;
  const holder = ai?.founder && ai.members.includes(ai.founder) ? ai.founder : ai?.members[0] ?? g.owner;
  const bot = s.bots?.find((b) => b.id === holder);
  const town = s.towns.find((t) => t.owner === holder);
  if (!bot || town?.isHuman || holder.startsWith('mp:') || holder === 'player') return null;
  const base = bot.personality === 'steward' ? 1 : bot.personality === 'raider' ? 3 : 2;
  return Math.min(4, base + (g.kind === 'promised' ? 1 : 0));
}

export function updateBotGateTariffs(s: GameState): void {
  if (!s.trade || !s.kingdom) return;
  for (const g of gatesOf(s)) {
    if (g.owner === null || currentState(s, g)) continue;
    const pct = botTariff(s, g);
    if (pct !== null) ensureState(s, g, pct);
  }
}
