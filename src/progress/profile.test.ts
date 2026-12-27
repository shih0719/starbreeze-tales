import { describe, expect, it } from 'vitest';
import { Profile, newSave, pointsFor, readSave } from './profile';
import { loadSave, writeSave } from './save';
import { deriveStats, pointsUsed, crestsOf } from './build';
import { T } from '../tuning';

const memory = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { m, store: () => ({ getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }) as unknown as Storage };
};

describe('profile', () => {
  const v1 = (over: object) => readSave({
    v: 1, dust: 0, gears: 0, crests: ['smash', 'whirl', 'dash'],
    presets: [{ weapon: 0, crests: ['smash', 'dash'], enchant: null, points: {} }], ...over,
  })!;

  it('v1 配置轉成兩手：原武器當主手，專屬招不重複放進 I 格', () => {
    const s = v1({});
    expect(s.v).toBe(2);
    expect(s.presets[0].hands).toEqual([{ weapon: 0 }, { weapon: 1 }]);
    expect(s.presets[0].free).toEqual(['smash', 'dash', 'smash', 'smash']);
    expect(crestsOf(s.presets[0], 0)).toEqual(['whirl', 'smash']);
    expect(crestsOf(s.presets[0], 1)).toEqual(['smash', 'dash']);
    const hammer = v1({ presets: [{ weapon: 1, crests: [null, null] }] });
    expect(hammer.presets[0].hands).toEqual([{ weapon: 1 }, { weapon: 0 }]);
  });

  it('花核心解鎖過鐵壁架的存檔只退一次', () => {
    const s = v1({ crests: ['guard'], gears: 1 });
    expect(s.gears).toBe(2);
    expect(readSave(JSON.parse(JSON.stringify(s)))!.gears).toBe(2);
    expect(v1({}).crests).toContain('guard');
  });

  it('兩手類型不能相同；選到另一手的武器時對調', () => {
    const p = new Profile();
    expect(p.equipWeapon(0, 1)).toBe(true);
    expect(p.loadout.hands.map(h => h.weapon)).toEqual([1, 0]);
    expect(p.equipWeapon(1, 3)).toBe(true);
    expect(p.loadout.hands.map(h => h.weapon)).toEqual([1, 3]);
    expect(p.equipFree(1, 'smash')).toBe(false);
    expect(p.equipFree(1, 'whirl')).toBe(true);
    expect(crestsOf(p.loadout, 0)).toEqual(['smash', 'whirl']);
  });

  it('starting presets are legal and different from each other', () => {
    const p = new Profile();
    for (let i = 0; i < 3; i++) {
      p.selectPreset(i);
      expect(p.pointsLeft).toBe(0);
      for (const c of crestsOf(p.loadout, 0)) expect(p.unlocked(c!)).toBe(true);
    }
    expect(new Set(p.data.presets.map((l) => JSON.stringify(l))).size).toBe(3);
  });

  it('dust turns into points up to the cap', () => {
    expect(pointsFor(0)).toBe(5);
    expect(pointsFor(39)).toBe(6);
    expect(pointsFor(1e9)).toBe(T.growth.maxPoints);
    const p = new Profile();
    expect(p.addReward(45, 1)).toBe(2);
    expect(p.dustToNext).toBe(15);
    expect(p.data.gears).toBe(1);
  });

  it('points cannot go below zero, above the stat cap, or above what is owned', () => {
    const p = new Profile();
    expect(p.addPoint('grit', 1)).toBe(false);
    expect(p.addPoint('grit', -1)).toBe(false);
    p.addReward(1e6, 0);
    while (p.addPoint('edge', 1));
    while (p.addPoint('grit', 1));
    while (p.addPoint('star', 1));
    expect(p.loadout.points).toEqual({ edge: 10, grit: 10, star: 0 });
    p.resetPoints();
    expect(p.pointsLeft).toBe(20);
  });

  it('crests: unlocking costs a core, then it fits the free slot', () => {
    const p = new Profile();
    expect(p.equipFree(0, 'starRush')).toBe(false);
    expect(p.unlockCrest('starRush')).toBe(false);
    p.addReward(0, 1);
    expect(p.unlockCrest('starRush')).toBe(true);
    expect(p.unlockCrest('starRush')).toBe(false);
    expect(p.data.gears).toBe(0);
    expect(p.equipFree(0, 'starRush')).toBe(true);
    expect(crestsOf(p.loadout, 0)).toEqual(['whirl', 'starRush']);
  });

  it('keeps the best result: more stars first, then faster', () => {
    const p = new Profile();
    expect(p.record(200, 2)).toBe(true);
    expect(p.record(150, 1)).toBe(false);
    expect(p.record(210, 2)).toBe(false);
    expect(p.record(260, 3)).toBe(true);
    expect(p.data.best).toEqual({ time: 260, stars: 3 });
  });

  it('舊存檔保留風車成績，地宮、天文台和斷港各自記錄最佳成績', () => {
    const p = new Profile(readSave({ v: 1, best: { time: 120, stars: 3 } })!);
    expect(p.data.dungeonBest).toBeNull();
    expect(p.data.harborBest).toBeNull();
    expect(p.record(210, 3, 'harbor')).toBe(true);
    expect(p.record(220, 3, 'harbor')).toBe(false);
    expect(readSave(p.data)?.harborBest).toEqual({ time: 210, stars: 3 });
    expect(p.data.orbitBest).toBeNull();
    expect(p.record(185, 3, 'orbit')).toBe(true);
    expect(p.record(195, 3, 'orbit')).toBe(false);
    expect(readSave(p.data)?.orbitBest).toEqual({ time: 185, stars: 3 });
    expect(p.record(240, 2, 'dungeon')).toBe(true);
    expect(p.record(250, 2, 'dungeon')).toBe(false);
    expect(readSave(p.data)).toMatchObject({ best: { time: 120, stars: 3 }, dungeonBest: { time: 240, stars: 2 } });
  });
});

