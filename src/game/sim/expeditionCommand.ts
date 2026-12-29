import { UNIT_IDS, type UnitId } from '../config/units';
import { HERO_IDS, type HeroId } from '../config/heroes';
import type { Troops } from './types';

export type ExpeditionCommand = { type: 'start_expedition'; stage: number; heroId: HeroId; troops: Troops };

/** Structural validation shared by the wire protocol and the authoritative simulation. */
export function parseExpeditionCommand(raw: unknown): { ok: true; command: ExpeditionCommand } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'Invalid expedition.' };
  const c = raw as Record<string, unknown>;
  if (typeof c.stage !== 'number' || !Number.isInteger(c.stage) || c.stage < 1 || c.stage > 14) return { ok: false, error: 'Unknown expedition stage.' };
  if (typeof c.heroId !== 'string' || !(HERO_IDS as readonly string[]).includes(c.heroId)) return { ok: false, error: 'Choose an unlocked hero to lead the expedition.' };
  if (!c.troops || typeof c.troops !== 'object' || Array.isArray(c.troops)) return { ok: false, error: 'Invalid troops.' };
  const troops: Troops = {};
  let total = 0;
  for (const [key, n] of Object.entries(c.troops as Record<string, unknown>)) {
    if (!(UNIT_IDS as readonly string[]).includes(key)) return { ok: false, error: 'Unknown troop type.' };
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n <= 0) return { ok: false, error: 'Troop counts must be positive whole numbers.' };
    troops[key as UnitId] = n;
    total += n;
  }
  if (total <= 0) return { ok: false, error: 'Send at least one troop with your hero.' };
  return { ok: true, command: { type: 'start_expedition', stage: c.stage, heroId: c.heroId as HeroId, troops } };
}
