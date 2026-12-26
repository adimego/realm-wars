import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import './index.css';
import { loadGame, saveGame, clearSave } from './game/save/save';
import {
  tick, playerTown, upgradeBuilding, trainTroops, healWounded, startResearch, startMarch, recallMarch, sally, callForAid,
  unlockHero, useSpeedup, claimQuest, buildingCost, buildingTimeMs, researchCost, healCost, storageCap, hospitalCap,
  marchSlots, energyMax, productionPerHour, travelMs, heroBusy, siegeWeight, MIN,
  computeGatherCarryCapacity, gatherYield, unitCarry, selectTroopsForCarry, gatherDurationMs, troopCount, estimateHuntOutcome, type SpeedupTarget, type MarchRequest,
  constructLockReason, researchLockReason,
  landmarkBuffs, landmarkDef, landmarkDefenders, estimateLandmarkCapture, recallLandmarkGarrison, scoutLandmark,
  troopCountOf, LANDMARK_TIER_NAMES,
} from './game/sim/engine';
import { unreadReports, markReportsSeen } from './game/sim/reports';
import { claimableQuestCount, bestHuntSquad, bestAttackSquad, findNearestNode, findNearestMonster, energyTiming } from './game/sim/qol';
import {
  getBuildingUpgradeEffects, tradeResources, marketRate, marketReceive, MARKET_TRADE_AMOUNT, warehouseProtection,
  incomingThreats, watchtowerIntelLabel, BOUNTIES, bountyRewards, claimBounty, smithyDiscount,
  getResearchUpgradeEffects, embassyAid, embassyAidUsed, embassyAidMinutes, embassyGarrisonCap, stationedReliefPop,
  TRIALS, runHeroTrial, heroTrialPower, TRIAL_DAILY_MS, unitUnlocked, unitLockText, isSiegeUnit, siegeTrainSpeedBonus,
} from './game/sim/city';
import {
  syncTutorialProgress, advanceTutorial, skipTutorial, restartTutorial, finishTutorial, tutorialNextAvailable, stepOneIsBarracks,
  nearestResourceNode, nearestTier1Monster, TUTORIAL_STEPS, TUTORIAL_REWARD,
} from './game/sim/tutorial';
import type { GameState, Troops, MarchKind, Node, Landmark } from './game/sim/types';
import { BUILDINGS, BUILDING_IDS, type BuildingId } from './game/config/buildings';
import { UNITS, UNIT_IDS, UNIT_CLASS_NAMES, unitsOfClass, type UnitId, type UnitClass } from './game/config/units';
import { HEROES, RESEARCH, RESEARCH_BRANCHES, researchInBranch, heroXpForLevel, type HeroId, type ResearchId, type ResearchBranch } from './game/config/heroes';
import { researchCarryMult, rlvl } from './game/config/research';
import { NODE_NAMES, SIEGE, MARCH, MAP_W, MAP_H, MONSTER_BY_KIND, MONSTER_TIER_NAMES, tierForLevel } from './game/config/world';
import { HeroSkills, HeroGearSlots, GearBag, HeroPowerLine } from './ui/HeroGear';
import { botHeroOf, botHeroSummary, cityHeroBonus } from './game/sim/engine';
import { asset, RES_ICON, CREDITS, NODE_ART, LANDMARK_ART, monsterArt, castleTierArt, marchArt } from './ui/assets';
import { fmt, dur, clock } from './ui/format';
import { BattleBreakdown, reportHasDetail } from './ui/BattleReport';
import { castleVisualTier, nextCastleTier } from './game/sim/castleTier';
import { installAudioUnlock, isSfxEnabled, toggleSfx, onSfxChange, playClick, playCoin, playBuild, playHorn, playVictory, playDefeat } from './ui/sfx';
import { AllianceEmbassy, CastleDiplomacy, RallyLauncher, AllyAidStatus, RequestReinforcementsButton, RallyCards, AllianceAlertsList, type FocusMap } from './ui/Alliance';
import { isAlly, landmarkHeldByAlly, allianceTag, noteTrade } from './game/sim/alliances';
import { ZoneGround, MapStrongholds, KingdomOverview, PalaceEventHud, PalaceEventPanel, StrongholdPanel, GateBlockNotice, PalacePreviewSettings, inCull, type CullRect } from './ui/Kingdom';
import { grandPalace, palaceLockReason, palaceStatus } from './game/sim/engine';

type Screen = 'city' | 'map' | 'heroes' | 'quests' | 'reports';
type Panel =
  | { kind: 'building'; id: BuildingId }
  | { kind: 'credits' }
  | { kind: 'settings' }
  | { kind: 'march'; targetId: string; targetType: 'node' | 'monster' | 'town' }
  | { kind: 'landmark'; id: string }
  | { kind: 'stronghold'; id: string }
  | { kind: 'palaceEvent' }
  | { kind: 'speedups' }
  | null;

const RES = ['food', 'wood', 'stone', 'gold'] as const;

