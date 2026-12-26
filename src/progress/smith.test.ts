import type { Hand } from './build';
import { expect, it } from 'vitest';
import { EMPTY_LOADOUT, attackPreview, cloneLoadout, loadoutStats } from './build';
import { Profile, newSave, readSave } from './profile';
import { bossLoot, craft, newWorkshop, recipeOdds, validTreasure, weaponFor, type Treasure } from './smith';
import { loadoutCheck } from '../net/protocol';
import { NO_INPUT, SIM_DT, SimWorld } from '../sim/world';
import { T } from '../tuning';

function rolls(...values: number[]) {
  return () => values.shift() ?? 0;
}

it('64 種有序配方都可重算，每個百分位符合面板且與順序無關', () => {
  for (let n = 0; n < 64; n++) {
    const r = [n % 4, (n >> 2) % 4, n >> 4];
    const odds = recipeOdds(r)!;
    expect(odds).toEqual(recipeOdds([...r].reverse()));
    const weapon = [0, 0, 0, 0], tier = [0, 0, 0, 0];
    for (let i = 0; i < 100; i++) {
      const u = (i + 0.5) / 100;
      const t = craft({ stock: [3, 3, 3, 3], items: [] }, r, rolls(u, u))!;
      weapon[t.base]++;
      tier[t.tier]++;
    }
    expect(weapon).toEqual(odds.weapons);
    expect(tier).toEqual(odds.quality);
  }
  expect(recipeOdds([0, 0, 0])).toMatchObject({ weapons: [70, 10, 10, 10], quality: [60, 30, 9, 1] });
  expect(recipeOdds([1, 2, 1])).toMatchObject({ weapons: [10, 50, 30, 10], quality: [45, 35, 16, 4] });
  expect(recipeOdds([0, 1, 3])).toMatchObject({ weapons: [30, 30, 10, 30], quality: [30, 40, 23, 7] });
});

it('不足、非法、超量與重複提交都不扣料也不消耗亂數', () => {
  const shop = newWorkshop();
  for (const r of [[], [1, 2], [0, 1, 2, 3], [1, 1, 1], [-1, 0, 0], [4, 0, 0], [1.5, 2, 0]]) {
    expect(craft(shop, r, () => { throw Error(); })).toBeNull();
    expect(shop).toEqual(newWorkshop());
  }
  const r = [0, 0, 0];
  const t = craft(shop, r, rolls(0.99, 0.999))!;
  r[0] = 3;
  expect(t).toMatchObject({ tier: 3, base: 3, recipe: [0, 0, 0] });
  expect(new Set(t.mods.map(m => m.key)).size).toBe(4);
  expect(craft(shop, [0, 0, 0])).toBeNull();
  expect(shop.stock).toEqual([0, 1, 1, 1]);
  expect(shop.items).toEqual([t]);
});

it('卡隆訓練掉落和試煉保底各自依表抽取，詞綴條數與品質一致', () => {
  for (const trial of [false, true]) {
    const tiers = [0, 0, 0, 0];
    for (let i = 0; i < 100; i++) {
      const u = (i + 0.5) / 100;
      const shop = newWorkshop();
      const result = bossLoot(shop, trial, trial ? rolls(0, 0, 0, 0, u) : rolls(0, 0, 0, u));
      const t = result.relic!;
      expect(validTreasure(t)).toBe(true);
      expect(t.mods).toHaveLength(t.tier + 1);
      expect(shop.stock[0]).toBe(trial ? 6 : 4);
      tiers[t.tier]++;
    }
    expect(tiers).toEqual(trial ? [0, 65, 28, 7] : [60, 30, 9, 1]);
  }
  expect(bossLoot(newWorkshop(), false, rolls(0, 0.25)).relic).toBeNull();
  expect(bossLoot(newWorkshop(), false, rolls(0, 0.249)).relic).not.toBeNull();
});

