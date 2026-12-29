import { describe, expect, it } from 'vitest';
import { newSave } from './profile';
import { cancelDiscovery, commitDiscovery, loadSave, writeSave } from './save';

const key = 'starbreeze-tales.save';
function storage(text?: string) {
  const files = new Map<string, string>();
  if (text !== undefined) files.set(key, text);
  const blocked = new Set<string>();
  const store = () => ({
    getItem: (name: string) => files.get(name) ?? null,
    setItem(name: string, value: string) {
      if (blocked.has(name)) throw new Error('quota');
      files.set(name, value);
    },
  });
  return { files, blocked, store };
}

const v1 = ' { "v":1, "dust":20, "gears":2, "crests":["guard"], "weapon":2, "extra":true } ';
const weapon = { id: 12, kind: 'weapon', base: 2, tier: 0, mods: [{ key: 'power', roll: 1 }], recipe: [2, 2, 2] };
const relic = { id: 7, kind: 'relic', base: 0, tier: 0, mods: [{ key: 'impact', roll: 3 }], recipe: [] };
const v2 = {
  v: 2, dust: 80, gears: 4, active: 2, lumi: 1,
  crests: ['smash', 'whirl', 'dash', 'guard', 'wave', 'leap', 'gather', 'starfall', 'swallow', 'uppercut', 'windmill'],
  workshop: { stock: [4, 2, 1, 3], items: [weapon, relic] },
  presets: ['ice', 'fire', 'thunder'].map(enchant => ({
    hands: [{ weapon: 2, forged: weapon }, { weapon: 3 }], free: ['smash', 'dash', null, null],
    enchant, relic, points: { edge: 6, grit: 2, star: 1 }, talents: { vigor: 2 },
    equipment: [{ set: 'sky', rank: 3 }, null, { set: 'ember', rank: 1 }, null],
  })),
  best: { time: 100, stars: 1 }, dungeonBest: { time: 110, stars: 2 },
  harborBest: { time: 120, stars: 3 }, orbitBest: { time: 130, stars: 1 },
  forest: ['mushroom', 'arch', 'crystal', 'shrine'], frost: ['dusk', 'snow', 'dawn', 'shrine'],
};

describe('v3 存檔轉換', () => {
  it('v1 備份含空白及未知欄位，保留主手，每次重載都只退一次核心', () => {
    const { files, store } = storage(v1);
    const { data } = loadSave(store);
    expect(files.get(key + '.v1')).toBe(v1);
    expect(data).toMatchObject({ v: 3, legacyCharacter: true, legacyShrinePending: true, xp: 0, dust: 20, gears: 3 });
    expect(data.presets.map(p => p.hands[0].weapon)).toEqual([2, 2, 2]);
    expect(JSON.parse(files.get(key)!)).toEqual(data);
    expect(loadSave(store).data).toEqual(data);
    expect(loadSave(store).data).toEqual(data);
  });

  it('v2 原樣保留合法配置、工坊及四副本成績，不補發地標經驗與已領的兩筆祭壇獎', () => {
    const text = JSON.stringify(v2);
    const { files, store } = storage(text);
    const { data } = loadSave(store);
    expect(files.get(key + '.v2')).toBe(text);
    expect(data).toMatchObject({ ...v2, v: 3, legacyCharacter: true, legacyShrinePending: false, xp: 0 });
    expect(data.crests).toContain('windmill');
    expect(commitDiscovery(data, 'forest', 'shrine', store)).toEqual({ ok: true, discovered: false, xp: 0, dust: 0 });
    expect(commitDiscovery(data, 'frost', 'shrine', store)).toEqual({ ok: true, discovered: false, xp: 0, dust: 0 });
    expect(loadSave(store).data).toEqual(data);
  });

  it.each([key + '.v1', key])('備份或寫入 %s 失敗時保留原檔並鎖寫，重載可完成轉換', failingKey => {
    const { files, blocked, store } = storage(v1);
    blocked.add(failingKey);
    const { data, status } = loadSave(store);
    expect(status).toBe('migrationFailed');
    blocked.clear();
    expect(writeSave(data, store)).toBe(false);
    expect(commitDiscovery(data, 'forest', 'arch', store)).toEqual({ ok: false });
    expect(files.get(key)).toBe(v1);
    expect(loadSave(store).data).toMatchObject({ v: 3, gears: 3 });
    expect(files.get(key + '.v1')).toBe(v1);
    expect(files.size).toBe(2);
  });

  it.each([['{bad', 'broken'], ['{"v":4}', 'unknown']])('不覆寫 %s，備份失敗亦鎖寫', (text, expected) => {
    const { files, store, blocked } = storage(text);
    blocked.add(key + '.broken');
    const { data, status } = loadSave(store);
    expect(status).toBe(expected);
    blocked.clear();
    expect(writeSave(data, store)).toBe(false);
    expect(writeSave(newSave(), store)).toBe(false);
    expect(commitDiscovery(data, 'forest', 'shrine', store)).toEqual({ ok: false });
    expect(files.get(key)).toBe(text);
  });

  it('讀取受阻後即使恢復可寫，也不能把暫用新檔存入；舊分頁不能覆寫別頁的新進度', () => {
    const { store } = storage();
    const denied = loadSave(() => { throw new Error('denied'); });
    expect(writeSave(denied.data, store)).toBe(false);
    const page = loadSave(store);
    expect(writeSave(page.data, store)).toBe(true);
    const other = loadSave(store);
    expect(commitDiscovery(other.data, 'forest', 'arch', store).ok).toBe(true);
    expect(writeSave(page.data, store)).toBe(false);
    expect(loadSave(store).data.forest).toEqual(['arch']);
  });
});

