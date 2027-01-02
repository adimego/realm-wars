import { RelationAlertBanner } from './ui/AllianceRelations';
import { setHumanPresence } from './game/sim/botRoutine';
import { CASUALTY_ORDER_TEXT } from './game/sim/tierCasualties';
import { AllianceJoinMoveNotice } from './ui/AllianceJoinMoveNotice';
import { usesJoinMove } from './game/sim/relocation';
import { activeJoinMove } from './game/sim/allianceJoinMove';
import { MarchTime, RecallGarrison } from './ui/AttackGarrison';
import { holdingBenefitStatus, holdingBenefitsActive } from './game/sim/territory';
import { marketTaxRate, marketMaxPerTrade, dailyTradeLimit, maxOpenListings } from './game/config/marketplace';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { WarAlertBanner, WarAlertCards, WarAlertContext } from './ui/AllianceWarAlerts';
import { warAlerts, unreadAllianceAlertCount, visibleAllianceAlerts, visibleAllianceRallies } from './game/sim/allianceWarAlerts';
import { useWarAlertReads } from './ui/useWarAlertReads';
import { SettingsTabs } from './ui/BuildingHelp';
import { UpdatesDot } from './ui/Updates';
import { DurabilityBar } from './ui/DurabilityBar';
import { Rankings } from './ui/Rankings';
import { soloRankings } from './game/sim/rankings';
import { lordPower } from './game/sim/power';
import { TrainingArena } from './ui/TrainingArena';
import { TrialsPanel } from './ui/TrialsPanel';
import { heroTraining } from './game/sim/heroTraining';
import './index.css';
import { loadGame, saveGame, clearSave, menuPlaceholderState } from './game/save/save';
import { browserStorage } from './game/save/browserStorage';
import { CloudSaveManager } from './game/save/cloudSave';
import { getCloudBackend, emailRedirectUrl } from './game/save/supabase';
import { AccountButton, AccountModal } from './ui/AccountModal';
import { ModeSelectScreen } from './ui/ModeSelectScreen';
import { MultiplayerClient, type MpSnapshot } from './game/net/mpClient';
import { ConnectionNotice } from './ui/ConnectionNotice';
import type { PlayerCommand } from './game/sim/multiplayer';
import { MultiplayerAlliancePanel } from './ui/MultiplayerAlliance';
import { PushNotificationSettings, SoloNotificationSettings } from './ui/PushNotificationSettings';
import {
  tick, playerTown, upgradeBuilding, trainTroops, healWounded, startResearch, startMarch, recallMarch,
  unlockHero, useSpeedup, buildingCost, buildingTimeMs, researchCost, healCost, storageCap, hospitalCap,
  marchSlots, energyMax, productionPerHour,  royalBuffsFor, heroBusy, MIN,
  computeGatherCarryCapacity, gatherYield, unitCarry, selectTroopsForCarry, gatherDurationMs, troopCount, estimateHuntOutcome, type SpeedupTarget, type MarchRequest,
  constructLockReason, constructCastleReq, researchLockReason, researchQueueLockReason, projectedBuilding, projectedResearch, buildQueueLockReason, cancelQueueJob, researchTimeMs,
  landmarkBuffs, landmarkDef, landmarkDefenders, landmarkTreasuryIncome, estimateLandmarkCapture,
  troopCountOf, LANDMARK_TIER_NAMES,
} from './game/sim/engine';
import { unreadReports, markReportsSeen } from './game/sim/reports';
import { ExpeditionPanel } from './ui/Expeditions';
import { ArmyScreen } from './ui/ArmyScreen';
import { MarketplaceBoard } from './ui/MarketplaceBoard';
import { allianceResearchLevels } from './game/sim/territory';
import { allianceKeyOf as allianceKeyOfViewer } from './game/sim/kingdom';
import { allianceTreasuryIncomeMult } from './game/config/allianceResearch';
import { expeditionReady } from './game/sim/expeditions';
import { chapterViews, claimChapterObjective, claimChapterChest, claimableChapterCount, type ChapterReward } from './game/sim/chapters';
import { grantChapterXp } from './game/sim/engine';
import { bestHuntSquad, bestAttackSquad, findNearestNode, findNearestMonster, energyTiming } from './game/sim/qol';
import {
  getBuildingUpgradeEffects, tradeResources, marketRate, marketReceive, marketTradeAmount, warehouseProtection,
  incomingThreats, watchtowerIntelLabel, watchtowerThreatIntel, watchtowerNextIntel, barracksTrainSpeedBonus, academyResearchSpeedBonus, smithyDiscount,
  getResearchUpgradeEffects, embassyGarrisonCap,
  unitUnlocked, unitLockText, isSiegeUnit, siegeTrainSpeedBonus, tavernRewardBonusAt, watchtowerDefenseAt, monumentPowerBonus, trialStagesAt,
} from './game/sim/city';
import {
  syncTutorialProgress, advanceTutorial, skipTutorial, restartTutorial, finishTutorial, tutorialNextAvailable, stepOneIsBarracks,
  nearestResourceNode, nearestTier1Monster, TUTORIAL_STEPS, TUTORIAL_REWARD,
} from './game/sim/tutorial';
import type { GameState, Troops, MarchKind, Node, Landmark, Report } from './game/sim/types';
import { BUILDINGS, BUILDING_IDS, type BuildingId } from './game/config/buildings';
import { UNITS, UNIT_IDS, UNIT_CLASS_NAMES, unitsOfClass, type UnitId, type UnitClass } from './game/config/units';
import { storageAtLevel, warehouseStorageAt } from './game/config/progression';
import { HEROES, RESEARCH, RESEARCH_BRANCHES, researchInBranch, heroXpForLevel, type HeroId, type ResearchId, type ResearchBranch } from './game/config/heroes';
import { researchCarryMult, researchProductionMult, rlvl } from './game/config/research';
import { NODE_NAMES, MARCH, MONSTER_BY_KIND, MONSTER_TIER_NAMES, tierForLevel } from './game/config/world';
import { HeroSkills, HeroGearSlots, GearBag, HeroPowerLine } from './ui/HeroGear';
import { botHeroOf, botHeroSummary, cityHeroBonus } from './game/sim/engine';
import { asset, RES_ICON, CREDITS, NODE_ART, LANDMARK_ART, monsterArt, castleTierArt } from './ui/assets';
import { fmt, dur, clock } from './ui/format';
import { BattleBreakdown, reportHasDetail } from './ui/BattleReport';
import { castleVisualTier, nextCastleTier } from './game/sim/castleTier';
import { installAudioUnlock, isSfxEnabled, toggleSfx, onSfxChange, playClick, playCoin, playBuild, playHorn, playVictory, playDefeat } from './ui/sfx';
import { AllianceEmbassy, CastleDiplomacy, RallyLauncher, AllyAidStatus, RequestReinforcementsButton, RallyCards, AllianceAlertsList, type FocusMap } from './ui/Alliance';
import { embassyRallyCap, embassyBonusContribution, embassyPercent, EMBASSY_ALLIANCE_BONUS_CAP } from './game/sim/embassy';
import { embassyGarrisonPop } from './game/sim/alliances';
import { allianceEmbassyBonus } from './game/sim/territory';
import { isAlly, landmarkHeldByAlly, allianceTag, rallyTargetInfo } from './game/sim/alliances';
import { PixiWorldMap, type PixiWorldMapHandle, type RelocateView, type PlaceView } from './ui/PixiWorldMap';
import { TerritoryPanel, TerritoryPlaceBanner, placeHere, territoryPickCheck, type PlaceMode, type PlaceChoice } from './ui/Territory';
import { territoryPreview } from './ui/pixi/territoryBorders';
import { nearestConnected, WATCHPOST_RADIUS, FORTRESS_RADIUS, connectedStructures, activeBreaches, structureById } from './game/sim/territory';
import { zoneAt, relocationBlockReason, canRelocateTo, relocateTown, relocationZones, zoneLabel, zoneCenter } from './game/sim/engine';
import { KingdomOverview, PalaceEventHud, PalaceEventPanel, RoyalCourtPanel, RoyalBadge, StrongholdPanel, GateBlockNotice, PalacePreviewSettings } from './ui/Kingdom';
import { palaceLockReason } from './game/sim/engine';
import { ProfileOverlay, LordLink, AllianceLink, HolderLinks, type ProfileRef, type ProfileNav } from './ui/Profiles';
import { allianceRefOf } from './game/sim/profiles';
import { AllianceScreen, allianceAttentionCount, type AllianceSubTab } from './ui/AllianceScreen';
import { isScoutReport, type ScoutIntel } from './game/sim/scout';
import { ScoutContext, useScoutSender, useScoutUi, friendlyScoutTarget } from './ui/ScoutContext';
import { ScoutTrainingCard, ScoutPicker } from './ui/Scouts';

type Screen = 'city' | 'map' | 'army' | 'heroes' | 'quests' | 'reports' | 'alliance';
type Panel =
  | { kind: 'building'; id: BuildingId }
  | { kind: 'credits' }
  | { kind: 'settings' }
  | { kind: 'rankings' }
  | { kind: 'march'; targetId: string; targetType: 'node' | 'monster' | 'town' }
  | { kind: 'landmark'; id: string }
  | { kind: 'stronghold'; id: string }
  | { kind: 'territory'; id: string }
  | { kind: 'palaceEvent' }
  | { kind: 'speedups' }
  | null;

const RES = ['food', 'wood', 'stone', 'gold'] as const;

