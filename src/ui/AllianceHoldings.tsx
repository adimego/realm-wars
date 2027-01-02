import type { GameState } from '../game/sim/types';
import { holdingAllianceKey, zoneAt, zoneLabel } from '../game/sim/kingdom';
import { landmarkDef, landmarkBuffs, landmarkTreasuryIncome, LANDMARK_TIER_NAMES, type LandmarkBuffs } from '../game/sim/landmarks';
import { docksOf, effectiveDockTariffPct } from '../game/sim/trade';
import { holdingBenefitsActive, allianceResearchLevels, INCOME_GATE, INCOME_DOCK } from '../game/sim/territory';
import { allianceTreasuryIncomeMult } from '../game/config/allianceResearch';
import { fmt } from './format';

type Tres = { wood: number; stone: number; gold: number };
const tres = (t: Tres) => '+' + fmt(Math.round(t.wood)) + ' wood · +' + fmt(Math.round(t.stone)) + ' stone · +' + fmt(Math.round(t.gold)) + ' gold / hr';

const BUFF_LABELS: [keyof LandmarkBuffs, string][] = [
  ['gather', 'Gathering Speed'], ['production', 'Resource Production'], ['build', 'Construction Speed'],
  ['forgeDiscount', 'Gear Forge Gold Discount'], ['train', 'Troop Training Speed'], ['research', 'Academy Research Speed'],
  ['armyAttack', 'Army Attack'], ['armyDefense', 'Army Defense'], ['garrisonDefense', 'Garrison Defense'],
  ['hunt', 'Hunt Power'], ['march', 'March Speed'],
];

