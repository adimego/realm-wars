import { allianceRank } from './allianceGenerals';
import { setAllianceGeneral } from './allianceGenerals';
import { recallArmyMarch, withdrawArmyRally, recallArmyExpedition } from './armyRecall';
import { recallVassalGuard } from './vassals';
import { recallSelectedGarrison } from './partialRecall';
// Validated bridge that lets the multiplayer server run the same engine actions Solo mode runs locally.
// The client only names an allowlisted action and passes structural arguments; the server supplies the time,
// checks ownership and runs the ordinary engine function with the acting lord bound as 'player'.
import { UNIT_IDS } from '../config/units';
import { HERO_IDS, type HeroId } from '../config/heroes';
import { ALL_GEAR_SLOTS } from '../config/heroSkills';
import type { GearSlot } from '../config/heroes';
import type { GameState, Troops } from './types';
import { cancelQueueJob, recallLandmarkGarrison, recallStronghold, type QueueKind } from './engine';
import { tradeResources, runHeroTrial } from './city';
import { startHeroTraining, recallHeroTraining } from './heroTraining';
import { postMarketListing, buyMarketListing, cancelMarketListing, setDockTariff, type ResKey } from './trade';
import { setGateTariff } from './gateTariffs';
import { upgradeHeroSkill, forgeGearToBag, upgradeBagGear, equipGear, unequipGear, swapGearBetweenHeroes } from './heroesGear';
import { relocateTown } from './relocation';
import { tooCloseToGate } from './kingdom';
import {
  requestReinforcements, dismissAllianceAlert, cancelRally, renameAlliance, sendAlliesHome, recallAllyReinforcement,
  dismissAlly, sendGift, inviteToAlliance, launchRally,
} from './alliances';
import { sendAllyResources, stationScouts, recallStationedScouts } from './scout';
import { trainScouts, cancelScoutTraining } from './trainedScouts';
import { joinAlliedRally, respondNapProposal, proposeNap, breakNap, withdrawNapProposal } from './diplomacy';
import {
  placeFortress, placeWatchpost, sendBuilders, extinguishStructure, rebuildFortress, recallStructureGarrison, demolishStructure,
  donateToTreasury, proclaimAllianceDecree, emergencyRepair, startAllianceResearch, moveFortress, cancelFortressMove,
} from './territory';
import type { AllianceResearchId } from '../config/allianceResearch';
import { claimMonarchChest } from './kingdom';
import { revokeRoyalTitle, assignRoyalTitle, activateRoyalDecree, type RoyalTitleId, type RoyalDecreeId } from './royal';
import { startMarch, heroBusy } from './engine';
import { humanRallyLeader, joinHumanAllyRally } from './mpAlliance';
import { dismissForeignAid, returnAidOnRelocation, MP_AID_PREFIX, dismissBorrowedAiAlly, sharedInviteBlock } from './mpReinforce';
import { advanceTutorial, skipTutorial, restartTutorial, finishTutorial, syncTutorialProgress, type TutorialScreen } from './tutorial';

export const MP_GATE_CLEARANCE_RELOC = 342;

type Spec = 'quote' | 'id' | 'idOrNull' | 'str' | 'int' | 'slot01' | 'num' | 'bool' | 'res' | 'tres' | 'troops' | 'hero' | 'heroOrNull'
  | 'queue' | 'gear' | 'placeKind' | 'decree' | 'title' | 'screen' | 'coord';