it('舊檔領一次起始材料，三組可共用收藏，切換普通武器只卸下鍛造武器', () => {
  const p = new Profile(readSave({ ...newSave(), workshop: undefined })!);
  const shop = p.data.workshop;
  const sword = craft(shop, [0, 0, 0], rolls(0, 0.999))!;
  const relic = bossLoot(shop, true, rolls(0.5, 0.5, 0.5))!.relic!;
  p.toggleTreasure(sword.id);
  p.toggleTreasure(relic.id);
  const first = cloneLoadout(p.loadout);
  p.selectPreset(1);
  p.toggleTreasure(sword.id);
  expect(p.loadout.hands[0].forged).toEqual(first.hands[0].forged);
  expect(p.loadout.relic).toBeUndefined();
  p.selectPreset(0);
  expect(readSave(JSON.parse(JSON.stringify(p.data)))).toEqual(p.data);
  expect(shop.stock[0]).toBe(0);
  p.equipWeapon(0, 2);
  expect(p.loadout.hands[0].forged).toBeUndefined();
  expect(p.loadout.relic).toEqual(relic);
  p.toggleTreasure(relic.id);
  expect(p.loadout.relic).toBeUndefined();
  expect(shop.items).toHaveLength(2);
  expect(p.toggleTreasure(123456)).toBe(false);
});

it('收藏只接受有效詞綴，讀檔依編號還原，網路拒絕跨欄與類型不符', () => {
  const p = new Profile();
  const item = craft(p.data.workshop, [0, 0, 0], rolls(0, 0.99))!;
  p.toggleTreasure(item.id);
  expect(loadoutCheck(p.loadout)).toBe(true);
  for (const bad of [{ ...item, tier: 4 }, { ...item, recipe: [1] }, { ...item, mods: [] },
    ...[{ key: 'power', roll: 99 }, { key: 'hp', roll: 0 }, { key: 'bad', roll: 1 }].map(m => ({ ...item, tier: 0, mods: [m] })),
    { ...item, tier: 1, mods: [item.mods[0], item.mods[0]] }]) {
    expect(loadoutCheck({ ...p.loadout, hands: [{ ...p.loadout.hands[0], forged: bad }, p.loadout.hands[1]] })).toBe(false);
  }
  expect(loadoutCheck({ ...p.loadout, hands: [{ ...p.loadout.hands[0], weapon: 1 }, { weapon: 0 }] })).toBe(false);
  expect(loadoutCheck({ ...EMPTY_LOADOUT, relic: item })).toBe(false);
  p.loadout.hands[0].forged!.mods.length = 0;
  expect(readSave(p.data)?.presets[0].hands[0].forged).toEqual(item);
  p.data.workshop.items = [];
  expect(readSave(p.data)?.presets[0].hands[0].forged).toBeUndefined();
});

it('鍛造主屬性、隨機詞綴與遺物在滿蓄命中時套用，和預估一致', () => {
  const world = new SimWorld(7);
  const player = world.addPlayer('p1');
  const dummy = world.addDummy(0, -2, false);
  const shop = newWorkshop();
  const forged = craft(shop, [0, 0, 0], rolls(0, 0, 0, 0.99))!;
  const relic = bossLoot(shop, true, rolls(0, 0, 0, 0, 0))!.relic!;
  const l = { ...EMPTY_LOADOUT, hands: [{ weapon: forged.base, forged }, { weapon: forged.base === 0 ? 1 : 0 }] as [Hand, Hand], relic };
  player.setLoadout(l);
  player.reset(0, 0);
  expect(weaponFor(l.hands[0]).damage).toBeCloseTo(T.weapons[0].damage * 1.02);
  expect(player.stats.damageMul).toBeCloseTo(1.04);
  expect(player.stats.heavyMul).toBeCloseTo(1.06);
  const result = attackPreview(l);
  for (let i = 0; i < 100 && dummy.hp === dummy.maxHp; i++)
    world.step(SIM_DT, () => ({ ...NO_INPUT, heavy: i === 0, heavyDown: i < 70 }));
  expect(dummy.maxHp - dummy.hp).toBe(result.heavy.damage);
  expect(result.heavy.damage).toBe(61);
});

it('遺物和四件效果相加，詞綴互相獨立', () => {
  const relic: Treasure = { kind: 'relic', base: 1, tier: 3, id: 1, recipe: [], mods: [
    { key: 'hp', roll: 3 }, { key: 'charge', roll: 3 }, { key: 'window', roll: 3 }, { key: 'haste', roll: 3 },
  ] };
  const l = { ...EMPTY_LOADOUT, relic, equipment: [0, 0, 0, 0].map(rank => ({ set: 'grove' as const, rank })) };
  expect(loadoutStats(l)).toMatchObject({ maxHp: 130, dodgeHeal: 13, cooldownMul: 0.97, resonanceMul: 1.06 });
  expect(loadoutStats(l).perfectBonus).toBeCloseTo(0.011);
  expect(loadoutStats({ ...l, relic: { ...relic, base: 2 } }).linkMul).toBeCloseTo(1.14);
});