describe('save', () => {
  it('round-trips', () => {
    const { store } = memory();
    const p = new Profile();
    p.addReward(130, 2);
    p.unlockCrest('windmill');
    p.selectPreset(2);
    p.equipFree(0, 'windmill');
    p.addPoint('star', 1);
    expect(writeSave(p.data, store)).toBe(true);
    const r = loadSave(store);
    expect(r.status).toBe('ok');
    expect(r.data).toEqual(p.data);
  });

  it('starts fresh without a save, and survives storage that throws', () => {
    expect(loadSave(memory().store).status).toBe('new');
    const broken = () => {
      throw new Error('denied');
    };
    expect(loadSave(broken).status).toBe('unavailable');
    expect(writeSave(newSave(), broken)).toBe(false);
  });

  it('an unreadable save is backed up instead of lost', () => {
    for (const text of ['{oops', 'null', '[]', '{"v":3}']) {
      const { m, store } = memory({ 'starbreeze-tales.save': text });
      const r = loadSave(store);
      expect(r.status).toBe('broken');
      expect(r.data).toEqual(newSave());
      expect(m.get('starbreeze-tales.save.broken')).toBe(text);
    }
  });

  it('migrates the shared weapon, then saves equipment separately for each preset', () => {
    const legacy = { v: 1, presets: [['smash', 'dash'], ['whirl', 'smash'], ['dash', 'whirl']].map(crests => ({ crests, enchant: null, points: {} })) };
    const p = new Profile(readSave({ ...legacy, weapon: 2 })!);
    expect(p.data.presets.map(l => l.hands[0].weapon)).toEqual([2, 2, 2]);
    expect(p.equipWeapon(0, 3)).toBe(true);
    expect(p.equipWeapon(0, 9)).toBe(false);
    expect(p.equipWeapon(0, 1.5)).toBe(false);
    p.selectPreset(1);
    p.equipWeapon(0, 0);
    p.equipFree(0, 'dash');
    const saved = readSave(JSON.parse(JSON.stringify(p.data)))!;
    expect(saved.presets.map(l => l.hands[0].weapon)).toEqual([3, 0, 2]);
    expect(crestsOf(saved.presets[1], 0)).toEqual(['whirl', 'dash']);
    expect(saved.presets[0].free).toEqual(p.data.presets[0].free);
  });

  it('cleans illegal values', () => {
    const s = readSave({
      v: 1, dust: 'x', gears: -3, crests: ['guard', 'nope'], active: 99, weapon: 1.7, lumi: NaN,
      presets: [{ crests: ['starRush', 'guard'], enchant: 'poison', points: { edge: 99, grit: 3 } }, { crests: ['dash', 'dash'], enchant: 'ice', points: { star: 5 } }],
    })!;
    expect(s).toMatchObject({ dust: 0, gears: 1, crests: ['smash', 'whirl', 'dash', 'guard', 'wave', 'leap', 'gather', 'starfall', 'swallow', 'uppercut'], active: 2, lumi: 0 });
    expect(s.presets[0]).toEqual({ hands: [{ weapon: 1 }, { weapon: 0 }], free: ['guard', 'guard', null, 'guard'], enchant: null, points: { edge: 0, grit: 0, star: 0 } });
    expect(s.presets[1]).toEqual({ hands: [{ weapon: 1 }, { weapon: 0 }], free: ['dash', 'dash', 'dash', null], enchant: 'ice', points: { edge: 0, grit: 0, star: 5 } });
    expect(s.presets).toHaveLength(3);
    for (const l of s.presets) expect(pointsUsed(l)).toBeLessThanOrEqual(5);
  });
});

it('no points means the original numbers', () => {
  expect(deriveStats({ edge: 0, grit: 0, star: 0 })).toEqual({
    damageMul: 1, staggerMul: 1, shock: false, crit: false, maxHp: 100, perfectBonus: 0, dodgeHeal: 0, tech: false,
    cooldownMul: 1, resonanceMul: 1, lumiCut: 0, maxResonance: 100,
  });
});