/** Allowlisted actions and their argument shapes. Anything not listed is rejected. */
export const GAME_ACTIONS: Record<string, Spec[]> = {
  // Stage 1: city
  cancel_queue: ['queue', 'slot01'],
  trade: ['res', 'res', 'int', 'bool'],
  market_post: ['res', 'int', 'res', 'int'],
  market_buy: ['id'],
  market_cancel: ['id'],
  dock_set_tariff: ['id', 'int'],
  gate_set_tariff: ['id', 'num'],
  // Stage 2: heroes and smithy
  upgrade_hero_skill: ['hero', 'id'],
  forge_gear: ['gear'],
  upgrade_gear: ['id'],
  equip_gear: ['hero', 'id'],
  unequip_gear: ['hero', 'gear'],
  swap_gear: ['hero', 'hero', 'gear'],
  // Stage 3: relocation
  relocate: ['coord', 'coord'],
  relocate_alliance: ['coord', 'coord'],
  // Stage 4: reinforcements
  request_reinforcements: [],
  send_allies_home: ['idOrNull'],
  recall_ally_reinforcement: ['id'],
  // Stage 5: territory
  place_structure: ['placeKind', 'coord', 'coord'],
  move_fortress: ['coord', 'coord'],
  cancel_fortress_move: [],
  send_builders: ['id'],
  extinguish_structure: ['id'],
  rebuild_fortress: [],
  recall_structure_garrison: ['id'],
  demolish_structure: ['id'],
  donate_treasury: ['tres'],
  alliance_decree: ['decree'],
  emergency_repair: ['id'],
  start_alliance_research: ['id'],
  set_alliance_general: ['id', 'bool'],
  // Stage 6: gates and landmarks
  recall_landmark_garrison: ['id'],
  recall_stronghold: ['id'],
  // Stage 7: rallies
  launch_rally: ['id', 'troops', 'heroOrNull', 'int'],
  join_allied_rally: ['id', 'troops', 'heroOrNull'],
  cancel_rally: ['id'],
  recall_army_march: ['id'],
  withdraw_army_rally: ['id'],
  recall_army_expedition: ['int'],
  recall_vassal_guard: ['id'],
  dismiss_alert: ['id'],
  // Stage 8: alliance management and diplomacy
  rename_alliance: ['str', 'str'],
  dismiss_ally: ['id'],
  send_gift: ['id'],
  invite_ally: ['id'],
  send_ally_resources: ['id'],
  propose_nap: ['id'],
  respond_alliance_join_request: ['id', 'bool'],
  declare_alliance_war: ['id'],
  dismiss_relation_alert: ['id'],
  propose_alliance_peace: ['id'],
  respond_alliance_peace: ['id', 'bool'],
  respond_nap: ['id', 'bool'],
  withdraw_nap: ['id'],
  break_nap: ['id'],
  // Stage 9: royal court
  claim_monarch_chest: [],
  royal_decree: ['id'],
  assign_title: ['title', 'id'],
  revoke_title: ['title'],
  // Stage 10: tutorial
  tutorial_advance: [],
  tutorial_skip: [],
  tutorial_restart: [],
  tutorial_finish: [],
  tutorial_sync: ['screen'],
  // Trained scouts
  train_scouts: ['int'],
  train_hero: ['hero'],
  recall_hero_training: ['hero'],
  run_hero_trial: ['int'],
  cancel_scout_training: [],
  station_scouts: ['id', 'int'],
  recall_stationed_scouts: ['id'],
};

export interface GameActionCommand { type: 'game_action'; action: string; args: unknown[] }

const RES = ['food', 'wood', 'stone', 'gold'];
const ID_RE = /^[A-Za-z0-9_:.#-]{1,80}$/;

function checkArg(spec: Spec, v: unknown): boolean {
  switch (spec) {
    case 'id': return typeof v === 'string' && ID_RE.test(v);
    case 'idOrNull': return v === null || (typeof v === 'string' && ID_RE.test(v));
    case 'str': return typeof v === 'string' && v.length <= 40;
    case 'quote': return typeof v === 'string' && v.length <= 120 && /^(land|sea)\|[A-Za-z0-9_:.#-]*\|\d+\|\d+\|\d+$/.test(v);
    case 'int': return typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= 10_000_000;
    case 'slot01': return v === 0 || v === 1;
    case 'num': return typeof v === 'number' && Number.isFinite(v);
    case 'coord': return typeof v === 'number' && Number.isFinite(v) && v >= -1000 && v <= 100_000;
    case 'bool': return typeof v === 'boolean';
    case 'res': return typeof v === 'string' && RES.includes(v);
    case 'queue': return v === 'build' || v === 'train' || v === 'research';
    case 'gear': return typeof v === 'string' && (ALL_GEAR_SLOTS as string[]).includes(v);
    case 'hero': return typeof v === 'string' && (HERO_IDS as string[]).includes(v);
    case 'heroOrNull': return v === null || (typeof v === 'string' && (HERO_IDS as string[]).includes(v));
    case 'placeKind': return v === 'fortress' || v === 'watchpost';
    case 'decree': return v === 'war' || v === 'harvest';
    case 'title': return v === 'duke' || v === 'architect' || v === 'marshal' || v === 'warden';
    case 'screen': return v === null || ['city', 'map', 'heroes', 'quests', 'reports', 'alliance'].includes(v as string);
    case 'tres': {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
      for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
        if (!['wood', 'stone', 'gold'].includes(k)) return false;
        if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0 || n > 10_000_000) return false;
      }
      return true;
    }
    case 'troops': {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
      let total = 0;
      for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
        if (!(UNIT_IDS as readonly string[]).includes(k)) return false;
        if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0 || n > 1_000_000) return false;
        total += n;
      }
      return total > 0;
    }
  }
}

