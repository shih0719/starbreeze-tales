import { expect, it } from 'vitest';
import { loadoutCheck } from '../net/protocol';
import { EMPTY_LOADOUT, attackPreview, cloneLoadout, loadoutStats, defaultHands } from './build';
import { equipmentBonus, forgeBudget, forgeUsed, type Equipment, type SetId } from './equipment';
import { newSave, Profile, readSave } from './profile';
import { NO_INPUT, SIM_DT, SimWorld } from '../sim/world';
import { T } from '../tuning';

const suit = (set: SetId): Equipment => [0, 0, 0, 0].map(rank => ({ set, rank }));

it('強化保留在部位，降級、卸下與重置全額退點，三組配置獨立', () => {
  expect([0, 39, 40, 399, 400, 999].map(forgeBudget)).toEqual([2, 2, 3, 11, 12, 12]);
  const p = new Profile();
  expect(p.forge(0, 1)).toBeTruthy();
  p.equip(0, 'ember');
  expect(p.forge(0, -1)).toBeTruthy();
  expect(p.forge(0, 1)).toBe('');
  expect(p.forge(0, 1)).toBe('');
  expect(p.forge(0, 1)).toBeTruthy();
  p.addReward(80, 1);
  expect(p.forge(0, 1)).toBe('');
  expect(p.forge(0, 1)).toBeTruthy();
  p.equip(0, 'sky');
  expect(p.loadout.equipment?.[0]).toEqual({ set: 'sky', rank: 3 });
  expect(p.forge(0, -1)).toBe('');
  const copy = cloneLoadout(p.loadout);
  p.selectPreset(1);
  expect(p.loadout.equipment).toBeUndefined();
  p.equip(1, 'grove');
  p.forge(1, 1);
  p.resetForge();
  expect(p.loadout.equipment?.[1]).toEqual({ set: 'grove', rank: 0 });
  p.selectPreset(0);
  expect(p.loadout).toEqual(copy);
  expect(readSave(JSON.parse(JSON.stringify(p.data)))).toEqual(p.data);
  p.equip(0, null);
  expect(forgeUsed(p.loadout.equipment!)).toBe(0);
  expect(copy.equipment?.[0]?.rank).toBe(2);
  expect(p.data).toMatchObject({ dust: 80, gears: 1 });
});

it('舊檔保持空裝，拒絕畸形套裝或超出存檔預算的強化', () => {
  const save = newSave();
  expect(readSave(save)).toEqual(save);
  for (const bad of [[], {}, [null], [null, null, null, null, null],
    ...[{ set: 'fake', rank: 0 }, { set: 'sky', rank: -1 }, { set: 'sky', rank: 0.5 },
      { set: 'sky', rank: 4 }, { set: 'sky', rank: 1, hp: 99 }].map(p => [p, null, null, null])]) {
    expect(loadoutCheck({ ...EMPTY_LOADOUT, equipment: bad })).toBe(false);
    expect(readSave({ ...save, presets: [{ ...save.presets[0], equipment: bad }] })?.presets[0]).toEqual(save.presets[0]);
  }
  save.presets[0].equipment = [{ set: 'grove', rank: 3 }, null, null, null];
  expect(readSave(save)?.presets[0].equipment).toBeUndefined();
  expect(readSave({ ...save, dust: 40 })?.presets[0].equipment).toEqual(save.presets[0].equipment);
});

it('兩件套可並存，四件套不重複計算兩件加成，裝備不解鎖三維門檻', () => {
  const gear = suit('ember');
  expect(equipmentBonus(gear)).toMatchObject({ power: 3, impact: 13, heavy: 20 });
  gear[2] = { set: 'grove', rank: 0 };
  expect(equipmentBonus(gear)).toMatchObject({ heavy: 0, hp: 4, impact: 10 });
  gear[3] = { set: 'grove', rank: 2 };
  const s = loadoutStats({ ...EMPTY_LOADOUT, equipment: gear, talents: { vigor: 3 } });
  expect(s).toMatchObject({ maxHp: 131, perfectBonus: 0.006, shock: false, tech: false, heavyMul: 1, dodgeHeal: 0 });
  expect(s.staggerMul).toBeCloseTo(1.10);
});

function arena(set: SetId) {
  const world = new SimWorld(7);
  const p = world.addPlayer('p1');
  p.setLoadout({ ...EMPTY_LOADOUT, equipment: suit(set) });
  p.reset(0, 0);
  const dummy = world.addDummy(0, -2, false);
  const damage: number[] = [];
  world.bus.on('hit', e => { if (e.source === 'player') damage.push(e.damage); });
  return { world, p, dummy, damage };
}

it('熾羽僅加成滿蓄重擊，與星紋依序取整', () => {
  for (const [held, marks, expected] of [[2, 0, 21], [70, 0, 68], [70, 3, 103]]) {
    const { world, p, damage } = arena('ember');
    p.blade.marks = marks;
    for (let i = 0; i < held + 30; i++) world.step(SIM_DT, () => ({ ...NO_INPUT, heavy: i === 0, heavyDown: i < held }));
    expect(damage).toEqual([expected]);
  }
});

it('四武器的滿蓄傷害與失衡和營地預估一致', () => {
  for (const weapon of T.weapons.keys()) {
    const { world, p, damage, dummy } = arena('ember');
    p.setLoadout({ ...p.loadout, hands: defaultHands(weapon), talents: { vigor: 1, focus: 1, crush: 2 } });
    const { heavy } = attackPreview(p.loadout);
    for (let i = 0; i < 108 && !damage.length; i++) world.step(SIM_DT, () => ({ ...NO_INPUT, heavy: i === 0, heavyDown: i < 80 }));
    expect(damage).toEqual([heavy.damage]);
    if (heavy.stagger >= T.stagger.max) expect(dummy.broken).toBe(true);
    else expect(dummy.stagger.value).toBeCloseTo(heavy.stagger);
  }
});

it('森佑完美閃避與韌回血相加，一次翻滾只回一次', () => {
  const { world, p, dummy } = arena('grove');
  p.setLoadout({ ...p.loadout, points: { edge: 0, grit: 5, star: 0 } });
  p.hp = 50;
  world.step(SIM_DT, () => ({ ...NO_INPUT, dodge: true }));
  expect(p.receiveEnemyHit(10, dummy.pos)).toBe('perfect');
  expect(p.receiveEnemyHit(10, dummy.pos)).toBe('dodged');
  expect(p.hp).toBe(70);
});

it('星潮提高共鳴、縮短武技冷卻，每段聯攜計算套裝及星碎', () => {
  const { world, p, dummy, damage } = arena('sky');
  p.gainResonance(10);
  expect(p.resonance).toBeCloseTo(11.7);
  expect(p.crest.cooldownMax('smash')).toBeCloseTo(T.crests.smash.cooldown * 0.98);
  dummy.stagger.add(1000);
  p.resonance = 100;
  for (let i = 0; i < 120; i++) world.step(SIM_DT, () => ({ ...NO_INPUT, link: i === 0 }));
  expect(damage).toEqual(T.link.moves.blade.hits.map(h => Math.round(Math.round(h.damage * 1.25) * 1.5)));
});
