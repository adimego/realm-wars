import { holdingBenefitsActive, holdingBenefitStatus } from '../game/sim/territory';
import { useState } from 'react';
import type { GameState } from '../game/sim/types';
import {
  allianceKeyOf, zoneById,
  heldLandmarksByAlliance, landmarkDef, landmarkTreasuryIncome, landmarkTreasuryIncomePerHour, LANDMARK_TIER_NAMES,
  heldDocksByAlliance, allianceDockTariffLog, allianceDockTariffTotal,
  setDockTariff, effectiveDockTariffPct, DOCK_MIN_TARIFF_PCT, DOCK_MAX_TARIFF_PCT,
} from '../game/sim/engine';
import { asset, RES_ICON } from './assets';
import { allianceResearchLevels } from '../game/sim/territory';
import { allianceTreasuryIncomeMult } from '../game/config/allianceResearch';
import { fmt } from './format';

type Act = (
  fn: (s: GameState, now: number) => string | null,
  ok?: string,
  mp?: { type: 'game_action'; action: string; args: unknown[] },
) => void;

export interface AllianceTradeTabProps {
  s: GameState;
  now: number;
  act: Act;
  /** True when the viewer can edit Dock tariffs (alliance leader). Defaults to true in Solo. */
  isLeader?: boolean;
  /** Optional callback to jump the world map camera to a held Shrine or Dock. */
  focusMap?: (x: number, y: number, id?: string) => void;
}