export default function App() {
  const [state, setState] = useState<GameState>(() => loadGame(localStorage, Date.now()).state);
  const stateRef = useRef(state);
  stateRef.current = state;
  const [, force] = useState(0);
  const [screen, setScreen] = useState<Screen>('city');
  const [panel, setPanel] = useState<Panel>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  // Reports that were unread when the Reports screen was opened (highlighted on that visit).
  const [freshReportIds, setFreshReportIds] = useState<Set<string>>(() => new Set());
  const [focusReq, setFocusReq] = useState<{ x: number; y: number; n: number } | null>(null);
  const focusAllianceTarget: FocusMap = (x, y, id) => {
    setPanel(null);
    setScreen('map'); screenRef.current = 'map';
    setFocusReq((f) => ({ x, y, n: (f?.n ?? 0) + 1 }));
    if (id) setMapHighlight((h) => ({ id, n: (h?.n ?? 0) + 1 }));
  };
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

  // simulation loop
  useEffect(() => {
    const iv = window.setInterval(() => {
      const t = Date.now();
      tick(stateRef.current, t);
      syncTutorialProgress(stateRef.current, screenRef.current);
      setNow(t);
      force((x) => x + 1);
    }, 500);
    const save = window.setInterval(() => saveGame(localStorage, stateRef.current), 5000);
    const onHide = () => saveGame(localStorage, stateRef.current);
    window.addEventListener('beforeunload', onHide);
    document.addEventListener('visibilitychange', onHide);
    return () => { clearInterval(iv); clearInterval(save); window.removeEventListener('beforeunload', onHide); document.removeEventListener('visibilitychange', onHide); };
  }, []);

  const act = useCallback((fn: (s: GameState, now: number) => string | null, okMsg?: string) => {
    const t = Date.now();
    tick(stateRef.current, t);
    const err = fn(stateRef.current, t);
    if (err) notify(err); else if (okMsg) notify(okMsg);
    syncTutorialProgress(stateRef.current, screenRef.current);
    saveGame(localStorage, stateRef.current);
    force((x) => x + 1);
    return err;
  }, [notify]);

  const p = playerTown(state);
  const unreadList = unreadReports(state);
  const unreadCount = unreadList.length;
  const unclaimed = claimableQuestCount(state.quests);
  const incoming = state.sieges.filter((g) => p.siegeId === g.id).length;
  const threats = incomingThreats(state);

  // Reports that arrive while the player is viewing the Reports screen count as read (and stay read after reload).
  useEffect(() => {
    if (screen === 'reports' && markReportsSeen(stateRef.current)) saveGame(localStorage, stateRef.current);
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
  const tutorialAction = (fn: (st: GameState) => void) => {
    fn(stateRef.current);
    syncTutorialProgress(stateRef.current, screenRef.current);
    saveGame(localStorage, stateRef.current);
    force((x) => x + 1);
  };

  return (
    <div className="app">
      <div className="topbar">
        <span className="brand">Realm Wars</span>
        {RES.map((k) => (
          <button type="button" className="res" key={k} onClick={() => setDetail(k)} aria-label={k + ' details'} title={`${k}: ${Math.floor(p.resources[k])} / ${storageCap(p)} (+${Math.round(productionPerHour(p, k) * state.speed)}/h)`.replace('\u007f', '')}>
            <img src={asset(RES_ICON[k])} alt={k} />
            <span>{fmt(p.resources[k])}<small>+{fmt(productionPerHour(p, k) * state.speed * (1 + cityHeroBonus(state, 'player').production) * (1 + landmarkBuffs(state, 'player').production))}/h</small></span>
          </button>
        ))}
        <button type="button" className="res" onClick={() => setDetail('energy')} aria-label="Energy details" title="Hero energy (used for hunts)">
          <span style={{ fontSize: 18 }}>⚡</span>
          <span>{Math.floor(state.energy)}/{energyMax(state)}<small>energy</small></span>
        </button>
        <div className="spacer" />
        {threats.length > 0 && (
          <button className="iconbtn threat-badge" title="Enemy march inbound" onClick={() => { setScreen('city'); setPanel({ kind: 'building', id: 'watchtower' }); }}>
            ⚠️ {threats.length}<small> incoming</small>
          </button>
        )}
        <button className="iconbtn" onClick={() => setPanel({ kind: 'speedups' })} title="Speedups (earned in play)">⏩ {state.speedups}m</button>
        <button className="iconbtn sfx-toggle" onClick={() => toggleSfx()} title={sfxOn ? 'Sound: On (tap to mute)' : 'Sound: Off (tap to unmute)'} aria-label={sfxOn ? 'Sound: On' : 'Sound: Off'} aria-pressed={sfxOn}>{sfxOn ? '🔊' : '🔇'}</button>
        <button className="iconbtn" onClick={() => setPanel({ kind: 'settings' })} title="Settings">☰</button>
      </div>
      <div className="stage">
        {screen === 'city' && <CityView s={state} now={now} open={(id) => setPanel({ kind: 'building', id })} highlight={cityHighlight} threat={threats.length > 0} />}
        {screen === 'map' && <MapView s={state} now={now} openTarget={(targetId, targetType) => setPanel(targetType === 'landmark' ? { kind: 'landmark', id: targetId } : targetType === 'gate' || targetType === 'tower' ? { kind: 'stronghold', id: targetId } : { kind: 'march', targetId, targetType })} act={act} highlightId={mapHighlight?.id ?? mapHighlightId} focusReq={focusReq} />}
        {screen === 'heroes' && <HeroesScreen s={state} act={act} />}
        {screen === 'quests' && <QuestsScreen s={state} act={act} />}
        {screen === 'reports' && <ReportsScreen s={state} unreadIds={freshReportIds} />}
        {tutOn && !panel && (
          <TutorialBanner
            s={state} screen={screen}
            onNext={() => tutorialAction(advanceTutorial)}
            onSkip={() => tutorialAction(skipTutorial)}
            onFocus={focusTutorialTarget}
            canFocus={!!(tutNode ?? tutMonster) && screen === 'map'}
            onFinish={() => {
              let granted = false;
              tutorialAction((st) => { granted = finishTutorial(st); });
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
              act((st, t) => useSpeedup(st, target, mins, t), '⏩ Used ' + mins + 'm speedup');
            }}
            act={act}
            focusMarch={(x, y, id) => {
              setScreen('map'); screenRef.current = 'map';
              setFocusReq((f) => ({ x, y, n: (f?.n ?? 0) + 1 }));
              if (id) setMapHighlight((h) => ({ id, n: (h?.n ?? 0) + 1 }));
            }}
          />
        )}
        {detail && <ResourceDetail s={state} now={now} which={detail} close={() => setDetail(null)} />}
        {toast && <div className="toast">{toast}</div>}
        {incoming > 0 && screen !== 'city' && <div className="toast" style={{ top: 44, background: 'rgba(150,30,20,.92)' }}>Your castle is under siege!</div>}

        {panel?.kind === 'building' && <BuildingPanel s={state} now={now} id={panel.id} close={() => setPanel(null)} act={act} focusMap={focusAllianceTarget} />}
        {panel?.kind === 'landmark' && <LandmarkPanel s={state} now={now} id={panel.id} close={() => setPanel(null)} act={act} showGate={showGate} />}
        {panel?.kind === 'stronghold' && <StrongholdPanel s={state} now={now} id={panel.id} close={() => setPanel(null)} act={act} onShowGate={showGate} />}
        {panel?.kind === 'march' && <TargetPanel s={state} now={now} targetId={panel.targetId} targetType={panel.targetType} close={() => setPanel(null)} act={act} showGate={showGate} />}
        {panel?.kind === 'credits' && <CreditsModal close={() => setPanel(null)} />}
        {panel?.kind === 'speedups' && <SpeedupsModal s={state} now={now} close={() => setPanel(null)} act={act} />}
        {panel?.kind === 'settings' && (
          <Modal title="Settings" close={() => setPanel(null)}>
            <p>Realm Wars is a single-player strategy game. Rival castles are run by computer players. There are no purchases: every speedup and boost is earned by hunting monsters, completing quests and winning battles.</p>
            <p className="muted">World speed: Standard (1 real minute = {state.speed} game minutes). Progress continues while you are away.</p>
            <div className="row">
              <button className="btn sfx-menu-toggle" onClick={() => toggleSfx()} aria-pressed={sfxOn}>{sfxOn ? '🔊 Sound: On' : '🔇 Sound: Off'}</button>
              <button className="btn gold" onClick={() => setPanel({ kind: 'credits' })}>Art Credits</button>
              <button className="btn" onClick={() => { tutorialAction(restartTutorial); setScreen('city'); setPanel(null); }}>🎓 Replay Tutorial</button>
            </div>
            <PalacePreviewSettings s={state} now={now} act={act} />
            <div className="row">
              <button className="btn red" onClick={() => { if (confirm('Start a new realm? Your current progress will be lost.')) { clearSave(localStorage); setState(loadGame(localStorage, Date.now()).state); setScreen('city'); setPanel(null); } }}>New Game</button>
            </div>
          </Modal>
        )}
      </div>
      <div className="navbar">
        {([['city', '🏰 City'], ['map', '🗺️ World Map'], ['heroes', '🦸 Heroes'], ['quests', '📜 Quests'], ['reports', '📋 Reports']] as [Screen, string][]).map(([id, label]) => (
          <button key={id} data-nav={id} className={'navbtn' + (screen === id ? ' active' : '') + (navHighlight.includes(id) ? ' tutorial-pulse' : '')} onClick={() => {
            setScreen(id); screenRef.current = id;
            if (id === 'reports') {
              setFreshReportIds(new Set(unreadReports(stateRef.current).map((r) => r.id)));
              if (markReportsSeen(stateRef.current)) saveGame(localStorage, stateRef.current);
            } else if (freshReportIds.size) setFreshReportIds(new Set());
            syncTutorialProgress(stateRef.current, id); force((x) => x + 1);
          }} aria-label={id === 'reports' && unreadCount > 0 ? 'Reports, ' + unreadCount + ' new' : id === 'quests' && unclaimed > 0 ? 'Quests, ' + unclaimed + ' ready to claim' : undefined}>
            {label}
            {id === 'quests' && unclaimed > 0 && <span className="badge report-badge" aria-hidden="true">{unclaimed > 9 ? '9+' : unclaimed}</span>}
            {id === 'city' && incoming > 0 && <span className="badge">!</span>}
            {id === 'reports' && unreadCount > 0 && <span className="badge report-badge" aria-hidden="true">{unreadCount > 9 ? '9+' : unreadCount}</span>}
          </button>
        ))}
      </div>
    </div>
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
      text = <>Now let&apos;s scout the realm! Tap <b>World Map</b> below.</>;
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
      text = <>Check <b>Heroes</b> to equip gear &amp; level skills, and <b>Quests</b> for free rewards. You&apos;re ready to conquer the realm!</>;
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

type Act = (fn: (s: GameState, now: number) => string | null, okMsg?: string) => string | null;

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
  walls: 'stronger defenses and longer sieges against your castle.',
  hospital: 'healing wounded troops after hunts and battles.',
  herohall: 'more hero energy and Hero Hall perks.',
  academy: 'researching economy, military and march technologies.',
  warehouse: 'protecting your resources from enemy raids.',
  watchtower: 'warnings about incoming enemy marches.',
  marketplace: 'trading one resource for another.',
  smithy: 'discounted hero gear forging.',
  tavern: 'Hero Bounties with XP, medal and resource rewards.',
  embassy: 'Kingdom Aid and allied reinforcement capacity.',
  siegeWorkshop: 'building Battering Rams and Catapults.',
  heroMonument: 'the hero XP and power aura and Hero Stage Trials.',
};

// ---------------- City ----------------
// Plot centres on the mountain-ridge / walled-town city backdrop (percent of the 16:9 image).
// Eight more plots stay open grass for planned buildings: Hero Monument (central plaza),
// Tavern, Smithy and Siege Workshop (west), Embassy, Warehouse and Marketplace (east),
// and the Watchtower on the round bastion left of the gate.
const CITY_POS: Record<BuildingId, { x: number; y: number }> = {
  quarry: { x: 20, y: 34 }, goldmine: { x: 82, y: 27 },
  academy: { x: 11, y: 40 }, castle: { x: 50, y: 25 }, herohall: { x: 67, y: 36.5 },
  farm: { x: 19, y: 85 }, lumber: { x: 75, y: 84 },
  barracks: { x: 15, y: 56 }, hospital: { x: 83, y: 56.5 }, walls: { x: 50, y: 79.5 },
  heroMonument: { x: 50, y: 52 },
  warehouse: { x: 35, y: 47 }, embassy: { x: 59.2, y: 35.2 }, tavern: { x: 73, y: 47 },
  siegeWorkshop: { x: 38.5, y: 58.5 }, smithy: { x: 25.5, y: 64 }, marketplace: { x: 64, y: 61.5 },
  watchtower: { x: 35, y: 77 },
};
// Labels that would otherwise sit on top of a neighbouring building or the gate.
const LABEL_NUDGE: Partial<Record<BuildingId, React.CSSProperties>> = {
  walls: { transform: 'translate(-50%, 135%)' },
  // Sits on the grass left of the Academy so it never covers the Barracks roof below.
  academy: { transform: 'translate(-118%, 10%)' },
};
const CITY_BASE_W: Record<BuildingId, number> = {
  castle: 11.5, farm: 15, lumber: 13, quarry: 12, goldmine: 11, barracks: 10.5, hospital: 11.5, academy: 8.5, herohall: 10.5, walls: 13,
  heroMonument: 8.5, warehouse: 9, embassy: 7.2, tavern: 8.5, siegeWorkshop: 8.5, smithy: 8.5, marketplace: 9.5, watchtower: 5.5,
};
// City-scene art overrides: the gold mine is feathered so it merges into the painted cliff cave,
// and the Walls use the gatehouse already painted into the backdrop (invisible click target).
const CITY_ART: Partial<Record<BuildingId, string>> = {
  goldmine: 'city/goldmine_blend.webp',
};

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
  const bountyReady = s.city?.bountyReadyAt ?? [0, 0, 0];
  if (p.buildings.tavern > 0 && BOUNTIES.some((b) => (bountyReady[b.id] ?? 0) <= now) && s.heroes.some((h) => h.unlocked)) nudge.tavern = 'Bounty ready';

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

  const order = [...BUILDING_IDS].sort((a, b) => CITY_POS[a].y - CITY_POS[b].y);
  return (
    <div className="city" ref={ref}>
      <div className="city-scene" style={{ backgroundImage: `url(${asset('city/ground_v2.webp')})` }}>
        {order.map((id, i) => {
          const def = BUILDINGS[id];
          const lvl = p.buildings[id];
          const pos = CITY_POS[id];
          const working = p.buildQueue.some((j) => j.building === id);
          const tierCls = id === 'castle' && lvl > 0 ? ' castle-tier-' + castleVisualTier(lvl).tier : '';
          const scale = 1 + Math.min(0.18, lvl * 0.012);
          const w = CITY_BASE_W[id] * scale;
          return (
            <button key={id} data-bldg={id} className={'bldg' + (working ? ' busy' : '') + tierCls + (id === 'walls' ? ' gate' : '') + (lvl === 0 ? ' unbuilt' : '') + (highlight === id ? ' tutorial-target' : '')} style={{ left: pos.x + '%', top: pos.y + '%', width: w + '%', zIndex: 10 + i }} onClick={() => open(id)} aria-label={lvl === 0 ? (constructLockReason(p, id) ? `${def.name} — ${constructLockReason(p, id)}` : `${def.name} — Tap to construct`) : `${def.name}, level ${lvl}`} title={lvl === 0 ? (constructLockReason(p, id) ? `${def.name} — ${constructLockReason(p, id)}` : `${def.name} — Tap to construct`) : `${def.name} · Lv ${lvl}`}>
              {highlight === id && <span className="tut-ring" />}
              {lvl === 0 ? (
                // Unbuilt plots stay open grass: an invisible spacer keeps the plot's size and tap area, no ghost silhouette.
                <img className="sprite plot-spacer" src={asset(CITY_ART[id] ?? def.art)} alt="" draggable={false} aria-hidden="true" />
              ) : (
                <>
                  <span className="shadow" />
                  <img className="sprite" src={asset(id === 'castle' ? castleTierArt(lvl) : (CITY_ART[id] ?? def.art))} alt="" draggable={false} />
                </>
              )}
              {lvl === 0 && !working && <span className="plot-badge">{constructLockReason(p, id) ? '🔒' : '🔨'}</span>}
              {working && <span className="working">🔨</span>}
              {working && <span className="build-glow" aria-hidden="true" />}
              {id === 'castle' && lvl > 0 && castleVisualTier(lvl).tier >= 2 && <span className={'castle-halo castle-tier-' + castleVisualTier(lvl).tier} aria-hidden="true" />}
              {id === 'castle' && lvl > 0 && castleVisualTier(lvl).tier >= 2 && <span className={'pennant pennant-' + castleVisualTier(lvl).tier} aria-hidden="true"><i className="pennant-flag" /></span>}
              {id === 'watchtower' && threat && <span className="threat-flag">⚠️</span>}
            </button>
          );
        })}
        {/* Labels live in their own top layer so a nearer building never covers a neighbour's label. */}
        {order.map((id) => {
          const def = BUILDINGS[id];
          const lvl = p.buildings[id];
          const pos = CITY_POS[id];
          const scale = 1 + Math.min(0.18, lvl * 0.012);
          const w = CITY_BASE_W[id] * scale;
          // Unbuilt plots stay clean empty grass: no text label, only the hammer/lock badge on the plot itself.
          if (lvl === 0) return null;
          return (
            <div key={'lbl-' + id} className={'bldg label-anchor' + (id === 'walls' ? ' gate' : '') + (lvl === 0 ? ' unbuilt' : '')} aria-hidden="true" style={{ left: pos.x + '%', top: pos.y + '%', width: w + '%', zIndex: 2000 }}>
              <img className="sprite" src={asset(id === 'castle' ? castleTierArt(lvl) : (CITY_ART[id] ?? def.art))} alt="" draggable={false} />
              <span className="label" style={LABEL_NUDGE[id]}><span className="nm">{def.name}</span><span className="lvl">{lvl}</span>{id === 'castle' && <CrestBadge level={lvl} />}{nudge[id] && <span className="label-dot" title={nudge[id]} />}</span>
            </div>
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

const ACTION_LABEL: Partial<Record<BuildingId, string>> = {
  barracks: 'Train', hospital: 'Heal', academy: 'Research', herohall: 'Heroes', castle: 'Realm', walls: 'Defense',
  warehouse: 'Storage', watchtower: 'Watch', marketplace: 'Trade', smithy: 'Forge', tavern: 'Bounties', embassy: 'Aid', siegeWorkshop: 'Siege', heroMonument: 'Trials',
};

function BuildingPanel({ s, now, id, close, act, focusMap }: { s: GameState; now: number; id: BuildingId; close: () => void; act: Act; focusMap?: FocusMap }) {
  const p = playerTown(s);
  const def = BUILDINGS[id];
  const lvl = p.buildings[id] ?? 0;
  const hasAction = !!ACTION_LABEL[id];
  const [tab, setTab] = useState<'upgrade' | 'action'>(hasAction && id !== 'castle' && id !== 'walls' && lvl > 0 ? 'action' : 'upgrade');
  const to = lvl + 1;
  const cost = buildingCost(id, to);
  const time = buildingTimeMs(s, p, id, to);
  const job = p.buildQueue[0];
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
          {tab === 'upgrade' || !hasAction || lvl === 0 ? (
            <>
              <p>{def.desc}</p>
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
              {def.produces && <p>Production: <b>{fmt(productionPerHour(p, def.produces) * s.speed)}</b> {def.produces} per hour{p.siegeId ? ' (reduced while besieged)' : ''}.</p>}
              {id === 'hospital' && <p>Beds: <b>{hospitalCap(p)}</b></p>}
              {id === 'warehouse' && lvl > 0 && <p>Protected from raids: <b>{fmt(warehouseProtection(p))}</b> of each resource.</p>}
              {lvl === 0 && <p className="unlock-hint">🔨 Construct the {def.name} to unlock: {CONSTRUCT_UNLOCKS[id] ?? def.desc}</p>}
              {lvl >= def.maxLevel ? <p>Maximum level reached.</p> : (
                <div className="card">
                  <div className="row between"><b>{lvl === 0 ? `Construct ${def.name}` : `Upgrade to level ${to}`}</b><span>⏱ {dur(time)}</span></div>
                  <UpgradeEffects s={s} id={id} from={lvl} to={to} />
                  <div style={{ margin: '6px 0' }}><Cost s={s} cost={cost} /></div>
                  {lvl === 0 && constructLockReason(p, id) && <div className="err">🔒 {constructLockReason(p, id)} to construct the {def.name}.</div>}
                  {job ? (
                    <div>
                      <div className="muted">{job.toLevel === 1 ? 'Constructing' : 'Building'} {BUILDINGS[job.building].name}{job.toLevel === 1 ? '' : ` → Lv ${job.toLevel}`} · {dur(job.endsAt - now)}</div>
                      <Progress from={job.startedAt} to={job.endsAt} now={now} />
                    </div>
                  ) : (
                    <button className="btn" disabled={lvl === 0 && !!constructLockReason(p, id)} onClick={() => { if (!act((st, t) => upgradeBuilding(st, 'player', id, t), 'Construction started')) playBuild(); }}>{lvl === 0 ? (constructLockReason(p, id) ?? 'Construct') : 'Upgrade'}</button>
                  )}
                </div>
              )}
            </>
          ) : id === 'barracks' ? <TrainPanel s={s} now={now} act={act} />
            : id === 'hospital' ? <HealPanel s={s} now={now} act={act} />
            : id === 'academy' ? <ResearchPanel s={s} now={now} act={act} />
            : id === 'herohall' ? <HeroHallPanel s={s} />
            : id === 'warehouse' ? <WarehousePanel s={s} />
            : id === 'watchtower' ? <WatchtowerPanel s={s} now={now} act={act} />
            : id === 'marketplace' ? <MarketplacePanel s={s} act={act} />
            : id === 'smithy' ? <SmithyPanel s={s} act={act} />
            : id === 'tavern' ? <TavernPanel s={s} now={now} act={act} />
            : id === 'embassy' ? <EmbassyPanel s={s} now={now} act={act} focusMap={focusMap} />
            : id === 'siegeWorkshop' ? <TrainPanel s={s} now={now} act={act} siegeOnly />
            : id === 'heroMonument' ? <MonumentPanel s={s} now={now} act={act} />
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
      <p>Your Warehouse keeps supplies safe from raiders. Enemy raids cannot steal the protected amount of each resource.</p>
      <div className="card">
        <div className="row between"><b>Protected per resource</b><b>{fmt(safe)}</b></div>
        <div className="res-grid">
          {RES.map((k) => (
            <div key={k} className="row"><img src={asset(RES_ICON[k])} alt={k} style={{ width: 20 }} /><span>{fmt(p.resources[k])}</span><span className="muted">· safe {fmt(Math.min(safe, p.resources[k]))}</span></div>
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
  return (
    <>
      <p>Intel level: <b>{watchtowerIntelLabel(lvl)}</b> · City defense: <b>+{2 * lvl}%</b></p>
      {threats.length === 0 ? <div className="card">🕊️ No enemy marches are heading for your castle.</div> : threats.map((t) => (
        <div className="card" key={t.id} style={{ borderColor: '#e2503b' }}>
          <div className="row between"><b>⚠️ {t.kind === 'besieging' ? 'Siege underway' : 'Incoming ' + (lvl >= 2 ? t.kind : 'enemy march')}</b><span>{t.kind === 'besieging' ? 'falls in ' : 'arrives in '}{dur(t.arriveAt - now)}</span></div>
          {lvl >= 2 && <div className="muted">From {t.attackerName}{lvl < 3 ? ` · ${t.kind === 'besieging' ? 'siege' : t.kind}` : ''}</div>}
          {lvl >= 3 && <div className="muted">{t.kind === 'besieging' ? 'Siege' : t.kind[0].toUpperCase() + t.kind.slice(1)} · {fmt(t.troopCount)} troops ({UNIT_IDS.filter((u) => (t.troops[u] ?? 0) > 0).map((u) => `${t.troops[u]} ${UNITS[u].name}`).join(', ') || 'none'}) · Hero: {(() => { const m = s.marches.find((x) => x.id === t.id) ?? s.sieges.find((x) => x.id === t.id); const owner = m ? ('owner' in m ? m.owner : m.attacker) : null; const bh = owner && owner !== 'player' ? botHeroOf(s, owner) : undefined; return bh && t.heroName ? `${bh.name} (Lv ${bh.level})` : (t.heroName ?? 'none'); })()}</div>}
          {lvl < 2 && <div className="muted">Upgrade the Watchtower to Lv 2 to learn who is attacking.</div>}
        </div>
      ))}
      {threats.length > 0 && s.alliance?.founded && (s.alliance.members.length > 0) && (
        <div className="card ally-watch-call">
          <div className="row between"><b>📯 Allied reinforcements</b><RequestReinforcementsButton s={s} now={now} act={act} small /></div>
          <div className="muted" style={{ fontSize: 12 }}>Call your allies to garrison your Embassy. Allied troops fight alongside your garrison.</div>
        </div>
      )}
      <p className="muted">Lv 1: incoming alerts and arrival times · Lv 2: attacker name and march type · Lv 3+: troop count and hero.</p>
    </>
  );
}

function MarketplacePanel({ s, act }: { s: GameState; act: Act }) {
  const p = playerTown(s);
  const lvl = p.buildings.marketplace ?? 0;
  const [give, setGive] = useState<(typeof RES)[number]>('food');
  const [get, setGet] = useState<(typeof RES)[number]>('wood');
  const [mult, setMult] = useState(1);
  const amount = MARKET_TRADE_AMOUNT * mult;
  const receive = marketReceive(lvl, amount);
  return (
    <>
      <p>Exchange rate: <b>{Math.round(marketRate(lvl) * 100)}%</b> · {fmt(MARKET_TRADE_AMOUNT)} → <b>{fmt(marketReceive(lvl))}</b></p>
      <div className="card">
        <div className="row"><span>Give</span>{RES.map((k) => <button key={k} className={'btn small' + (give === k ? ' gold' : '')} onClick={() => { setGive(k); if (get === k) setGet(RES.find((r) => r !== k)!); }}><img src={asset(RES_ICON[k])} alt="" style={{ width: 16, verticalAlign: 'middle' }} /> {k}</button>)}</div>
        <div className="row" style={{ marginTop: 6 }}><span>Get</span>{RES.filter((k) => k !== give).map((k) => <button key={k} className={'btn small' + (get === k ? ' gold' : '')} onClick={() => setGet(k)}><img src={asset(RES_ICON[k])} alt="" style={{ width: 16, verticalAlign: 'middle' }} /> {k}</button>)}</div>
        <div className="row" style={{ marginTop: 6 }}><span>Amount</span>{[1, 2, 4, 10].map((m) => <button key={m} className={'btn small' + (mult === m ? ' gold' : '')} onClick={() => setMult(m)}>×{m}</button>)}</div>
        <div className="row between" style={{ margin: '8px 0' }}>
          <span><img src={asset(RES_ICON[give])} alt={give} style={{ width: 18, verticalAlign: 'middle' }} /> {fmt(amount)} {give}</span>
          <b>→</b>
          <span><img src={asset(RES_ICON[get])} alt={get} style={{ width: 18, verticalAlign: 'middle' }} /> {fmt(receive)} {get}</span>
        </div>
        <button className="btn" disabled={p.resources[give] < amount} onClick={() => act((st) => { const err = tradeResources(st, give, get, amount); if (!err) { noteTrade(st); playCoin(); } return err; }, `Traded ${fmt(amount)} ${give} for ${fmt(receive)} ${get}`)}>Trade</button>
      </div>
    </>
  );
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
      <p className="muted" style={{ fontSize: 12 }}>Forge a Common piece, then Upgrade Rarity: Common → Uncommon → Rare → Epic → Legendary. Unequip pieces into the Gear Bag to swap them between heroes.</p>
      <GearForge s={s} act={act} />
    </>
  );
}

function TavernPanel({ s, now, act }: { s: GameState; now: number; act: Act }) {
  const p = playerTown(s);
  const lvl = p.buildings.tavern ?? 0;
  const unlocked = s.heroes.filter((h) => h.unlocked);
  const [hero, setHero] = useState<HeroId>(unlocked[0]?.id ?? 'warrior');
  const ready = s.city?.bountyReadyAt ?? [0, 0, 0];
  return (
    <>
      <div className="row between">
        <span>Bounty reward bonus: <b>+{15 * lvl}%</b></span>
        <span className="row">Hero {unlocked.map((h) => <button key={h.id} className={'btn small' + (hero === h.id ? ' gold' : '')} onClick={() => setHero(h.id)}>{HEROES[h.id].name}</button>)}</span>
      </div>
      {BOUNTIES.map((b) => {
        const r = bountyRewards(lvl, b.id);
        const wait = (ready[b.id] ?? 0) - now;
        return (
          <div className="card" key={b.id}>
            <div className="row between"><b>{b.name}</b><span className="muted">cooldown {b.cooldownMin}m</span></div>
            <div className="muted">{b.desc}</div>
            <div style={{ fontSize: 13, margin: '4px 0' }}>
              +{r.xp} hero XP{r.medals ? ` · +${r.medals} medals` : ''}{r.materials ? ` · +${r.materials} materials` : ''}{r.speedups ? ` · +${r.speedups}m speedups` : ''}
              {RES.filter((k) => r.reward[k]).map((k) => <span key={k}> · +{fmt(r.reward[k]!)} {k}</span>)}
            </div>
            <button className="btn small" disabled={wait > 0} onClick={() => act((st, t) => claimBounty(st, b.id, hero, t), `${b.name} complete!`)}>{wait > 0 ? `Ready in ${dur(wait)}` : 'Send Hero'}</button>
          </div>
        );
      })}
    </>
  );
}

function EmbassyPanel({ s, now, act, focusMap }: { s: GameState; now: number; act: Act; focusMap?: FocusMap }) {
  const p = playerTown(s);
  const lvl = p.buildings.embassy ?? 0;
  const rows: ['build' | 'research', string, { endsAt: number } | undefined][] = [['build', 'Construction', p.buildQueue[0]], ['research', 'Research', p.researchQueue[0]]];
  return (
    <>
      <AllianceEmbassy s={s} now={now} act={act} focusMap={focusMap} />
      <h3 className="ally-h">🏛️ Kingdom Aid</h3>
      <p>Kingdom Aid shaves <b>{embassyAidMinutes(lvl)}m</b> off an active construction or research, once per queue item. Reinforcement capacity: <b>{fmt(embassyGarrisonCap(lvl))}</b> pop{p.siegeId ? ` (stationed ${fmt(stationedReliefPop(s))})` : ''}.</p>
      {rows.map(([k, label, job]) => {
        const used = embassyAidUsed(s, k);
        return (
          <div className="card" key={k}>
            <div className="row between"><b>{label}</b><span className="muted">{job ? dur(job.endsAt - now) + ' left' : 'Idle'}</span></div>
            <button className="btn small blue" disabled={!job || used} onClick={() => act((st, t) => embassyAid(st, k, t), `Kingdom Aid: −${embassyAidMinutes(lvl)}m`)}>{used ? 'Aid already sent' : `Send Kingdom Aid (−${embassyAidMinutes(lvl)}m)`}</button>
          </div>
        );
      })}
    </>
  );
}

function MonumentPanel({ s, now, act }: { s: GameState; now: number; act: Act }) {
  const p = playerTown(s);
  const lvl = p.buildings.heroMonument ?? 0;
  const c = s.city;
  const cleared = c?.trialsCleared ?? 0;
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <>
      <p>Hero XP aura: <b>+{4 * lvl}%</b> · Hero power aura: <b>+{2 * lvl}%</b> · Your heroes' trial power: <b>{fmt(heroTrialPower(s))}</b></p>
      <h3 style={{ margin: '6px 0' }}>Hero Stage Trials</h3>
      {msg && <div className="card" style={{ whiteSpace: 'pre-line' }}>{msg}</div>}
      {TRIALS.map((t) => {
        const done = t.stage <= cleared;
        const locked = t.stage > cleared + 1;
        const dailyAt = (c?.trialDailyAt?.[t.stage - 1] ?? 0) + TRIAL_DAILY_MS;
        const dailyWait = done ? dailyAt - now : 0;
        return (
          <div className="card" key={t.stage}>
            <div className="row between"><b>Stage {t.stage}: {t.name}</b><span className="muted">{done ? '✅ Cleared' : locked ? '🔒 Locked' : 'Available'}</span></div>
            <div className="muted">{t.enemy} · power {fmt(t.power)}</div>
            <div style={{ fontSize: 13 }}>First clear: +{t.medals} medals, +{t.materials} materials, +{t.xp} XP · Daily repeat: half rewards</div>
            <button className="btn small" disabled={locked || dailyWait > 0} onClick={() => {
              let text: string | null = null;
              act((st, n) => { const r = runHeroTrial(st, t.stage, n); if (r.result) { text = (r.result.win ? '🏆 ' : '💥 ') + r.result.lines.join(' '); if (r.result.win) playVictory(); else playDefeat(); } return r.error; });
              if (text) setMsg(text);
            }}>{locked ? `Clear Stage ${t.stage - 1} first` : dailyWait > 0 ? `Daily reward in ${dur(dailyWait)}` : done ? 'Repeat (daily)' : 'Challenge'}</button>
          </div>
        );
      })}
    </>
  );
}

const CLASS_TAG: Record<UnitClass, string> = { infantry: 'Strong vs Cavalry', archer: 'Strong vs Infantry', cavalry: 'Strong vs Archers', siege: 'Breaks walls' };

function TrainPanel({ s, now, act, siegeOnly }: { s: GameState; now: number; act: Act; siegeOnly?: boolean }) {
  const p = playerTown(s);
  const [qty, setQty] = useState<Partial<Record<UnitId, number>>>({});
  const [tab, setTab] = useState<'all' | UnitClass>('all');
  const job = p.trainQueue[0];
  const classes: UnitClass[] = siegeOnly ? ['siege'] : ['infantry', 'archer', 'cavalry'];
  const shown = classes.filter((c) => tab === 'all' || tab === c);
  const speedMult = (u: UnitId) => (isSiegeUnit(u) ? 1 + siegeTrainSpeedBonus(p.buildings.siegeWorkshop ?? 0) : 1);
  return (
    <>
      {job && <div className="card"><div className="muted">Training {job.count} {UNITS[job.unit].name} · {dur(job.endsAt - now)}</div><Progress from={job.startedAt} to={job.endsAt} now={now} cls="green" /></div>}
      {siegeOnly ? (
        <p className="train-intro">Siege Workshop Lv {p.buildings.siegeWorkshop ?? 0}: siege attack <b>+{4 * (p.buildings.siegeWorkshop ?? 0)}%</b>, siege training speed <b>+{5 * (p.buildings.siegeWorkshop ?? 0)}%</b>. Siege engines ignore troop counters and add <b>Siege Weight</b> for sieges.</p>
      ) : (
        <>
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
                  {locked ? <div className="lock-reason">🔒 {unitLockText(u, p)}</div> : (
                    <>
                      <div className="unit-cost"><Cost s={s} cost={{ food: d.cost.food * q, wood: d.cost.wood * q, stone: d.cost.stone * q, gold: d.cost.gold * q }} /></div>
                      <div className="row train-controls">
                        <input type="number" min={1} value={q} aria-label={`${d.name} quantity`} onChange={(e) => setQty({ ...qty, [u]: Math.max(1, Math.floor(+e.target.value || 1)) })} />
                        {[1, 5, 10].map((n) => <button key={n} className="btn small gold qty-btn" onClick={() => setQty({ ...qty, [u]: q + n })}>+{n}</button>)}
                      </div>
                      <div className="row train-controls">
                        <span className="muted">⏱ {dur(((d.minutes * q) / s.speed) * MIN / speedMult(u))}</span>
                        <button className="btn small train-btn" disabled={!!job} onClick={() => act((st, t) => trainTroops(st, 'player', u, q, t), 'Training started')}>Train</button>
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

function HealPanel({ s, now, act }: { s: GameState; now: number; act: Act }) {
  const p = playerTown(s);
  const wounded = UNIT_IDS.reduce((a, u) => a + (p.wounded[u] ?? 0), 0);
  const job = p.healQueue[0];
  return (
    <>
      <p>Most troops lost in hunts and battles are wounded, not killed. Wounded troops wait here for healing. Beds: <b>{hospitalCap(p)}</b>. If the Hospital is full, extra wounded are lost.</p>
      <div className="card">
        <b>Wounded: {wounded}</b>
        <div className="muted">{UNIT_IDS.filter((u) => (p.wounded[u] ?? 0) > 0).map((u) => `${p.wounded[u]} ${UNITS[u].name}`).join(', ') || 'None'}</div>
        {wounded > 0 && <div style={{ marginTop: 4 }}>Heal cost: <Cost s={s} cost={healCost(p.wounded)} /></div>}
      </div>
      {job ? <div className="card"><div className="muted">Healing {UNIT_IDS.reduce((a, u) => a + (job.troops[u] ?? 0), 0)} troops · {dur(job.endsAt - now)}</div><Progress from={job.startedAt} to={job.endsAt} now={now} cls="green" /></div>
        : <button className="btn" disabled={wounded === 0} onClick={() => act((st, t) => healWounded(st, 'player', t), 'Healing started')}>Heal all</button>}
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

function ResearchPanel({ s, now, act }: { s: GameState; now: number; act: Act }) {
  const p = playerTown(s);
  const job = p.researchQueue[0];
  const [branch, setBranch] = useState<ResearchBranch>('economy');
  const ids = researchInBranch(branch);
  return (
    <>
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
      {job && (
        <div className="card research-queue">
          <div className="row between"><b>📚 {RESEARCH[job.research].name} → Lv {job.toLevel}</b><span className="muted">{dur(job.endsAt - now)}</span></div>
          <Progress from={job.startedAt} to={job.endsAt} now={now} cls="green" />
          <div className="row" style={{ marginTop: 6 }}>
            <span className="muted">Speed up ({s.speedups}m available):</span>
            {[5, 15, 60].map((m) => <button key={m} className="btn small gold" disabled={s.speedups < m} onClick={() => act((st, t) => useSpeedup(st, 'research', m, t))}>⏩ {m}m</button>)}
          </div>
        </div>
      )}
      <div className="research-grid">
        {ids.map((r: ResearchId) => {
          const d = RESEARCH[r];
          const lvl = p.research[r] ?? 0;
          const to = lvl + 1;
          const maxed = lvl >= d.maxLevel;
          const lock = researchLockReason(p, r);
          const effects = maxed ? [] : getResearchUpgradeEffects(s, p, r, lvl, to);
          const time = ((d.baseMinutes * Math.pow(1.4, to - 1)) / s.speed) * MIN * (p.siegeId ? SIEGE.besiegedSlowdown : 1);
          return (
            <div className={'card research-card' + (lock && !maxed ? ' locked' : '')} key={r} data-research={r}>
              <div className="row between">
                <b>{d.icon} {d.name}</b>
                <span className="row" style={{ gap: 6 }}><span className="muted">Lv {lvl}/{d.maxLevel}</span><ResearchTip d={d} effects={effects} next={lvl} /></span>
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
              {maxed ? <div className="muted">Maximum level reached.</div> : lock ? <div className="research-lock">🔒 {lock}</div> : (
                <div className="row between" style={{ marginTop: 4 }}>
                  <Cost s={s} cost={researchCost(r, to)} />
                  <span className="row"><span className="muted">⏱ {dur(time)}</span>
                    <button className="btn small" disabled={!!job} onClick={() => { if (!act((st, t) => startResearch(st, 'player', r, t), 'Research started')) playBuild(); }}>Research</button></span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

function HeroHallPanel({ s }: { s: GameState }) {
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
              {h.unlocked ? <div className="muted">Level {h.level} · XP {Math.floor(h.xp)}/{heroXpForLevel(h.level)} {heroBusy(s, 'player', h.id) ? '· marching' : ''}</div>
                : <div className="muted">Locked · unlock with {d.medalsToUnlock} hero medals (earned by hunting)</div>}
            </div>
          </div>
        );
      })}
      <p className="muted">Open the Heroes tab to level details, unlock heroes and craft gear. Hero Hall level {p.buildings.herohall}.</p>
    </>
  );
}

function RealmPanel({ s, now, act }: { s: GameState; now: number; act: Act }) {
  const p = playerTown(s);
  const siege = p.siegeId ? s.sieges.find((g) => g.id === p.siegeId) : undefined;
  const mine = s.towns.filter((t) => t.owner === 'player');
  return (
    <>
      <p>March slots: <b>{s.marches.filter((m) => m.owner === 'player' && m.phase !== 'returning').length + s.sieges.filter((g) => g.attacker === 'player').length}/{marchSlots(s, 'player')}</b>. Storage per resource: <b>{fmt(storageCap(p))}</b>.</p>
      <p>Castles held: <b>{mine.length}</b></p>
      {siege && (
        <div className="card" style={{ borderColor: '#e2503b' }}>
          <b>🔥 Your castle is under siege!</b>
          <div className="muted">Falls in {dur(siege.endsAt - now)}. Besiegers: {UNIT_IDS.filter((u) => (siege.troops[u] ?? 0) > 0).map((u) => `${siege.troops[u]} ${UNITS[u].name}`).join(', ')}. Relief forces: {siege.relief.length}.</div>
          <Progress from={siege.startedAt} to={siege.endsAt} now={now} cls="red" />
          <div className="row" style={{ marginTop: 6 }}>
            <button className="btn red small" onClick={() => act((st, t) => sally(st, 'player', t))}>Sally out</button>
            <button className="btn blue small" onClick={() => act((st, t) => callForAid(st, 'player', t), 'Messengers sent')}>Call for aid</button>
          </div>
        </div>
      )}
      <p className="muted">Send relief to a besieged castle from the World Map.</p>
    </>
  );
}

// ---------------- World map ----------------
type MapTargetType = 'node' | 'monster' | 'town' | 'landmark' | 'gate' | 'tower';
type OpenTarget = (id: string, type: MapTargetType) => void;

/**
 * The simulation mutates GameState in place, so memo comparisons can't rely on object identity.
 * Each static layer compares a cheap signature of everything it draws instead, which lets the
 * 500 ms game tick skip re-rendering map objects that haven't changed.
 */
const MapNodes = memo(function MapNodes({ s, highlightId, open, cull }: { s: GameState; highlightId?: string | null; open: OpenTarget; cull: CullRect | null }) {
  return (
    <>
      {s.nodes.filter((n) => n.respawnAt === null && inCull(cull, n.x, n.y)).map((n) => {
        const w = 62 + n.tier * 9;
        return (
          <button key={n.id} className={'map-obj node' + (highlightId === n.id ? ' tutorial-target' : '')} style={{ left: n.x, top: n.y, zIndex: 100 + Math.round(n.y) }} onClick={() => open(n.id, 'node')} aria-label={NODE_NAMES[n.kind] + ' level ' + n.tier}>
            <img src={asset(NODE_ART[n.kind])} alt="" style={{ width: w }} draggable={false} decoding="async" />
            <span className={'tag tier-' + n.kind}>{n.tier}{n.gathererMarchId ? ' ⛏' : ''}</span>
          </button>
        );
      })}
    </>
  );
}, (a, b) => a.open === b.open && a.cull === b.cull && nodesSig(a.s, a.highlightId) === nodesSig(b.s, b.highlightId));

function nodesSig(s: GameState, highlightId?: string | null) {
  let out = highlightId ?? '';
  for (const n of s.nodes) if (n.respawnAt === null) out += '+' + n.id + ',' + n.kind + ',' + n.tier + ',' + n.x + ',' + n.y + ',' + (n.gathererMarchId ? 1 : 0);
  return out;
}

const MapMonsters = memo(function MapMonsters({ s, highlightId, open, cull }: { s: GameState; highlightId?: string | null; open: OpenTarget; cull: CullRect | null }) {
  return (
    <>
      {s.monsters.filter((m) => m.alive && inCull(cull, m.x, m.y)).map((m) => (
        <button key={m.id} className={'map-obj monster' + (m.boss ? ' boss' : '') + (highlightId === m.id ? ' tutorial-target' : '')} style={{ left: m.x, top: m.y, zIndex: 100 + Math.round(m.y) }} onClick={() => open(m.id, 'monster')} aria-label={m.name + ' level ' + m.level}>
          <img src={asset(monsterArt(m))} alt="" style={{ width: m.boss ? 124 : Math.round(44 + m.level * 4.2) }} draggable={false} decoding="async" />
          <span className={'tag' + (m.boss ? ' boss' : ' mon')}>{m.boss ? '👑 ' : ''}{m.level}</span>
        </button>
      ))}
    </>
  );
}, (a, b) => a.open === b.open && a.cull === b.cull && monstersSig(a.s, a.highlightId) === monstersSig(b.s, b.highlightId));

function monstersSig(s: GameState, highlightId?: string | null) {
  let out = highlightId ?? '';
  for (const m of s.monsters) if (m.alive) out += '+' + m.id + ',' + m.kind + ',' + (m.art ?? '') + ',' + (m.boss ? 1 : 0) + ',' + m.level + ',' + m.x + ',' + m.y + ',' + m.name;
  return out;
}

const MapTowns = memo(function MapTowns({ s, open, cull }: { s: GameState; open: OpenTarget; cull: CullRect | null }) {
  return (
    <>
      {s.towns.filter((t) => inCull(cull, t.x, t.y)).map((t) => {
        const mine = t.owner === 'player';
        const ally = !mine && isAlly(s, t.owner);
        const tag = allianceTag(s);
        return (
          <button key={t.id} className={'map-obj ' + (mine ? 'mine' : ally ? 'ally' : 'rival') + (t.siegeId ? ' besieged' : '') + ' castle-tier-' + castleVisualTier(t.buildings.castle).tier} style={{ left: t.x, top: t.y, zIndex: 100 + Math.round(t.y) }} onClick={() => open(t.id, 'town')} aria-label={t.name + ', castle level ' + t.buildings.castle + (ally ? ', ally' : '')}>
            {castleVisualTier(t.buildings.castle).tier >= 2 && <span className={'castle-halo castle-tier-' + castleVisualTier(t.buildings.castle).tier} aria-hidden="true" />}
            <img src={asset(castleTierArt(t.buildings.castle))} alt="" style={{ width: 96 + t.buildings.castle * 4 }} draggable={false} decoding="async" />
            <span className="tag">{mine ? (tag ? '[' + tag + '] ★ ' : '★ ') : ally && tag ? '[' + tag + '] 🤝 ' : ''}{t.buildings.castle}{t.siegeId ? ' 🔥' : ''}<CrestBadge level={t.buildings.castle} /></span>
          </button>
        );
      })}
    </>
  );
}, (a, b) => a.open === b.open && a.cull === b.cull && townsSig(a.s) === townsSig(b.s));

function townsSig(s: GameState) {
  let out = '';
  for (const t of s.towns) out += '+' + t.id + ',' + t.owner + ',' + t.x + ',' + t.y + ',' + t.buildings.castle + ',' + (t.siegeId ? 1 : 0) + ',' + t.name + ',' + (isAlly(s, t.owner) ? 'A' : '');
  out += '|' + (allianceTag(s) ?? '');
  return out;
}

/** Painted landmark sprite on the World Map: shrines near castle scale, sanctums larger, the Citadel grandest. */
const LANDMARK_MAP_W = { shrine: 88, sanctum: 108, citadel: 140 } as const;

const MapLandmarks = memo(function MapLandmarks({ s, now, highlightId, open, cull }: { s: GameState; now: number; highlightId?: string | null; open: OpenTarget; cull: CullRect | null }) {
  const phase = palaceStatus(s, now).phase;
  return (
    <>
      {(s.landmarks ?? []).filter((lm) => inCull(cull, lm.x, lm.y, lm.id === 'lm_citadel' ? 760 : 260)).map((lm) => {
        const def = landmarkDef(lm);
        const ally = landmarkHeldByAlly(s, lm);
        const own = lm.owner === null ? 'neutral' : lm.owner === 'player' ? 'mine' : ally ? 'ally' : 'rival';
        const tag = allianceTag(s);
        const holder = own === 'mine' ? 'You' : own === 'ally' ? (tag ? '[' + tag + '] ' : '') + 'Ally' : own === 'rival' ? 'Rival' : 'Neutral';
        const palace = lm.id === 'lm_citadel';
        const shielded = phase === 'locked' || phase === 'vanguard';
        const siege = phase === 'siege' || phase === 'final';
        return (
          <button key={lm.id} className={'map-obj landmark lm-' + own + (palace ? ' lm-palace' + (shielded ? ' palace-shielded' : '') + (siege ? ' palace-siege' : '') : '') + (highlightId === lm.id ? ' tutorial-target' : '')} style={{ left: lm.x, top: lm.y, zIndex: 100 + Math.round(lm.y) }} onClick={() => open(lm.id, 'landmark')} aria-label={def.name + ', held by ' + holder}>
            {palace && <span className="palace-shadow" aria-hidden="true" />}
            {palace && <span className="palace-aura" aria-hidden="true" />}
            <img className={'landmark-art lm-tier-' + def.tier} src={asset(LANDMARK_ART[lm.key])} alt="" style={palace ? undefined : { width: LANDMARK_MAP_W[def.tier] }} draggable={false} decoding="async" />
            {palace && shielded && <span className="palace-shield-dome" aria-hidden="true" />}
            {palace && siege && <span className="palace-siege-ring" aria-hidden="true" />}
            <span className="tag landmark-tag"><b>{own === 'ally' ? '🤝 ' : ''}{def.icon} {def.name}</b><small>{holder} · {def.buffText}</small></span>
          </button>
        );
      })}
    </>
  );
}, (a, b) => a.open === b.open && a.cull === b.cull && palaceStatus(a.s, a.now).phase === palaceStatus(b.s, b.now).phase && landmarksSig(a.s, a.highlightId) === landmarksSig(b.s, b.highlightId));

function landmarksSig(s: GameState, highlightId?: string | null) {
  let out = highlightId ?? '';
  for (const lm of s.landmarks ?? []) out += '+' + lm.id + ',' + lm.x + ',' + lm.y + ',' + (lm.owner ?? 'n') + (landmarkHeldByAlly(s, lm) ? 'A' : '');
  out += '|' + (allianceTag(s) ?? '');
  return out;
}

/** March routes and siege rings. Only re-rendered when a route, owner or phase changes. */
const MapRoutes = memo(function MapRoutes({ s }: { s: GameState }) {
  return (
    <svg className="map-svg" width={MAP_W} height={MAP_H}>
      {s.marches.map((m) => {
        if (m.phase === 'gathering' || m.phase === 'besieging') return null;
        const mine = m.owner === 'player';
        const color = mine ? (m.phase === 'returning' ? '#8fd3ff' : '#ffd23a') : '#ff9a80';
        return (
          <g key={m.id}>
            <line className="march-glow" x1={m.sx} y1={m.sy} x2={m.tx} y2={m.ty} stroke={color} strokeWidth={mine ? 12 : 8} strokeLinecap="round" opacity={0.35} />
            <line className="march-line" x1={m.sx} y1={m.sy} x2={m.tx} y2={m.ty} stroke={color} strokeWidth={mine ? 9 : 6} strokeLinecap="round" opacity={0.98} />
          </g>
        );
      })}
      {s.sieges.map((g) => {
        const t = s.towns.find((t) => t.id === g.targetTownId);
        return t ? <circle key={g.id} cx={t.x} cy={t.y} r={78} fill="none" stroke="#ff5020" strokeWidth={6} strokeDasharray="12 8" opacity={0.9} /> : null;
      })}
    </svg>
  );
}, (a, b) => routesSig(a.s) === routesSig(b.s));

function routesSig(s: GameState) {
  let out = '';
  for (const m of s.marches) { if (m.phase === 'gathering' || m.phase === 'besieging') continue; out += '+' + m.id + ',' + m.owner + ',' + m.phase + ',' + m.sx + ',' + m.sy + ',' + m.tx + ',' + m.ty; }
  for (const g of s.sieges) { const t = s.towns.find((t) => t.id === g.targetTownId); out += '+s' + g.id + ',' + (t ? t.x + ',' + t.y : ''); }
  return out;
}

type MapViewT = { x: number; y: number; z: number };
const clampView = (v: MapViewT): MapViewT => ({ z: Math.max(0.35, Math.min(1.6, v.z)), x: Math.max(0, Math.min(MAP_W, v.x)), y: Math.max(0, Math.min(MAP_H, v.y)) });

function MapView({ s, now, openTarget, act, highlightId, focusReq }: { s: GameState; now: number; openTarget: OpenTarget; act: Act; highlightId?: string | null; focusReq?: { x: number; y: number; n: number } | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const camRef = useRef<HTMLDivElement>(null);
  const p = playerTown(s);
  // Camera lives in a ref: drags and pinches write the DOM transform directly inside requestAnimationFrame,
  // so panning and pinching never trigger a React render.
  const view = useRef<MapViewT>(clampView({ x: p.x, y: p.y, z: 0.8 }));
  const size = useRef({ w: 800, h: 600 });
  const raf = useRef(0);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);
  const moved = useRef(false); // survives pointerup so the click that follows a drag can be ignored
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<number | null>(null);
  // Viewport culling: only objects/tiles inside the visible camera rect (+ margin) are mounted.
  const [cull, setCull] = useState<CullRect | null>(null);
  const cullRef = useRef<CullRect | null>(null);

  const applyView = useCallback(() => {
    raf.current = 0;
    const el = camRef.current; if (!el) return;
    const v = view.current, sz = size.current;
    const tx = sz.w / 2 - v.x * v.z, ty = sz.h / 2 - v.y * v.z;
    el.style.transform = 'translate3d(' + tx + 'px, ' + ty + 'px, 0) scale(' + v.z + ')';
    const hw = sz.w / 2 / v.z, hh = sz.h / 2 / v.z;
    const next = { x0: v.x - hw, y0: v.y - hh, x1: v.x + hw, y1: v.y + hh };
    const prev = cullRef.current;
    // Re-render only once the camera has moved ~120 map px or zoomed, so dragging stays on the compositor.
    if (!prev || Math.abs(prev.x0 - next.x0) > 120 || Math.abs(prev.y0 - next.y0) > 120 || Math.abs(prev.x1 - next.x1) > 120 || Math.abs(prev.y1 - next.y1) > 120) {
      cullRef.current = next;
      setCull(next);
    }
  }, []);
  const scheduleView = useCallback(() => {
    if (!raf.current) raf.current = requestAnimationFrame(applyView);
  }, [applyView]);
  const setView = useCallback((next: MapViewT) => { view.current = clampView(next); scheduleView(); }, [scheduleView]);

  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    size.current = { w: el.clientWidth, h: el.clientHeight };
    applyView();
    const ro = new ResizeObserver(() => { size.current = { w: el.clientWidth, h: el.clientHeight }; applyView(); });
    ro.observe(el);
    return () => { ro.disconnect(); if (raf.current) cancelAnimationFrame(raf.current); raf.current = 0; };
  }, [applyView]);

  useEffect(() => {
    if (focusReq) setView({ ...view.current, x: focusReq.x, y: focusReq.y });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusReq?.n]);

  const onPointerDown = (e: React.PointerEvent) => {
    // capture on the pressed element (as before) so the click still lands on the tapped map object
    try { (e.target as Element).setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 1) moved.current = false;
    const v = view.current;
    drag.current = { x: e.clientX, y: e.clientY, vx: v.x, vy: v.y };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const v = view.current;
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch.current) setView({ ...v, z: v.z * (d / pinch.current) });
      pinch.current = d;
      moved.current = true;
      return;
    }
    const d = drag.current; if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!moved.current && Math.hypot(dx, dy) > 6) moved.current = true;
    if (moved.current) setView({ ...v, x: d.vx - dx / v.z, y: d.vy - dy / v.z });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (pointers.current.size === 1) {
      // pinch ended with one finger still down: keep panning from there
      const [rest] = [...pointers.current.values()];
      const v = view.current;
      drag.current = { x: rest.x, y: rest.y, vx: v.x, vy: v.y };
    } else if (pointers.current.size === 0) drag.current = null;
  };
  const onWheel = (e: React.WheelEvent) => { const v = view.current; setView({ ...v, z: v.z * (e.deltaY < 0 ? 1.1 : 0.9) }); };

  const openRef = useRef(openTarget);
  openRef.current = openTarget;
  const open = useCallback<OpenTarget>((id, type) => { if (!moved.current) openRef.current(id, type); }, []);

  const myMarches = s.marches.filter((m) => m.owner === 'player');
  const [finderOpen, setFinderOpen] = useState(false);
  const [found, setFound] = useState<{ id: string; label: string } | null>(null);
  const [finderMsg, setFinderMsg] = useState<string | null>(null);
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [eventOpen, setEventOpen] = useState(false);
  const palace = grandPalace(s);

  return (
    <div className="map" ref={ref} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onWheel={onWheel}>
      <div className="map-cam" ref={camRef}>
        <div className="map-world kingdom-world" style={{ width: MAP_W, height: MAP_H }}>
          <ZoneGround cull={cull} />
          <MapRoutes s={s} />
          <MapNodes s={s} highlightId={found?.id ?? highlightId} open={open} cull={cull} />
          <MapMonsters s={s} highlightId={found?.id ?? highlightId} open={open} cull={cull} />
          <MapTowns s={s} open={open} cull={cull} />
          <MapLandmarks s={s} now={now} highlightId={found?.id ?? highlightId} open={open} cull={cull} />
          <MapStrongholds s={s} cull={cull} highlightId={found?.id ?? highlightId} open={open} />
          {s.marches.map((m) => {
            const f = m.phase === 'gathering' || m.phase === 'besieging' ? 1 : Math.max(0, Math.min(1, (now - m.departAt) / Math.max(1, m.arriveAt - m.departAt)));
            const x = m.sx + (m.tx - m.sx) * f, y = m.sy + (m.ty - m.sy) * f;
            if (!inCull(cull, x, y)) return null;
            const mine = m.owner === 'player';
            return (
              <div key={m.id} className="map-obj marcher" style={{ left: x, top: y, pointerEvents: 'none', zIndex: 5000 }}>
                <img
                  className={'march-sprite' + (mine ? '' : ' foe') + (m.tx < m.sx ? ' flip' : '')}
                  src={asset(marchArt(m))}
                  alt=""
                  draggable={false}
                  decoding="async"
                />
                {mine && <span className="tag">{m.phase === 'gathering' && m.gatherDoneAt ? dur(m.gatherDoneAt - now) : dur(m.arriveAt - now)}</span>}
              </div>
            );
          })}
        </div>
      </div>
      <div className="march-tray">
        {myMarches.map((m) => (
          <div className="queue-chip row" key={m.id}>
            <span>{m.kind} · {m.phase} · {m.phase === 'gathering' && m.gatherDoneAt ? dur(m.gatherDoneAt - now) : m.phase === 'besieging' ? '' : dur(m.arriveAt - now)}</span>
            {m.phase !== 'returning' && m.phase !== 'besieging' && <button className="btn small red" onPointerDown={(e) => e.stopPropagation()} onClick={() => act((st, t) => recallMarch(st, 'player', m.id, t))}>Recall</button>}
          </div>
        ))}
        {s.sieges.filter((g) => g.attacker === 'player').map((g) => <div className="queue-chip" key={g.id}>🔥 Sieging · {dur(g.endsAt - now)}</div>)}
      </div>
      <LandmarkBuffPill s={s} />
      <PalaceEventHud s={s} now={now} onJump={() => { if (palace) setView({ ...view.current, x: palace.x, y: palace.y, z: Math.max(view.current.z, 0.7) }); }} onOpen={() => setEventOpen(true)} />
      {overviewOpen && <div onPointerDown={(e) => e.stopPropagation()}><KingdomOverview s={s} close={() => setOverviewOpen(false)} onGo={(x, y) => setView({ ...view.current, x, y })} /></div>}
      {eventOpen && <div onPointerDown={(e) => e.stopPropagation()}><PalaceEventPanel s={s} now={now} close={() => setEventOpen(false)} act={act} onJump={() => { if (palace) setView({ ...view.current, x: palace.x, y: palace.y, z: Math.max(view.current.z, 0.7) }); }} /></div>}
      {found && <div className="finder-found" key={found.id + found.label}>🔍 {found.label}</div>}
      {finderOpen && (
        <MapFinder s={s} close={() => setFinderOpen(false)} onFind={(hit, what) => {
          if (!hit) { setFinderMsg('No matching ' + what + ' found.'); setFound(null); return; }
          setFinderMsg(null);
          const v = view.current;
          setView({ ...v, x: hit.x, y: hit.y, z: Math.max(v.z, 0.9) });
          setFound({ id: hit.id, label: hit.label });
          setFinderOpen(false);
        }} />
      )}
      {finderOpen && finderMsg && <div className="finder-found finder-miss">{finderMsg}</div>}
      <div className="map-controls" onPointerDown={(e) => e.stopPropagation()}>
        <button className={'iconbtn finder-btn' + (finderOpen ? ' on' : '')} aria-label="Find nearest node or monster" aria-expanded={finderOpen} title="Find nearest node or monster" onClick={() => { setFinderOpen((o) => !o); setFinderMsg(null); }}>🔍</button>
        <button className="iconbtn" onClick={() => { const v = view.current; setView({ ...v, z: v.z * 1.2 }); }}>＋</button>
        <button className="iconbtn" onClick={() => { const v = view.current; setView({ ...v, z: v.z / 1.2 }); }}>－</button>
        <button className="iconbtn" onClick={() => { const v = view.current; const t = playerTown(s); setView({ ...v, x: t.x, y: t.y }); }}>🏰</button>
        <button className={'iconbtn' + (overviewOpen ? ' on' : '')} aria-label="Kingdom Overview" title="Kingdom Overview" onClick={() => setOverviewOpen((o) => !o)}>🗺️</button>
      </div>
    </div>
  );
}


/** Carry numbers: whole numbers as-is, otherwise one decimal (Logistics can make carry fractional). */
const carryNum = (v: number) => (Math.abs(v - Math.round(v)) < 1e-6 ? Math.round(v) : Math.round(v * 10) / 10).toLocaleString('en-US');

function TargetPanel({ s, now, targetId, targetType, close, act, showGate }: { s: GameState; now: number; targetId: string; targetType: 'node' | 'monster' | 'town'; close: () => void; act: Act; showGate: (gateId: string) => void }) {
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
  const dist = Math.hypot(pos.x - p.x, pos.y - p.y);
  const chosen: Troops = {};
  for (const u of UNIT_IDS) if ((troops[u] ?? 0) > 0) chosen[u] = troops[u];
  const travel = travelMs(s, 'player', dist, chosen, hero ? s.heroes.find((h) => h.id === hero) : undefined);
  const send = (kind: MarchKind) => {
    const err = act((st, t) => startMarch(st, 'player', { kind, targetId, troops: chosen, heroId: hero } as MarchRequest, t), 'March departed');
    if (!err && kind !== 'scout' && kind !== 'gather') playHorn();
    if (!err) close();
  };
  const title = node ? `${NODE_NAMES[node.kind]} · Level ${node.tier}` : mon ? `${mon.name} · Level ${mon.level}` : town!.name;
  const icon = node ? NODE_ART[node.kind] : mon ? monsterArt(mon) : castleTierArt(town!.buildings.castle);
  const mine = town?.owner === 'player';
  const townSiege = town?.siegeId ? s.sieges.find((g) => g.id === town.siegeId) : undefined;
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
      {town && !mine && <p>Castle level {town.buildings.castle}, walls level {town.buildings.walls}.{townSiege ? ' Currently under siege.' : ''}</p>}
      {town && !mine && (() => { const bh = botHeroOf(s, town.owner); return bh ? <p className="rival-hero">🔭 Scout report · {isAlly(s, town.owner) ? 'Allied' : 'Rival'} hero: <b>{botHeroSummary(bh)}</b>{heroBusy(s, town.owner, bh.archetype) ? ' · away marching' : ' · defending the castle'}</p> : null; })()}
      {town && !mine && <CastleDiplomacy s={s} now={now} townId={town.id} act={act} />}
      {town && !mine && isAlly(s, town.owner) && <AllyAidStatus s={s} targetId={town.id} act={act} />}
      {town && mine && townSiege && (
        <div className="card"><b>Under siege · falls in {dur(townSiege.endsAt - now)}</b>
          <div className="row" style={{ marginTop: 6 }}>
            <button className="btn red small" onClick={() => act((st, t) => sally(st, 'player', t))}>Sally out</button>
            <button className="btn blue small" onClick={() => act((st, t) => callForAid(st, 'player', t), 'Messengers sent')}>Call for aid</button>
          </div>
        </div>
      )}
      {town && mine && !townSiege ? <p>This is your castle.</p> : (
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
              {(targetType === 'town') && <span className="muted">Siege weight: {siegeWeight(chosen, hero)} (need {SIEGE.minWeight})</span>}
            </div>
          </div>
          <div className="card hero-pick">
            <b>Hero</b>
            <div className="row" style={{ marginTop: 4 }}>
              <button aria-pressed={hero === null} className={'btn small' + (hero === null ? '' : ' gold')} onClick={() => setHero(null)}>No hero</button>
              {unlocked.map((h) => (
                <button key={h.id} aria-pressed={hero === h.id} className={'btn small' + (hero === h.id ? '' : ' gold')} disabled={heroBusy(s, 'player', h.id)} onClick={() => setHero(h.id)}>
                  {HEROES[h.id].name} Lv{h.level}{heroBusy(s, 'player', h.id) ? ' (busy)' : ''}
                </button>
              ))}
            </div>
          </div>
          <p className="muted">Travel time: about {dur(travel)} · March slots {s.marches.filter((m) => m.owner === 'player' && m.phase !== 'returning').length + s.sieges.filter((g) => g.attacker === 'player').length}/{marchSlots(s, 'player')}</p>
          <div className="row target-actions">
            {node && <button className="btn" onClick={() => send('gather')}>Gather</button>}
            {mon && <button className="btn" onClick={() => send('hunt')}>Hunt</button>}
            {town && !mine && !isAlly(s, town.owner) && <button className="btn red" onClick={() => send('attack')}>Attack</button>}
            {town && !mine && !isAlly(s, town.owner) && <button className="btn" onClick={() => send('siege')}>Besiege</button>}
            {town && !mine && isAlly(s, town.owner) && <button className="btn blue" onClick={() => send('reinforce')}>🛡️ Reinforce Ally</button>}
            {town && townSiege && townSiege.attacker !== 'player' && !mine && <button className="btn blue" onClick={() => send('reinforce')}>Send relief</button>}
            {town && mine && townSiege && <button className="btn blue" onClick={() => send('reinforce')}>Reinforce</button>}
          </div>
          {mon && <RallyLauncher s={s} targetId={mon.id} troops={chosen} heroId={hero} act={act} onLaunched={close} />}
          {town && !mine && !isAlly(s, town.owner) && <RallyLauncher s={s} targetId={town.id} troops={chosen} heroId={hero} act={act} onLaunched={close} />}
          {town && !mine && isAlly(s, town.owner) && <p className="muted">🤝 This lord is your ally. Send reinforcements to help defend their castle; recall them anytime.</p>}
          {town && !mine && !isAlly(s, town.owner) && <p className="muted">A siege needs siege engines or a commander hero and takes at least 20 minutes. The defender can sally or call for aid.</p>}
        </>
      )}
      <span style={{ display: 'none' }}>{now}</span>
    </Modal>
  );
}


function holderLabel(lm: Landmark): string {
  return lm.owner === null ? 'Neutral' : lm.owner === 'player' ? 'You' : 'Rival Lord';
}

function LandmarkPanel({ s, now, id, close, act, showGate }: { s: GameState; now: number; id: string; close: () => void; act: Act; showGate: (gateId: string) => void }) {
  const p = playerTown(s);
  const lm = (s.landmarks ?? []).find((l) => l.id === id);
  const unlocked = s.heroes.filter((h) => h.unlocked);
  const mine = lm?.owner === 'player';
  const [troops, setTroops] = useState<Troops>(() => ({}));
  const [hero, setHero] = useState<HeroId | null>(unlocked.find((h) => !heroBusy(s, 'player', h.id))?.id ?? null);
  if (!lm) return null;
  const def = landmarkDef(lm);
  const allyHeld = landmarkHeldByAlly(s, lm);
  const own = lm.owner === null ? 'neutral' : mine ? 'mine' : allyHeld ? 'ally' : 'rival';
  const d = landmarkDefenders(lm);
  const chosen: Troops = {};
  for (const u of UNIT_IDS) if ((troops[u] ?? 0) > 0) chosen[u] = troops[u];
  const dist = Math.hypot(lm.x - p.x, lm.y - p.y);
  const travel = travelMs(s, 'player', dist, chosen, hero ? s.heroes.find((h) => h.id === hero) : undefined);
  const hidden = own === 'rival' && !lm.scouted;
  const action: 'capture' | 'reinforce' = mine || allyHeld ? 'reinforce' : 'capture';
  const send = () => {
    const err = act((st, t) => startMarch(st, 'player', { kind: action, targetId: lm.id, troops: chosen, heroId: hero }, t), action === 'capture' ? 'Capture march departed' : 'Reinforcements departed');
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
        <span className={'pill holder-' + own}>Holder: {allyHeld ? (allianceTag(s) ? '[' + allianceTag(s) + '] ' : '') + 'Ally · ' + (s.towns.find((t) => t.owner === lm.owner)?.name ?? 'Ally') : holderLabel(lm)}</span>
      </div>
      <GateBlockNotice s={s} x={lm.x} y={lm.y} targetId={lm.id} onShowGate={showGate} />
      {lm.id === 'lm_citadel' && palaceLockReason(s, lm.id, now) && <div className="card gate-block">🛡️ {palaceLockReason(s, lm.id, now)}</div>}
      <div className="card lm-buff"><b>Realm-wide buff while held:</b> {def.buffText}{mine ? <span className="lm-active"> · Active for your realm</span> : null}</div>
      <div className="card">
        {hidden ? (
          <div className="row between"><span>Garrison: <b>unknown</b> <span className="muted">(held by a rival lord)</span></span>
            <button className="btn small blue" onClick={() => act((st) => scoutLandmark(st, lm.id), '🔭 Garrison scouted')}>🔭 Scout</button></div>
        ) : (
          <>
            <div>Garrison power: <b>{fmt(d.troops ? Object.entries(d.troops).reduce((a, [u, n]) => a + (n ?? 0) * UNITS[u as UnitId].defense, 0) : 0)}</b> · {troopCountOf(d.troops)} troops{d.watch ? ' (small local watch)' : ''}</div>
            <div className="muted">{UNIT_IDS.filter((u) => (d.troops[u] ?? 0) > 0).map((u) => `${d.troops[u]} ${UNITS[u].name}`).join(', ') || 'No defenders'}</div>
            {mine && <div className="muted">{stationed > 0 ? `Your stationed garrison: ${stationed} troops.` : 'No troops stationed — a small local watch holds it for you until defeated.'}</div>}
            {lm.owner === null && <div className="muted lm-regen-note">Neutral garrison slowly recovers.</div>}
          </>
        )}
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
              {HEROES[h.id].name} Lv{h.level}{heroBusy(s, 'player', h.id) ? ' (busy)' : ''}
            </button>
          ))}
        </div>
        <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Your hero returns home after the march; surviving troops stay as the garrison.</div>
      </div>
      <p className="muted">Travel time: about {dur(travel)} · March slots {s.marches.filter((m) => m.owner === 'player' && m.phase !== 'returning').length + s.sieges.filter((g) => g.attacker === 'player').length}/{marchSlots(s, 'player')}</p>
      {allyHeld && <AllyAidStatus s={s} targetId={lm.id} act={act} />}
      {!mine && !allyHeld && <RallyLauncher s={s} targetId={lm.id} troops={chosen} heroId={hero} act={act} onLaunched={close} />}
      {mine && <p className="muted lm-recall-note">Recall Garrison sends your stationed troops home. You keep the landmark: a small local watch holds it until an enemy defeats it.</p>}
      <div className="row target-actions">
        {!mine && !allyHeld && <button className="btn red" onClick={send}>⚔️ {lm.owner === null ? 'Capture' : 'Attack'}</button>}
        {mine && <button className="btn blue" onClick={send}>Reinforce</button>}
        {allyHeld && <button className="btn blue" onClick={send}>🛡️ Reinforce Ally</button>}
        {mine && <button className="btn gold" disabled={stationed === 0} onClick={() => act((st, t) => recallLandmarkGarrison(st, 'player', lm.id, t), 'Garrison recalled — heading home')}>Recall Garrison</button>}
      </div>
      <span style={{ display: 'none' }}>{now}</span>
    </Modal>
  );
}

// ---------------- Heroes, quests, reports ----------------
function HeroesScreen({ s, act }: { s: GameState; act: Act }) {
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
                  <div className="muted">Level {h.level}{heroBusy(s, 'player', h.id) ? ' · marching' : ''}</div>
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
                  <button className="btn small" style={{ marginTop: 6 }} onClick={() => act((st) => unlockHero(st, h.id), 'Hero unlocked!')}>{d.unlockBossName ? 'Or unlock' : 'Unlock'} ({d.medalsToUnlock} medals)</button>
                </>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function QuestsScreen({ s, act }: { s: GameState; act: Act }) {
  return (
    <div className="list-screen">
      <h2>Quests</h2>
      <p className="muted">Quests reward speedups and resources. Nothing in Realm Wars can be bought.</p>
      {s.quests.map((q) => (
        <div className="card" key={q.id}>
          <div className="row between"><b>{q.title}</b><span className="muted">{Math.min(q.progress, q.goal)}/{q.goal}</span></div>
          <div className="muted">{q.desc}</div>
          <Progress from={0} to={q.goal} now={q.progress} cls="green" />
          <div className="row between" style={{ marginTop: 6 }}>
            <span className="muted">Reward: ⏩ {q.rewardSpeedupMin}m {RES.filter((k) => q.reward[k]).map((k) => `· ${q.reward[k]} ${k}`).join(' ')}</span>
            {q.claimed ? <span className="muted">Claimed</span> : <button className="btn small" disabled={q.progress < q.goal} onClick={() => { if (!act((st) => claimQuest(st, q.id), 'Reward claimed')) playCoin(); }}>Claim</button>}
          </div>
        </div>
      ))}
    </div>
  );
}

function ReportsScreen({ s, unreadIds }: { s: GameState; unreadIds: Set<string> }) {
  // Detailed battle reports start expanded; older reports (no breakdown) simply show their lines.
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const toggle = (id: string) => setCollapsed((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <div className="list-screen">
      <h2>Battle & Hunt Reports</h2>
      {s.reports.map((r) => {
        const detailed = reportHasDetail(r);
        const open = detailed && !collapsed.has(r.id);
        return (
          <div className={'card report' + (r.win === true ? ' win' : r.win === false ? ' loss' : '') + (unreadIds.has(r.id) ? ' unread' : '') + (detailed ? ' detailed' : '')} key={r.id}>
            <div className="row between">
              <b>{unreadIds.has(r.id) && <span className="report-new">NEW</span>}{r.title}</b>
              <span className="row" style={{ gap: 6 }}>
                <span className="muted">{new Date(r.at).toLocaleDateString()} {clock(r.at)}</span>
                {detailed && <button type="button" className="btn small report-toggle" aria-expanded={open} onClick={() => toggle(r.id)}>{open ? 'Hide details ▴' : 'Details ▾'}</button>}
              </span>
            </div>
            {open && r.battleDetail && <BattleBreakdown d={r.battleDetail} />}
            {r.lines.filter(Boolean).map((l, i) => <div key={i} style={{ fontSize: 13 }}>{l}</div>)}
          </div>
        );
      })}
    </div>
  );
}

function SpeedupsModal({ s, now, close, act }: { s: GameState; now: number; close: () => void; act: Act }) {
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
            {[5, 15, 60].map((m) => <button key={m} className="btn small gold" disabled={!job || s.speedups < m} onClick={() => act((st, t) => useSpeedup(st, k, m, t))}>⏩ {m}m</button>)}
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

function ActivityHud({ s, now, open, setOpen, openBuilding, speedup, focusMarch, act }: {
  s: GameState; now: number; open: boolean; setOpen: (v: boolean) => void;
  openBuilding: (id: BuildingId) => void; speedup: (t: SpeedupTarget) => void; focusMarch: (x: number, y: number, targetId: string | null) => void; act: Act;
}) {
  const p = playerTown(s);
  const marches = s.marches.filter((m) => m.owner === 'player');
  const sieges = s.sieges.filter((g) => g.attacker === 'player');
  const underSiege = p.siegeId ? s.sieges.find((g) => g.id === p.siegeId) : undefined;
  const allyRallies = (s.alliance?.rallies ?? []).length;
  const allyAlerts = (s.alliance?.alerts ?? []).length;
  const active = p.buildQueue.length + p.researchQueue.length + p.trainQueue.length + p.healQueue.length + marches.length + sieges.length + allyRallies + allyAlerts;
  const canSpeed = s.speedups >= 1;
  const idle: { id: BuildingId; label: string }[] = [];
  if (p.buildQueue.length === 0) idle.push({ id: 'castle', label: 'Builder idle' });
  if (p.buildings.academy > 0 && p.researchQueue.length === 0) idle.push({ id: 'academy', label: 'Academy idle' });
  if (p.buildings.barracks > 0 && p.trainQueue.length === 0) idle.push({ id: 'barracks', label: 'Barracks idle' });

  if (!open) {
    return (
      <button type="button" className={'activity-pill' + (underSiege ? ' danger' : '')} onClick={() => setOpen(true)} aria-expanded={false} aria-label={'Activity: ' + active + ' active'}>
        {underSiege ? '🔥' : '⏱'} {active > 0 ? active + ' active' : 'Activity'}{idle.length > 0 && !underSiege && <span className="activity-idle-dot" aria-hidden="true" />}
      </button>
    );
  }
  const jobRow = (key: string, icon: string, text: string, left: number, target: SpeedupTarget, bldg: BuildingId) => (
    <div className="activity-row" key={key}>
      <button type="button" className="activity-main" onClick={() => openBuilding(bldg)} title="Open building">
        <span className="activity-ico">{icon}</span><span className="activity-text">{text}</span><b className="activity-time">{dur(left)}</b>
      </button>
      <button type="button" className="activity-speed" disabled={!canSpeed} onClick={() => speedup(target)} title={'Use ' + Math.min(5, Math.floor(s.speedups)) + 'm speedup'} aria-label="Speed up">⏩</button>
    </div>
  );
  return (
    <div className="activity-panel" role="region" aria-label="Activity">
      <div className="activity-head">
        <b>⏱ Activity</b>
        <button type="button" className="activity-collapse" onClick={() => setOpen(false)} aria-label="Collapse activity" aria-expanded={true}>▾</button>
      </div>
      {(allyRallies > 0 || allyAlerts > 0) && (
        <div className="activity-alliance">
          <RallyCards s={s} now={now} act={act} focusMap={(x, y, id) => focusMarch(x, y, id)} />
          <AllianceAlertsList s={s} now={now} act={act} focusMap={(x, y, id) => focusMarch(x, y, id)} />
        </div>
      )}
      {underSiege && <div className="activity-row danger"><button type="button" className="activity-main" onClick={() => openBuilding('castle')}><span className="activity-ico">🔥</span><span className="activity-text">Under siege</span><b className="activity-time">{dur(underSiege.endsAt - now)}</b></button></div>}
      {p.buildQueue.map((j) => jobRow('b' + j.building, '🔨', BUILDINGS[j.building].name + ' → Lv ' + j.toLevel, j.endsAt - now, 'build', j.building))}
      {p.researchQueue.map((j, i) => jobRow('r' + i, '📚', RESEARCH[j.research].name + ' → Lv ' + j.toLevel, j.endsAt - now, 'research', 'academy'))}
      {p.trainQueue.map((j, i) => jobRow('t' + i, '⚔️', 'Training ' + j.count + ' ' + UNITS[j.unit].name, j.endsAt - now, 'train', UNITS[j.unit].trainedIn === 'siegeWorkshop' ? 'siegeWorkshop' : 'barracks'))}
      {p.healQueue.map((j, i) => jobRow('h' + i, '✚', 'Healing wounded', j.endsAt - now, 'heal', 'hospital'))}
      {marches.map((m) => {
        const f = m.phase === 'gathering' || m.phase === 'besieging' ? 1 : Math.max(0, Math.min(1, (now - m.departAt) / Math.max(1, m.arriveAt - m.departAt)));
        const x = m.sx + (m.tx - m.sx) * f, y = m.sy + (m.ty - m.sy) * f;
        const verb = m.phase === 'returning' ? 'Returning' : m.phase === 'gathering' ? 'Gathering' : m.phase === 'besieging' ? 'Besieging' : m.kind === 'hunt' ? 'Hunting' : m.kind === 'gather' ? 'Marching to' : 'Marching to';
        const left = m.phase === 'gathering' && m.gatherDoneAt ? m.gatherDoneAt - now : m.phase === 'besieging' ? null : m.arriveAt - now;
        return (
          <div className="activity-row" key={m.id}>
            <button type="button" className="activity-main" onClick={() => focusMarch(x, y, m.phase === 'returning' ? null : m.targetId)} title="Show on World Map">
              <span className="activity-ico">🚩</span><span className="activity-text">{verb} {m.phase === 'returning' ? 'home' : marchTargetName(s, m)}</span><b className="activity-time">{left === null ? '' : dur(left)}</b>
            </button>
          </div>
        );
      })}
      {sieges.map((g) => {
        const t = s.towns.find((x) => x.id === g.targetTownId);
        return (
          <div className="activity-row" key={g.id}>
            <button type="button" className="activity-main" onClick={() => t && focusMarch(t.x, t.y, t.id)} title="Show on World Map">
              <span className="activity-ico">🔥</span><span className="activity-text">Sieging {t?.name ?? 'castle'}</span><b className="activity-time">{dur(g.endsAt - now)}</b>
            </button>
          </div>
        );
      })}
      {active === 0 && !underSiege && <div className="activity-empty muted">Nothing in progress.</div>}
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
    const base = lvl > 0 ? total / ((1 + 0.10 * techLvl) * (1 + lmProd) * (p.siegeId ? SIEGE.besiegedProduction : 1)) : 0;
    const cap = storageCap(p);
    const prot = warehouseProtection(p);
    const name = which[0].toUpperCase() + which.slice(1);
    title = name;
    icon = <img src={asset(RES_ICON[which])} alt="" />;
    body = (
      <>
        <div className="detail-big">{fmt(p.resources[which])} <small className="muted">/ {fmt(cap)} storage</small></div>
        <div className="detail-row"><span>Warehouse protection</span><b>{fmt(prot)} safe from raids</b></div>
        <div className="detail-row"><span>{BUILDINGS[b].name} Lv {lvl} (base)</span><b>+{fmt(base)}/h</b></div>
        <div className="detail-row"><span>{RESEARCH[tech as ResearchId]?.name ?? tech} Lv {techLvl}</span><b>+{techLvl * 10}%</b></div>
        {p.siegeId && <div className="detail-row"><span>Under siege</span><b>×{SIEGE.besiegedProduction}</b></div>}
        {s.speed !== 1 && <div className="detail-row"><span>World speed</span><b>×{s.speed}</b></div>}
        {heroProd > 0 && <div className="detail-row"><span>Hero skills (at home)</span><b>+{+(heroProd * 100).toFixed(1)}%</b></div>}
        {landmarkBuffs(s, 'player').production > 0 && <div className="detail-row"><span>Landmarks held</span><b>+{Math.round(landmarkBuffs(s, 'player').production * 100)}%</b></div>}
        <div className="detail-row total"><span>Total production</span><b>+{fmt(total)}/h</b></div>
        {p.resources[which] >= cap && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Storage is full — upgrade the Castle to store more.</div>}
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
            return <div key={lm.id} className={'detail-row' + (lm.owner === 'player' ? ' lm-held' : '')}><span>{def.icon} {def.name}<br /><small className="muted">{def.buffText}</small></span><b>{holder}</b></div>;
          })}
          {held.length === 0 && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Capture Shrines, Sanctums or the Sovereign Citadel to gain realm-wide buffs.</div>}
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
              <button type="button" key={lm.id} className={'finder-chip lm-chip lm-' + (lm.owner === null ? 'neutral' : lm.owner === 'player' ? 'mine' : 'rival')} title={def.buffText} onClick={() => onFind({ id: lm.id, x: lm.x, y: lm.y, label: def.name + ' · ' + holder }, 'landmark')}>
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