export function parseGameAction(raw: unknown): { ok: true; command: GameActionCommand } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'Invalid action.' };
  const c = raw as Record<string, unknown>;
  if (c.action === 'embassy_aid') return { ok: true, command: { type: 'game_action', action: 'embassy_aid', args: [] } };
  if (typeof c.action !== 'string' || !Object.prototype.hasOwnProperty.call(GAME_ACTIONS, c.action)) return { ok: false, error: 'That action is not available in multiplayer.' };
  if (Object.keys(c).some((k) => k !== 'type' && k !== 'action' && k !== 'args')) return { ok: false, error: 'Unexpected action fields.' };
  const args = c.args === undefined ? [] : c.args;
  // Confirmed purchases include the quote shown to the player; older clients may send only the listing id.
  const recallAction = ['recall_ally_reinforcement', 'recall_structure_garrison', 'recall_landmark_garrison', 'recall_stronghold', 'recall_vassal_guard'].includes(c.action);
  const spec: Spec[] = c.action === 'market_buy' && Array.isArray(args) && args.length === 2 ? ['id', 'quote']
    : recallAction && Array.isArray(args) && args.length === 2 ? ['id', 'troops'] : GAME_ACTIONS[c.action];
  if (!Array.isArray(args) || args.length !== spec.length) return { ok: false, error: 'Invalid action arguments.' };
  for (let i = 0; i < spec.length; i++) if (!checkArg(spec[i], args[i])) return { ok: false, error: 'Invalid action arguments.' };
  return { ok: true, command: { type: 'game_action', action: c.action, args: structuredClone(args) } };
}

export interface GameActionContext {
  userId: string;
  /** Leadership-only actions are refused for non-leaders of a shared human alliance. */
  isLeader: boolean;
  inSharedAlliance: boolean;
}

const LEADER_ONLY = new Set(['rename_alliance', 'dismiss_ally', 'alliance_decree', 'demolish_structure', 'start_alliance_research', 'move_fortress', 'cancel_fortress_move', 'dock_set_tariff', 'gate_set_tariff']);

