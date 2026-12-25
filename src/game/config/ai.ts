// Hidden bot tuning. NOTHING from this file may be surfaced in the UI.
export type Personality = 'steward' | 'raider' | 'castellan' | 'claimant';

export interface PersonalityDef {
  /** Center of the wake-on-alert chance; each bot gets +/- spread. */
  wakeOnAlert: number;
  /** Relative preference weights for actions. */
  farm: number;
  hunt: number;
  build: number;
  raid: number;
  siege: number;
}

export const PERSONALITIES: Record<Personality, PersonalityDef> = {
  steward:   { wakeOnAlert: 0.18, farm: 5, hunt: 1, build: 5, raid: 0.3, siege: 0.2 },
  raider:    { wakeOnAlert: 0.50, farm: 2, hunt: 4, build: 2, raid: 4, siege: 1 },
  castellan: { wakeOnAlert: 0.70, farm: 3, hunt: 2, build: 4, raid: 1, siege: 0.5 },
  claimant:  { wakeOnAlert: 0.36, farm: 2, hunt: 2, build: 3, raid: 2, siege: 4 },
};
export const WAKE_SPREAD = 0.4;
/** Groggy delay before an alerted sleeping bot wakes, real minutes. */
export const GROGGY_MIN_REAL_MIN = 4;
export const GROGGY_MAX_REAL_MIN = 22;