export default function App() {
  // Central login & mode select on startup; Solo Kingdom keeps the existing single-player game.
  const [mode, setMode] = useState<'menu' | 'solo' | 'multiplayer'>('menu');
  const modeRef = useRef<'menu' | 'solo' | 'multiplayer'>('menu');
  modeRef.current = mode;
  // The Solo game is loaded (and its offline time caught up) only when it is needed: when the player
  // enters Solo Kingdom, or when cloud sync has to compare or upload it. The start menu shows first.
  const [soloState, setSoloState] = useState<GameState>(menuPlaceholderState);
  const soloStateRef = useRef(soloState);
  soloStateRef.current = soloState;
  const soloLoadedRef = useRef(false);
  const soloLoadedAtRef = useRef(0);
  const ensureSoloLoaded = (): GameState => {
    if (!soloLoadedRef.current) {
      soloLoadedRef.current = true;
      const loaded = loadGame(browserStorage(), Date.now()).state;
      soloLoadedAtRef.current = Date.now();
      soloStateRef.current = loaded;
      setSoloState(loaded);
    }
    return soloStateRef.current;
  };
  const [mpSnap, setMpSnap] = useState<MpSnapshot | null>(null);
  const mpClientRef = useRef<MultiplayerClient | null>(null);
  const [renameInput, setRenameInput] = useState('');
  const isMp = mode === 'multiplayer';
  const state: GameState = isMp && mpSnap?.state ? mpSnap.state : soloState;
  const stateRef = useRef(state);
  stateRef.current = state;
  const [, force] = useState(0);
  const [screen, setScreen] = useState<Screen>('city');
  const [allianceSub, setAllianceSub] = useState<AllianceSubTab>('members');
  const [focusRallyId, setFocusRallyId] = useState<string | null>(null);
  const [allianceNavToken, setAllianceNavToken] = useState(0);
  const [panel, setPanel] = useState<Panel>(null);
  const [scoutPick, setScoutPick] = useState<{ targetId: string; message?: string } | null>(null);
  const [reloc, setReloc] = useState<RelocateMode>({ active: false, pick: null });
  const [placeMode, setPlaceMode] = useState<PlaceMode>({ active: false, kind: 'watchpost', pick: null });
  const startPlace = (kind: PlaceChoice) => { setPanel(null); setReloc({ active: false, pick: null }); setScreen('map'); screenRef.current = 'map'; setPlaceMode({ active: true, kind: kind === 'move' ? 'fortress' : kind, pick: null, moving: kind === 'move' });
    if (kind === 'move') { const f = state.territory?.alliances.find((a) => a.allianceKey === 'player')?.structures.find((st) => st.kind === 'fortress'); if (f) setFocusReq((q) => ({ x: f.x, y: f.y, n: (q?.n ?? 0) + 1 })); } };
  const [relocReq, setRelocReq] = useState<{ zone: number; n: number } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const notifyRef = useRef<(msg: string) => void>(() => {});
  const cloudRef = useRef<CloudSaveManager | null>(null);
  if (!cloudRef.current) {
    cloudRef.current = new CloudSaveManager({
      backend: getCloudBackend(),
      storage: browserStorage(),
      getState: () => ensureSoloLoaded(),
      applyState: (st) => { soloLoadedRef.current = true; soloLoadedAtRef.current = Date.now(); soloStateRef.current = st; setSoloState(st); },
      isSoloLoaded: () => soloLoadedRef.current,
      notify: (msg) => notifyRef.current(msg),
      redirectTo: emailRedirectUrl,
    });
  }
  const cloud = cloudRef.current;
  const [now, setNow] = useState(Date.now());
  // Multiplayer reports viewed locally, kept hidden while the server records them as seen.
  const mpReportReads = useRef<{ client: MultiplayerClient; ids: Set<string>; sent: Set<string>; pending: boolean; retryAt: number } | null>(null);
  const [focusReq, setFocusReq] = useState<{ x: number; y: number; n: number } | null>(null);
  const openAlliance = (sub: AllianceSubTab = 'members', rallyId: string | null = null) => {
    setPanel(null);
    setAllianceSub(sub);
    setFocusRallyId(rallyId);
    setAllianceNavToken((n) => n + 1);
    setScreen('alliance'); screenRef.current = 'alliance';
  };
  const openMapTarget = (id: string) => {
    const st = stateRef.current;
    if ((st.landmarks ?? []).some((l) => l.id === id)) setPanel({ kind: 'landmark', id });
    else if ((st.kingdom && (st.kingdom.gates.some((g) => g.id === id) || st.kingdom.towers.some((g) => g.id === id))) || (st.trade?.docks ?? []).some((d) => d.id === id)) setPanel({ kind: 'stronghold', id });
    else if (st.towns.some((t) => t.id === id)) setPanel({ kind: 'march', targetId: id, targetType: 'town' });
  };
  const focusAllianceTarget: FocusMap = (x, y, id) => {
    setPanel(null);
    setScreen('map'); screenRef.current = 'map';
    setFocusReq((f) => ({ x, y, n: (f?.n ?? 0) + 1 }));
    if (id) setMapHighlight((h) => ({ id, n: (h?.n ?? 0) + 1 }));
  };
  const [profileStack, setProfileStack] = useState<ProfileRef[]>([]);
  const profileNav = { open: (ref: ProfileRef) => setProfileStack([ref]) };
  const [detail, setDetail] = useState<(typeof RES)[number] | 'energy' | null>(null);
  const [mapHighlight, setMapHighlight] = useState<{ id: string; n: number } | null>(null);
  const showGate = (gateId: string) => {
    const g = stateRef.current.kingdom?.gates.find((x) => x.id === gateId);
    setPanel(null);
    setScreen('map'); screenRef.current = 'map';
    if (g) { setFocusReq((f) => ({ x: g.x, y: g.y, n: (f?.n ?? 0) + 1 })); setMapHighlight((h) => ({ id: g.id, n: (h?.n ?? 0) + 1 })); }
  };
  const [activityOpen, setActivityOpen] = useState<boolean>(() => typeof window !== 'undefined' && window.innerWidth > 900 && window.innerHeight > 520);
  const screenRef = useRef<Screen>('city');
  screenRef.current = screen;
  const [sfxOn, setSfxOn] = useState<boolean>(() => isSfxEnabled());
  useEffect(() => {
    const off = installAudioUnlock();
    const unsub = onSfxChange(setSfxOn);
    const onClick = (e: Event) => {
      const t = e.target as HTMLElement | null;
      if (t && t.closest && t.closest('button, .tab, [role=button]')) playClick();
    };
    document.addEventListener('click', onClick, true);
    return () => { off(); unsub(); document.removeEventListener('click', onClick, true); };
  }, []);
  // Victory / defeat cue when a new battle outcome report arrives.
  const lastReportId = useRef<string | null>(state.reports[0]?.id ?? null);
  useEffect(() => {
    const newest = state.reports[0];
    if (!newest || newest.id === lastReportId.current) return;
    const fresh = [];
    for (const r of state.reports) { if (r.id === lastReportId.current) break; fresh.push(r); }
    lastReportId.current = newest.id;
    const outcome = fresh.find((r) => r.win !== undefined && (r.kind === 'battle' || r.kind === 'hunt' || r.kind === 'siege'));
    if (outcome) { if (outcome.win) playVictory(); else playDefeat(); }
  }, [state.reports]);
  // Build / research completion cue.
  const prevJobs = useRef<string>('');
  useEffect(() => {
    const pt = playerTown(state);
    const sig = pt.buildQueue.map((j) => j.building + j.toLevel).join(',') + '|' + pt.researchQueue.map((j) => j.research + j.toLevel).join(',');
    if (prevJobs.current && prevJobs.current !== sig) {
      const before = prevJobs.current.split('|').flatMap((x) => x.split(',')).filter(Boolean);
      const after = new Set(sig.split('|').flatMap((x) => x.split(',')).filter(Boolean));
      if (before.some((j) => !after.has(j))) playBuild();
    }
    prevJobs.current = sig;
  });

  const notify = useCallback((msg: string | null) => {
    if (!msg) return;
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 2600);
  }, []);
  notifyRef.current = (msg) => notify(msg);

  // simulation loop
  useEffect(() => {
    const soloPresence = (online: boolean) => {
      const s = stateRef.current;
      if (s.multiplayer) return;
      const previous = s.botHumanPresence?.find((p) => p.owner === 'player');
      if (online) {
        if (!previous || !previous.online || s.lastTick - previous.seenAt >= 60_000) setHumanPresence(s, 'player', s.lastTick, true);
      } else if (!previous || previous.online) {
        setHumanPresence(s, 'player', s.lastTick, false);
      }
    };
    const iv = window.setInterval(() => {
      const t = Date.now();
      if (modeRef.current !== 'solo') { soloPresence(false); setNow(t); return; }
      // Apply visibility to the upcoming simulation tick before advancing it.
      soloPresence(document.visibilityState !== 'hidden');
      tick(stateRef.current, t);
      soloPresence(document.visibilityState !== 'hidden');
      syncTutorialProgress(stateRef.current, screenRef.current);
      setNow(t);
      force((x) => x + 1);
    }, 500);
    const save = window.setInterval(() => { if (modeRef.current !== 'solo') return; saveGame(browserStorage(), soloStateRef.current); cloud.markDirty(); }, 5000);
    const onHide = () => {
      if (modeRef.current !== 'solo') return;
      setHumanPresence(soloStateRef.current, 'player', soloStateRef.current.lastTick, false);
      saveGame(browserStorage(), soloStateRef.current); cloud.markDirty();
    };
    const onVis = () => { if (document.visibilityState === 'hidden') { onHide(); cloud.flush(); } };
    const onPageHide = () => { onHide(); cloud.flush(); };
    const onOnline = () => cloud.onOnline();
    window.addEventListener('beforeunload', onHide);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVis);
    void cloud.start();
    return () => { mpClientRef.current?.disconnect(); clearInterval(iv); clearInterval(save); window.removeEventListener('beforeunload', onHide); window.removeEventListener('pagehide', onPageHide); window.removeEventListener('online', onOnline); document.removeEventListener('visibilitychange', onVis); };
  }, [cloud]);

  const sendMpCommand = useCallback((command: PlayerCommand, okMsg?: string) => {
    const client = mpClientRef.current;
    if (!client) {
      const error = 'Not connected to the Multiplayer Realm.';
      notify(error);
      return Promise.resolve({ ok: false as const, error });
    }
    return client.sendCommand(command).catch(() => ({ ok: false as const, error: 'Could not send the action. Check your connection and try again.' })).then((res) => {
      if (!res.ok) notify(res.error || 'The action could not be completed.');
      else if (okMsg) notify(okMsg);
      return res;
    });
  }, [notify]);

  const act = useCallback((fn: (s: GameState, now: number) => string | null, okMsg?: string, mp?: PlayerCommand) => {
    if (modeRef.current === 'multiplayer') {
      if (mp) {
        sendMpCommand(mp, okMsg);
        return null;
      }
      notify('That action is Solo-only for now.');
      return 'Solo-only';
    }
    const t = Date.now();
    tick(soloStateRef.current, t);
    const err = fn(soloStateRef.current, t);
    if (err) notify(err); else if (okMsg) notify(okMsg);
    syncTutorialProgress(soloStateRef.current, screenRef.current);
    saveGame(browserStorage(), soloStateRef.current); cloud.markDirty();
    force((x) => x + 1);
    return err;
  }, [notify, cloud, sendMpCommand]);

  const dispatchAction = useCallback((command: PlayerCommand, soloFn: (s: GameState, now: number) => string | null, okMsg?: string): string | null => {
    if (modeRef.current === 'multiplayer') {
      sendMpCommand(command, okMsg);
      return null;
    }
    return act(soloFn, okMsg);
  }, [act, sendMpCommand]);

  const leaveMultiplayerToMenu = useCallback(() => {
    mpClientRef.current?.disconnect();
    mpClientRef.current = null;
    setMpSnap(null);
    setPanel(null);
    setAccountOpen(false);
    setMode('menu');
    modeRef.current = 'menu';
  }, []);

  const enterMultiplayer = useCallback((serverUrl: string) => {
    mpClientRef.current?.disconnect();
    const userEmail = cloud.getSnapshot().user?.email ?? undefined;
    const defaultName = userEmail ? userEmail.split('@')[0].slice(0, 24) : undefined;
    const client = new MultiplayerClient({
      serverUrl,
      getAccessToken: () => cloud.getAccessToken(),
      getConnectionToken: () => cloud.getConnectionToken(),
      refreshAccessToken: () => cloud.getConnectionToken(true),
      lordName: defaultName,
      onUpdate: (snap) => {
        setMpSnap(snap);
        if (snap.serverTime) setNow(snap.serverTime);
      },
    });
    mpClientRef.current = client;
    setMpSnap(client.getSnapshot());
    setScreen('city'); screenRef.current = 'city';
    setPanel(null);
    setMode('multiplayer'); modeRef.current = 'multiplayer';
    client.start();
  }, [cloud]);

  const p = playerTown(state);
  const reportReads = mpReportReads.current;
  const unreadList = unreadReports(state).filter((r) =>
    !(isMp && reportReads && reportReads.client === mpClientRef.current && reportReads.ids.has(r.id)));
  const unreadCount = unreadList.length;
  const unclaimed = claimableChapterCount(state);
  const threats = incomingThreats(state);

  // Reports that arrive while the player is viewing the Reports screen count as read (and stay read after reload).
  useEffect(() => {
    if (modeRef.current === 'solo' && screen === 'reports' && markReportsSeen(soloStateRef.current)) {
      saveGame(browserStorage(), soloStateRef.current);
      cloud.markDirty();
      force((x) => x + 1);
    }
    if (modeRef.current !== 'multiplayer') return;
    const client = mpClientRef.current;
    if (!client) return;
    let reads = mpReportReads.current;
    if (!reads || reads.client !== client) {
      reads = { client, ids: new Set<string>(), sent: new Set<string>(), pending: false, retryAt: 0 };
      mpReportReads.current = reads;
    }
    const snap = client.getSnapshot();
    if (!snap.state) return;
    const unread = unreadReports(snap.state);
    let changed = false;
    if (screen === 'reports') {
      for (const r of unread) {
        if (!reads.ids.has(r.id)) { reads.ids.add(r.id); changed = true; }
      }
    }
    if (changed) force((x) => x + 1);
    // The server is authoritative once it confirms; forget local tracking for confirmed or removed reports.
    const unreadIds = new Set(unread.map((r) => r.id));
    for (const id of reads.ids) {
      if (!unreadIds.has(id)) { reads.ids.delete(id); reads.sent.delete(id); }
    }
    if (reads.pending || snap.status !== 'connected' || Date.now() < reads.retryAt) return;
    const current = reads;
    const ids = unread.filter((r) => current.ids.has(r.id) && !current.sent.has(r.id)).slice(0, 100).map((r) => r.id);
    if (!ids.length) return;
    current.pending = true;
    for (const id of ids) current.sent.add(id);
    void client.sendCommand({ type: 'mark_reports_seen', reportIds: ids }).then((res) => {
      current.pending = false;
      if (!res.ok) {
        for (const id of ids) current.sent.delete(id);
        current.retryAt = Date.now() + 5000;
      }
      if (mpClientRef.current === client) force((x) => x + 1);
    });
  });

  const alertReads = useWarAlertReads({
    mode, state, soloState: soloStateRef, client: mpClientRef,
    saveSolo: () => { saveGame(browserStorage(), soloStateRef.current); cloud.markDirty(); },
    rerender: () => force((x) => x + 1),
  });

  const tut = state.tutorial;
  const tutOn = !!tut?.active;
  const cityHighlight: BuildingId | null = tutOn && (tut.step === 1 || tut.step === 2) ? 'barracks' : null;
  const tutNode = tutOn && tut.step === 4 ? nearestResourceNode(state) : null;
  const tutMonster = tutOn && tut.step === 5 ? nearestTier1Monster(state) : null;
  const mapHighlightId = tutNode?.id ?? tutMonster?.id ?? null;
  const navHighlight: Screen[] = !tutOn ? []
    : tut.step === 3 ? ['map']
    : (tut.step === 1 || tut.step === 2) && screen !== 'city' ? ['city']
    : (tut.step === 4 || tut.step === 5) && screen !== 'map' ? ['map']
    : tut.step === 6 ? ['heroes', 'quests'] : [];
  const focusTutorialTarget = () => {
    const tgt = tutNode ?? tutMonster;
    if (tgt) setFocusReq((f) => ({ x: tgt.x, y: tgt.y, n: (f?.n ?? 0) + 1 }));
  };
  const tutorialAction = (fn: (st: GameState) => void, mp?: PlayerCommand) => {
    if (modeRef.current === 'multiplayer') {
      if (mp) sendMpCommand(mp);
      return;
    }
    fn(stateRef.current);
    syncTutorialProgress(stateRef.current, screenRef.current);
    saveGame(browserStorage(), stateRef.current); cloud.markDirty();
    force((x) => x + 1);
  };

  if (mode === 'menu') {
    return (
      <ModeSelectScreen
        manager={cloud}
        enterSolo={() => {
          const t = Date.now();
          ensureSoloLoaded();
          // A game loaded moments ago is already caught up to now.
          if (t - soloLoadedAtRef.current > 1000) tick(soloStateRef.current, t);
          setNow(t);
          setMode('solo'); modeRef.current = 'solo';
        }}
        enterMultiplayer={enterMultiplayer}
      />
    );
  }

  if (isMp && !mpSnap?.state) {
    const statusLabel =
      mpSnap?.status === 'error' ? 'Connection error'
      : mpSnap?.status === 'reconnecting' ? 'Reconnecting to Multiplayer Realm…'
      : 'Connecting to Multiplayer Realm…';
    return (
      <div className="mode-screen">
        <div className="mode-wrap" style={{ maxWidth: 460 }}>
          <section className="mode-card" style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="mode-choice-icon" aria-hidden="true">🌍</div>
            <h2 style={{ margin: 0 }}>{statusLabel}</h2>
            <div className="muted mode-small">{mpSnap?.serverUrl}</div>
            {mpSnap?.error && <div className="account-note err" role="alert">{mpSnap.error}</div>}
            <div className="row" style={{ justifyContent: 'center', gap: 10 }}>
              <button type="button" className="btn gold" onClick={() => {
                if (mpClientRef.current) mpClientRef.current.retry();
                else if (mpSnap) enterMultiplayer(mpSnap.serverUrl);
              }}>Retry</button>
              <button type="button" className="btn" onClick={leaveMultiplayerToMenu}>🏠 Back to Main Menu</button>
            </div>
          </section>
        </div>
      </div>
    );
  }

  const warAlertNav = {
    openRally: (id: string | null) => { setProfileStack([]); openAlliance('rallies', id); },
    focusMap: (x: number, y: number, id: string | null) => {
      setProfileStack([]);
      const mine = isMp ? state.towns.find((t) => t.owner === 'player') : undefined;
      focusAllianceTarget(x, y, mine && id === state.mpTownId ? mine.id : id);
    },
    openReports: () => { setPanel(null); setProfileStack([]); setScreen('reports'); screenRef.current = 'reports'; },
    state: alertReads.view,
    markRead: alertReads.markRead,
  };
  return (
    <ScoutContext.Provider value={{ dispatch: isMp ? dispatchAction : null, share: isMp ? (reportId) => sendMpCommand({ type: 'share_scout_report', reportId }, '🔭 Scout report shared with your alliance') : null, openPicker: (targetId, message) => setScoutPick({ targetId, message }) }}>
    {scoutPick && state && <ScoutPicker s={state} targetId={scoutPick.targetId} message={scoutPick.message} close={() => setScoutPick(null)} act={act} />}
    <WarAlertContext.Provider value={warAlertNav}>
    <div className="app">
      {isMp && <ConnectionNotice snap={mpSnap} retry={() => mpClientRef.current?.retry()} />}
      <div className="topbar">
        <span className="brand">Realm Wars</span>
        {isMp && (
          <span
            className="mp-pill"
            role="status"
            title={mpSnap?.serverUrl}
            style={{
              fontSize: 12,
              padding: '3px 8px',
              borderRadius: 999,
              background: mpSnap?.status === 'connected' ? 'rgba(46, 204, 113, 0.18)' : 'rgba(241, 196, 15, 0.2)',
              border: '1px solid ' + (mpSnap?.status === 'connected' ? 'rgba(46, 204, 113, 0.5)' : 'rgba(241, 196, 15, 0.5)'),
              whiteSpace: 'nowrap',
            }}
          >
            {mpSnap?.status === 'connected'
              ? `🟢 Live · ${mpSnap.onlineCount} online`
              : mpSnap?.status === 'reconnecting'
              ? '🟡 Reconnecting…'
              : '🔴 Offline'}
          </span>
        )}
        {RES.map((k) => (
          <button type="button" className="res" key={k} onClick={() => setDetail(k)} aria-label={k + ' details'} title={`${k}: ${Math.floor(p.resources[k])} / ${storageCap(p)} (+${Math.round(productionPerHour(p, k) * state.speed)}/h)`.replace('\u007f', '')}>
            <img src={asset(RES_ICON[k])} alt={k} />
            <span>{fmt(p.resources[k])}<small>+{fmt(productionPerHour(p, k) * state.speed * (1 + cityHeroBonus(state, 'player').production) * (1 + landmarkBuffs(state, 'player').production + royalBuffsFor(state, 'player').production))}/h</small></span>
          </button>
        ))}
        <button type="button" className="res hud-energy" onClick={() => setDetail('energy')} aria-label="Energy details" title="Hero energy (used for hunts)">
          <span className="hud-glyph" style={{ fontSize: 18 }}>⚡</span>
          <span>{Math.floor(state.energy)}/{energyMax(state)}<small>energy</small></span>
        </button>
        <button type="button" className="res hud-power" onClick={() => setPanel({ kind: 'rankings' })} aria-label="Power and rankings" title="Power: all your healthy troops, buildings, research and heroes">
          <span className="hud-glyph" style={{ fontSize: 18 }}>⚔️</span>
          <span>{fmt(lordPower(state, 'player'))}<small>power</small></span>
        </button>
        <div className="spacer" />
        {threats.length > 0 && (
          <button className="iconbtn threat-badge" title="Enemy march inbound" onClick={() => { setScreen('city'); setPanel({ kind: 'building', id: 'watchtower' }); }}>
            ⚠️ {threats.length}<small> incoming</small>
          </button>
        )}
        <button className="iconbtn" onClick={() => setPanel({ kind: 'speedups' })} title="Speedups (earned in play)">⏩ {state.speedups}m</button>
        <button className="iconbtn sfx-toggle" onClick={() => toggleSfx()} title={sfxOn ? 'Sound: On (tap to mute)' : 'Sound: Off (tap to unmute)'} aria-label={sfxOn ? 'Sound: On' : 'Sound: Off'} aria-pressed={sfxOn}>{sfxOn ? '🔊' : '🔇'}</button>
        <AccountButton manager={cloud} open={() => setAccountOpen(true)} />
        <button className="iconbtn settings-menu-btn" onClick={() => setPanel({ kind: 'settings' })} title="Settings">☰<UpdatesDot /></button>
      </div>
      <div className="stage">
        {screen === 'city' && <CityView s={state} now={now} open={(id) => setPanel({ kind: 'building', id })} highlight={cityHighlight} threat={threats.length > 0} />}
        {screen === 'map' && <MapView s={state} now={now} openTarget={(targetId, targetType) => setPanel(targetType === 'landmark' ? { kind: 'landmark', id: targetId } : targetType === 'gate' || targetType === 'tower' || targetType === 'dock' ? { kind: 'stronghold', id: targetId } : targetType === 'territory' ? { kind: 'territory', id: targetId } : { kind: 'march', targetId, targetType: targetType as 'node' | 'monster' | 'town' })} act={act} dispatchAction={dispatchAction} highlightId={mapHighlight?.id ?? mapHighlightId} focusReq={focusReq} reloc={reloc} setReloc={setReloc} relocFocus={relocReq} placeMode={placeMode} setPlaceMode={setPlaceMode} requestRelocZone={setRelocReq} />}
        {screen === 'army' && <ArmyScreen s={state} now={now} act={act} />}
        {screen === 'heroes' && <HeroesScreen s={state} act={act} dispatchAction={dispatchAction} />}
        {screen === 'quests' && <QuestsScreen s={state} dispatchAction={dispatchAction} />}
        {screen === 'reports' && <ReportsScreen s={state} now={now} act={act}
          jump={(x, y, id, open) => { focusAllianceTarget(x, y, id); if (open && id) openMapTarget(id); }} />}
        {screen === 'alliance' && (isMp
          ? <MultiplayerAlliancePanel s={state} now={now} alliances={mpSnap?.alliances ?? []} chat={mpSnap?.allianceChat ?? []} sendCommand={sendMpCommand} act={act} onPlaceTerritory={startPlace}
            jump={(x, y, id, open) => {
              const mine = state.towns.find((t) => t.owner === 'player');
              const known = !!id && (state.towns.some((t) => t.id === id) || (state.landmarks ?? []).some((l) => l.id === id) || !!state.kingdom?.gates.some((g) => g.id === id) || !!state.kingdom?.towers.some((g) => g.id === id));
              const resolved = known ? id : mine && id && id === state.mpTownId ? mine.id : null;
              focusAllianceTarget(x, y, resolved); if (open && resolved) openMapTarget(resolved);
            }}
            renderReport={(intel, jump) => <ScoutReportCard intel={intel} now={now} act={act} jump={jump} shared s={state} />}
          navigation={allianceNavToken === 0 ? undefined : { sub: allianceSub, rallyId: focusRallyId, token: allianceNavToken }} />
          : <AllianceScreen s={state} now={now} act={act} focusMap={focusAllianceTarget} sub={allianceSub} setSub={setAllianceSub} focusRallyId={focusRallyId} nav={profileNav} onPlaceTerritory={startPlace}
            goCity={() => { setScreen('city'); screenRef.current = 'city'; setPanel(null); }}
            browseTargets={() => { setScreen('map'); screenRef.current = 'map'; setPanel(null); }}
            reinforce={(townId) => { const t = state.towns.find((x) => x.id === townId); if (t) focusAllianceTarget(t.x, t.y, t.id); openMapTarget(townId); }} />)}
        {tutOn && !panel && (
          <TutorialBanner
            s={state} screen={screen}
            onNext={() => tutorialAction(advanceTutorial, { type: 'game_action', action: 'tutorial_advance', args: [] })}
            onSkip={() => tutorialAction(skipTutorial, { type: 'game_action', action: 'tutorial_skip', args: [] })}
            onFocus={focusTutorialTarget}
            canFocus={!!(tutNode ?? tutMonster) && screen === 'map'}
            onFinish={() => {
              let granted = false;
              tutorialAction((st) => { granted = finishTutorial(st); }, { type: 'game_action', action: 'tutorial_finish', args: [] });
              notify(granted ? `🎁 Starter Gift claimed: +${TUTORIAL_REWARD.food} food, +${TUTORIAL_REWARD.wood} wood, +${TUTORIAL_REWARD.stone} stone, +${TUTORIAL_REWARD.gold} gold, +${TUTORIAL_REWARD.speedupMin}m speedup!` : 'Tutorial complete. Good luck, commander!');
            }}
          />
        )}
        {(screen === 'city' || screen === 'map') && (
          <ActivityHud
            s={state} now={now} open={activityOpen} setOpen={setActivityOpen}
            openBuilding={(id) => { setScreen('city'); screenRef.current = 'city'; setPanel({ kind: 'building', id }); }}
            speedup={(target) => {
              const mins = Math.min(5, Math.floor(stateRef.current.speedups));
              if (mins <= 0) { notify('No speedups available.'); return; }
              dispatchAction({ type: 'use_speedup', target, minutes: mins }, (st, t) => useSpeedup(st, target, mins, t), '⏩ Used ' + mins + 'm speedup');
            }}
            act={act}
            openAlliance={openAlliance}
            focusMarch={(x, y, id) => {
              setScreen('map'); screenRef.current = 'map';
              setFocusReq((f) => ({ x, y, n: (f?.n ?? 0) + 1 }));
              if (id) setMapHighlight((h) => ({ id, n: (h?.n ?? 0) + 1 }));
            }}
          />
        )}
        {profileStack.length > 0 && (
          <ProfileOverlay s={state} now={now} stack={profileStack} act={act}
            back={() => setProfileStack((st) => st.slice(0, -1))}
            close={() => setProfileStack([])}
            push={(ref) => setProfileStack((st) => [...st, ref])}
            viewOnMap={(x, y, id) => { setProfileStack([]); focusAllianceTarget(x, y, id); }}
            castleActions={(townId) => { const t = state.towns.find((x) => x.id === townId); setProfileStack([]); if (t) { focusAllianceTarget(t.x, t.y, t.id); openMapTarget(townId); } }}
            reinforce={(townId) => { const t = state.towns.find((x) => x.id === townId); setProfileStack([]); if (t) { focusAllianceTarget(t.x, t.y, t.id); openMapTarget(townId); } }} />
        )}
        {detail && <ResourceDetail s={state} now={now} which={detail} close={() => setDetail(null)} />}
        {toast && <div className="toast">{toast}</div>}
        <WarAlertBanner key={isMp ? 'mp:' + (state.mpTownId ?? '') : 'solo:' + state.createdAt} s={alertReads.view} now={now}
          viewingReports={screen === 'reports' && typeof document !== 'undefined' && document.visibilityState !== 'hidden'}
          scope={isMp ? 'mp:' + state.createdAt + ':' + (state.mpTownId ?? '') : 'solo:' + state.createdAt + ':' + state.seed} />
        <RelationAlertBanner key={'relations:' + (isMp ? 'mp:' + (state.mpTownId ?? '') : 'solo:' + state.createdAt)} s={state} now={now} act={act} hidden={!isMp && screen === 'alliance' && allianceSub === 'relations'} />
        {accountOpen && (
          <AccountModal manager={cloud} close={() => setAccountOpen(false)} localSummary={() => {
            const st = stateRef.current; const pt = playerTown(st);
            return { lordName: pt.name, castleLevel: pt.buildings.castle, savedAt: st.lastTick ?? null };
          }} />
        )}

        {panel?.kind === 'building' && <BuildingPanel s={state} now={now} id={panel.id} close={() => setPanel(null)} act={act} dispatchAction={dispatchAction} focusMap={focusAllianceTarget} openAlliance={openAlliance} />}
        {panel?.kind === 'landmark' && <LandmarkPanel s={state} now={now} id={panel.id} close={() => setPanel(null)} act={act} dispatchAction={dispatchAction} showGate={showGate} nav={profileNav} />}
        {panel?.kind === 'territory' && <TerritoryPanel s={state} now={now} id={panel.id} close={() => setPanel(null)} act={act} onRelocateHere={() => { setPanel(null); setScreen('map'); setReloc({ active: true, pick: null }); }} />}
        {panel?.kind === 'stronghold' && <StrongholdPanel s={state} now={now} id={panel.id} close={() => setPanel(null)} act={act} onShowGate={showGate} nav={profileNav} />}
        {panel?.kind === 'march' && <TargetPanel s={state} now={now} targetId={panel.targetId} targetType={panel.targetType} close={() => setPanel(null)} act={act} dispatchAction={dispatchAction} showGate={showGate} onRelocate={() => { setPanel(null); setScreen('map'); setReloc({ active: true, pick: null }); }} nav={profileNav} />}
        {panel?.kind === 'credits' && <CreditsModal close={() => setPanel(null)} />}
        {panel?.kind === 'speedups' && <SpeedupsModal s={state} now={now} close={() => setPanel(null)} dispatchAction={dispatchAction} />}
        {panel?.kind === 'rankings' && (
          <Rankings view={isMp ? mpSnap?.rankings : soloRankings(state)} serverTime={isMp ? mpSnap?.serverTime : undefined}
            close={() => setPanel(null)} back={() => setPanel({ kind: 'settings' })} />
        )}
        {panel?.kind === 'settings' && (
          <Modal title="Settings" close={() => setPanel(null)}>
            <button type="button" className="btn gold" style={{ width: '100%', marginBottom: 10, minHeight: 40 }} onClick={() => setPanel({ kind: 'rankings' })}>🏆 Rankings</button>
            <SettingsTabs s={state}>
            {isMp ? (
              <>
                <p>You are playing in the persistent <b>Multiplayer Realm</b> ({mpSnap?.onlineCount ?? 1} online). The world runs continuously on the server.</p>
                <p className="muted">Server: {mpSnap?.serverUrl}</p>
                <div className="row" style={{ gap: 8, marginBottom: 10 }}>
                  <input
                    type="text"
                    value={renameInput}
                    onChange={(e) => setRenameInput(e.target.value)}
                    placeholder={p.name}
                    maxLength={24}
                    style={{ flex: 1 }}
                  />
                  <button
                    className="btn small gold"
                    disabled={!renameInput.trim()}
                    onClick={() => {
                      sendMpCommand({ type: 'rename_lord', name: renameInput.trim() }, 'Lord renamed!');
                      setRenameInput('');
                    }}
                  >Rename Lord</button>
                </div>
                {mpClientRef.current && <PushNotificationSettings key={mpSnap?.userId ?? ''} snap={mpSnap} send={(command) => mpClientRef.current?.sendCommand(command) ?? Promise.resolve({ ok: false, error: 'Not connected to the server.' })} />}
              </>
            ) : (
              <><p>Realm Wars is a strategy game. In Solo mode, you build your kingdom alongside rival lords. There are no purchases: every speedup and boost is earned by hunting monsters, completing quests and winning battles.</p><SoloNotificationSettings /></>
            )}
            <p className="muted">World speed: Standard (1 real minute = {state.speed} game minutes). Progress continues while you are away.</p>
            <div className="row">
              <button className="btn sfx-menu-toggle" onClick={() => toggleSfx()} aria-pressed={sfxOn}>{sfxOn ? '🔊 Sound: On' : '🔇 Sound: Off'}</button>
              <button className="btn gold" onClick={() => setPanel({ kind: 'credits' })}>Art Credits</button>
              {<button className="btn" onClick={() => { tutorialAction(restartTutorial, { type: 'game_action', action: 'tutorial_restart', args: [] }); setScreen('city'); setPanel(null); }}>🎓 Replay Tutorial</button>}
            </div>
            <div className="row">
              <button className="btn blue switch-mode-btn" onClick={() => {
                if (isMp) {
                  leaveMultiplayerToMenu();
                } else {
                  saveGame(browserStorage(), soloStateRef.current); cloud.markDirty();
                  setPanel(null); setAccountOpen(false);
                  setMode('menu'); modeRef.current = 'menu';
                }
              }}>🏠 Switch Mode / Main Menu</button>
            </div>
            {!isMp && <PalacePreviewSettings s={state} now={now} act={act} multiplayer={isMp} />}
            {!isMp && (
              <div className="row">
                <button className="btn red" onClick={() => { if (confirm('Start a new realm? Your current progress will be lost.')) { clearSave(browserStorage()); const fresh = loadGame(browserStorage(), Date.now()).state; soloLoadedRef.current = true; soloStateRef.current = fresh; setSoloState(fresh); cloud.markDirty(); setScreen('city'); setPanel(null); } }}>New Game</button>
              </div>
            )}
            </SettingsTabs>
          </Modal>
        )}
      </div>
      <div className="navbar">
        {([['city', '🏰 City'], ['map', '🗺️ Map'], ['army', '🛡️ Army'], ['alliance', '🤝 Alliance'], ['heroes', '🦸 Heroes'], ['quests', '📜 Quests'], ['reports', '📋 Reports']] as [Screen, string][]).map(([id, label]) => (
          <button key={id} data-nav={id} className={'navbtn' + (screen === id ? ' active' : '') + (navHighlight.includes(id) ? ' tutorial-pulse' : '')} onClick={() => {
            setScreen(id); screenRef.current = id;
            if (id === 'reports') {
              if (modeRef.current === 'solo' && markReportsSeen(soloStateRef.current)) { saveGame(browserStorage(), soloStateRef.current); cloud.markDirty(); }
            }
            if (modeRef.current === 'solo') syncTutorialProgress(soloStateRef.current, id);
            else if (modeRef.current === 'multiplayer' && stateRef.current.tutorial?.active) mpClientRef.current?.sendCommand({ type: 'game_action', action: 'tutorial_sync', args: [id] });
            force((x) => x + 1);
          }} aria-label={id === 'reports' && unreadCount > 0 ? 'Reports, ' + unreadCount + ' new' : id === 'quests' && unclaimed > 0 ? 'Quests, ' + unclaimed + ' ready to claim' : undefined}>
            {label}
            {id === 'quests' && unclaimed > 0 && <span className="badge report-badge" aria-hidden="true">{unclaimed > 9 ? '9+' : unclaimed}</span>}
            {id === 'city' && threats.length > 0 && <span className="badge">!</span>}
            {id === 'reports' && unreadCount > 0 && <span className="badge report-badge" aria-hidden="true">{unreadCount > 9 ? '9+' : unreadCount}</span>}
            {id === 'alliance' && allianceAttentionCount(alertReads.view, now) > 0 && <span className="badge report-badge alliance-badge" aria-hidden="true">{allianceAttentionCount(alertReads.view, now) > 9 ? '9+' : allianceAttentionCount(alertReads.view, now)}</span>}
          </button>
        ))}
      </div>
    </div>
    </WarAlertContext.Provider>
    </ScoutContext.Provider>
  );
}