export function AllianceTradeTab({ s, now, act, isLeader = true, focusMap }: AllianceTradeTabProps) {
  const key = allianceKeyOf(s, 'player') ?? 'player';
  const heldLandmarks = heldLandmarksByAlliance(s, key, allianceKeyOf);
  const titheMult = allianceTreasuryIncomeMult(allianceResearchLevels(s, key));
  const baseShrineIncome = landmarkTreasuryIncomePerHour(s, key, allianceKeyOf);
  const tithed = (inc: { wood: number; stone: number; gold: number }) => ({
    wood: Math.round(inc.wood * titheMult), stone: Math.round(inc.stone * titheMult), gold: Math.round(inc.gold * titheMult),
  });
  const shrineIncome = tithed(baseShrineIncome);
  const heldDocks = heldDocksByAlliance(s, key);
  const dockTotals = allianceDockTariffTotal(s, key);
  const tariffLog = allianceDockTariffLog(s, key);
  const [drafts, setDrafts] = useState<Record<string, number>>({});

  return (
    <div className="alliance-trade-tab">
      {/* 1. Treasury income summary */}
      <div className="card" style={{ marginBottom: 8 }}>
        <div className="row between" style={{ marginBottom: 6 }}>
          <b>🏛️ Shrine &amp; Landmark Income</b>
          <span className="pill">{heldLandmarks.length} held</span>
        </div>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap', fontSize: 13 }}>
          <span>
            <img src={asset(RES_ICON.wood)} alt="wood" style={{ width: 15, verticalAlign: 'middle' }} />{' '}
            <b>+{fmt(shrineIncome.wood)}</b>/hr
          </span>
          <span>
            <img src={asset(RES_ICON.stone)} alt="stone" style={{ width: 15, verticalAlign: 'middle' }} />{' '}
            <b>+{fmt(shrineIncome.stone)}</b>/hr
          </span>
          <span>
            <img src={asset(RES_ICON.gold)} alt="gold" style={{ width: 15, verticalAlign: 'middle' }} />{' '}
            <b>+{fmt(shrineIncome.gold)}</b>/hr
          </span>
        </div>
        {titheMult !== 1 && <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>Includes +{Math.round((titheMult - 1) * 100)}% from Guild Tithes. Dock tariffs are not affected.</div>}
        {heldLandmarks.length === 0 ? (
          <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>
            Capture Shrines, Sanctums, or the Sovereign Citadel and connect them to your alliance territory to generate hourly resources for your Alliance Treasury.
          </p>
        ) : (
          <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {heldLandmarks.map((lm) => {
              const def = landmarkDef(lm);
              const inc = tithed(landmarkTreasuryIncome(lm));
              return (
                <div key={lm.id} className="row between" style={{ fontSize: 12, borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 6, gap: 6, flexWrap: 'wrap' }}>
                  <div>
                    <span>{def.icon} <b>{def.name}</b></span>{' '}
                    <span className="pill" style={{ fontSize: 10 }}>{LANDMARK_TIER_NAMES[def.tier]}</span>
                    <div className="muted" style={{ fontSize: 11 }}>
                      {holdingBenefitsActive(s, lm.owner, lm.x, lm.y) ? <>+{fmt(inc.wood)} wood · +{fmt(inc.stone)} stone · +{fmt(inc.gold)} gold / hr</> : holdingBenefitStatus(s, lm, true)}
                    </div>
                  </div>
                  {focusMap && (
                    <button type="button" className="btn small" onClick={() => focusMap(lm.x, lm.y, lm.id)}>
                      Map
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 2. Held Docks & Tariffs */}
      <div className="card" style={{ marginBottom: 8 }}>
        <div className="row between" style={{ marginBottom: 6 }}>
          <b>⚓ Held Docks &amp; Tariffs</b>
          <span className="pill">{heldDocks.length} held</span>
        </div>
        <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
          Only sea trades pay Dock tariffs; land routes are tariff-free.<br />Lifetime Dock tariffs collected: <b>{fmt(dockTotals.wood)}</b> wood · <b>{fmt(dockTotals.stone)}</b> stone · <b>{fmt(dockTotals.gold)}</b> gold
        </div>
        {heldDocks.length === 0 ? (
          <p className="muted" style={{ fontSize: 12 }}>
            Your alliance does not hold any Docks yet. Attack any Dock in your zone without connecting Watchposts. Connect your alliance territory to a captured Dock to collect tariffs (0–10%) on cross-zone trades.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {heldDocks.map((dk) => {
              const draft = drafts[dk.id] ?? dk.tariffPct;
              const current = effectiveDockTariffPct(dk);
              return (
                <div key={dk.id} style={{ borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 8 }}>
                  <div className="row between" style={{ alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <div>
                      <b>⚓ {dk.name}</b>{' '}
                      <span className="muted" style={{ fontSize: 11 }}>· {zoneById(dk.zoneId).name}</span>
                    </div>
                    <div className="row" style={{ gap: 4 }}>
                      <span className="pill" style={{ fontSize: 11 }}>{current}% tariff</span>
                      {focusMap && (
                        <button type="button" className="btn small" onClick={() => focusMap(dk.x, dk.y, dk.id)}>
                          Map
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="muted" style={{ fontSize: 11, marginTop: 3 }}>{holdingBenefitStatus(s, dk)}</div>
                  <div className="muted" style={{ fontSize: 11, marginTop: 3 }}>
                    24h volume: <b>{fmt(dk.recentVolume)}</b> · Collected: {fmt(dk.tariffTotal.wood)}w / {fmt(dk.tariffTotal.stone)}s / {fmt(dk.tariffTotal.gold)}g
                  </div>
                  {isLeader ? (
                    <div className="row" style={{ gap: 6, marginTop: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: 12 }}>Tariff ({DOCK_MIN_TARIFF_PCT}–{DOCK_MAX_TARIFF_PCT}%):</span>
                      <input
                        type="range"
                        min={DOCK_MIN_TARIFF_PCT}
                        max={DOCK_MAX_TARIFF_PCT}
                        value={draft}
                        onChange={(e) => setDrafts((prev) => ({ ...prev, [dk.id]: +e.target.value }))}
                        style={{ width: 96 }}
                      />
                      <b>{draft}%</b>
                      <button
                        type="button"
                        className="btn small gold"
                        disabled={draft === dk.tariffPct}
                        onClick={() => act(
                          (st, t) => setDockTariff(st, 'player', dk.id, draft, t),
                          `${dk.name} tariff set to ${draft}%`,
                          { type: 'game_action', action: 'dock_set_tariff', args: [dk.id, draft] },
                        )}
                      >
                        Save
                      </button>
                    </div>
                  ) : (
                    <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>
                      Only the alliance leader can adjust Dock tariffs.
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. Recent Tariff Revenue */}
      <div className="card">
        <div className="row between" style={{ marginBottom: 6 }}>
          <b>📜 Recent Tariff Revenue</b>
          <span className="muted" style={{ fontSize: 11 }}>{tariffLog.length} recent</span>
        </div>
        {tariffLog.length === 0 ? (
          <p className="muted" style={{ fontSize: 12 }}>No cross-zone tariff revenue recorded yet.</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
            {tariffLog.slice(0, 10).map((e, idx) => (
              <div key={e.dockId + '_' + e.at + '_' + idx} className="row between" style={{ gap: 6, borderTop: idx > 0 ? '1px solid rgba(255,255,255,0.06)' : undefined, paddingTop: idx > 0 ? 4 : 0 }}>
                <span>
                  <b>+{fmt(e.amount)} {e.treasuryRes}</b>{' '}
                  <span className="muted">via {e.dockName} ({zoneById(e.fromZone).name} → {zoneById(e.toZone).name})</span>
                </span>
                <span className="muted" style={{ fontSize: 11 }}>vol {fmt(e.tradeVolume)}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <span style={{ display: 'none' }}>{now}</span>
    </div>
  );
}