/** Alliance tab › Territory: Shrines, Docks and gates held by the alliance, with buffs and hourly alliance income. */
export function AllianceHoldingsCard({ s, focusMap }: { s: GameState; focusMap: (x: number, y: number, id?: string) => void }) {
  const key = 'player';
  const held = <T extends { owner: string | null; allianceHolder?: string | null }>(arr: T[] | undefined) =>
    (arr ?? []).filter((x) => x.owner !== null && holdingAllianceKey(s, x) === key);
  const landmarks = held(s.landmarks);
  const docks = held(docksOf(s));
  const gates = held(s.kingdom?.gates);
  const mult = allianceTreasuryIncomeMult(allianceResearchLevels(s, key));
  const scale = (t: Tres): Tres => ({ wood: Math.round(t.wood * mult), stone: Math.round(t.stone * mult), gold: Math.round(t.gold * mult) });
  const total: Tres = { wood: 0, stone: 0, gold: 0 };
  const add = (t: Tres) => { total.wood += t.wood; total.stone += t.stone; total.gold += t.gold; };
  const lmRows = landmarks.map((lm) => {
    const active = holdingBenefitsActive(s, lm.owner, lm.x, lm.y, lm);
    const inc = active ? scale(landmarkTreasuryIncome(lm)) : { wood: 0, stone: 0, gold: 0 };
    add(inc);
    return { lm, active, inc };
  });
  const gateRows = gates.map((g) => {
    const inc = scale(INCOME_GATE);
    add(inc);
    return { g, inc };
  });
  for (const d of docks) if (holdingBenefitsActive(s, d.owner, d.x, d.y, d)) add(scale(INCOME_DOCK));
  const buffs = landmarkBuffs(s, 'player');
  const buffLines = BUFF_LABELS.filter(([k]) => buffs[k] > 0).map(([k, label]) => (k === 'forgeDiscount' ? '−' : '+') + Math.round(buffs[k] * 100) + '% ' + label);
  const count = landmarks.length + docks.length + gates.length;
  const row = { display: 'flex', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' as const, fontSize: 12, borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 6, marginTop: 6 };
  return (
    <div className="card alliance-holdings" style={{ marginTop: 8 }}>
      <div className="row between">
        <b>🏛️ Alliance Holdings</b>
        <span className="pill">{count} held</span>
      </div>
      <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>Shrines, Docks and gates captured by any member belong to the whole alliance.</div>
      {count === 0 && <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>Your alliance holds no Shrines, Docks or gates yet.</div>}

      {landmarks.length > 0 && <div style={{ marginTop: 8 }}><b style={{ fontSize: 13 }}>Shrines &amp; Landmarks</b>
        {lmRows.map(({ lm, active, inc }) => {
          const def = landmarkDef(lm);
          return (
            <div key={lm.id} style={row}>
              <div>
                <span>{def.icon} <b>{def.name}</b></span> <span className="pill" style={{ fontSize: 10 }}>{LANDMARK_TIER_NAMES[def.tier]}</span>
                <div className="muted" style={{ fontSize: 11 }}>{zoneLabel(zoneAt(lm.x, lm.y))} · Buff for every member: {def.buffText}</div>
                <div style={{ fontSize: 11 }}>{active ? <>Alliance income: {tres(inc)}</> : <span className="muted">Disconnected · no Alliance Treasury income (buffs still active)</span>}</div>
              </div>
              <button type="button" className="btn small" onClick={() => focusMap(lm.x, lm.y, lm.id)}>Map</button>
            </div>
          );
        })}
      </div>}

      {docks.length > 0 && <div style={{ marginTop: 8 }}><b style={{ fontSize: 13 }}>Docks</b>
        {docks.map((d) => {
          const active = holdingBenefitsActive(s, d.owner, d.x, d.y, d);
          return (
            <div key={d.id} style={row}>
              <div>
                <span>⚓ <b>{d.name}</b></span>
                <div className="muted" style={{ fontSize: 11 }}>{zoneLabel(d.zoneId)} · {effectiveDockTariffPct(d)}% tariff on cross-zone trades</div>
                <div className="dock-tariffs-collected" style={{ fontSize: 11 }}>Tariffs collected: {fmt(d.tariffTotal?.wood ?? 0)} wood · {fmt(d.tariffTotal?.stone ?? 0)} stone · {fmt(d.tariffTotal?.gold ?? 0)} gold</div>
                <div style={{ fontSize: 11 }}>{active ? <>Alliance income: {tres(scale(INCOME_DOCK))}, plus trade tariffs.</> : <span className="muted">Disconnected · no Alliance Treasury income or tariffs</span>}</div>
              </div>
              <button type="button" className="btn small" onClick={() => focusMap(d.x, d.y, d.id)}>Map</button>
            </div>
          );
        })}
      </div>}

      {gates.length > 0 && <div style={{ marginTop: 8 }}><b style={{ fontSize: 13 }}>Gates</b>
        {gateRows.map(({ g, inc }) => (
          <div key={g.id} style={row}>
            <div>
              <span>🚪 <b>{g.name}</b></span>
              <div className="muted" style={{ fontSize: 11 }}>{zoneLabel(g.a)} ↔ {zoneLabel(g.b)} · alliance armies and scouts can pass</div>
              <div style={{ fontSize: 11 }}>Alliance income: {tres(inc)}</div>
            </div>
            <button type="button" className="btn small" onClick={() => focusMap(g.x, g.y, g.id)}>Map</button>
          </div>
        ))}
      </div>}

      <div style={{ marginTop: 8, borderTop: '1px solid rgba(255,255,255,0.15)', paddingTop: 6 }}>
        <div style={{ fontSize: 12 }}><b>Hourly income from holdings:</b> {tres(total)} <span className="muted">(paid to the Alliance Treasury)</span></div>
        {mult !== 1 && <div className="muted" style={{ fontSize: 11 }}>Includes +{Math.round((mult - 1) * 100)}% from Guild Tithes.</div>}
        <div style={{ fontSize: 12, marginTop: 4 }}><b>Stacked buffs for every member:</b> {buffLines.length ? buffLines.join(' · ') : 'None yet'}</div>
      </div>
    </div>
  );
}