// ---------------- Tutorial ----------------
function TutorialBanner({ s, screen, onNext, onSkip, onFocus, canFocus, onFinish }: {
  s: GameState; screen: Screen; onNext: () => void; onSkip: () => void; onFocus: () => void; canFocus: boolean; onFinish: () => void;
}) {
  const t = s.tutorial;
  const p = playerTown(s);
  const step = t.step;
  const barracksLvl = p.buildings.barracks;
  const barracksJob = p.buildQueue.find((j) => j.building === 'barracks');
  let text: React.ReactNode;
  switch (step) {
    case 0:
      text = <>Welcome to Realm Wars! Let&apos;s get your kingdom ready for war.</>;
      break;
    case 1:
      text = stepOneIsBarracks(s)
        ? <>Tap the <b>Barracks</b> plot and press <b>Construct</b>. It only takes a few seconds!</>
        : <>Tap your <b>Barracks</b> (or any building) and start an upgrade to boost your kingdom.</>;
      if (screen !== 'city') text = <>Head back to the <b>City</b> tab. {text}</>;
      break;
    case 2:
      if (barracksLvl < 1 && barracksJob) text = <>Your <b>Barracks</b> is being built. Once it&apos;s done, tap it and <b>train some troops</b>.</>;
      else if (barracksLvl < 1) text = <>Build the <b>Barracks</b> first, then tap it and <b>train some troops</b>.</>;
      else text = <>Tap the <b>Barracks</b> and train some troops to build your army.</>;
      if (screen !== 'city') text = <>Head back to the <b>City</b> tab. {text}</>;
      break;
    case 3:
      text = <>Now let&apos;s scout the realm! Tap <b>Map</b> below.</>;
      break;
    case 4:
      text = <>Tap any <b>resource node</b> (grain, timber, stone or gold) on the map and send troops to gather.</>;
      if (screen !== 'map') text = <>Open the <b>World Map</b>. {text}</>;
      break;
    case 5:
      text = <>Tap a <b>Lv 1–5 monster</b> and send <b>Sir Bram</b> with troops to hunt for XP, gear materials and speedups. Defeat gold-crowned <b>Apex Bosses</b> to unlock new heroes!</>;
      if (screen !== 'map') text = <>Open the <b>World Map</b>. {text}</>;
      break;
    default:
      text = <>Check <b>Heroes</b> to equip gear &amp; level skills, and <b>Quests</b> for free rewards. You&apos;re ready to conquer the realm!{!t.rewardClaimed && <> Starter Gift: <b>+{TUTORIAL_REWARD.food} Food +{TUTORIAL_REWARD.wood} Wood +{TUTORIAL_REWARD.stone} Stone +{TUTORIAL_REWARD.gold} Gold</b> and {TUTORIAL_REWARD.speedupMin}m speedup.</>}</>;
  }
  const showNext = tutorialNextAvailable(s);
  return (
    <div className={'tutorial' + (step === 0 ? ' welcome' : '')} role="dialog" aria-label="Tutorial">
      <img className="tut-portrait" src={asset(HEROES.warrior.art)} alt="Sir Bram" />
      <div className="tut-body">
        <div className="tut-step">{step === 0 ? 'Sir Bram' : `Step ${step + 1} of ${TUTORIAL_STEPS}`}{step !== 0 && t.replay ? ' · Replay' : ''}</div>
        <div className="tut-text">{text}</div>
      </div>
      <div className="tut-actions">
        {step === 0 && <button className="btn small" onClick={onNext}>Let&apos;s Go</button>}
        {canFocus && <button className="btn small gold" onClick={onFocus}>🎯 Focus</button>}
        {showNext && <button className="btn small gold" onClick={onNext}>Next ›</button>}
        {step === TUTORIAL_STEPS - 1 && (
          <button className="btn small" onClick={onFinish}>{t.rewardClaimed ? 'Finish' : '🎁 Claim Starter Gift & Finish'}</button>
        )}
        <button className="tut-skip" onClick={onSkip}>Skip</button>
      </div>
    </div>
  );
}

type Act = (fn: (s: GameState, now: number) => string | null, okMsg?: string, mp?: PlayerCommand) => string | null;
type DispatchAction = (command: PlayerCommand, soloFn: (s: GameState, now: number) => string | null, okMsg?: string) => string | null;

function Modal({ title, close, children, icon, className }: { title: string; close: () => void; children: React.ReactNode; icon?: string; className?: string }) {
  return (
    <div className={'panel-back' + (className ? ' ' + className + '-back' : '')} onClick={close}>
      <div className={'panel' + (className ? ' ' + className : '')} onClick={(e) => e.stopPropagation()}>
        <div className="panel-head">
          {icon && <img src={asset(icon)} alt="" />}
          <h2>{title}</h2>
          <button className="close" onClick={close}>✕</button>
        </div>
        <div className="panel-body">{children}</div>
      </div>
    </div>
  );
}

function Cost({ s, cost }: { s: GameState; cost: Partial<Record<(typeof RES)[number], number>> }) {
  const p = playerTown(s);
  return (
    <span>
      {RES.filter((k) => (cost[k] ?? 0) > 0).map((k) => (
        <span key={k} className={'cost' + (p.resources[k] < (cost[k] ?? 0) ? ' lack' : '')}><img src={asset(RES_ICON[k])} alt={k} />{fmt(cost[k] ?? 0)}</span>
      ))}
    </span>
  );
}

function Progress({ from, to, now, cls }: { from: number; to: number; now: number; cls?: string }) {
  const f = Math.max(0, Math.min(1, (now - from) / Math.max(1, to - from)));
  return <div className={'bar ' + (cls ?? '')}><div style={{ width: f * 100 + '%' }} /></div>;
}

const CONSTRUCT_UNLOCKS: Partial<Record<BuildingId, string>> = {
  barracks: 'training troops for your army.',
  walls: 'stronger defenses for your castle against enemy attacks.',
  hospital: 'healing wounded troops after hunts and battles.',
  herohall: 'more hero energy and the Training Arena.',
  academy: 'researching economy, military and march technologies.',
  warehouse: 'increasing storage for every resource and protecting your resources from enemy raids.',
  watchtower: 'warnings about incoming enemy marches.',
  marketplace: 'trading with other lords and instant system exchange.',
  smithy: 'discounted hero gear forging.',
  tavern: 'Hero Expeditions: send a hero and troops on timed missions for XP, forging materials, resources and speedups.',
  embassy: 'allied reinforcements, larger rallies and faster alliance marches.',
  siegeWorkshop: 'building Battering Rams and Catapults.',
  heroMonument: 'Hero Trials and the hero power aura.',
};

// ---------------- City ----------------
// Plot centres on the mountain-ridge / walled-town city backdrop (percent of the 16:9 image).
// Eight more plots stay open grass for planned buildings: Hero Monument (central plaza),
// Tavern, Smithy and Siege Workshop (west), Embassy, Warehouse and Marketplace (east),
// and the Watchtower on the round bastion left of the gate.
// ===== Master-painting City View =====
// One cohesive painted scene: the starter painting (6 starter buildings painted in, empty plots for the
// 12 unlockables, modest Tier-1 keep) is the backdrop. Each finished unlockable building is a
// pixel-aligned, soft-feathered patch cut straight out of the fully-built master painting, so it looks
// painted into the scene. Castle tiers 2–4 swap in the grand citadel patch on the same plateau.
type CitySpot = { hit: [number, number, number, number]; label: [number, number]; badge?: [number, number] };
const CITY_SPOTS: Record<BuildingId, CitySpot> = {
  castle: { hit: [42.19, 0.0, 15.23, 23.89], label: [49.84, 25.6] },
  quarry: { hit: [11.72, 13.19, 13.67, 20.83], label: [18.44, 34.6] },
  goldmine: { hit: [73.05, 7.64, 15.62, 23.61], label: [80.62, 31.8] },
  farm: { hit: [5.86, 70.14, 18.75, 25.69], label: [15.31, 93.33] },
  lumber: { hit: [76.95, 68.06, 19.53, 29.17], label: [86.56, 95.0] },
  walls: { hit: [42.81, 72.92, 15.62, 22.92], label: [50.62, 93.89] },
  embassy: { hit: [26.95, 13.19, 12.11, 19.86], label: [32.81, 33.6], badge: [32.81, 23.61] },
  herohall: { hit: [61.72, 13.89, 13.91, 19.17], label: [68.59, 33.6], badge: [68.59, 24.31] },
  academy: { hit: [2.19, 19.17, 14.61, 32.92], label: [9.22, 52.6], badge: [8.75, 40.28] },
  warehouse: { hit: [20.47, 30.56, 15.62, 22.22], label: [28.12, 53.3], badge: [28.12, 42.36] },
  tavern: { hit: [61.72, 30.83, 16.72, 21.39], label: [70.0, 52.8], badge: [70.0, 42.36] },
  hospital: { hit: [78.44, 31.94, 16.09, 26.11], label: [86.25, 58.6], badge: [86.25, 45.83] },
  barracks: { hit: [8.12, 50.56, 19.53, 16.94], label: [17.81, 68.2], badge: [17.81, 59.72] },
  smithy: { hit: [27.5, 51.39, 13.91, 18.89], label: [34.38, 70.8], badge: [34.38, 61.11] },
  heroMonument: { hit: [42.58, 32.22, 12.5, 24.72], label: [48.75, 57.6], badge: [48.75, 45.83] },
  marketplace: { hit: [56.88, 51.67, 14.69, 17.22], label: [64.22, 69.4], badge: [64.22, 61.11] },
  siegeWorkshop: { hit: [70.7, 51.39, 17.19, 17.78], label: [79.22, 69.8], badge: [79.22, 61.11] },
  watchtower: { hit: [41.25, 57.5, 7.34, 15.56], label: [44.92, 73.6], badge: [44.92, 65.28] },
};
type PatchBox = { left: number; top: number; width: number; height: number };
const CITY_PATCHES: Partial<Record<BuildingId, PatchBox>> = {
  embassy: { left: 24.844, top: 11.111, width: 15.625, height: 24.028 },
  herohall: { left: 60.391, top: 11.944, width: 16.719, height: 23.472 },
  academy: { left: 0.938, top: 16.944, width: 20.703, height: 36.806 },
  warehouse: { left: 19.141, top: 28.333, width: 18.203, height: 26.528 },
  tavern: { left: 60.469, top: 28.75, width: 19.219, height: 25.694 },
  hospital: { left: 77.266, top: 30.0, width: 18.047, height: 30.139 },
  barracks: { left: 7.031, top: 48.472, width: 21.953, height: 21.389 },
  smithy: { left: 26.25, top: 49.167, width: 16.406, height: 23.472 },
  heroMonument: { left: 41.094, top: 30.556, width: 15.391, height: 28.75 },
  marketplace: { left: 55.781, top: 49.583, width: 17.031, height: 21.389 },
  siegeWorkshop: { left: 69.297, top: 49.583, width: 19.844, height: 21.806 },
  watchtower: { left: 40.156, top: 55.972, width: 9.531, height: 17.778 },
};
const CASTLE_GRAND_PATCH: PatchBox = { left: 39.688, top: 0.0, width: 18.906, height: 29.861 };
const PATCH_IDS = Object.keys(CITY_PATCHES) as BuildingId[];
const pct = (b: PatchBox): React.CSSProperties => ({ left: b.left + '%', top: b.top + '%', width: b.width + '%', height: b.height + '%' });

/** Tiered castle crest badge: Iron → Silver → Royal Gold → Crowned Imperial Gold. Pure CSS/SVG, no filters. */
function CrestBadge({ level }: { level: number }) {
  const t = castleVisualTier(level);
  return (
    <span className={'crest crest-' + t.crest} title={t.title + ' · ' + t.crestName} aria-label={t.title}>
      <svg viewBox="0 0 20 24" width="11" height="13" aria-hidden="true">
        {t.tier === 4 && <path d="M3 6 L5.5 2.5 L8 5 L10 1.5 L12 5 L14.5 2.5 L17 6 Z" fill="#fff1b0" stroke="#7a4a08" strokeWidth="0.8" />}
        <path d="M2 5 H18 V13 C18 18 14 21.5 10 23 C6 21.5 2 18 2 13 Z" fill="currentColor" stroke="rgba(40,20,5,.75)" strokeWidth="1.2" />
        <path d="M10 8 L11.4 11.2 L14.8 11.4 L12.2 13.6 L13.1 17 L10 15.1 L6.9 17 L7.8 13.6 L5.2 11.4 L8.6 11.2 Z" fill="rgba(255,250,230,.9)" />
      </svg>
    </span>
  );
}

function CityView({ s, now, open, highlight, threat }: { s: GameState; now: number; open: (id: BuildingId) => void; highlight?: BuildingId | null; threat?: boolean }) {
  const p = playerTown(s);
  const ref = useRef<HTMLDivElement>(null);
  const nudge: Partial<Record<BuildingId, string>> = {};
  if (p.buildings.hospital > 0 && UNIT_IDS.some((u) => (p.wounded[u] ?? 0) > 0)) nudge.hospital = 'Wounded troops waiting';
  if (p.buildings.tavern > 0 && expeditionReady(s, now) && s.heroes.some((h) => h.unlocked)) nudge.tavern = 'Expedition ready';

  // Size the painted plateau so the town fills the screen; on narrow phones it is wider than the
  // screen and can be swiped sideways.
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const layout = () => {
      const W = el.clientWidth, H = el.clientHeight;
      // Cover the stage with the aspect-locked 16:9 backdrop so there are never side/letterbox bars;
      // whatever overflows (sides on tall screens, top/bottom on wide landscape screens) can be swiped.
      const sceneW = Math.max(W, H * 16 / 9);
      el.style.setProperty('--scene-w', sceneW + 'px');
      el.scrollLeft = (el.scrollWidth - W) / 2;
      el.scrollTop = (el.scrollHeight - H) / 2;
    };
    layout();
    const ro = new ResizeObserver(layout);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const castleTier = castleVisualTier(p.buildings.castle).tier;
  const order = [...BUILDING_IDS].sort((a, b) => (CITY_SPOTS[a].hit[1] + CITY_SPOTS[a].hit[3]) - (CITY_SPOTS[b].hit[1] + CITY_SPOTS[b].hit[3]));
  return (
    <div className="city" ref={ref}>
      <div className="city-scene master" style={{ backgroundImage: `url(${asset('city/master/starter.webp')})` }}>
        {/* Painted-in patches: exact crops of the master painting, feathered into the starter backdrop. */}
        {p.buildings.castle > 0 && castleTier >= 2 && (
          <img className={'city-patch' + (p.buildings.castle >= 25 ? ' castle-grand-citadel' : '')} src={asset('city/master/patch_castle_grand.webp')} alt="" draggable={false} aria-hidden="true" style={pct(CASTLE_GRAND_PATCH)} />
        )}
        {PATCH_IDS.map((id) => p.buildings[id] > 0 && (
          <img key={'patch-' + id} className="city-patch" data-patch={id} src={asset(`city/master/patch_${id}.webp`)} alt="" draggable={false} aria-hidden="true" style={pct(CITY_PATCHES[id]!)} />
        ))}
        {/* Interactive click/tap targets over each painted building. */}
        {order.map((id, i) => {
          const def = BUILDINGS[id];
          const lvl = p.buildings[id];
          const spot = CITY_SPOTS[id];
          const [hx, hy, hw, hh] = spot.hit;
          const working = p.buildQueue.some((j) => j.building === id);
          const tierCls = id === 'castle' && lvl > 0 ? ' castle-tier-' + castleTier : '';
          const lock = lvl === 0 ? constructLockReason(p, id) : null;
          const badge = spot.badge ?? [spot.label[0], spot.label[1] - 6];
          return (
            <button key={id} data-bldg={id} className={'bldg hit' + (working ? ' busy' : '') + tierCls + (id === 'walls' ? ' gate' : '') + (lvl === 0 ? ' unbuilt' : '') + (lock ? ' locked-plot' : '') + (highlight === id ? ' tutorial-target' : '')}
              style={{ left: hx + '%', top: hy + '%', width: hw + '%', height: hh + '%', zIndex: 100 + i }}
              onClick={() => open(id)}
              aria-label={lvl === 0 ? (lock ? `${def.name} — ${lock}` : `${def.name} — Tap to construct`) : `${def.name}, level ${lvl}`}
              title={lvl === 0 ? (lock ? `${def.name} — ${lock}` : `${def.name} — Tap to construct`) : `${def.name} · Lv ${lvl}`}>
              <span className="hit-glow" aria-hidden="true" />
              {highlight === id && <span className="tut-ring" />}
              {lvl === 0 && !working && <span className={'plot-badge' + (lock ? ' locked' : '')} style={{ left: ((badge[0] - hx) / hw * 100) + '%', top: ((badge[1] - hy) / hh * 100) + '%' }}>{lock ? '🔒' : '🔨'}{lock && <small className="plot-lock-lv">C{constructCastleReq(id)}</small>}</span>}
              {working && <span className="working" style={{ left: ((badge[0] - hx) / hw * 100) + '%', top: ((badge[1] - hy) / hh * 100) + '%' }}>🔨</span>}
              {working && <span className="build-glow" aria-hidden="true" />}
              {id === 'watchtower' && threat && <span className="threat-flag">⚠️</span>}
            </button>
          );
        })}
        {/* Labels live in their own top layer so a nearer building never covers a neighbour's label. */}
        {order.map((id) => {
          const def = BUILDINGS[id];
          const lvl = p.buildings[id];
          if (lvl === 0) return null;
          const [lx, ly] = CITY_SPOTS[id].label;
          return (
            <span key={'lbl-' + id} className="label city-label" aria-hidden="true" style={{ left: lx + '%', top: ly + '%' }}>
              <span className="nm">{def.name}</span><span className="lvl">{lvl}</span>{id === 'castle' && <CrestBadge level={lvl} />}{nudge[id] && <span className="label-dot" title={nudge[id]} />}
            </span>
          );
        })}
      </div>
    </div>
  );
}

