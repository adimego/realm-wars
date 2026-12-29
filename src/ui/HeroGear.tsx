import type { PlayerCommand } from '../game/sim/multiplayer';
import { useState } from 'react';
import type { GameState, Hero } from '../game/sim/types';
import { HEROES, GEAR_SLOTS, GEAR_MAX_TIER, type GearSlot } from '../game/config/heroes';
import { HERO_SKILLS, SLOT_ICONS, SLOT_NAMES, rarityOfTier, RARITY_NAMES } from '../game/config/heroSkills';
import { gearCosts } from '../game/sim/city';
import {
  upgradeHeroSkill, skillUpgradeInfo, forgeGearToBag, upgradeBagGear, equipGear, unequipGear, swapGearBetweenHeroes,
  gearStatText, heroBonus,
} from '../game/sim/engine';
import { playForge } from './sfx';

type Act = (fn: (s: GameState, now: number) => string | null, okMsg?: string, mp?: PlayerCommand) => string | null;

export function RarityBadge({ tier }: { tier: number }) {
  const r = rarityOfTier(tier);
  if (!r) return <span className="rarity-badge empty">Empty</span>;
  return <span className={'rarity-badge ' + r}>{RARITY_NAMES[r]}</span>;
}

function SlotIcon({ slot }: { slot: GearSlot }) {
  return <span className="slot-icon" aria-hidden>{SLOT_ICONS[slot]}</span>;
}