/** Runs a validated action on `s` with the acting lord bound as 'player'. Returns an error string or null. */
export function runGameAction(s: GameState, cmd: GameActionCommand, now: number, ctx: GameActionContext): string | null {
  const a = cmd.args as never[];
  const S = (i: number) => a[i] as unknown as string;
  const delegated = cmd.action === 'start_alliance_research' && allianceRank(s, 'player') === 'General';
  if (LEADER_ONLY.has(cmd.action) && ctx.inSharedAlliance && !ctx.isLeader && !delegated) return 'Only the alliance leader can do that.';
  switch (cmd.action) {
    case 'cancel_queue': return cancelQueueJob(s, S(0) as QueueKind, a[1] as unknown as 0 | 1, now);
    case 'trade': if (S(0) === S(1)) return 'Choose two different resources.'; return tradeResources(s, S(0) as keyof GameState['towns'][0]['resources'], S(1) as 'food', a[2] as unknown as number, now, a[3] as unknown as boolean);
    case 'market_post': return postMarketListing(s, 'player', S(0) as ResKey, a[1] as unknown as number, S(2) as ResKey, a[3] as unknown as number, now);
    case 'market_buy': return buyMarketListing(s, 'player', S(0), now, a.length > 1 ? S(1) : undefined);
    case 'market_cancel': return cancelMarketListing(s, 'player', S(0), now);
    case 'gate_set_tariff':
      if (ctx.inSharedAlliance && !ctx.isLeader) return 'Only the alliance leader can change this gate tariff.';
      return setGateTariff(s, 'player', S(0), a[1] as unknown as number);
    case 'dock_set_tariff': return setDockTariff(s, 'player', S(0), a[1] as unknown as number, now);
    case 'embassy_aid': return null; // Retired action from an older client or saved queue.
    case 'upgrade_hero_skill': return upgradeHeroSkill(s, S(0) as HeroId, S(1));
    case 'train_hero': return startHeroTraining(s, S(0) as HeroId, now, (st, id) => heroBusy(st, 'player', id));
    case 'recall_hero_training': return recallHeroTraining(s, S(0) as HeroId, now);
    case 'run_hero_trial': return runHeroTrial(s, a[0] as unknown as number, now).error;
    case 'forge_gear': return forgeGearToBag(s, S(0) as GearSlot);
    case 'upgrade_gear': return upgradeBagGear(s, S(0));
    case 'equip_gear': return equipGear(s, S(0) as HeroId, S(1));
    case 'unequip_gear': return unequipGear(s, S(0) as HeroId, S(1) as GearSlot);
    case 'swap_gear': return swapGearBetweenHeroes(s, S(0) as HeroId, S(1) as HeroId, S(2) as GearSlot);
    case 'relocate':
    case 'relocate_alliance': {
      const x = a[0] as unknown as number, y = a[1] as unknown as number;
      if (tooCloseToGate(x, y, 'castle', MP_GATE_CLEARANCE_RELOC)) return 'Too close to a Mountain Pass Gate. Move a bit further away.';
      const r = relocateTown(s, 'player', x, y, now, cmd.action === 'relocate_alliance');
      if (r.ok && s.multiplayer) returnAidOnRelocation(s, now);
      return r.ok ? null : r.reason;
    }
    case 'request_reinforcements': return requestReinforcements(s, now);
    case 'send_allies_home': {
      const gid = a[0] as unknown as string | null;
      if (s.multiplayer && gid !== null && gid.startsWith(MP_AID_PREFIX)) {
        return dismissForeignAid(s, gid, now) ? null : 'No allied reinforcements are stationed here.';
      }
      const foreign = s.multiplayer && gid === null ? dismissForeignAid(s, null, now) : 0;
      const err = sendAlliesHome(s, gid, now);
      return foreign > 0 ? null : err;
    }
    case 'recall_ally_reinforcement': return a.length > 1 ? recallSelectedGarrison(s, 'player', 'ally', S(0), a[1] as unknown as Troops, now) : recallAllyReinforcement(s, S(0), now);
    case 'place_structure': return S(0) === 'fortress' ? placeFortress(s, 'player', a[1] as unknown as number, a[2] as unknown as number, now) : placeWatchpost(s, 'player', a[1] as unknown as number, a[2] as unknown as number, now);
    case 'move_fortress': return moveFortress(s, 'player', a[0] as unknown as number, a[1] as unknown as number, now);
    case 'cancel_fortress_move': return cancelFortressMove(s, 'player', now);
    case 'send_builders': return sendBuilders(s, 'player', S(0), now);
    case 'extinguish_structure': return extinguishStructure(s, 'player', S(0), now);
    case 'rebuild_fortress': return rebuildFortress(s, 'player', now);
    case 'recall_structure_garrison': return a.length > 1 ? recallSelectedGarrison(s, 'player', 'structure', S(0), a[1] as unknown as Troops, now) : recallStructureGarrison(s, 'player', S(0), now);
    case 'demolish_structure': return demolishStructure(s, 'player', S(0), now);
    case 'donate_treasury': return donateToTreasury(s, 'player', a[0] as unknown as { wood?: number; stone?: number; gold?: number }, now);
    case 'alliance_decree': return proclaimAllianceDecree(s, 'player', S(0) as 'war' | 'harvest', now);
    case 'emergency_repair': return emergencyRepair(s, 'player', S(0), now);
    case 'start_alliance_research': return startAllianceResearch(s, 'player', S(0) as AllianceResearchId, now, { isLeader: !ctx.inSharedAlliance || ctx.isLeader || allianceRank(s, 'player') === 'General' });
    case 'set_alliance_general':
      if (ctx.inSharedAlliance && !ctx.isLeader) return 'Only the alliance leader can promote or demote Generals.';
      return setAllianceGeneral(s, 'player', S(0), a[1] as unknown as boolean);
    case 'recall_landmark_garrison': return a.length > 1 ? recallSelectedGarrison(s, 'player', 'landmark', S(0), a[1] as unknown as Troops, now) : recallLandmarkGarrison(s, 'player', S(0), now);
    case 'recall_stronghold': return a.length > 1 ? recallSelectedGarrison(s, 'player', 'stronghold', S(0), a[1] as unknown as Troops, now) : recallStronghold(s, 'player', S(0), now);
    case 'launch_rally': return launchRally(s, S(0), a[1] as unknown as Troops, a[2] as unknown as HeroId | null, a[3] as unknown as number, now);
    case 'join_allied_rally': {
      const leader = humanRallyLeader(s, S(0));
      if (leader) return joinHumanAllyRally(s, S(0), leader, a[1] as unknown as Troops, a[2] as unknown as HeroId | null, now,
        (st, targetId, troops, heroId, t) => startMarch(st, 'player', { kind: 'reinforce', targetId, troops, heroId }, t),
        (st, h) => heroBusy(st, 'player', h));
      return joinAlliedRally(s, S(0), a[1] as unknown as Troops, a[2] as unknown as HeroId | null, now);
    }
    case 'cancel_rally': return cancelRally(s, S(0), now);
    case 'recall_army_march': return recallArmyMarch(s, S(0), now);
    case 'withdraw_army_rally': return withdrawArmyRally(s, S(0), now);
    case 'recall_army_expedition': return recallArmyExpedition(s, a[0] as number, now);
    case 'recall_vassal_guard': return a.length > 1 ? recallSelectedGarrison(s, 'player', 'vassal', S(0), a[1] as unknown as Troops, now) : recallVassalGuard(s, 'player', S(0), now);
    case 'dismiss_alert': dismissAllianceAlert(s, S(0)); return null;
    case 'rename_alliance': return renameAlliance(s, S(0), S(1));
    case 'dismiss_ally': {
      const borrowed = s.multiplayer && !!s.alliance?.members.includes(S(0));
      const err = dismissAlly(s, S(0), now);
      if (s.multiplayer && dismissBorrowedAiAlly(s, S(0), now)) return null;
      void borrowed;
      return err;
    }
    case 'send_gift': return sendGift(s, S(0), now);
    case 'invite_ally': return (s.multiplayer ? sharedInviteBlock(s) : null) ?? inviteToAlliance(s, S(0), now);
    case 'send_ally_resources': return sendAllyResources(s, S(0), now);
    case 'respond_alliance_join_request': return respondJoinRequest(s, 'player', S(0), a[1] as unknown as boolean, now);
    case 'declare_alliance_war': return declareWar(s, 'player', S(0), now);
    case 'dismiss_relation_alert': return letIncidentGo(s, 'player', S(0), now);
    case 'propose_alliance_peace': return proposePeace(s, 'player', S(0), now);
    case 'respond_alliance_peace': return respondPeace(s, 'player', S(0), a[1] as unknown as boolean, now);
    case 'propose_nap': return proposeNap(s, 'player', S(0), now);
    case 'respond_nap': return respondNapProposal(s, S(0), a[1] as unknown as boolean, now);
    case 'withdraw_nap': return withdrawNapProposal(s, S(0), now);
    case 'break_nap': return breakNap(s, 'player', S(0), now);
    case 'claim_monarch_chest': return claimMonarchChest(s, now);
    case 'royal_decree': return activateRoyalDecree(s, 'player', S(0) as RoyalDecreeId, now);
    case 'assign_title': return assignRoyalTitle(s, 'player', S(0) as RoyalTitleId, S(1), now);
    case 'revoke_title': return revokeRoyalTitle(s, 'player', S(0) as RoyalTitleId, now);
    case 'tutorial_advance': advanceTutorial(s); syncTutorialProgress(s); return null;
    case 'tutorial_skip': skipTutorial(s); return null;
    case 'tutorial_restart': restartTutorial(s); return null;
    case 'tutorial_finish': finishTutorial(s); return null;
    case 'tutorial_sync': syncTutorialProgress(s, (a[0] ?? undefined) as TutorialScreen | undefined); return null;
  }
  switch (cmd.action) {
    case 'train_scouts': return trainScouts(s, 'player', a[0] as unknown as number, now);
    case 'cancel_scout_training': return cancelScoutTraining(s, 'player');
    case 'station_scouts': return stationScouts(s, S(0), a[1] as unknown as number, now);
    case 'recall_stationed_scouts': return recallStationedScouts(s, S(0), now);
  }
  return 'That action is not available in multiplayer.';
}

import { declareWar, letIncidentGo, proposePeace, respondPeace } from './allianceWars';
import { respondJoinRequest } from './allianceRequests';