function UpgradeEffects({ s, id, from, to }: { s: GameState; id: BuildingId; from: number; to: number }) {
  const p = playerTown(s);
  const [open, setOpen] = useState(false);
  const effects = getBuildingUpgradeEffects(s, p, id, from, to);
  if (!effects.length) return null;
  return (
    <div className="upgrade-effects" data-upgrade-effects={id}>
      <div className="row between">
        <b>{from === 0 ? 'Construction Effects' : 'Upgrade Effects'}</b>
        <span className="tip-wrap" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
          <button type="button" className="tip-btn" aria-label="What does this upgrade do?" aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }} onBlur={() => setOpen(false)}>?</button>
          {open && (
            <span className="tip-pop" role="tooltip">
              {from === 0 ? `Constructing the ${BUILDINGS[id].name} gives:` : `Upgrading to level ${to}:`}
              {id === 'marketplace' && <p style={{ margin: '6px 0' }}>Market tax is deducted from goods you buy and burned. See Settings → Help for the full upgrade chart.</p>}
              <ul>{effects.map((e, i) => <li key={i}>{e.label}: {e.from} → {e.to}{e.delta ? ` (${e.delta})` : ''}</li>)}</ul>
            </span>
          )}
        </span>
      </div>
      <div className="muted" style={{ fontSize: 11.5 }}>{from === 0 ? 'Not built' : `Level ${from}`} → Level {to}</div>
      {effects.map((e, i) => (
        <div className="effect-row" key={i}>
          <span className="effect-label">{e.label}</span>
          <span className="effect-vals"><span className="effect-from">{e.from}</span><span className="effect-arrow">→</span><b className="effect-to">{e.to}</b>{e.delta && <span className="effect-delta">({e.delta})</span>}</span>
        </div>
      ))}
    </div>
  );
}


type QueueKindUI = 'build' | 'train' | 'research';

/** Active + Next-up slots for a 1+1 queue, with cancel buttons (active: 50% refund, next-up: 100% refund). */
function QueueSlots({ s, now, kind, act }: { s: GameState; now: number; kind: QueueKindUI; act: Act }) {
  const p = playerTown(s);
  const active = kind === 'build' ? p.buildQueue[0] : kind === 'train' ? p.trainQueue[0] : p.researchQueue[0];
  const next = kind === 'build' ? p.buildNext : kind === 'train' ? p.trainNext : p.researchNext;
  const label = (j: { building?: BuildingId; toLevel?: number; unit?: UnitId; count?: number; research?: ResearchId }) =>
    kind === 'build' ? (j.toLevel === 1 ? 'Construct ' : '') + BUILDINGS[j.building!].name + (j.toLevel === 1 ? '' : ' → Lv ' + j.toLevel)
      : kind === 'train' ? 'Training ' + j.count + ' ' + UNITS[j.unit!].name
        : RESEARCH[j.research!].name + ' → Lv ' + j.toLevel;
  if (!active && !next) return null;
  const cancel = (slot: 0 | 1) => act((st, t) => cancelQueueJob(st, kind, slot, t), slot === 1 ? 'Queued project cancelled · full refund' : 'Cancelled · 50% refund', { type: 'game_action', action: 'cancel_queue', args: [kind, slot] });
  return (
    <div className="queue-slots" data-queue={kind}>
      {active && (
        <div className="queue-slot active">
          <div className="row between"><span><b>Active:</b> {label(active)}</span><span className="muted">{dur(active.endsAt - now)}</span></div>
          <Progress from={active.startedAt} to={active.endsAt} now={now} cls="green" />
          <button className="btn small gold queue-cancel" onClick={() => cancel(0)} title="Cancel the active job for a 50% refund">Cancel (50% refund)</button>
        </div>
      )}
      <div className={'queue-slot next' + (next ? '' : ' empty')}>
        {next ? (
          <div className="row between"><span><b>Next up:</b> {label(next)}</span><button className="btn small gold queue-cancel" onClick={() => cancel(1)} title="Cancel the queued job for a full refund">Cancel (full refund)</button></div>
        ) : <span className="muted"><b>Next up:</b> empty — you can queue one more {kind === 'train' ? 'batch' : kind === 'research' ? 'research' : 'project'}.</span>}
      </div>
    </div>
  );
}

const ACTION_LABEL: Partial<Record<BuildingId, string>> = {
  barracks: 'Train', hospital: 'Heal', academy: 'Research', herohall: 'Heroes', castle: 'Realm', walls: 'Defense',
  warehouse: 'Storage', watchtower: 'Watch', marketplace: 'Trade', smithy: 'Forge', tavern: 'Expeditions', embassy: 'Allies', siegeWorkshop: 'Siege', heroMonument: 'Trials',
};

function BuildingPanel({ s, now, id, close, act, dispatchAction, focusMap, openAlliance }: { s: GameState; now: number; id: BuildingId; close: () => void; act: Act; dispatchAction: DispatchAction; focusMap?: FocusMap; openAlliance?: (sub?: AllianceSubTab, rallyId?: string | null) => void }) {
  const p = playerTown(s);
  const def = BUILDINGS[id];
  const lvl = p.buildings[id] ?? 0;
  const hasAction = !!ACTION_LABEL[id];
  const [tab, setTab] = useState<'upgrade' | 'action'>(hasAction && id !== 'castle' && id !== 'walls' && lvl > 0 ? 'action' : 'upgrade');
  const job = p.buildQueue[0];
  const effective = projectedBuilding(p, id);
  const to = effective + 1;
  const cost = buildingCost(id, to);
  const time = buildingTimeMs(s, p, id, to);
  const upgradeLock = buildQueueLockReason(p, id, !!job);
  return (
    <div className="panel-back" onClick={close}>
      <div className="panel" onClick={(e) => e.stopPropagation()}>
        <div className="panel-head">
          <img src={asset(id === 'castle' && lvl > 0 ? castleTierArt(lvl) : def.art)} alt="" />
          <div><h2>{id === 'castle' && lvl > 0 ? <>Castle · Lv {lvl} · {castleVisualTier(lvl).title} <CrestBadge level={lvl} /></> : def.name}</h2>{!(id === 'castle' && lvl > 0) && <div className="muted" style={{ color: '#ffe9b8' }}>{lvl === 0 ? 'Not built yet' : `Level ${lvl}`}</div>}</div>
          <button className="close" onClick={close}>✕</button>
        </div>
        {hasAction && lvl > 0 && (
          <div className="tabs">
            <button className={'tab' + (tab === 'action' ? ' active' : '')} onClick={() => setTab('action')}>{ACTION_LABEL[id]}</button>
            <button className={'tab' + (tab === 'upgrade' ? ' active' : '')} onClick={() => setTab('upgrade')}>Upgrade</button>
          </div>
        )}
        <div className="panel-body">
          {id === 'castle' && lvl > 0 && <p>Power: <b>{fmt(lordPower(s, 'player'))}</b> <span className="muted">· counts all your healthy troops, buildings, research and heroes</span></p>}
          {id === 'watchtower' && tab === 'action' && lvl > 0 && <p>{def.desc}</p>}
          {tab === 'upgrade' || !hasAction || lvl === 0 ? (
            <>
              <p>{def.desc}</p>
              {id === 'walls' && lvl > 0 && <DurabilityBar s={s} now={now} town={p} />}
              {id === 'castle' && lvl > 0 && (() => {
                const tier = castleVisualTier(lvl);
                const next = nextCastleTier(lvl);
                return (
                  <div className={'card castle-tier-card tier-' + tier.tier}>
                    <div className="row between"><b><CrestBadge level={lvl} /> {tier.title}</b><span className="muted">{tier.range} · {tier.crestName}</span></div>
                    <div style={{ fontSize: 12, marginTop: 3 }}>{next ? <>Next look: <b>{next.title}</b> ({next.crestName}) unlocks at <b>Castle Lv {next.minLevel}</b>{to === next.minLevel ? ' — with this upgrade!' : '.'}</> : 'Highest prestige tier reached.'}</div>
                  </div>
                );
              })()}
              {def.produces && <p>Production: <b>{fmt(productionPerHour(p, def.produces) * s.speed)}</b> {def.produces} per hour.</p>}
              {id === 'hospital' && <p>Beds: <b>{hospitalCap(p)}</b></p>}
              {id === 'warehouse' && lvl > 0 && <>
                <p>Warehouse storage bonus: <b>+{fmt(warehouseStorageAt(lvl))}</b> per resource. Total storage: <b>{fmt(storageCap(p))}</b> per resource.</p>
                <p>Protected from raids: <b>{fmt(warehouseProtection(p))}</b> of each resource.</p>
              </>}
              {lvl === 0 && <p className="unlock-hint">🔨 Construct the {def.name} to unlock: {CONSTRUCT_UNLOCKS[id] ?? def.desc}</p>}
              {id === 'marketplace' && lvl >= def.maxLevel && (
                <div className="card">
                  <div className="effect-row"><span className="effect-label">Market tax (burned)</span><b>{Math.round(marketTaxRate(lvl) * 1000) / 10}%</b></div>
                  <div className="effect-row"><span className="effect-label">Max per trade</span><b>{fmt(marketMaxPerTrade(lvl))}</b></div>
                  <div className="effect-row"><span className="effect-label">Daily trade volume</span><b>{fmt(dailyTradeLimit(lvl))}</b></div>
                  <div className="effect-row"><span className="effect-label">Open listings</span><b>{maxOpenListings(lvl)}</b></div>
                </div>
              )}
              {effective >= def.maxLevel ? (
                <>
                  <p>{lvl >= def.maxLevel ? 'Maximum level reached.' : `Maximum level (Lv ${def.maxLevel}) is already in progress or queued.`}</p>
                  <QueueSlots s={s} now={now} kind="build" act={act} />
                </>
              ) : (
                <div className="card">
                  <div className="row between"><b>{effective === 0 ? `Construct ${def.name}` : `Upgrade to Lv ${to}`}</b><span>⏱ {dur(time)}</span></div>
                  {effective > lvl && <div className="muted">This upgrade will start after the current {def.name} work finishes.</div>}
                  <UpgradeEffects s={s} id={id} from={effective} to={to} />
                  <div style={{ margin: '6px 0' }}><Cost s={s} cost={cost} /></div>
                  {upgradeLock && !(job && p.buildNext) && <div className="err">🔒 {upgradeLock}{effective === 0 && upgradeLock.startsWith('Unlocks at') ? ` to construct the ${def.name}` : ''}.</div>}
                  <QueueSlots s={s} now={now} kind="build" act={act} />
                  {job && p.buildNext ? (
                    <div className="muted">Both builder slots are busy.</div>
                  ) : (
                    <button className="btn" disabled={!!upgradeLock} onClick={() => { if (!dispatchAction({ type: 'upgrade_building', building: id }, (st, t) => upgradeBuilding(st, 'player', id, t), job ? 'Queued as next up' : 'Construction started')) playBuild(); }}>{effective === 0 ? (upgradeLock ?? 'Construct') : job ? `Queue upgrade to Lv ${to}` : `Upgrade to Lv ${to}`}</button>
                  )}
                </div>
              )}

            </>
          ) : id === 'barracks' ? <TrainPanel s={s} now={now} act={act} dispatchAction={dispatchAction} />
            : id === 'hospital' ? <HealPanel s={s} now={now} dispatchAction={dispatchAction} />
            : id === 'academy' ? <ResearchPanel s={s} now={now} act={act} dispatchAction={dispatchAction} />
            : id === 'herohall' ? <HeroHallPanel s={s} now={now} dispatchAction={dispatchAction} />
            : id === 'warehouse' ? <WarehousePanel s={s} />
            : id === 'watchtower' ? <><ScoutTrainingCard s={s} now={now} act={act} /><WatchtowerPanel s={s} now={now} act={act} /></>
            : id === 'marketplace' ? <MarketplacePanel s={s} now={now} act={act} />
            : id === 'smithy' ? <SmithyPanel s={s} act={act} />
            : id === 'tavern' ? <TavernPanel s={s} now={now} act={act} />
            : id === 'embassy' ? <EmbassyPanel s={s} now={now} act={act} focusMap={focusMap} openAlliance={openAlliance} />
            : id === 'siegeWorkshop' ? <TrainPanel s={s} now={now} act={act} dispatchAction={dispatchAction} siegeOnly />
            : id === 'heroMonument' ? <MonumentPanel s={s} now={now} dispatchAction={dispatchAction} />
            : <RealmPanel s={s} now={now} act={act} />}
        </div>
      </div>
    </div>
  );
}

function WarehousePanel({ s }: { s: GameState }) {
  const p = playerTown(s);
  const safe = warehouseProtection(p);
  return (
    <>
      <p>{BUILDINGS.warehouse.desc}</p>
      <div className="card">
        <div className="row between"><b>Total storage per resource</b><b>{fmt(storageCap(p))}</b></div>
        <div className="row between"><span className="muted">Castle storage</span><span>{fmt(storageAtLevel(p.buildings.castle))}</span></div>
        <div className="row between"><span className="muted">Warehouse storage bonus</span><b>+{fmt(warehouseStorageAt(p.buildings.warehouse))}</b></div>
      </div>
      <div className="card">
        <div className="row between"><b>Protected per resource</b><b>{fmt(safe)}</b></div>
        <div className="res-grid">
          {RES.map((k) => (
            <div key={k} className="row"><img src={asset(RES_ICON[k])} alt={k} style={{ width: 20 }} /><span>{fmt(p.resources[k])} / {fmt(storageCap(p))}</span><span className="muted">· safe {fmt(Math.min(safe, p.resources[k]))}</span></div>
          ))}
        </div>
      </div>
    </>
  );
}

function WatchtowerPanel({ s, now, act }: { s: GameState; now: number; act: Act }) {
  const p = playerTown(s);
  const lvl = p.buildings.watchtower ?? 0;
  const threats = incomingThreats(s);
  const next = watchtowerNextIntel(lvl);
  return (
    <>
      <p>Intel level: <b>{watchtowerIntelLabel(lvl)}</b> · Garrison defense: <b>+{+(watchtowerDefenseAt(lvl) * 100).toFixed(1)}%</b>{next && <> · Next intel: <b>{next.name}</b> at Lv {next.level}</>}</p>
      {threats.length === 0 ? <div className="card">🕊️ No enemy marches are heading for your castle.</div> : threats.map((t) => {
        const v = watchtowerThreatIntel(lvl, t);
        const heroText = (() => {
          if (!v.heroKnown) return null;
          if (!t.heroName) return 'none';
          const m = s.marches.find((x) => x.id === t.id);
          const owner = m ? m.owner : null;
          const bh = owner && owner !== 'player' ? botHeroOf(s, owner) : undefined;
          return bh ? `${bh.name} (Lv ${bh.level})` : t.heroName;
        })();
        const details: string[] = [];
        if (v.attackerName) details.push(`From ${v.attackerName}`);
        if (v.attackerTag) details.push(`[${v.attackerTag}]`);
        if (v.attackerCastle !== null) details.push(`Castle Lv ${v.attackerCastle}`);
        if (v.kind) details.push(v.kind);
        if (v.sizeLabel && !v.exactTroops && v.approxTotal === null) details.push(v.sizeLabel);
        if (v.unitTypes) details.push(`Units: ${v.unitTypes.map((u) => UNITS[u].name).join(', ') || 'none'}`);
        if (v.approxTotal !== null) details.push(`about ${fmt(v.approxTotal)} troops`);
        if (v.exactTroops) details.push(`${fmt(v.exactTotal ?? 0)} troops (${UNIT_IDS.filter((u) => (v.exactTroops![u] ?? 0) > 0).map((u) => `${v.exactTroops![u]} ${UNITS[u].name}`).join(', ') || 'none'})`);
        if (heroText !== null) details.push(`Hero: ${heroText}`);
        return (
          <div className="card" key={t.id} style={{ borderColor: '#e2503b' }}>
            <div className="row between"><b>⚠️ {'Incoming ' + (v.kind ? v.kind.toLowerCase() : 'enemy march')}</b><span>{'arrives in '}{dur(t.arriveAt - now)}</span></div>
            {details.length > 0 && <div className="muted">{details.join(' · ')}</div>}
            {v.next && <div className="muted" style={{ fontSize: 12 }}>Upgrade the Watchtower to Lv {v.next.level} to reveal: {v.next.name}.</div>}
          </div>
        );
      })}
      {threats.length > 0 && s.alliance?.founded && (s.alliance.members.length > 0) && (
        <div className="card ally-watch-call">
          <div className="row between"><b>📯 Allied reinforcements</b><RequestReinforcementsButton s={s} now={now} act={act} small /></div>
          <div className="muted" style={{ fontSize: 12 }}>Call your allies to garrison your Embassy. Allied troops fight alongside your garrison.</div>
        </div>
      )}
    </>
  );
}

function MarketplacePanel({ s, now, act }: { s: GameState; now: number; act: Act }) {
  const p = playerTown(s);
  const lvl = p.buildings.marketplace ?? 0;
  const [give, setGive] = useState<(typeof RES)[number]>('food');
  const [get, setGet] = useState<(typeof RES)[number]>('wood');
  const [mult, setMult] = useState(1);
  const base = marketTradeAmount(lvl);
  const amount = base * mult;
  const receive = marketReceive(lvl, amount);
  const convertPanel = (
    <>
      <p title="The system exchange converts your resources instantly.">System exchange: <b>{Math.round(marketRate(lvl) * 1000) / 10}%</b> · {fmt(amount)} → {fmt(receive)}</p>
      <div className="card">
        <div className="row"><span>Give</span>{RES.map((k) => <button key={k} className={'btn small' + (give === k ? ' gold' : '')} onClick={() => { setGive(k); if (get === k) setGet(RES.find((r) => r !== k)!); }}><img src={asset(RES_ICON[k])} alt="" style={{ width: 16, verticalAlign: 'middle' }} /> {k}</button>)}</div>
        <div className="row" style={{ marginTop: 6 }}><span>Get</span>{RES.filter((k) => k !== give).map((k) => <button key={k} className={'btn small' + (get === k ? ' gold' : '')} onClick={() => setGet(k)}><img src={asset(RES_ICON[k])} alt="" style={{ width: 16, verticalAlign: 'middle' }} /> {k}</button>)}</div>
        <div className="row" style={{ marginTop: 6 }}><span>Amount</span>{[1, 2, 4, 10].map((m) => <button key={m} className={'btn small' + (mult === m ? ' gold' : '')} onClick={() => setMult(m)}>×{m}</button>)}</div>
        <div className="row between" style={{ margin: '8px 0' }}>
          <span><img src={asset(RES_ICON[give])} alt={give} style={{ width: 18, verticalAlign: 'middle' }} /> {fmt(amount)} {give}</span>
          <b>→</b>
          <span><img src={asset(RES_ICON[get])} alt={get} style={{ width: 18, verticalAlign: 'middle' }} /> {fmt(receive)} {get}</span>
        </div>
        <button className="btn" disabled={p.resources[give] < amount} onClick={() => act((st) => { const err = tradeResources(st, give, get, amount); if (!err) { playCoin(); } return err; }, `Traded ${fmt(amount)} ${give} for ${fmt(receive)} ${get}`, { type: 'game_action', action: 'trade', args: [give, get, amount, false] })}>Trade</button>
      </div>
    </>
  );
  return <MarketplaceBoard s={s} now={now} act={act} convertPanel={convertPanel} />;
}

function GearForge({ s, act }: { s: GameState; act: Act }) {
  return (
    <>
      {s.heroes.filter((h) => h.unlocked).map((h) => (
        <div className="card" key={h.id}>
          <b>{HEROES[h.id].name}</b> <span className="muted">Lv {h.level}</span>
          <HeroGearSlots s={s} h={h} act={act} compact />
        </div>
      ))}
      <div className="card"><GearBag s={s} act={act} /></div>
    </>
  );
}

function SmithyPanel({ s, act }: { s: GameState; act: Act }) {
  const p = playerTown(s);
  return (
    <>
      <p>Forge discount: <b>{Math.round(smithyDiscount(p) * 100)}%</b> off gear materials and gold. <img src={asset('icons/material.png')} alt="" style={{ width: 18, verticalAlign: 'middle' }} /> Materials: <b>{s.materials}</b> · Gold: <b>{fmt(p.resources.gold)}</b></p>
      <h3 style={{ margin: '6px 0' }}>Forge &amp; Upgrade Hero Gear · 6 slots</h3>
      <p className="muted" style={{ fontSize: 12 }}>Forge a Common piece, then Upgrade Rarity: Common → Uncommon → Rare → Epic → Legendary. Unequip pieces into the Gear Bag to swap them between heroes. Higher gear tiers require a more advanced Smithy.</p>
      <GearForge s={s} act={act} />
    </>
  );
}

function TavernPanel({ s, now, act }: { s: GameState; now: number; act: Act }) {
  const lvl = playerTown(s).buildings.tavern ?? 0;
  return (
    <>
      <p>Expedition reward bonus: <b>+{Math.round(tavernRewardBonusAt(lvl) * 100)}%</b> from the Tavern.</p>
      <ExpeditionPanel s={s} now={now} act={act} />
    </>
  );
}