export function HeroSkills({ s, h, act }: { s: GameState; h: Hero; act: Act }) {
  return (
    <div className="skill-list">
      <div className="section-label">Skills <span className="muted">· 🏅 {s.medals} medals</span></div>
      {HERO_SKILLS[h.id].map((sk) => {
        const info = skillUpgradeInfo(s, h, sk.id);
        return (
          <div className={'skill-row ' + sk.kind} key={sk.id}>
            <div className="skill-main">
              <div><b>{sk.kind === 'combat' ? '⚔️' : '🌾'} {sk.name}</b> <span className="skill-lv">Lv {info.level}/5</span></div>
              <div className="muted skill-desc">{sk.desc}</div>
              <div className="skill-preview">{info.preview.join(' · ')}</div>
            </div>
            {!info.maxed && (
              <div className="skill-up">
                <button className="btn small gold" disabled={!info.canUpgrade} onClick={() => act((st) => upgradeHeroSkill(st, h.id, sk.id), `${sk.name} upgraded!`, { type: 'game_action', action: 'upgrade_hero_skill', args: [h.id, sk.id] })}>
                  Upgrade ({info.medalCost} 🏅)
                </button>
                {!info.heroLevelOk && <div className="muted skill-req">Needs hero Lv {info.heroLevelReq}</div>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Six gear slots for one hero: equip from the Gear Bag, unequip, or swap with another hero. Forging and rarity upgrades happen in the Gear Bag. */
export function HeroGearSlots({ s, h, act, compact }: { s: GameState; h: Hero; act: Act; compact?: boolean }) {
  const others = s.heroes.filter((o) => o.unlocked && o.id !== h.id);
  const [swapSlot, setSwapSlot] = useState<GearSlot | null>(null);
  const bag = s.gearBag ?? [];
  return (
    <div className={'gear-grid' + (compact ? ' compact' : '')}>
      {GEAR_SLOTS.map((slot) => {
        const tier = h.gear[slot] ?? 0;


        const bagForSlot = bag.filter((g) => g.slot === slot);
        return (
          <div className={'gear-slot r-' + (rarityOfTier(tier) ?? 'none')} key={slot}>
            <div className="gear-slot-head"><SlotIcon slot={slot} /> <b>{SLOT_NAMES[slot]}</b> <RarityBadge tier={tier} /></div>
            <div className="muted gear-stats">{gearStatText(slot, tier)}</div>
            <div className="gear-actions">
              {tier > 0 && <button className="btn small blue" onClick={() => act((st) => unequipGear(st, h.id, slot), 'Gear unequipped', { type: 'game_action', action: 'unequip_gear', args: [h.id, slot] })}>Unequip</button>}
              {bagForSlot.length > 0 && (
                <select className="gear-select" value="" aria-label={`Equip ${SLOT_NAMES[slot]} from bag`} onChange={(e) => { const id = e.target.value; if (id) act((st) => equipGear(st, h.id, id), 'Gear equipped', { type: 'game_action', action: 'equip_gear', args: [h.id, id] }); }}>
                  <option value="">{tier > 0 ? 'Swap from bag…' : 'Equip from bag…'}</option>
                  {bagForSlot.map((g) => <option key={g.id} value={g.id}>{RARITY_NAMES[rarityOfTier(g.tier)!]} {SLOT_NAMES[slot]}</option>)}
                </select>
              )}
              {tier > 0 && others.length > 0 && <button className="btn small blue" onClick={() => setSwapSlot(swapSlot === slot ? null : slot)}>Give…</button>}
            </div>
            {swapSlot === slot && (
              <div className="gear-actions">
                {others.map((o) => (
                  <button key={o.id} className="btn small" onClick={() => { act((st) => swapGearBetweenHeroes(st, h.id, o.id, slot), 'Gear swapped', { type: 'game_action', action: 'swap_gear', args: [h.id, o.id, slot] }); setSwapSlot(null); }}>
                    → {HEROES[o.id].name}{(o.gear[slot] ?? 0) > 0 ? ` (swaps ${RARITY_NAMES[rarityOfTier(o.gear[slot])!]})` : ''}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function GearBag({ s, act }: { s: GameState; act: Act }) {
  const bag = s.gearBag ?? [];
  const unlocked = s.heroes.filter((h) => h.unlocked);
  return (
    <div className="gear-bag">
      <div className="section-label">Forge into Gear Bag</div>
      <div className="gear-actions">
        {GEAR_SLOTS.map((slot) => {
          const c = gearCosts(s, 1);
          return <button key={slot} className="btn small" onClick={() => { if (!act((st) => forgeGearToBag(st, slot), 'Common gear forged', { type: 'game_action', action: 'forge_gear', args: [slot] })) playForge(); }}>{SLOT_ICONS[slot]} {SLOT_NAMES[slot]} ({c.materials} mat, {c.gold} gold)</button>;
        })}
      </div>
      <div className="section-label">Gear Bag ({bag.length})</div>
      {bag.length === 0 ? <div className="muted">No spare gear. Unequip a piece or forge one into the bag, then equip it on any hero.</div> : (
        <div className="gear-grid compact">
          {bag.map((g) => {
            const c = gearCosts(s, g.tier + 1);
            return (
              <div className={'gear-slot r-' + rarityOfTier(g.tier)} key={g.id}>
                <div className="gear-slot-head"><SlotIcon slot={g.slot} /> <b>{SLOT_NAMES[g.slot]}</b> <RarityBadge tier={g.tier} /></div>
                <div className="muted gear-stats">{gearStatText(g.slot, g.tier)}</div>
                <div className="gear-actions">
                  {g.tier < GEAR_MAX_TIER && <button className="btn small" onClick={() => { if (!act((st) => upgradeBagGear(st, g.id), 'Rarity upgraded', { type: 'game_action', action: 'upgrade_gear', args: [g.id] })) playForge(); }}>Upgrade Rarity ({c.materials} mat, {c.gold} gold)</button>}
                  {unlocked.map((h) => <button key={h.id} className="btn small blue" onClick={() => act((st) => equipGear(st, h.id, g.id), 'Gear equipped', { type: 'game_action', action: 'equip_gear', args: [h.id, g.id] })}>Equip {HEROES[h.id].name}</button>)}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function HeroPowerLine({ s, h }: { s: GameState; h: Hero }) {
  const b = heroBonus(h, s);
  const p = (x: number) => `+${+(x * 100).toFixed(1)}%`;
  return <div className="hero-power muted">Attack {p(b.attack)} · Defense {p(b.defense)} · Hunt {p(b.hunt)} · March {p(b.march)} · Gather {p(b.gather)}</div>;
}