describe('到訪地標', () => {
  it('新檔可先到祭壇，四處地標跨重載各給 10 經驗，不發舊獎', () => {
    const { store } = storage();
    for (const id of ['shrine', 'arch', 'crystal', 'mushroom'] as const) {
      const data = loadSave(store).data;
      expect(commitDiscovery(data, 'forest', id, store)).toEqual({ ok: true, discovered: true, xp: 10, dust: 0 });
      expect(commitDiscovery(data, 'forest', id, store)).toEqual({ ok: true, discovered: false, xp: 0, dust: 0 });
    }
    const { data } = loadSave(store);
    expect(data).toMatchObject({
      legacyCharacter: false, legacyShrinePending: false, xp: 40, dust: 0,
      forest: ['shrine', 'arch', 'crystal', 'mushroom'],
    });
    expect(commitDiscovery(data, 'forest', 'shrine', store)).toMatchObject({ xp: 0, dust: 0 });
  });

  it('未知地點、跨圖地點和舊檔非法祭壇不作數，先訪祭壇仍可回來領獎', () => {
    const { store } = storage(JSON.stringify({ v: 2, forest: ['arch', 'arch', 'snow', 'unknown', 'shrine'] }));
    const { data } = loadSave(store);
    expect(data.forest).toEqual(['arch']);
    expect(commitDiscovery(data, 'forest', 'dawn', store).ok).toBe(false);
    expect(commitDiscovery(data, 'forest', 'shrine', store)).toMatchObject({ dust: 0, xp: 10 });
    for (const id of ['mushroom', 'crystal'] as const) commitDiscovery(data, 'forest', id, store);
    const saved = loadSave(store).data;
    expect(saved).toMatchObject({ xp: 30, dust: 0, legacyShrinePending: true });
    expect(commitDiscovery(saved, 'forest', 'shrine', store)).toEqual({ ok: true, discovered: false, xp: 0, dust: 20 });
    expect(loadSave(store).data).toMatchObject({ xp: 30, dust: 20, legacyShrinePending: false });
  });

  it('寫入失敗不發布地標與獎勵，其他寫入被阻擋，重試成功後重送不再發獎', () => {
    const { store, blocked } = storage(JSON.stringify({ v: 1, forest: ['arch', 'crystal', 'mushroom'] }));
    const { data } = loadSave(store);
    const before = structuredClone(data);
    blocked.add(key);
    expect(commitDiscovery(data, 'forest', 'shrine', store)).toEqual({ ok: false });
    expect(data).toEqual(before);
    expect(loadSave(store).data).toEqual(before);
    blocked.clear();
    expect(writeSave(data, store)).toBe(false);
    expect(commitDiscovery(data, 'frost', 'snow', store)).toEqual({ ok: false });
    expect(commitDiscovery(data, 'forest', 'shrine', store)).toEqual({ ok: true, discovered: true, xp: 10, dust: 20 });
    const saved = loadSave(store).data;
    expect(saved).toEqual(data);
    expect(commitDiscovery(saved, 'forest', 'shrine', store)).toMatchObject({ discovered: false, xp: 0, dust: 0 });
    expect(loadSave(store).data).toMatchObject({ dust: 20, xp: 10, legacyShrinePending: false });
  });

  it('放棄未保存的到訪後恢復寫入，群島仍需三座風鈴，兩圖獎勵互相獨立', () => {
    const { store, blocked } = storage(v1);
    const { data } = loadSave(store);
    blocked.add(key);
    expect(commitDiscovery(data, 'forest', 'arch', store).ok).toBe(false);
    blocked.clear();
    cancelDiscovery(data);
    expect(writeSave(data, store)).toBe(true);
    expect(commitDiscovery(data, 'frost', 'shrine', store).ok).toBe(false);
    for (const id of ['dusk', 'snow', 'dawn', 'shrine'] as const) {
      expect(commitDiscovery(data, 'frost', id, store)).toMatchObject({ ok: true, xp: 0, dust: id === 'shrine' ? 20 : 0 });
    }
    expect(loadSave(store).data).toMatchObject({ forest: [], frost: v2.frost, legacyShrinePending: true, xp: 0, dust: 40 });
  });
});