function EmbassyPanel({ s, now, act, focusMap, openAlliance }: { s: GameState; now: number; act: Act; focusMap?: FocusMap; openAlliance?: (sub?: AllianceSubTab, rallyId?: string | null) => void }) {
  const p = playerTown(s);
  const lvl = p.buildings.embassy ?? 0;
  return (
    <>
      <div className="card embassy-capacities">
        <h3 className="ally-h" style={{ marginTop: 0 }}>🏛️ Embassy Lv {lvl}</h3>
        <div className="row between"><span>🛡️ Reinforcement capacity</span><b>{fmt(embassyGarrisonPop(s))}/{fmt(embassyGarrisonCap(lvl))} pop</b></div>
        <div className="row between" style={{ marginTop: 4 }}><span>⚔️ Allies who can join your rally</span><b>{fmt(embassyRallyCap(lvl))} pop</b></div>
        <div className="row between" style={{ marginTop: 4 }}><span>🐎 Your contribution to alliance march speed</span><b>+{embassyPercent(embassyBonusContribution(lvl))}</b></div>
        <p style={{ margin: '8px 0 0' }}>{s.alliance?.founded
          ? <>Alliance Embassy bonus: <b>+{embassyPercent(allianceEmbassyBonus(s, 'player'))}</b> march speed (maximum +{embassyPercent(EMBASSY_ALLIANCE_BONUS_CAP)}).</>
          : <>Join or found an alliance to share the Embassy march speed bonus (maximum +{embassyPercent(EMBASSY_ALLIANCE_BONUS_CAP)}).</>}</p>
        <div className="muted" style={{ marginTop: 4, fontSize: 12 }}>Every member's Embassy adds 0.1% march speed per level, on top of the normal territory bonus, for marches starting or ending in your alliance's connected territory. Your own troops do not count against your rally's joining capacity.</div>
      </div>
      {openAlliance && (() => {
        const joinable = visibleAllianceRallies(s).allied.filter((r) => r.phase === 'prep' && r.departsAt > s.lastTick);
        return (
          <div className="card embassy-alliance-link">
            <div className="row between"><b>🤝 Alliance Hall</b><span className="muted">{joinable.length ? joinable.length + ' allied rall' + (joinable.length === 1 ? 'y' : 'ies') + ' gathering' : 'Members · Rallies · Diplomacy'}</span></div>
            <div className="row" style={{ marginTop: 6 }}>
              <button className="btn small" onClick={() => openAlliance('members')}>👥 Members</button>
              <button className={'btn small' + (joinable.length ? '' : ' blue')} onClick={() => openAlliance('rallies', joinable[0]?.id ?? null)}>⚔️ Rallies{joinable.length ? ' (' + joinable.length + ')' : ''}</button>
              <button className="btn small blue" onClick={() => openAlliance('diplomacy')}>🕊️ Diplomacy</button>
            </div>
            {joinable.map((r) => {
              const info = rallyTargetInfo(s, r.targetId);
              const leader = s.towns.find((t) => t.owner === r.leaderId);
              return (
                <div className="row between embassy-rally-row" key={r.id} style={{ marginTop: 6 }}>
                  <span>🏳️ {leader?.name ?? 'Ally'}'s rally → <b>{info?.name ?? 'Target'}</b> <span className="muted">· {dur(Math.max(0, r.departsAt - now))}</span></span>
                  <button className="btn small" onClick={() => openAlliance('rallies', r.id)}>⚔️ Join Rally</button>
                </div>
              );
            })}
          </div>
        );
      })()}
      <AllianceEmbassy s={s} now={now} act={act} focusMap={focusMap} openAlliance={openAlliance} />
    </>
  );
}

function MonumentPanel({ s, now, dispatchAction }: { s: GameState; now: number; dispatchAction: DispatchAction }) {
  const lvl = playerTown(s).buildings.heroMonument ?? 0;
  return (
    <>
      <p>Hero power aura: <b>+{Math.round(monumentPowerBonus(playerTown(s)) * 1000) / 10}%</b> · Trial stages available: <b>{trialStagesAt(lvl)}</b></p>
      <TrialsPanel s={s} now={now} dispatchAction={dispatchAction} />
    </>
  );
}

const CLASS_TAG: Record<UnitClass, string> = { infantry: 'Strong vs Cavalry', archer: 'Strong vs Infantry', cavalry: 'Strong vs Archers', siege: 'Breaks walls' };

