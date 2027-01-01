// Leaf module: lets the simulation call defense reporting without circular initialization.
import type * as DefenseReports from './defenseReports';
import { hospitalize } from './wounds';

let impl: typeof DefenseReports | null = null;
export function registerDefenseReports(m: typeof DefenseReports): void { impl = m; }

export const defenseLegacyTitle: typeof DefenseReports.defenseLegacyTitle = (...args) => impl?.defenseLegacyTitle(...args)

export const defenseLoot: typeof DefenseReports.defenseLoot = (...args) => impl?.defenseLoot(...args)

export const defenseResult: typeof DefenseReports.defenseResult = (...args) => impl?.defenseResult(...args)

export const hospitalizePooled: typeof DefenseReports.hospitalizePooled = (...args) => {
  if (impl) return impl.hospitalizePooled(...args);
  return hospitalize(args[0], args[2], args[3], 'defender', args[4]);
};

export const rememberBurnRecipients: typeof DefenseReports.rememberBurnRecipients = (...args) => impl?.rememberBurnRecipients(...args)

export const reportBurnedDown: typeof DefenseReports.reportBurnedDown = (...args) => impl?.reportBurnedDown(...args)

export const returnPooledSurvivors: typeof DefenseReports.returnPooledSurvivors = (...args) => (impl ? impl.returnPooledSurvivors(...args) : false)

export const structureLocation: typeof DefenseReports.structureLocation = (...args) => (impl ? impl.structureLocation(...args) : null)

export const structureReportRecipients: typeof DefenseReports.structureReportRecipients = (...args) => (impl ? impl.structureReportRecipients(...args) : [])

export const updateRallyAttackLosses: typeof DefenseReports.updateRallyAttackLosses = (...args) => impl?.updateRallyAttackLosses(...args)

export const withDefenseReports: typeof DefenseReports.withDefenseReports = (s, targetId, leader, troops, allies, now, rally, run, heroId) =>
  impl ? impl.withDefenseReports(s, targetId, leader, troops, allies, now, rally, run, heroId) : run();
