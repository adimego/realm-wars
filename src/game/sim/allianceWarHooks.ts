import type { GameState, Troops } from './types';

export interface BattleHandle { [k: string]: unknown }
type Impl = {
  begin(s: GameState, targetId: string, attacker: string, now: number, troops: Troops): unknown;
  result(s: GameState, result: { atkLoss: Troops; defLoss: Troops }): void;
  status(s: GameState, b: unknown): string | null;
  finish(s: GameState, b: unknown, ok: boolean, before: string | null): void;
};
let impl: Impl | null = null;
export function registerAllianceWars(i: Impl): void { impl = i; }

export function trackAllianceBattle<T>(s: GameState, targetId: string, attacker: string, troops: Troops, now: number, run: () => T): T {
  if (!impl) return run();
  const i = impl;
  const b = i.begin(s, targetId, attacker, now, troops);
  if (!b) return run();
  const before = i.status(s, b);
  let ok = false;
  try {
    const out = run();
    ok = true;
    return out;
  } finally {
    i.finish(s, b, ok, before);
  }
}
export function trackAllianceBattleResult(s: GameState, result: { atkLoss: Troops; defLoss: Troops }): void {
  impl?.result(s, result);
}
import type { BattleHeroImpact } from './types';
export type CapturedHeroes = (atk: Troops, def: Troops) => { owner: string; impact: BattleHeroImpact }[];
export const reportHeroHook: { current: null | ((s: GameState, targetId: string, leader: string, heroId?: string | null) => CapturedHeroes) } = { current: null };