function TrainPanel({ s, now, act, dispatchAction, siegeOnly }: { s: GameState; now: number; act: Act; dispatchAction: DispatchAction; siegeOnly?: boolean }) {
  const p = playerTown(s);
  const [qty, setQty] = useState<Partial<Record<UnitId, number>>>({});
  const [tab, setTab] = useState<'all' | UnitClass>('all');
  const job = p.trainQueue[0];
  const classes: UnitClass[] = siegeOnly ? ['siege'] : ['infantry', 'archer', 'cavalry'];
  const shown = classes.filter((c) => tab === 'all' || tab === c);
  const speedMult = (u: UnitId) => (isSiegeUnit(u) ? 1 + siegeTrainSpeedBonus(p.buildings.siegeWorkshop ?? 0) : 1);
  return (
    <>
      <QueueSlots s={s} now={now} kind="train" act={act} />
      {siegeOnly ? (
        <p className="train-intro">Siege Workshop Lv {p.buildings.siegeWorkshop ?? 0}: siege attack <b>+{4 * (p.buildings.siegeWorkshop ?? 0)}%</b>, siege training speed <b>+{5 * (p.buildings.siegeWorkshop ?? 0)}%</b>. Siege engines ignore troop counters and are built to break enemy walls and structures. Each engine deals its own wall damage (Siege Cart 16, Battering Ram 24, Catapult 48, Grand Trebuchet 112, Bombard 192 before bonuses), raised by this Workshop, Siege Engineering and siege hero bonuses. Damaged walls and fortifications lose part of their defense bonus and repair themselves fully in 5 hours.</p>
      ) : (
        <>
          <p className="train-intro">Barracks Lv {p.buildings.barracks}: training speed <b>+{Math.round(barracksTrainSpeedBonus(p.buildings.barracks) * 100)}%</b>.</p>
          <div className="train-tabs" role="tablist">
            {(['all', 'infantry', 'archer', 'cavalry'] as const).map((c) => (
              <button key={c} role="tab" aria-selected={tab === c} className={'btn small' + (tab === c ? '' : ' gold')} onClick={() => setTab(c)}>{c === 'all' ? 'All' : UNIT_CLASS_NAMES[c]}</button>
            ))}
          </div>
          <div className="counter-hint" title="Each class deals +20% damage against the class it counters, scaled by the enemy army's mix.">⚔️ <b>Infantry</b> › <b>Cavalry</b> › <b>Archers</b> › <b>Infantry</b> <span className="muted">(+20% vs countered)</span></div>
        </>
      )}
      {shown.map((cls) => (
        <div className="train-class" key={cls}>
          {!siegeOnly && tab === 'all' && <div className="train-class-head"><b>{UNIT_CLASS_NAMES[cls]}</b> <span className="muted">· {CLASS_TAG[cls]}</span></div>}
          <div className="unit-grid">
            {unitsOfClass(cls).map((u) => {
              const d = UNITS[u];
              const locked = !unitUnlocked(p, u);
              const q = qty[u] ?? 10;
              const owned = p.troops[u] ?? 0;
              return (
                <div className={'card unit-card' + (locked ? ' locked' : '')} key={u} data-unit={u}>
                  <div className="row unit-head">
                    <span className={'tier-pill t' + d.tier}>T{d.tier}</span>
                    <b className="unit-name">{d.name}</b>
                    <span className="muted owned">Owned: {owned}</span>
                  </div>
                  <div className="unit-class"><span className={'cls cls-' + cls}>{UNIT_CLASS_NAMES[cls]}</span> <span className="counter-tag">{CLASS_TAG[cls]}</span></div>
                  <div className="stat-strip">
                    <span><i>ATK</i>{d.attack}</span><span><i>DEF</i>{d.defense}</span><span><i>SPD</i>{d.speed}</span><span><i>Carry</i>{d.carry}</span>
                    {d.siege > 0 && <span className="siege-weight"><i>Siege Wt</i>{d.siege}</span>}
                  </div>
                  {locked ? (
                    <div>
                      <div className="lock-reason">🔒 {unitLockText(u, p)}</div>
                      <div className="row train-controls">
                        <button className="btn small train-btn" disabled title={unitLockText(u, p)}>Locked</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="unit-cost"><Cost s={s} cost={{ food: d.cost.food * q, wood: d.cost.wood * q, stone: d.cost.stone * q, gold: d.cost.gold * q }} /></div>
                      <div className="row train-controls">
                        <input type="number" min={1} value={q} aria-label={`${d.name} quantity`} onChange={(e) => setQty({ ...qty, [u]: Math.max(1, Math.floor(+e.target.value || 1)) })} />
                        {[1, 5, 10].map((n) => <button key={n} className="btn small gold qty-btn" onClick={() => setQty({ ...qty, [u]: q + n })}>+{n}</button>)}
                      </div>
                      <div className="row train-controls">
                        <span className="muted">⏱ {dur(((d.minutes * q) / s.speed) * MIN / speedMult(u))}</span>
                        <button className="btn small train-btn" disabled={!!job && !!p.trainNext} onClick={() => dispatchAction({ type: 'train_troops', unit: u, count: q }, (st, t) => trainTroops(st, 'player', u, q, t), job ? 'Training queued as next up' : 'Training started')}>{job ? 'Queue next' : 'Train'}</button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </>
  );
}

function HealPanel({ s, now, dispatchAction }: { s: GameState; now: number; dispatchAction: DispatchAction }) {
  const p = playerTown(s);
  const wounded = UNIT_IDS.reduce((a, u) => a + (p.wounded[u] ?? 0), 0);
  const job = p.healQueue[0];
  return (
    <>
      <p>{BUILDINGS.hospital.desc} Beds: <b>{hospitalCap(p)}</b>. If the Hospital is full, extra wounded are lost.</p>
      <div className="card">
        <b>Wounded: {wounded}</b>
        <div className="muted">{UNIT_IDS.filter((u) => (p.wounded[u] ?? 0) > 0).map((u) => `${p.wounded[u]} ${UNITS[u].name}`).join(', ') || 'None'}</div>
        {wounded > 0 && <div style={{ marginTop: 4 }}>Heal cost: <Cost s={s} cost={healCost(p.wounded)} /></div>}
      </div>
      {job ? <div className="card"><div className="muted">Healing {UNIT_IDS.reduce((a, u) => a + (job.troops[u] ?? 0), 0)} troops · {dur(job.endsAt - now)}</div><Progress from={job.startedAt} to={job.endsAt} now={now} cls="green" /></div>
        : <button className="btn" disabled={wounded === 0} onClick={() => dispatchAction({ type: 'heal_wounded' }, (st, t) => healWounded(st, 'player', t), 'Healing started')}>Heal all</button>}
    </>
  );
}

function ResearchTip({ d, effects, next }: { d: { name: string; desc: string }; effects: UpgradeEffectL[]; next: number }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="tip-wrap" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button type="button" className="tip-btn" aria-label={`What does ${d.name} do?`} aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }} onBlur={() => setOpen(false)}>?</button>
      {open && (
        <span className="tip-pop" role="tooltip">
          <b>{d.name}</b>: {d.desc}
          {effects.length > 0 && <ul>{effects.map((e, i) => <li key={i}>{e.label}: {e.from} → {e.to}{e.delta ? ` (${e.delta})` : ''}</li>)}</ul>}
          {effects.length === 0 && <div>Level {next} is the maximum.</div>}
        </span>
      )}
    </span>
  );
}
type UpgradeEffectL = { label: string; from: string; to: string; delta?: string };

function ResearchPanel({ s, now, act, dispatchAction }: { s: GameState; now: number; act: Act; dispatchAction: DispatchAction }) {
  const p = playerTown(s);
  const job = p.researchQueue[0];
  const [branch, setBranch] = useState<ResearchBranch>('economy');
  const ids = researchInBranch(branch);
  return (
    <>
      <p className="muted">Academy Lv {p.buildings.academy}: research speed <b>+{Math.round(academyResearchSpeedBonus(p.buildings.academy) * 100)}%</b>.</p>
      <div className="rtabs" role="tablist">
        {RESEARCH_BRANCHES.map((b) => {
          const list = researchInBranch(b.id);
          const done = list.reduce((a, r) => a + (p.research[r] ?? 0), 0);
          const total = list.reduce((a, r) => a + RESEARCH[r].maxLevel, 0);
          return (
            <button key={b.id} role="tab" aria-selected={branch === b.id} className={'rtab' + (branch === b.id ? ' active' : '')} onClick={() => setBranch(b.id)}>
              <span>{b.icon} {b.name}</span><small>{done}/{total}</small>
            </button>
          );
        })}
      </div>
      <QueueSlots s={s} now={now} kind="research" act={act} />
      {job && (
        <div className="card research-queue">
          <div className="row" style={{ marginTop: 2 }}>
            <span className="muted">Speed up ({s.speedups}m available):</span>
            {[5, 15, 60].map((m) => <button key={m} className="btn small gold" disabled={s.speedups < m} onClick={() => dispatchAction({ type: 'use_speedup', target: 'research', minutes: m }, (st, t) => useSpeedup(st, 'research', m, t))}>⏩ {m}m</button>)}
          </div>
        </div>
      )}
      <div className="research-grid">
        {ids.map((r: ResearchId) => {
          const d = RESEARCH[r];
          const lvl = p.research[r] ?? 0;
          const effective = projectedResearch(p, r);
          const to = effective + 1;
          const maxed = effective >= d.maxLevel;
          const lock = job ? researchQueueLockReason(p, r) : researchLockReason(p, r);
          const effects = maxed ? [] : getResearchUpgradeEffects(s, p, r, effective, to);
          const time = researchTimeMs(s, p, r, to);
          return (
            <div className={'card research-card' + (lock && !maxed ? ' locked' : '')} key={r} data-research={r}>
              <div className="row between">
                <b>{d.icon} {d.name}</b>
                <span className="row" style={{ gap: 6 }}><span className="muted">Lv {lvl}/{d.maxLevel}</span><ResearchTip d={d} effects={effects} next={effective} /></span>
              </div>
              <div className="muted research-desc">{d.desc}</div>
              {effects.length > 0 && (
                <div className="upgrade-effects research-effects">
                  {effects.map((e, i) => (
                    <div className="effect-row" key={i}>
                      <span className="effect-label">{e.label}</span>
                      <span className="effect-vals"><span className="effect-from">{e.from}</span><span className="effect-arrow">→</span><b className="effect-to">{e.to}</b>{e.delta && <span className="effect-delta">({e.delta})</span>}</span>
                    </div>
                  ))}
                </div>
              )}
              {maxed ? <div className="muted">{lvl >= d.maxLevel ? 'Maximum level reached.' : `Maximum level (Lv ${d.maxLevel}) is already in progress or queued.`}</div> : lock ? <div className="research-lock">🔒 {lock}</div> : (
                <div className="row between" style={{ marginTop: 4 }}>
                  <Cost s={s} cost={researchCost(r, to, p)} />
                  <span className="row"><span className="muted">⏱ {dur(time)}</span>
                    <button className="btn small" disabled={!!job && !!p.researchNext} onClick={() => { if (!dispatchAction({ type: 'start_research', research: r }, (st, t) => startResearch(st, 'player', r, t), job ? 'Research queued as next up' : 'Research started')) playBuild(); }}>{job ? `Queue research Lv ${to}` : `Research Lv ${to}`}</button></span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

function HeroHallPanel({ s, now, dispatchAction }: { s: GameState; now: number; dispatchAction: DispatchAction }) {
  const p = playerTown(s);
  return (
    <>
      <p>Hero energy: <b>{Math.floor(s.energy)}/{energyMax(s)}</b>. Hero medals: <b>{s.medals}</b>. Gear materials: <b>{s.materials}</b>.</p>
      {s.heroes.map((h) => {
        const d = HEROES[h.id];
        return (
          <div className={'card hero-card' + (h.unlocked ? '' : ' locked')} key={h.id}>
            <img className="portrait" src={asset(d.art)} alt={d.name} />
            <div style={{ flex: 1 }}>
              <b>{d.name}</b> <span className="muted">{d.title}</span>
              {h.unlocked ? <div className="muted">Level {h.level} · XP {Math.floor(h.xp)}/{heroXpForLevel(h.level)} {heroTraining(s, h.id) ? '· 🏟️ training' : heroBusy(s, 'player', h.id) ? '· marching' : ''}</div>
                : <div className="muted">Locked · unlock with {d.medalsToUnlock} hero medals (earned by hunting)</div>}
            </div>
          </div>
        );
      })}
      <TrainingArena s={s} now={now} dispatchAction={dispatchAction} />
      <p className="muted">Open the Heroes tab to see hero details, unlock heroes and craft gear. Hero Hall level {p.buildings.herohall}.</p>
    </>
  );
}

function RealmPanel({ s }: { s: GameState; now: number; act: Act }) {
  const p = playerTown(s);
  const mine = s.towns.filter((t) => t.owner === 'player');
  return (
    <>
      <p>March slots: <b>{s.marches.filter((m) => m.owner === 'player' && m.phase !== 'returning').length}/{marchSlots(s, 'player')}</b>. Storage per resource: <b>{fmt(storageCap(p))}</b>.</p>
      <p>Castles held: <b>{mine.length}</b></p>
      <p className="muted">Attack rival castles from the World Map to win battles and plunder their stores.</p>
    </>
  );
}

// ---------------- World map ----------------
function RelocateBanner({ s, now, pick, onCancel, onConfirm, onTerritory, onFoothold }: { s: GameState; now: number; pick: { x: number; y: number } | null; onCancel: () => void; onConfirm: () => void; onTerritory?: () => void; onFoothold?: () => void }) {
  const block = relocationBlockReason(s, 'player', now);
  const chk = pick && !block ? canRelocateTo(s, 'player', pick.x, pick.y, now) : null;
  const valid = !!chk && chk.ok;
  const joinMove = !!pick && valid && usesJoinMove(s, 'player', pick.x, pick.y, now);
  let status: string;
  let tone = '';
  if (block) { status = block; tone = ' bad'; }
  else if (!pick) { status = 'Tap an open spot to place'; }
  else if (chk && chk.ok) { status = '✓ Open spot in ' + zoneLabel(chk.zone); tone = ' good'; }
  else { status = chk && !chk.ok ? chk.reason : ''; tone = ' bad'; }
  return (
    <div className="reloc-banner" role="region" aria-label="Relocate Castle" onPointerDown={(e) => e.stopPropagation()}>
      <div className="reloc-title"><b>🏰 Relocate Castle</b>{!pick && !block ? <span> — Tap an open spot to place</span> : null}</div>
      <AllianceJoinMoveNotice s={s} now={now} selected={joinMove} />
      {(!pick && !block) ? null : <div className={'reloc-status' + tone} aria-live="polite">{status}</div>}
      <div className="reloc-actions">
        <button type="button" className="btn gold small" disabled={!valid} onClick={onConfirm}>{joinMove ? 'Use Free Alliance Move' : 'Confirm Relocation'}</button>
        <button type="button" className="btn small" onClick={onCancel}>Cancel</button>
      </div>
      <div className="reloc-actions">
        {onTerritory && connectedStructures(s, 'player').length > 0 && <button type="button" className="btn small blue" onClick={onTerritory}>🗺️ Move to Alliance Territory</button>}
        {onFoothold && activeBreaches(s, 'player', now).length > 0 && <button type="button" className="btn small gold" onClick={onFoothold}>⚑ Jump to New Foothold (Free!)</button>}
      </div>
      {!block && <div className="reloc-note muted">{joinMove ? 'Free alliance move · green ring = open spot' : activeJoinMove(s, 'player', now) ? (pick ? 'This spot does not use your free alliance move · green ring = open spot' : 'Choose a spot in allied territory to use your free alliance move · green ring = open spot') : 'Free · 4h game-time cooldown (2h inside alliance territory) · green ring = open spot'}</div>}
    </div>
  );
}

type MapTargetType = 'node' | 'monster' | 'town' | 'landmark' | 'gate' | 'tower' | 'dock' | 'territory';
type OpenTarget = (id: string, type: MapTargetType) => void;

export interface RelocateMode { active: boolean; pick: { x: number; y: number } | null }

function MapView({ s, now, openTarget, act, dispatchAction, highlightId, focusReq, reloc, setReloc, relocFocus, requestRelocZone, placeMode, setPlaceMode }: { s: GameState; now: number; openTarget: OpenTarget; act: Act; dispatchAction: DispatchAction; highlightId?: string | null; focusReq?: { x: number; y: number; n: number } | null; reloc: RelocateMode; setReloc: (r: RelocateMode) => void; relocFocus: { zone: number; n: number } | null; requestRelocZone: (r: { zone: number; n: number }) => void; placeMode: PlaceMode; setPlaceMode: (p: PlaceMode) => void }) {
  // The PixiJS renderer owns the camera (pan, inertia, wheel/pinch zoom); the React HUD drives it through this handle.
  const mapRef = useRef<PixiWorldMapHandle>(null);
  const myMarches = s.marches.filter((m) => m.owner === 'player');
  const [finderOpen, setFinderOpen] = useState(false);
  const [found, setFound] = useState<{ id: string; label: string } | null>(null);
  const [finderMsg, setFinderMsg] = useState<string | null>(null);
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [eventOpen, setEventOpen] = useState(false);
  const [courtOpen, setCourtOpen] = useState(false);
  const [zoneFocus, setZoneFocus] = useState<{ zone: number; n: number } | null>(null);
  const me = playerTown(s);
  const [landTap, setLandTap] = useState<{ x: number; y: number } | null>(null);
  const placeView: PlaceView | null = placeMode.active ? {
    active: true, pick: placeMode.pick, radius: placeMode.kind === 'fortress' ? FORTRESS_RADIUS : WATCHPOST_RADIUS,
    valid: (x, y) => territoryPickCheck(s, placeMode, x, y, now).ok,
    outline: (x, y) => territoryPreview(s, placeMode.kind, x, y),
    link: (x, y) => { if (placeMode.kind === 'fortress') return null; const n = nearestConnected(s, 'player', x, y); return n ? { x: n.x, y: n.y } : null; },
  } : null;
  const confirmPlace = () => {
    let ok = false;
    const coords = [placeMode.pick?.x ?? -1, placeMode.pick?.y ?? -1];
    const err = act((st, t) => { const e = placeHere(st, placeMode, t); ok = !e; return e; },
      placeMode.moving ? 'Alliance Fortress move started' : placeMode.kind === 'fortress' ? 'Alliance Fortress construction started' : 'Frontier Watchpost construction started',
      placeMode.moving ? { type: 'game_action', action: 'move_fortress', args: coords } : { type: 'game_action', action: 'place_structure', args: [placeMode.kind, ...coords] });
    if (s.multiplayer && placeMode.moving && !err) ok = true;
    if (!err && ok) { playBuild(); if (placeMode.pick) mapRef.current?.focus(placeMode.pick.x, placeMode.pick.y, 0.6); setPlaceMode({ ...placeMode, active: false, pick: null }); }
  };
  const relocView: RelocateView | null = reloc.active ? { active: true, pick: reloc.pick, valid: (x, y) => canRelocateTo(s, 'player', x, y, now).ok, art: castleTierArt(me.buildings.castle), level: me.buildings.castle } : null;
  useEffect(() => {
    if (relocFocus && relocFocus !== zoneFocus) { setZoneFocus(relocFocus); const c = zoneCenter(relocFocus.zone); mapRef.current?.focus(c.x, c.y); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [relocFocus?.n]);
  const confirmReloc = () => {
    if (!reloc.pick) return;
    const { x, y } = reloc.pick;
    let ok = false;
    const freeAlliance = usesJoinMove(s, 'player', x, y, now);
    const err = act((st, t) => { const r = relocateTown(st, 'player', x, y, t, freeAlliance); ok = r.ok; return r.ok ? null : r.reason; }, 'Castle relocated', { type: 'game_action', action: freeAlliance ? 'relocate_alliance' : 'relocate', args: [x, y] });
    if (!err && ok) { playBuild(); setReloc({ active: false, pick: null }); mapRef.current?.focus(x, y, 0.8); }
  };
  return (
    <div className={'map' + (reloc.active ? ' relocating' : '')}>
      <PixiWorldMap ref={mapRef} s={s} now={now} highlightId={found?.id ?? highlightId} focusReq={focusReq} open={openTarget} relocate={relocView} onRelocatePick={(x, y) => setReloc({ active: true, pick: { x, y } })}
        place={placeView} onPlacePick={(x, y) => setPlaceMode({ ...placeMode, active: true, pick: { x, y } })}
        onEmptyTap={(x, y) => { if (!reloc.active && s.alliance?.founded) setLandTap({ x, y }); else setLandTap(null); }} />
      {landTap && !reloc.active && !placeMode.active && (
        <div className="reloc-banner" onPointerDown={(e) => e.stopPropagation()}>
          <div className="reloc-actions">
            <button type="button" className="btn gold small" onClick={() => { setPlaceMode({ active: true, kind: 'watchpost', pick: landTap }); setLandTap(null); }}>🗼 Build Watchpost Here</button>
            <button type="button" className="btn small" onClick={() => setLandTap(null)}>Cancel</button>
          </div>
        </div>
      )}
      {placeMode.active && <TerritoryPlaceBanner s={s} now={now} mode={placeMode} onCancel={() => setPlaceMode({ ...placeMode, active: false, pick: null })} onConfirm={confirmPlace} />}
      {reloc.active && <RelocateBanner s={s} now={now} pick={reloc.pick} onCancel={() => setReloc({ active: false, pick: null })} onConfirm={confirmReloc}
        onTerritory={() => { const st = connectedStructures(s, 'player')[0]; if (st) { mapRef.current?.focus(st.x, st.y, 0.6); } }}
        onFoothold={() => { const b = activeBreaches(s, 'player', now)[0]; const st = b?.footholdId ? structureById(s, b.footholdId) : b ? s.kingdom?.gates.find((g) => g.id === b.gateId) : undefined; if (st) mapRef.current?.focus(st.x, st.y, 0.7); }} />}
      <div className="march-tray">
        {myMarches.map((m) => (
          <div className="queue-chip row" key={m.id}>
            <span>{({ gather: 'Gathering army', hunt: 'Hunting army', attack: 'Attacking army', siege: 'Siege army', reinforce: 'Reinforcements', scout: 'Scouts', capture: 'Capture army' } as const)[m.kind]} · {({ outbound: 'Marching', gathering: 'Gathering', returning: 'Returning', besieging: 'Besieging' } as const)[m.phase]} · {m.phase === 'gathering' && m.gatherDoneAt ? dur(m.gatherDoneAt - now) : dur(m.arriveAt - now)}</span>
            {m.phase !== 'returning' && <button className="btn small red" onPointerDown={(e) => e.stopPropagation()} onClick={() => dispatchAction({ type: 'recall_march', marchId: m.id }, (st, t) => recallMarch(st, 'player', m.id, t))}>Recall</button>}
          </div>
        ))}
      </div>
      <LandmarkBuffPill s={s} />
      <PalaceEventHud s={s} now={now} onJump={() => mapRef.current?.jumpToPalace()} onOpen={() => setEventOpen(true)} onCourt={() => setCourtOpen(true)} />
      {overviewOpen && <div onPointerDown={(e) => e.stopPropagation()}><KingdomOverview s={s} now={now} close={() => setOverviewOpen(false)} onGo={(x, y) => mapRef.current?.focus(x, y)} onRelocate={(zone) => { setOverviewOpen(false); setReloc({ active: true, pick: null }); requestRelocZone({ zone, n: (relocFocus?.n ?? 0) + 1 }); }} /></div>}
      {eventOpen && <div onPointerDown={(e) => e.stopPropagation()}><PalaceEventPanel s={s} now={now} close={() => setEventOpen(false)} act={act} onJump={() => mapRef.current?.jumpToPalace()} onCourt={() => { setEventOpen(false); setCourtOpen(true); }} /></div>}
      {courtOpen && <div onPointerDown={(e) => e.stopPropagation()}><RoyalCourtPanel s={s} now={now} close={() => setCourtOpen(false)} act={act} /></div>}
      {found && <div className="finder-found" key={found.id + found.label}>🔍 {found.label}</div>}
      {finderOpen && (
        <MapFinder s={s} close={() => setFinderOpen(false)} onFind={(hit, what) => {
          if (!hit) { setFinderMsg('No matching ' + what + ' found.'); setFound(null); return; }
          setFinderMsg(null);
          mapRef.current?.focus(hit.x, hit.y, 0.9);
          setFound({ id: hit.id, label: hit.label });
          setFinderOpen(false);
        }} />
      )}
      {finderOpen && finderMsg && <div className="finder-found finder-miss">{finderMsg}</div>}
      <div className="map-controls" onPointerDown={(e) => e.stopPropagation()}>
        <button className={'iconbtn finder-btn' + (finderOpen ? ' on' : '')} aria-label="Find nearest node or monster" aria-expanded={finderOpen} title="Find nearest node or monster" onClick={() => { setFinderOpen((o) => !o); setFinderMsg(null); }}>🔍</button>
        <button className="iconbtn" onClick={() => mapRef.current?.zoomBy(1.2)}>＋</button>
        <button className="iconbtn" onClick={() => mapRef.current?.zoomBy(1 / 1.2)}>－</button>
        <button className="iconbtn" onClick={() => mapRef.current?.recenter()}>🏰</button>
        <button className={'iconbtn' + (overviewOpen ? ' on' : '')} aria-label="Kingdom Overview" title="Kingdom Overview" onClick={() => setOverviewOpen((o) => !o)}>🗺️</button>
      </div>
    </div>
  );
}


/** Carry numbers: whole numbers as-is, otherwise one decimal (Logistics can make carry fractional). */
const carryNum = (v: number) => (Math.abs(v - Math.round(v)) < 1e-6 ? Math.round(v) : Math.round(v * 10) / 10).toLocaleString('en-US');

function TargetPanel({ s, now, targetId, targetType, close, act, dispatchAction, showGate, onRelocate, nav }: { s: GameState; now: number; targetId: string; targetType: 'node' | 'monster' | 'town'; close: () => void; act: Act; dispatchAction: DispatchAction; showGate: (gateId: string) => void; onRelocate?: () => void; nav?: ProfileNav }) {
  const scout = useScoutSender(act);
  const p = playerTown(s);
  const [troops, setTroops] = useState<Troops>(() => ({ militia: p.troops.militia ?? 0 }));
  const unlocked = s.heroes.filter((h) => h.unlocked);
  // Gather marches default to no hero so Sir Bram stays free for the hunt that follows in the tutorial.
  const [hero, setHero] = useState<HeroId | null>(targetType === 'node' ? null : unlocked.find((h) => !heroBusy(s, 'player', h.id))?.id ?? null);
  const node = targetType === 'node' ? s.nodes.find((n) => n.id === targetId) : undefined;
  const mon = targetType === 'monster' ? s.monsters.find((m) => m.id === targetId) : undefined;
  const town = targetType === 'town' ? s.towns.find((t) => t.id === targetId) : undefined;
  const pos = node ?? mon ?? town;
  if (!pos) return null;
  const chosen: Troops = {};
  for (const u of UNIT_IDS) if ((troops[u] ?? 0) > 0) chosen[u] = troops[u];
  const send = (kind: MarchKind) => {
    const err = dispatchAction({ type: 'send_march', kind, targetId, troops: chosen, heroId: hero }, (st, t) => startMarch(st, 'player', { kind, targetId, troops: chosen, heroId: hero } as MarchRequest, t), 'March departed');
    if (!err && kind !== 'scout' && kind !== 'gather') playHorn();
    if (!err) close();
  };
  const title = node ? `${NODE_NAMES[node.kind]} · Level ${node.tier}` : mon ? `${mon.name} · Level ${mon.level}` : town!.name;
  const icon = node ? NODE_ART[node.kind] : mon ? monsterArt(mon) : castleTierArt(town!.buildings.castle);
  const mine = town?.owner === 'player';
  return (
    <Modal title={title} close={close} icon={icon} className="target-sheet">
      <GateBlockNotice s={s} x={pos.x} y={pos.y} targetId={targetId} onShowGate={showGate} />
      {node && <p>Resources left: <b>{fmt(node.amount)}</b> / {fmt(node.maxAmount)}. {node.gathererMarchId ? 'Someone is gathering here.' : 'Unoccupied.'}</p>}
      {mon && (() => {
        const tier = mon.tier ?? tierForLevel(mon.level);
        const unlocks = mon.boss ? MONSTER_BY_KIND[mon.kind]?.unlocksHero : undefined;
        const lockedHero = unlocks && !s.heroes.find((h) => h.id === unlocks)?.unlocked ? HEROES[unlocks].name : null;
        return (
          <div className="mon-meta row">
            <span className={'pill tier-' + tier}>Tier {tier} · {MONSTER_TIER_NAMES[tier]}</span>
            {mon.boss && <span className="pill apex">👑 Apex Boss</span>}
            {lockedHero && <span className="pill unlock">Unlocks {lockedHero}</span>}
          </div>
        );
      })()}
      {mon && <p>Power: <b>{fmt(mon.power)}</b>. {mon.boss ? 'Named Apex Boss: rich rewards (extra on the first victory), costs ' + MARCH.bossEnergy + ' hero energy.' : 'Hunts cost ' + MARCH.huntEnergy + ' hero energy.'} Rewards: hero XP, resources, gear materials, medals and speedups.</p>}
      {town && (
        <div className="profile-target-row">
          <span className="muted">{mine ? 'Your castle' : 'Lord'}:</span>
          <LordLink owner={town.owner} nav={nav}><b>{mine ? 'You' : town.name}</b></LordLink>
          {(() => { const al = allianceRefOf(s, town.owner); return al
            ? <AllianceLink akey={al.key} nav={nav} className="profile-alliance-pill"><span className="profile-banner" style={{ background: al.color }} aria-hidden="true" />{al.label}</AllianceLink>
            : <span className="profile-no-alliance">No Alliance</span>; })()}
        </div>
      )}
      {town && <RoyalBadge s={s} owner={town.owner} />}
      {town && !mine && <p>Castle level {town.buildings.castle}, walls level {town.buildings.walls}.</p>}
      {town && !mine && (() => { const bh = botHeroOf(s, town.owner); return bh ? <p className="rival-hero">🔭 Scout report · {isAlly(s, town.owner) ? 'Allied' : 'Rival'} hero: <b>{botHeroSummary(bh)}</b>{heroBusy(s, town.owner, bh.archetype) ? ' · away marching' : ' · defending the castle'}</p> : null; })()}
      {town && !mine && <CastleDiplomacy s={s} now={now} townId={town.id} act={act} />}
      {town && !mine && isAlly(s, town.owner) && <AllyAidStatus s={s} targetId={town.id} act={act} />}
      {town && mine ? <p>This is your castle.</p> : null}
      {town && mine && onRelocate && (() => {
        const why = relocationBlockReason(s, 'player', now);
        const zones = relocationZones(s, 'player').filter((z) => z !== zoneAt(town.x, town.y));
        return (
          <div className="card reloc-card">
            <b>🏰 Relocate Castle</b>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>Move your castle to any open spot in {zoneLabel(zoneAt(town.x, town.y))}{zones.length ? ', or into ' + zones.map(zoneLabel).join(', ') + (activeJoinMove(s, 'player', now) ? ' (within your alliance’s territory or opened by its gates)' : ' (opened by your alliance gates)') : ''}. Free, with a 4h game-time cooldown.</div>
            <AllianceJoinMoveNotice s={s} now={now} />
            <div className="row" style={{ marginTop: 6 }}>
              <button type="button" className="btn gold small" disabled={!!why} onClick={onRelocate}>Relocate Castle</button>
            </div>
            {why && <div className="reloc-why" style={{ fontSize: 12, marginTop: 4 }}>{why}</div>}
          </div>
        );
      })()}
      {town && mine ? null : (
        <>
          <div className="card troop-card">
            <b>Troops</b>
            {!UNIT_IDS.some((u) => (p.troops[u] ?? 0) > 0) && <div className="muted" style={{ marginTop: 4 }}>You have no troops yet. Train some in the Barracks first.</div>}
            {UNIT_IDS.filter((u) => (p.troops[u] ?? 0) > 0).map((u) => (
              <div className="row troop-row" key={u} style={{ marginTop: 4 }}>
                <span style={{ width: 110 }}>{UNITS[u].name} <span className="muted">/{p.troops[u]}</span>{node && <span className="troop-carry" title="Carry per troop"> · carry {carryNum(unitCarry(u, p.research))}</span>}</span>
                <input type="range" min={0} max={p.troops[u]} value={troops[u] ?? 0} onChange={(e) => setTroops({ ...troops, [u]: +e.target.value })} />
                <input type="number" min={0} max={p.troops[u]} value={troops[u] ?? 0} onChange={(e) => setTroops({ ...troops, [u]: Math.max(0, Math.min(p.troops[u] ?? 0, Math.floor(+e.target.value || 0))) })} />
              </div>
            ))}
            {node && (() => {
              const cap = computeGatherCarryCapacity(p.research, chosen);
              const left = node.amount;
              const got = gatherYield(cap, left);
              const resName = node.kind[0].toUpperCase() + node.kind.slice(1);
              const n = carryNum;
              const logi = rlvl(p.research, 'logistics');
              const none = troopCount(chosen) === 0;
              const clears = !none && cap >= left - 1e-9;
              return (
                <div className={'gather-carry' + (clears ? ' clears' : '')} aria-live="polite">
                  <div>
                    <b>Will collect: {got.toLocaleString('en-US')} / {Math.floor(left).toLocaleString('en-US')} {resName}</b>
                    {none ? ' — select troops to gather'
                      : clears ? <> — clears node{cap - left > 1e-6 ? ` (+${n(cap - left)} excess capacity)` : ''}</>
                      : <> <span className="muted">(carry capacity: {n(cap)})</span></>}
                  </div>
                  <div className="gather-carry-sub">
                    {[clears || none ? `Carry capacity: ${n(cap)}` : '', logi > 0 ? `Logistics Lv ${logi}: +${logi * 10}% carry` : '', !none && left > 0 ? `Gathering takes about ${dur(gatherDurationMs(s, 'player', node, chosen, hero))}` : '', !none && !clears && left > 0 ? 'add troops or tap Fill Node to take it all' : ''].filter(Boolean).join(' · ')}
                  </div>
                </div>
              );
            })()}
            {mon && (() => {
            const est = estimateHuntOutcome(s, mon, chosen, hero);
            const pw = (v: number) => Math.round(v).toLocaleString('en-US');
            const sub = [
              `Your hunt power: ${pw(est.playerPower)} vs Monster: ${pw(est.monsterPower)}`,
              est.heroName ? `${est.heroName} adds +${pw(est.heroPowerAdded)}` : '',
              !est.heroName && !est.noTroops ? 'No hero selected — hunts need a hero to lead' : '',
            ].filter(Boolean).join(' · ');
            return (
              <div className={'hunt-odds tone-' + est.tone} aria-live="polite">
                <div className="hunt-odds-head"><b>{est.label}</b></div>
                <div className="hunt-odds-sub">{sub}</div>
              </div>
            );
            })()}
            <div className="row" style={{ marginTop: 6 }}>
              <button className="btn small gold" onClick={() => { const all: Troops = {}; for (const u of UNIT_IDS) if (p.troops[u]) all[u] = p.troops[u]; setTroops(all); }}>All</button>
              <button className="btn small gold" onClick={() => setTroops({})}>None</button>
              {mon && <button className="btn small best-squad" title="Pick your best free hero and just enough troops for a high-confidence win" onClick={() => { const b = bestHuntSquad(s, mon); setHero(b.heroId); setTroops(b.troops); }}>⭐ Best Squad</button>}
              {town && !mine && <button className="btn small best-squad" title="Pick your strongest free hero and all available troops" onClick={() => { const b = bestAttackSquad(s); setHero(b.heroId); setTroops(b.troops); }}>⭐ Best Squad</button>}
              {node && <button className="btn small" title="Send just enough of your best haulers to carry everything left in this node" onClick={() => setTroops(selectTroopsForCarry(p.troops, node.amount, researchCarryMult(p.research)))}>Fill Node</button>}
            </div>
          </div>
          <div className="card hero-pick">
            <b>Hero</b>
            <div className="row" style={{ marginTop: 4 }}>
              <button aria-pressed={hero === null} className={'btn small' + (hero === null ? '' : ' gold')} onClick={() => setHero(null)}>No hero</button>
              {unlocked.map((h) => (
                <button key={h.id} aria-pressed={hero === h.id} className={'btn small' + (hero === h.id ? '' : ' gold')} disabled={heroBusy(s, 'player', h.id)} onClick={() => setHero(h.id)}>
                  {HEROES[h.id].name} Lv{h.level}{heroTraining(s, h.id) ? ' (training)' : heroBusy(s, 'player', h.id) ? ' (busy)' : ''}
                </button>
              ))}
            </div>
          </div>
          <MarchTime s={s} targetId={targetId} kind={node ? 'gather' : mon ? 'hunt' : town && isAlly(s, town.owner) ? 'reinforce' : 'attack'} troops={chosen} hero={hero} />
          <div className="row target-actions">
            {node && <button className="btn" onClick={() => send('gather')}>Gather</button>}
            {mon && <button className="btn" onClick={() => send('hunt')}>Hunt</button>}
            {town && !mine && !isAlly(s, town.owner) && <button className="btn red" onClick={() => send('attack')}>Attack</button>}
            {town && !mine && isAlly(s, town.owner) && <button className="btn blue" onClick={() => send('reinforce')}>🛡️ Reinforce Ally</button>}
            {town && !mine && !friendlyScoutTarget(s, town.id) && <button className="btn blue scout-btn" onClick={() => { const err = scout(town.id, '🔭 Scouts dispatched to ' + town.name); if (!err) close(); }}>🔭 Scout</button>}
          </div>
          {mon && <RallyLauncher s={s} targetId={mon.id} troops={chosen} heroId={hero} act={act} onLaunched={close} />}
          {town && !mine && !isAlly(s, town.owner) && <RallyLauncher s={s} targetId={town.id} troops={chosen} heroId={hero} act={act} onLaunched={close} />}
          {town && !mine && isAlly(s, town.owner) && <p className="muted">🤝 This lord is your ally. Send reinforcements to help defend their castle; you can recall some or all of them anytime.</p>}
          {town && !mine && !isAlly(s, town.owner) && <p className="muted">Attacks and rallies are fought the moment your army arrives. Win the battle to plunder the castle's stores; resources protected by its Warehouse cannot be taken.</p>}
        </>
      )}
      <span style={{ display: 'none' }}>{now}</span>
    </Modal>
  );
}


function holderLabel(lm: Landmark): string {
  return lm.owner === null ? 'Neutral' : lm.owner === 'player' ? 'You' : 'Rival Lord';
}

function LandmarkPanel({ s, now, id, close, act, dispatchAction, showGate, nav }: { s: GameState; now: number; id: string; close: () => void; act: Act; dispatchAction: DispatchAction; showGate: (gateId: string) => void; nav?: ProfileNav }) {
  const scout = useScoutSender(act);
  const p = playerTown(s);
  const lm = (s.landmarks ?? []).find((l) => l.id === id);
  const unlocked = s.heroes.filter((h) => h.unlocked);
  const mine = lm?.owner === 'player';
  const [troops, setTroops] = useState<Troops>(() => ({}));
  const [hero, setHero] = useState<HeroId | null>(unlocked.find((h) => !heroBusy(s, 'player', h.id))?.id ?? null);
  const [courtOpen, setCourtOpen] = useState(false);
  if (!lm) return null;
  const def = landmarkDef(lm);
  const allyHeld = landmarkHeldByAlly(s, lm);
  const own = lm.owner === null ? 'neutral' : mine ? 'mine' : allyHeld ? 'ally' : 'rival';
  const d = landmarkDefenders(lm);
  const chosen: Troops = {};
  for (const u of UNIT_IDS) if ((troops[u] ?? 0) > 0) chosen[u] = troops[u];
  const hidden = own === 'rival' && !lm.scouted;
  const action: 'capture' | 'reinforce' = mine || allyHeld ? 'reinforce' : 'capture';
  const send = () => {
    const err = dispatchAction({ type: 'send_march', kind: action, targetId: lm.id, troops: chosen, heroId: hero }, (st, t) => startMarch(st, 'player', { kind: action, targetId: lm.id, troops: chosen, heroId: hero }, t), action === 'capture' ? 'Capture march departed' : 'Reinforcements departed');
    if (!err) playHorn();
    if (!err) close();
  };
  const inbound = s.marches.filter((m) => m.targetId === lm.id && m.phase === 'outbound' && m.owner !== 'player');
  const myInbound = s.marches.filter((m) => m.targetId === lm.id && m.phase === 'outbound' && m.owner === 'player');
  const stationed = troopCountOf(lm.garrison);
  return (
    <Modal title={def.name} icon={LANDMARK_ART[lm.key]} close={close} className="target-sheet landmark-sheet">
      <div className="mon-meta row">
        <span className="pill lm-tier">{LANDMARK_TIER_NAMES[def.tier]}</span>
        <span className={'pill holder-' + own}>Holder: {lm.owner !== null && nav ? <HolderLinks s={s} owner={lm.owner} nav={nav} /> : allyHeld ? (allianceTag(s) ? '[' + allianceTag(s) + '] ' : '') + 'Ally · ' + (s.towns.find((t) => t.owner === lm.owner)?.name ?? 'Ally') : holderLabel(lm)}</span>
      </div>
      <GateBlockNotice s={s} x={lm.x} y={lm.y} targetId={lm.id} onShowGate={showGate} />
      {lm.id === 'lm_citadel' && palaceLockReason(s, lm.id, now) && <div className="card gate-block">🛡️ {palaceLockReason(s, lm.id, now)}</div>}
      {lm.id === 'lm_citadel' && <button type="button" className="btn gold royal-court-open" style={{ marginBottom: 6 }} onClick={() => setCourtOpen(true)}>👑 Royal Court — Monarch Powers & Royal Titles</button>}
      {courtOpen && <RoyalCourtPanel s={s} now={now} close={() => setCourtOpen(false)} act={act} />}
      <div className="card lm-buff" title="Any lord whose castle is in this zone can attack this landmark without connecting Watchposts. Attacks from other zones must pass through gates controlled by the attacker's alliance."><b>Buff while held:</b> {def.buffText}{(mine || allyHeld) ? <span className="lm-active"> · Active for your realm</span> : null}
        <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Anyone in this zone can attack without connecting Watchposts. Attacks from other zones require open gates.</div>
        {holdingBenefitStatus(s, lm, true) && <div style={{ marginTop: 4, fontWeight: 600 }}>{holdingBenefitStatus(s, lm, true)}</div>}
        <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>Buffs always apply to the holding alliance, or only to a holder without an alliance. Alliance Treasury income applies only while the holding alliance's territory connects to this landmark.</div>
      </div>
      <DurabilityBar s={s} now={now} id={lm.id} />
      {(() => {
        const baseInc = landmarkTreasuryIncome(lm);
        const tithe = (mine || allyHeld) ? allianceTreasuryIncomeMult(allianceResearchLevels(s, allianceKeyOfViewer(s, 'player'))) : 1;
        const inc = { wood: Math.round(baseInc.wood * tithe), stone: Math.round(baseInc.stone * tithe), gold: Math.round(baseInc.gold * tithe) };
        return (
          <div className="card lm-income">
            <b>Alliance Treasury income while held:</b> +{fmt(inc.wood)} wood · +{fmt(inc.stone)} stone · +{fmt(inc.gold)} gold / hr
            {(mine || allyHeld) ? <span className="lm-active"> · {holdingBenefitsActive(s, lm.owner, lm.x, lm.y, lm) ? 'Paying into your Alliance Treasury' : holdingBenefitStatus(s, lm, true)}</span> : null}
          </div>
        );
      })()}
      <div className="card">
        {hidden ? (
          <div className="row between"><span>Garrison: <b>unknown</b> <span className="muted">(held by a rival lord)</span></span>
            <button className="btn small blue" onClick={() => scout(lm.id)}>🔭 Scout</button></div>
        ) : (
          <>
            <div>Garrison power: <b>{fmt(d.troops ? Object.entries(d.troops).reduce((a, [u, n]) => a + (n ?? 0) * UNITS[u as UnitId].defense, 0) : 0)}</b> · {troopCountOf(d.troops)} troops{d.watch ? ' (small local watch)' : ''}</div>
            <div className="muted">{UNIT_IDS.filter((u) => (d.troops[u] ?? 0) > 0).map((u) => `${d.troops[u]} ${UNITS[u].name}`).join(', ') || 'No defenders'}</div>
            {mine && <div className="muted">{stationed > 0 ? `Your stationed garrison: ${stationed} troops.` : 'No troops stationed — a small local watch holds it for you until defeated.'}</div>}
            {lm.owner === null && <div className="muted lm-regen-note">Neutral garrison slowly recovers.</div>}
          </>
        )}
        {!hidden && !mine && !friendlyScoutTarget(s, lm.id) && <div className="row" style={{ marginTop: 4 }}><button className="btn small blue scout-btn" onClick={() => scout(lm.id)}>🔭 Scout</button></div>}
        {inbound.length > 0 && <div className="lm-inbound">⚠️ {inbound.length} rival march{inbound.length > 1 ? 'es' : ''} heading here</div>}
        {myInbound.length > 0 && <div className="muted">Your march is on the way ({dur(myInbound[0].arriveAt - now)}).</div>}
      </div>
      <div className="card troop-card">
        <b>{mine || allyHeld ? 'Troops to reinforce' : 'Troops'}</b>
        {!UNIT_IDS.some((u) => (p.troops[u] ?? 0) > 0) && <div className="muted" style={{ marginTop: 4 }}>You have no troops at home. Train some in the Barracks first.</div>}
        {UNIT_IDS.filter((u) => (p.troops[u] ?? 0) > 0).map((u) => (
          <div className="row troop-row" key={u} style={{ marginTop: 4 }}>
            <span style={{ width: 110 }}>{UNITS[u].name} <span className="muted">/{p.troops[u]}</span></span>
            <input type="range" min={0} max={p.troops[u]} value={Math.min(troops[u] ?? 0, p.troops[u] ?? 0)} onChange={(e) => setTroops({ ...troops, [u]: +e.target.value })} />
            <input type="number" min={0} max={p.troops[u]} value={Math.min(troops[u] ?? 0, p.troops[u] ?? 0)} onChange={(e) => setTroops({ ...troops, [u]: Math.max(0, Math.min(p.troops[u] ?? 0, Math.floor(+e.target.value || 0))) })} />
          </div>
        ))}
        {!mine && (() => {
          const est = estimateLandmarkCapture(s, lm, chosen, hero);
          const pw = (v: number) => Math.round(v).toLocaleString('en-US');
          return (
            <div className={'hunt-odds tone-' + est.tone} aria-live="polite">
              <div className="hunt-odds-head"><b>{est.label}</b></div>
              <div className="hunt-odds-sub">{[`Your attack power: ${pw(est.playerPower)} vs Garrison: ${hidden ? '?' : pw(est.defenderPower)}`, est.heroName ? `Hero: ${est.heroName}` : 'No hero selected', est.tip].join(' · ')}</div>
            </div>
          );
        })()}
        <div className="row" style={{ marginTop: 6 }}>
          <button className="btn small gold" onClick={() => { const all: Troops = {}; for (const u of UNIT_IDS) if (p.troops[u]) all[u] = p.troops[u]; setTroops(all); }}>All</button>
          <button className="btn small gold" onClick={() => setTroops({})}>None</button>
          {!mine && <button className="btn small best-squad" title="Pick your strongest free hero and all available troops" onClick={() => { const b = bestAttackSquad(s); setHero(b.heroId); setTroops(b.troops); }}>⭐ Best Squad</button>}
        </div>
      </div>
      <div className="card hero-pick">
        <b>Hero</b>
        <div className="row" style={{ marginTop: 4 }}>
          <button aria-pressed={hero === null} className={'btn small' + (hero === null ? '' : ' gold')} onClick={() => setHero(null)}>No hero</button>
          {unlocked.map((h) => (
            <button key={h.id} aria-pressed={hero === h.id} className={'btn small' + (hero === h.id ? '' : ' gold')} disabled={heroBusy(s, 'player', h.id)} onClick={() => setHero(h.id)}>
              {HEROES[h.id].name} Lv{h.level}{heroTraining(s, h.id) ? ' (training)' : heroBusy(s, 'player', h.id) ? ' (busy)' : ''}
            </button>
          ))}
        </div>
        <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Your hero returns home after the march; surviving troops stay as the garrison.</div>
      </div>
      <MarchTime s={s} targetId={lm.id} kind={action} troops={chosen} hero={hero} />
      {allyHeld && <AllyAidStatus s={s} targetId={lm.id} act={act} />}
      {!mine && !allyHeld && <RallyLauncher s={s} targetId={lm.id} troops={chosen} heroId={hero} act={act} onLaunched={close} />}
      {mine && <p className="muted lm-recall-note">Recall Garrison lets you bring home some or all of your stationed troops, here or from the Army screen. You keep the landmark: a small local watch holds it until an enemy defeats it.</p>}
      <div className="row target-actions">
        {!mine && !allyHeld && <button className="btn red" onClick={send}>⚔️ {lm.owner === null ? 'Capture' : 'Attack'}</button>}
        {mine && <button className="btn blue" onClick={send}>Reinforce</button>}
        {allyHeld && <button className="btn blue" onClick={send}>🛡️ Reinforce Ally</button>}
        {mine && <RecallGarrison s={s} kind="landmark" id={lm.id} act={act} label="Recall Garrison" className="btn gold" disabled={stationed === 0} />}
      </div>
      <span style={{ display: 'none' }}>{now}</span>
    </Modal>
  );
}

// ---------------- Heroes, quests, reports ----------------
function HeroesScreen({ s, act, dispatchAction }: { s: GameState; act: Act; dispatchAction: DispatchAction }) {
  return (
    <div className="list-screen">
      <h2>Heroes</h2>
      <div className="card row">
        <span>🏅 Hero medals: <b>{s.medals}</b></span>
        <span><img src={asset('icons/material.png')} alt="" style={{ width: 20, verticalAlign: 'middle' }} /> Gear materials: <b>{s.materials}</b></span>
        <span>⚡ Energy: <b>{Math.floor(s.energy)}/{energyMax(s)}</b></span>
      </div>
      {s.heroes.map((h) => {
        const d = HEROES[h.id];
        return (
          <div className={'card hero-card' + (h.unlocked ? '' : ' locked')} key={h.id}>
            <img className="portrait" src={asset(d.art)} alt={d.name} />
            <div style={{ flex: 1 }}>
              <div className="row between"><b>{d.name}</b><span className="muted">{d.role}</span></div>
              <div className="muted">{d.title}</div>
              {h.unlocked ? (
                <>
                  <div className="muted">Level {h.level}{heroTraining(s, h.id) ? <span className="training-badge"> · 🏟️ Training</span> : heroBusy(s, 'player', h.id) ? ' · marching' : ''}</div>
                  <Progress from={0} to={heroXpForLevel(h.level)} now={h.xp} />
                  <div className="muted">XP {Math.floor(h.xp)} / {heroXpForLevel(h.level)}</div>
                  <HeroPowerLine s={s} h={h} />
                  <HeroSkills s={s} h={h} act={act} />
                  <div className="section-label">Gear · 6 slots</div>
                  <HeroGearSlots s={s} h={h} act={act} />
                </>
              ) : (
                <>
                  {d.unlockBossName && <div className="unlock-hint">🔒 Defeat {d.unlockBossName} (Lv {d.unlockBossLevel} Apex Boss) to unlock</div>}
                  <button className="btn small" style={{ marginTop: 6 }} onClick={() => dispatchAction({ type: 'unlock_hero', heroId: h.id }, (st) => unlockHero(st, h.id), 'Hero unlocked!')}>{d.unlockBossName ? 'Or unlock' : 'Unlock'} ({d.medalsToUnlock} medals)</button>
                </>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function rewardText(r: ChapterReward): React.ReactNode {
  const extras = ['⏩ ' + r.speedups + 'm'];
  if (r.heroXp) extras.push('✨ ' + r.heroXp + ' hero XP');
  if (r.materials) extras.push('🧱 ' + r.materials + ' materials');
  return (
    <>
      <span style={{ color: '#1d6b2f', fontWeight: 600 }}>
        {RES.filter((k) => r.resources[k]).map((k) => (
          <span key={k} style={{ whiteSpace: 'nowrap', marginRight: 8 }}>+{fmt(r.resources[k]!)} {k[0].toUpperCase() + k.slice(1)}</span>
        ))}
      </span>
      <span>{extras.join(' · ')}</span>
    </>
  );
}

function QuestsScreen({ s, dispatchAction }: { s: GameState; dispatchAction: DispatchAction }) {
  const chapters = chapterViews(s);
  const current = chapters.find((c) => c.unlocked && !c.complete) ?? chapters[chapters.length - 1];
  return (
    <div className="list-screen chapters-screen">
      <h2>📜 Chapters</h2>
      <p className="muted">Six chapters lead from your first castle to the Grand Palace on Sunday Siege Day. Each objective and each completed chapter pays speedups, resources, hero XP and forging materials. Nothing in Realm Wars can be bought.</p>
      {chapters.map((ch) => {
        const locked = !ch.unlocked;
        return (
          <div className={'card chapter-card' + (locked ? ' locked' : '') + (ch.n === current.n ? ' current' : '')} key={ch.n}>
            <div className="row between"><b>Chapter {ch.n}: {ch.title}</b><span className="muted">{locked ? '🔒 Locked' : ch.complete ? (ch.chestClaimed ? '✅ Complete' : '🎁 Chest ready') : ch.objectives.filter((o) => o.done).length + '/' + ch.objectives.length}</span></div>
            <div className="muted">{ch.desc}</div>
            {!locked && ch.objectives.map((o) => (
              <div className="chapter-objective" key={o.id} style={{ borderTop: '1px solid rgba(255,255,255,0.08)', marginTop: 6, paddingTop: 6 }}>
                <div className="row between"><span>{o.done ? '☑' : '☐'} <b>{o.title}</b></span><span className="muted">{Math.min(o.progress, o.goal)}/{o.goal}</span></div>
                <div className="muted" style={{ fontSize: 12 }}>{o.desc}</div>
                <Progress from={0} to={o.goal} now={Math.min(o.progress, o.goal)} cls="green" />
                <div className="row between" style={{ marginTop: 4 }}>
                  <span className="muted" style={{ fontSize: 12 }}>{rewardText(o.reward)}</span>
                  {o.claimed ? <span className="muted">Claimed</span> : <button className="btn small" disabled={!o.done} onClick={() => { if (!dispatchAction({ type: 'claim_chapter_objective', objectiveId: o.id }, (st) => claimChapterObjective(st, o.id, (x, xp) => grantChapterXp(x, xp)), 'Reward claimed')) playCoin(); }}>Claim</button>}
                </div>
              </div>
            ))}
            {!locked && (
              <div className="row between chapter-chest" style={{ marginTop: 8 }}>
                <span>🎁 <b>Chapter Completion Chest</b> <span className="muted" style={{ fontSize: 12 }}>{rewardText(ch.chest)}</span></span>
                {ch.chestClaimed ? <span className="muted">Opened</span> : <button className="btn small gold" disabled={!ch.complete || ch.objectives.some((o) => !o.claimed)} title={ch.objectives.some((o) => !o.claimed) ? 'Claim every objective first' : undefined} onClick={() => { if (!dispatchAction({ type: 'claim_chapter_chest', chapter: ch.n }, (st) => claimChapterChest(st, ch.n, (x, xp) => grantChapterXp(x, xp)), 'Chapter chest opened!')) playCoin(); }}>Open Chest</button>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

type ScoutJump = (x: number, y: number, id: string | null, open: boolean) => void;

function ScoutReportCard({ intel, now, act, jump, report, shared = false, s }: { intel: ScoutIntel; now: number; act: Act; jump: ScoutJump; report?: Report; shared?: boolean; s?: GameState }) {
  const scout = useScoutSender(act);
  const ctx = useScoutUi();
  const ago = Math.max(0, now - intel.scoutedAt);
  const age = ago < 60_000 ? 'just now' : dur(ago) + ' ago';
  const approx = (n: number | undefined, a?: boolean) => (n === undefined ? '—' : (a ? '~' : '') + fmt(n));
  const rescout = () => scout(intel.targetId, '🔭 Scouts dispatched to ' + intel.targetName);
  const friendly = !!s && friendlyScoutTarget(s, intel.targetId);
  return (
    <div className="scout-report">
      <div className="scout-head">
        <span className="pill">Intel tier {intel.tier}/5 · Watchtower Lv {intel.watchtowerLevel}{intel.signalScoutsLevel ? ' · Signal Scouts Lv ' + intel.signalScoutsLevel : ''}</span>
        <span className={'scout-odds odds-' + intel.odds.toLowerCase()}>{intel.odds}</span>
      </div>
      {intel.scoutsSent !== undefined && <div className="scout-line scout-outcome">🕵️ Scouts: <b>{intel.scoutsSent}</b> sent · <b>{intel.scoutsLost ?? 0}</b> lost · <b>{intel.scoutsSurvived ?? 0}</b> survived{intel.survivalTier !== undefined && <> · survival earned tier {intel.survivalTier}{intel.maxTier !== undefined && intel.survivalTier > intel.maxTier ? ', capped at ' + intel.maxTier + ' by your Watchtower and Signal Scouts' : ''}</>}</div>}
      <div className="scout-grid">
        <div><small>Held by</small><b>{intel.holder}</b></div>
        {intel.zone && <div><small>Zone</small><b>{intel.zone}</b></div>}
        {intel.castleLevel !== undefined && <div><small>Castle</small><b>Lv {intel.castleLevel}</b></div>}
        <div><small>Garrison</small><b>{intel.garrisonTotal !== undefined ? approx(intel.garrisonTotal, intel.garrisonApprox) + ' troops' : intel.garrisonBand}</b></div>
        {intel.reinforcements !== undefined && <div><small>Reinforcements</small><b>{fmt(intel.reinforcements)}</b></div>}
        {intel.walls !== undefined && <div><small>Walls</small><b>Lv {intel.walls}</b></div>}
        {intel.watchtower !== undefined && <div><small>Watchtower</small><b>Lv {intel.watchtower}</b></div>}
        {intel.defenseBonusPct !== undefined && <div><small>Defense bonus</small><b>+{intel.defenseBonusPct}%</b></div>}
        {intel.shield && <div><small>Shield</small><b>{intel.shield}</b></div>}
        {intel.outgoingMarches !== undefined && <div><small>Outgoing marches</small><b>{intel.outgoingMarches}</b></div>}
        {intel.activeRallies !== undefined && <div><small>Active rallies</small><b>{intel.activeRallies}</b></div>}
      </div>
      {intel.resources && (
        <div className="scout-res">
          {RES.map((k) => <span key={k}><img src={asset(RES_ICON[k])} alt={k} /> {approx(intel.resources![k], intel.resourcesApprox)}</span>)}
          {intel.plunderable !== undefined && <span className="muted">Plunderable: {approx(intel.plunderable, intel.resourcesApprox)}{intel.storehouseProtection ? ' (Warehouse protects ' + fmt(intel.storehouseProtection) + ' each)' : ''}</span>}
        </div>
      )}
      {intel.garrison && <div className="scout-units">{intel.garrison.length ? intel.garrison.map((g) => <span key={g.unit} className="pill">{g.approx ? '~' : ''}{fmt(g.count)} {g.name}</span>) : <span className="muted">No defenders</span>}</div>}
      {intel.hero && <div className="scout-line">🦸 Defending hero: <b>{intel.hero}</b></div>}
      <div className="scout-line muted">⚔️ {shared ? "Sender's army power" : "Your army power"} {fmt(intel.yourPower)}{intel.enemyPower !== undefined ? ' vs defenders ' + fmt(intel.enemyPower) : ''} · {intel.oddsNote}</div>
      {intel.nextIntel && <div className="scout-line scout-next">🔒 {intel.nextIntel}</div>}
      <div className="row scout-actions">
        <button className="btn small blue" onClick={() => jump(intel.x, intel.y, intel.targetId, false)}>🗺️ Jump to Target</button>
        {!friendly && <button className="btn small red" onClick={() => jump(intel.x, intel.y, intel.targetId, true)}>⚔️ Attack</button>}
        {!friendly && <button className="btn small" onClick={() => jump(intel.x, intel.y, intel.targetId, true)}>🏳️ Launch Rally</button>}
        {!friendly && <button className="btn small gold" onClick={rescout}>🔭 Re-Scout</button>}
        {friendly && <span className="muted">🤝 Friendly target — scouting is unavailable.</span>}
        {!shared && ctx && report && s?.mpAllianceId && (
          <button className="btn small blue" disabled={report.sharedToAlliance === s.mpAllianceId} onClick={() => ctx.share?.(report.id)}>
            {report.sharedToAlliance === s.mpAllianceId ? '✓ Shared to Alliance' : '🤝 Share to Alliance'}
          </button>
        )}
      </div>
      <div className="muted scout-age">Scouted {age}</div>
    </div>
  );
}

function ReportsScreen({ s, now, act, jump }: { s: GameState; now: number; act: Act; jump: ScoutJump }) {
  // Detailed battle reports start expanded; older reports (no breakdown) simply show their lines.
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const toggle = (id: string) => setCollapsed((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <div className="list-screen">
      {warAlerts(s).length > 0 && (
        <div className="ally-alerts reports-war-alerts">
          <h2>🔔 Alliance Alerts</h2>
          <WarAlertCards alerts={warAlerts(s)} now={now} />
        </div>
      )}
      <h2>Battle & Hunt Reports</h2>
      {s.reports.map((r) => {
        const detailed = reportHasDetail(r);
        const open = detailed && !collapsed.has(r.id);
        return (
          <div className={'card report' + (r.win === true ? ' win' : r.win === false ? ' loss' : '') + (detailed ? ' detailed' : '')} key={r.id}>
            <div className="row between">
              <b>{r.war && <span className="report-war-tag">War</span>}{r.title}</b>
              <span className="row" style={{ gap: 6 }}>
                <span className="muted">{new Date(r.at).toLocaleDateString()} {clock(r.at)}</span>
                {detailed && <button type="button" className="btn small report-toggle" aria-expanded={open} onClick={() => toggle(r.id)}>{open ? 'Hide details ▴' : 'Details ▾'}</button>}
              </span>
            </div>
            {open && r.battleDetail && <BattleBreakdown d={r.battleDetail} />}
            {isScoutReport(r)
              ? <ScoutReportCard intel={r.scout} now={now} act={act} jump={jump} report={r} s={s} />
              : r.lines.filter((l) => Boolean(l) && !(open && l === CASUALTY_ORDER_TEXT && r.battleDetail?.notes.includes(CASUALTY_ORDER_TEXT))).map((l, i) => <div key={i} style={{ fontSize: 13 }}>{l}</div>)}
          </div>
        );
      })}
    </div>
  );
}

function SpeedupsModal({ s, now, close, dispatchAction }: { s: GameState; now: number; close: () => void; dispatchAction: DispatchAction }) {
  const p = playerTown(s);
  const rows: [SpeedupTarget, string, { startedAt: number; endsAt: number } | undefined][] = [
    ['build', 'Construction', p.buildQueue[0]], ['train', 'Training', p.trainQueue[0]], ['heal', 'Healing', p.healQueue[0]], ['research', 'Research', p.researchQueue[0]],
  ];
  return (
    <Modal title={`Speedups · ${s.speedups} minutes`} close={close}>
      <p className="muted">Speedups are earned from monster hunts, quests and conquests only.</p>
      {rows.map(([k, label, job]) => (
        <div className="card" key={k}>
          <div className="row between"><b>{label}</b><span className="muted">{job ? dur(job.endsAt - now) + ' left' : 'Idle'}</span></div>
          {job && <Progress from={job.startedAt} to={job.endsAt} now={now} />}
          <div className="row" style={{ marginTop: 6 }}>
            {[5, 15, 60].map((m) => <button key={m} className="btn small gold" disabled={!job || s.speedups < m} onClick={() => dispatchAction({ type: 'use_speedup', target: k, minutes: m }, (st, t) => useSpeedup(st, k, m, t))}>⏩ {m}m</button>)}
          </div>
        </div>
      ))}
    </Modal>
  );
}

function CreditsModal({ close }: { close: () => void }) {
  return (
    <Modal title="Art Credits" close={close}>
      <p>Realm Wars uses original custom art plus openly licensed icons that may be freely redistributed. Thank you to these artists!</p>
      {CREDITS.map((c) => (
        <div className="card" key={c.title}>
          <b>{c.url ? <a href={c.url} target="_blank" rel="noreferrer">{c.title}</a> : c.title}</b>
          <div className="muted">by {c.author} · {c.license}</div>
          <div style={{ fontSize: 13 }}>{c.used}</div>
        </div>
      ))}
      <p className="muted">CC-BY and CC-BY-SA art is used under its license with attribution. Modified versions of CC-BY-SA art, if any, remain under the same license.</p>
    </Modal>
  );
}


// ---------------- QoL: activity HUD, resource details, map finder ----------------
function marchTargetName(s: GameState, m: GameState['marches'][number]): string {
  if (m.targetType === 'node') { const n = s.nodes.find((x) => x.id === m.targetId); return n ? NODE_NAMES[n.kind] + ' Lv ' + n.tier : 'Resource node'; }
  if (m.targetType === 'monster') { const n = s.monsters.find((x) => x.id === m.targetId); return n ? n.name + ' Lv ' + n.level : 'Monster'; }
  if (m.targetType === 'landmark') { const l = (s.landmarks ?? []).find((x) => x.id === m.targetId); return l ? landmarkDef(l).name : 'Landmark'; }
  const t = s.towns.find((x) => x.id === m.targetId);
  return t ? t.name : 'Castle';
}

function ActivityHud({ s, now, open, setOpen, openBuilding, speedup, focusMarch, act, openAlliance }: {
  s: GameState; now: number; open: boolean; setOpen: (v: boolean) => void;
  openAlliance: (sub?: AllianceSubTab, rallyId?: string | null) => void;
  openBuilding: (id: BuildingId) => void; speedup: (t: SpeedupTarget) => void; focusMarch: (x: number, y: number, targetId: string | null) => void; act: Act;
}) {
  const p = playerTown(s);
  const marches = s.marches.filter((m) => m.owner === 'player');
  const allyRallies = (s.alliance?.rallies ?? []).length;
  const alliedCalls = visibleAllianceRallies(s).allied.filter((r) => r.phase === 'prep');
  const alertNav = useContext(WarAlertContext);
  const alertState = alertNav?.state ?? s;
  const allyAlerts = warAlerts(s).length + visibleAllianceAlerts(s).length;
  // Read alerts remain listed while active, but no longer count as notifications.
  const unreadAllyAlerts = unreadAllianceAlertCount(alertState);
  const active = p.buildQueue.length + p.researchQueue.length + p.trainQueue.length + p.healQueue.length + marches.length + allyRallies + unreadAllyAlerts + alliedCalls.length;
  const canSpeed = s.speedups >= 1;
  const idle: { id: BuildingId; label: string }[] = [];
  if (p.buildQueue.length === 0) idle.push({ id: 'castle', label: 'Builder idle' });
  if (p.buildings.academy > 0 && p.researchQueue.length === 0) idle.push({ id: 'academy', label: 'Academy idle' });
  if (p.buildings.barracks > 0 && p.trainQueue.length === 0) idle.push({ id: 'barracks', label: 'Barracks idle' });

  if (!open) {
    return (
      <button type="button" className="activity-pill" onClick={() => setOpen(true)} aria-expanded={false} aria-label={'Activity: ' + active + ' active'}>
        {'⏱'} {active > 0 ? active + ' active' : 'Activity'}{idle.length > 0 && <span className="activity-idle-dot" aria-hidden="true" />}
      </button>
    );
  }
  const nextRow = (key: string, icon: string, text: string, kind: 'build' | 'research' | 'train', bldg: BuildingId) => (
    <div className="activity-row queued" key={key}>
      <button type="button" className="activity-main" onClick={() => openBuilding(bldg)} title="Open building">
        <span className="activity-ico">{icon}</span><span className="activity-text">{text}</span><b className="activity-time">queued</b>
      </button>
      <button type="button" className="activity-speed" onClick={() => act((st, t) => cancelQueueJob(st, kind, 1, t), 'Queued project cancelled · full refund', { type: 'game_action', action: 'cancel_queue', args: [kind, 1] })} title="Cancel queued job (full refund)" aria-label="Cancel queued job">✕</button>
    </div>
  );
  const jobRow = (key: string, icon: string, text: string, left: number, target: SpeedupTarget, bldg: BuildingId) => (
    <div className="activity-row" key={key}>
      <button type="button" className="activity-main" onClick={() => openBuilding(bldg)} title="Open building">
        <span className="activity-ico">{icon}</span><span className="activity-text">{text}</span><b className="activity-time">{dur(left)}</b>
      </button>
      <button type="button" className="activity-speed" disabled={!canSpeed} onClick={() => speedup(target)} title={'Use ' + Math.min(5, Math.floor(s.speedups)) + 'm speedup'} aria-label="Speed up">⏩</button>
      {target !== 'heal' && <button type="button" className="activity-speed" onClick={() => act((st, t) => cancelQueueJob(st, target, 0, t), 'Cancelled · 50% refund', { type: 'game_action', action: 'cancel_queue', args: [target, 0] })} title="Cancel (50% refund)" aria-label="Cancel job">✕</button>}
    </div>
  );
  return (
    <div className="activity-panel" role="region" aria-label="Activity">
      <div className="activity-head">
        <b>⏱ Activity</b>
        <button type="button" className="activity-collapse" onClick={() => setOpen(false)} aria-label="Collapse activity" aria-expanded={true}>▾</button>
      </div>
      {alliedCalls.length > 0 && (
        <div className="activity-alliance">
          {alliedCalls.map((r) => {
            const info = rallyTargetInfo(s, r.targetId);
            const leader = s.towns.find((t) => t.owner === r.leaderId);
            const joined = r.joined.some((j) => j.owner === 'player') || s.marches.some((m) => m.owner === 'player' && m.allianceRole === 'alliedRallyJoin' && m.rallyId === r.id);
            return (
              <div className="activity-row allied-rally-activity" key={r.id}>
                <button type="button" className="activity-main" onClick={() => openAlliance('rallies', r.id)} title="Open Alliance → Rallies to join">
                  <span className="activity-ico">🏳️</span><span className="activity-text">{leader?.name ?? 'Ally'}'s rally → {info?.name ?? 'Target'}{joined ? ' · joined' : ' · tap to join'}</span><b className="activity-time">{dur(Math.max(0, r.departsAt - now))}</b>
                </button>
              </div>
            );
          })}
        </div>
      )}
      {(allyRallies > 0 || allyAlerts > 0) && (
        <div className="activity-alliance">
          <RallyCards s={s} now={now} act={act} focusMap={(x, y, id) => focusMarch(x, y, id)} />
          <AllianceAlertsList s={s} now={now} act={act} focusMap={(x, y, id) => focusMarch(x, y, id)} openRally={(id) => openAlliance('rallies', id)} />
        </div>
      )}
      {p.buildQueue.map((j) => jobRow('b' + j.building, '🔨', BUILDINGS[j.building].name + ' → Lv ' + j.toLevel, j.endsAt - now, 'build', j.building))}
      {p.buildNext && nextRow('bn', '🔨', 'Next up: ' + BUILDINGS[p.buildNext.building].name + ' → Lv ' + p.buildNext.toLevel, 'build', p.buildNext.building)}
      {p.researchQueue.map((j, i) => jobRow('r' + i, '📚', RESEARCH[j.research].name + ' → Lv ' + j.toLevel, j.endsAt - now, 'research', 'academy'))}
      {p.researchNext && nextRow('rn', '📚', 'Next up: ' + RESEARCH[p.researchNext.research].name + ' → Lv ' + p.researchNext.toLevel, 'research', 'academy')}
      {p.trainQueue.map((j, i) => jobRow('t' + i, '⚔️', 'Training ' + j.count + ' ' + UNITS[j.unit].name, j.endsAt - now, 'train', UNITS[j.unit].trainedIn === 'siegeWorkshop' ? 'siegeWorkshop' : 'barracks'))}
      {p.trainNext && nextRow('tn', '⚔️', 'Next up: ' + p.trainNext.count + ' ' + UNITS[p.trainNext.unit].name, 'train', UNITS[p.trainNext.unit].trainedIn === 'siegeWorkshop' ? 'siegeWorkshop' : 'barracks')}
      {p.healQueue.map((j, i) => jobRow('h' + i, '✚', 'Healing wounded', j.endsAt - now, 'heal', 'hospital'))}
      {marches.map((m) => {
        const f = m.phase === 'gathering' ? 1 : Math.max(0, Math.min(1, (now - m.departAt) / Math.max(1, m.arriveAt - m.departAt)));
        const x = m.sx + (m.tx - m.sx) * f, y = m.sy + (m.ty - m.sy) * f;
        const verb = m.phase === 'returning' ? 'Returning' : m.phase === 'gathering' ? 'Gathering' : m.kind === 'hunt' ? 'Hunting' : m.kind === 'gather' ? 'Marching to' : 'Marching to';
        const left = m.phase === 'gathering' && m.gatherDoneAt ? m.gatherDoneAt - now : m.arriveAt - now;
        return (
          <div className="activity-row" key={m.id}>
            <button type="button" className="activity-main" onClick={() => focusMarch(x, y, m.phase === 'returning' ? null : m.targetId)} title="Show on World Map">
              <span className="activity-ico">🚩</span><span className="activity-text">{verb} {m.phase === 'returning' ? 'home' : marchTargetName(s, m)}</span><b className="activity-time">{left === null ? '' : dur(left)}</b>
            </button>
          </div>
        );
      })}
      {active === 0 && <div className="activity-empty muted">Nothing in progress.</div>}
      {idle.length > 0 && (
        <div className="activity-idle">
          {idle.map((it) => <button type="button" key={it.label} className="activity-idle-chip" onClick={() => openBuilding(it.id)}><span className="activity-idle-dot" aria-hidden="true" />{it.label}</button>)}
        </div>
      )}
    </div>
  );
}

function ResourceDetail({ s, now, which, close }: { s: GameState; now: number; which: (typeof RES)[number] | 'energy'; close: () => void }) {
  const p = playerTown(s);
  let body: React.ReactNode;
  let title: string;
  let icon: React.ReactNode;
  if (which === 'energy') {
    const e = energyTiming(s, energyMax(s));
    title = 'Hero Energy';
    icon = <span style={{ fontSize: 22 }}>⚡</span>;
    body = (
      <>
        <div className="detail-big">{Math.floor(e.current)} / {e.max}</div>
        <div className="detail-row"><span>Regeneration</span><b>+1 every {e.regenMinutes} min</b></div>
        <div className="detail-row"><span>Next energy point</span><b>{e.msToNext <= 0 ? 'Full' : dur(e.msToNext)}</b></div>
        <div className="detail-row"><span>Full energy in</span><b>{e.msToFull <= 0 ? 'Full' : dur(e.msToFull)}</b></div>
        <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>Hunts cost {MARCH.huntEnergy} energy ({MARCH.bossEnergy} for Apex Bosses). Hero Hall levels raise your maximum.</div>
      </>
    );
  } else {
    const b = BUILDING_IDS.find((id) => BUILDINGS[id].produces === which)!;
    const lvl = p.buildings[b];
    const heroProd = cityHeroBonus(s, 'player').production;
    const total = productionPerHour(p, which) * s.speed * (1 + heroProd);
    const tech = which === 'food' ? 'farming' : which === 'wood' ? 'forestry' : 'masonry';
    const techLvl = rlvl(p.research, tech);
    const lmProd = landmarkBuffs(s, 'player').production;
    const royalProd = royalBuffsFor(s, 'player').production;
    const techMult = researchProductionMult(p.research, which);
    const base = lvl > 0 ? total / (techMult * (1 + lmProd + royalProd)) : 0;
    const cap = storageCap(p);
    const prot = warehouseProtection(p);
    const name = which[0].toUpperCase() + which.slice(1);
    title = name;
    icon = <img src={asset(RES_ICON[which])} alt="" />;
    body = (
      <>
        <div className="detail-big">{fmt(p.resources[which])} <small className="muted">/ {fmt(cap)} storage</small></div>
        {(p.buildings.warehouse ?? 0) > 0 && <div className="detail-row"><span>Warehouse storage bonus</span><b>+{fmt(warehouseStorageAt(p.buildings.warehouse))}</b></div>}
        <div className="detail-row"><span>Warehouse protection</span><b>{fmt(prot)} safe from raids</b></div>
        <div className="detail-row"><span>{BUILDINGS[b].name} Lv {lvl} (base)</span><b>+{fmt(base)}/h</b></div>
        <div className="detail-row"><span>{RESEARCH[tech as ResearchId]?.name ?? 'Research'} Lv {techLvl}</span><b>+{+( (techMult - 1) * 100 ).toFixed(1)}%</b></div>
        {s.speed !== 1 && <div className="detail-row"><span>World speed</span><b>×{s.speed}</b></div>}
        {heroProd > 0 && <div className="detail-row"><span>Hero skills (at home)</span><b>+{+(heroProd * 100).toFixed(1)}%</b></div>}
        {landmarkBuffs(s, 'player').production > 0 && <div className="detail-row"><span>Landmarks held</span><b>+{Math.round(landmarkBuffs(s, 'player').production * 100)}%</b></div>}
        {royalProd > 0 && <div className="detail-row"><span>Royal Title / Decree</span><b>+{Math.round(royalProd * 100)}%</b></div>}
        <div className="detail-row total"><span>Total production</span><b>+{fmt(total)}/h</b></div>
        {p.resources[which] >= cap && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Storage is full — upgrade the Warehouse or Castle to store more.</div>}
      </>
    );
  }
  void now;
  return (
    <div className="detail-back" onClick={close}>
      <div className="detail-pop" role="dialog" aria-label={title + ' details'} onClick={(e) => e.stopPropagation()}>
        <div className="detail-title">{icon}<b>{title}</b><button type="button" className="detail-close" onClick={close} aria-label="Close">✕</button></div>
        {body}
      </div>
    </div>
  );
}

function LandmarkBuffPill({ s }: { s: GameState }) {
  const [open, setOpen] = useState(false);
  const held = (s.landmarks ?? []).filter((l) => l.owner === 'player');
  return (
    <div className="lm-buffs" onPointerDown={(e) => e.stopPropagation()}>
      <button type="button" className={'lm-buff-pill' + (open ? ' on' : '')} aria-expanded={open} onClick={() => setOpen((o) => !o)} title="Landmark buffs">
        ⚑ {held.length}/{(s.landmarks ?? []).length} landmarks
      </button>
      {open && (
        <div className="lm-buff-pop" role="dialog" aria-label="Landmark buffs">
          <div className="detail-title"><span>⚑</span><b>Landmark buffs</b><button type="button" className="detail-close" onClick={() => setOpen(false)} aria-label="Close">✕</button></div>
          {(s.landmarks ?? []).map((lm) => {
            const def = landmarkDef(lm);
            const holder = lm.owner === null ? 'Neutral' : lm.owner === 'player' ? 'You' : 'Rival Lord';
            return <div key={lm.id} className={'detail-row' + (lm.owner === 'player' ? ' lm-held' : '')}><span>{def.icon} {def.name}<br /><small className="muted">{def.buffText}</small>{lm.owner !== null && <><br /><small className="muted">{holdingBenefitStatus(s, lm, true)}</small></>}</span><b>{holder}</b></div>;
          })}
          {held.length === 0 && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Capture Shrines, Sanctums or the Grand Palace to gain realm-wide buffs.</div>}
        </div>
      )}
    </div>
  );
}

function MapFinder({ s, onFind, close }: { s: GameState; onFind: (hit: { id: string; x: number; y: number; label: string } | null, what: string) => void; close: () => void }) {
  const [kind, setKind] = useState<Node['kind'] | 'any'>('any');
  const [nodeTier, setNodeTier] = useState<number | 'any'>('any');
  const [monLevel, setMonLevel] = useState<number | 'any'>('any');
  const nodeTiers = [...new Set(s.nodes.map((n) => n.tier))].sort((a, b) => a - b);
  const monLevels = [...new Set(s.monsters.filter((m) => m.alive).map((m) => m.level))].sort((a, b) => a - b);
  return (
    <div className="finder-pop" role="dialog" aria-label="Find on map" onPointerDown={(e) => e.stopPropagation()}>
      <div className="detail-title"><span>🔍</span><b>Find nearest</b><button type="button" className="detail-close" onClick={close} aria-label="Close finder">✕</button></div>
      <div className="finder-sec">
        <div className="finder-label">Resource nodes</div>
        <div className="row finder-kinds">
          {(['any', ...RES] as (Node['kind'] | 'any')[]).map((k) => (
            <button type="button" key={k} className={'finder-chip' + (kind === k ? ' on' : '')} aria-pressed={kind === k} onClick={() => setKind(k)}>
              {k === 'any' ? 'Any' : <img src={asset(RES_ICON[k])} alt={k} />}
            </button>
          ))}
        </div>
        <div className="row">
          <select aria-label="Node level" value={String(nodeTier)} onChange={(e) => setNodeTier(e.target.value === 'any' ? 'any' : +e.target.value)}>
            <option value="any">Any level</option>
            {nodeTiers.map((t) => <option key={t} value={t}>Level {t}</option>)}
          </select>
          <button type="button" className="btn small" onClick={() => { const n = findNearestNode(s, { kind, tier: nodeTier }); onFind(n ? { id: n.id, x: n.x, y: n.y, label: NODE_NAMES[n.kind] + ' Lv ' + n.tier } : null, 'unoccupied resource node'); }}>Find node</button>
        </div>
      </div>
      <div className="finder-sec">
        <div className="finder-label">Monsters</div>
        <div className="row">
          <select aria-label="Monster level" value={String(monLevel)} onChange={(e) => setMonLevel(e.target.value === 'any' ? 'any' : +e.target.value)}>
            <option value="any">Any level</option>
            {monLevels.map((t) => <option key={t} value={t}>Level {t}</option>)}
          </select>
          <button type="button" className="btn small" onClick={() => { const m = findNearestMonster(s, { level: monLevel }); onFind(m ? { id: m.id, x: m.x, y: m.y, label: m.name + ' Lv ' + m.level } : null, 'monster'); }}>Find monster</button>
        </div>
      </div>
      <div className="finder-sec">
        <div className="finder-label">Landmarks</div>
        <div className="row finder-landmarks">
          {(s.landmarks ?? []).map((lm) => {
            const def = landmarkDef(lm);
            const holder = lm.owner === null ? 'Neutral' : lm.owner === 'player' ? 'You' : 'Rival';
            return (
              <button type="button" key={lm.id} className={'finder-chip lm-chip lm-' + (lm.owner === null ? 'neutral' : lm.owner === 'player' ? 'mine' : 'rival')} title={def.buffText + (lm.owner !== null ? ' · ' + holdingBenefitStatus(s, lm, true) : '')} onClick={() => onFind({ id: lm.id, x: lm.x, y: lm.y, label: def.name + ' · ' + holder }, 'landmark')}>
                {def.icon} {def.name.replace('Shrine of ', '').replace('The ', '')}
              </button>
            );
          })}
        </div>
      </div>
      <div className="muted" style={{ fontSize: 11 }}>Nearest to your castle. Landmark chips jump straight to that landmark.</div>
    </div>
  );
}
