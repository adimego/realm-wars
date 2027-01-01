// Alliance Research Tree UI — shared by both Solo and Multiplayer Alliance screens.
import type { GameState } from '../game/sim/types';
import {
  ALLIANCE_RESEARCH_BRANCHES, ALLIANCE_RESEARCH_LIST, ALLIANCE_RESEARCH_BY_ID,
  allianceResearchCost, allianceResearchDurationMs, allianceResearchDescription,
  allianceResearchCurrentBonus, allianceResearchNextBonus,
  type AllianceResearchId,
} from '../game/config/allianceResearch';
import {
  allianceTerritory, allianceResearchLevels, activeAllianceResearch, allianceResearchFeed,
  startAllianceResearch, treasuryIncomePerHour, type Treasury,
} from '../game/sim/territory';
import { dur, fmt } from './format';
import type { Act } from './Alliance';
import { ALLIANCE_RESEARCH_GOLD_SHARE } from '../game/config/researchCosts';

const tres = (t: Treasury) => `🪵${fmt(Math.floor(t.wood))} · 🪨${fmt(Math.floor(t.stone))} · 🪙${fmt(Math.floor(t.gold))}`;

export function AllianceResearchSection({
  s,
  now,
  act,
  isLeader = true,
  onGoTerritory,
}: {
  s: GameState;
  now: number;
  act?: Act;
  isLeader?: boolean;
  onGoTerritory?: () => void;
}) {
  const at = allianceTerritory(s, 'player');
  const levels = allianceResearchLevels(s, 'player');
  const active = activeAllianceResearch(s, 'player');
  const feed = allianceResearchFeed(s, 'player');
  const treasury = at?.treasury ?? { wood: 0, stone: 0, gold: 0 };
  const inc = treasuryIncomePerHour(s, 'player');

  const canAfford = (c: Treasury) =>
    treasury.wood >= c.wood && treasury.stone >= c.stone && treasury.gold >= c.gold;

  return (
    <div className="alliance-research" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="card">
        <div className="row between" style={{ alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
          <div>
            <h3 style={{ margin: '0 0 2px' }}>🔬 Alliance Research</h3>
            <div className="muted" style={{ fontSize: 12 }}>
              Alliance Treasury: ~{Math.round(ALLIANCE_RESEARCH_GOLD_SHARE * 100)}% gold, rest wood and stone · One project at a time
            </div>
          </div>
          {onGoTerritory && (
            <button type="button" className="btn small" onClick={onGoTerritory}>
              🏛️ Donate
            </button>
          )}
        </div>
        <div style={{ marginTop: 8, fontSize: 13 }}>
          <b>Treasury:</b> {tres(treasury)}
        </div>
        <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
          Income: +{tres(inc)}/h
          {!isLeader && ' · Only the alliance leader or a General can start research.'}
        </div>
      </div>

      {active && (() => {
        const def = ALLIANCE_RESEARCH_BY_ID[active.id];
        const total = Math.max(1, active.endsAt - active.startedAt);
        const rem = Math.max(0, active.endsAt - now);
        const pct = Math.min(100, Math.max(0, Math.round(((total - rem) / total) * 100)));
        return (
          <div className="card" style={{ borderLeft: '4px solid #d9a441' }}>
            <div className="row between" style={{ alignItems: 'center', gap: 6 }}>
              <b>{def.icon} {def.name} · Lv {active.targetLevel}</b>
              <span className="muted" style={{ fontSize: 12 }}>⏳ {dur(rem)}</span>
            </div>
            <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>
              Started by <b>{active.startedByName}</b> · {allianceResearchNextBonus(active.id, active.targetLevel - 1)}
            </div>
            <div className="bar" style={{ marginTop: 6 }}>
              <div style={{ width: pct + '%' }} />
            </div>
          </div>
        );
      })()}

      {ALLIANCE_RESEARCH_BRANCHES.map((branch) => {
        const items = ALLIANCE_RESEARCH_LIST.filter((r) => r.branch === branch.id);
        return (
          <div key={branch.id} className="card">
            <h3 style={{ margin: '0 0 8px' }}>{branch.icon} {branch.label}</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {items.map((def) => {
                const lv = levels[def.id] ?? 0;
                const maxed = lv >= def.maxLevel;
                const isRunning = active?.id === def.id;
                const nextLv = lv + 1;
                const cost = maxed ? null : allianceResearchCost(def.id, nextLv);
                const durationMs = maxed ? 0 : allianceResearchDurationMs(def.id, nextLv);
                const affordable = cost ? canAfford(cost) : false;
                const disabled = !act || !isLeader || !!active || maxed || !affordable;
                const btnLabel = maxed
                  ? 'Maxed'
                  : isRunning
                    ? 'Researching…'
                    : active
                      ? 'Busy'
                      : !isLeader
                        ? 'Leader or General'
                        : !affordable
                          ? 'Need Treasury'
                          : `Research Lv ${nextLv}`;

                return (
                  <div
                    key={def.id}
                    className="alliance-research-item"
                    style={{
                      padding: '8px 10px',
                      borderRadius: 8,
                      border: isRunning ? '1.5px solid #d9a441' : '1px solid rgba(122,74,18,0.22)',
                      background: isRunning ? 'rgba(255,226,122,0.18)' : 'rgba(255,255,255,0.45)',
                    }}
                  >
                    <div className="row between" style={{ alignItems: 'center', gap: 6 }}>
                      <b>{def.icon} {def.name}</b>
                      <span className="pill" style={{ fontSize: 12, padding: '2px 8px', borderRadius: 999, background: 'rgba(122,74,18,0.12)' }}>
                        Lv {lv} / {def.maxLevel}
                      </span>
                    </div>
                    <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>
                      {allianceResearchDescription(def.id)}
                    </div>
                    <div style={{ fontSize: 12, marginTop: 4 }}>
                      <b>Current:</b> {allianceResearchCurrentBonus(def.id, lv)}
                    </div>
                    {!maxed && cost && (
                      <div className="row between" style={{ alignItems: 'center', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                        <div className="muted" style={{ fontSize: 12 }}>
                          <div><b>Next (Lv {nextLv}):</b> {allianceResearchNextBonus(def.id, lv)}</div>
                          <div>Cost: {tres(cost)} · ⏱️ {dur(durationMs)}</div>
                        </div>
                        <button
                          type="button"
                          className="btn small gold"
                          disabled={disabled}
                          onClick={() => act?.(
                            (st, t) => startAllianceResearch(st, 'player', def.id as AllianceResearchId, t, { isLeader }),
                            `🔬 Started ${def.name} Lv ${nextLv}`,
                            { type: 'game_action', action: 'start_alliance_research', args: [def.id] },
                          )}
                        >
                          {btnLabel}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      {feed.length > 0 && (
        <div className="card">
          <h3 style={{ margin: '0 0 6px' }}>📜 Research Activity</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {feed.slice(0, 8).map((entry) => {
              const ago = Math.max(0, now - entry.at);
              const when = ago < 60_000 ? 'just now' : dur(ago) + ' ago';
              return (
                <div key={entry.id} style={{ fontSize: 12.5 }}>
                  <span>{entry.text}</span>{' '}
                  <span className="muted">· {when}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
