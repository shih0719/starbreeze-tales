import { describe, expect, it, vi } from 'vitest';
import { manualBackup, parseBackup, restoreBackup, saveHistory } from './save';
import { newSave, gainExperience, Profile } from './profile';
import { loadoutStats, attackPreview } from './build';
import { commitKills, commitMilestone, cancelDiscovery, commitDiscovery, loadSave, writeSave } from './save';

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

describe('本機存檔管理', () => {
  it('匯入支援舊版並保留現有進度供復原', () => {
    const { store } = storage();
    const { data } = loadSave(store);
    data.dust = 42;
    expect(writeSave(data,store)).toBe(true);
    expect(parseBackup(JSON.stringify(data))).toEqual(loadSave(store).data);
    restoreBackup(data, v1, store);
    expect(writeSave(data,store)).toBe(false);
    const next = loadSave(store).data;
    expect(next).toMatchObject({ v:5, gears:3 });
    const [previous] = saveHistory(store);
    expect(previous.reason).toBe('復原前');
    restoreBackup(next, previous.text, store);
    expect(loadSave(store).data.dust).toBe(42);
  });

  it('限制頻率，手動備份去重並保留五份', () => {
    const { store } = storage();
    const { data } = loadSave(store);
    const timer = vi.spyOn(Date,'now').mockReturnValue(100);
    try {
      writeSave(data,store);
      data.dust++;
      writeSave(data,store);
      expect(saveHistory(store)).toHaveLength(1);
      timer.mockReturnValue(300100);
      data.dust++;
      writeSave(data,store);
      expect(saveHistory(store)).toHaveLength(2);
      for (let i=3; i<=9; i++) {
        data.dust = i;
        manualBackup(data, store);
        manualBackup(data, store);
      }
      expect(saveHistory(store).map(s => parseBackup(s.text).dust)).toEqual([9,8,7,6,5]);
    } finally { timer.mockRestore(); }
  });

  it('自動備份寫入失敗仍保存主檔，復原前無法備份則停止', () => {
    const { store,blocked,files } = storage();
    blocked.add(key+'.history');
    const data = newSave();
    expect(writeSave(data, store)).toBe(true);
    expect(() => restoreBackup(data, v1, store)).toThrow();
    expect(files.get(key)).toBe(JSON.stringify(data));
  });

  it('拒絕損毀、不完整、過大、未來版本及其他分頁已變更的存檔', () => {
    const { store,files } = storage();
    const data = newSave();
    for (const text of ['{','{}','{"v":5,"dust":1}','{"v":6}',v1+' '.repeat(1024*1024)]) {
      expect(() => restoreBackup(data,text,store)).toThrow();
      expect(files.has(key)).toBe(false);
    }
    files.set(key,'{"v":6}');
    expect(() => restoreBackup(data,v1,store)).toThrow();
    expect(() => restoreBackup(loadSave(store).data,v1,store)).toThrow();
    expect(files.get(key)).toBe('{"v":6}');
  });

  it('可明確復原已損毀的主檔，保留原文', () => {
    const { store,files } = storage('{bad');
    const { data } = loadSave(store);
    restoreBackup(data, JSON.stringify(v2), store);
    expect(files.get(key+'.broken')).toBe('{bad');
    expect(loadSave(store).data.dust).toBe(80);
  });
});

describe('v5 存檔轉換', () => {
  it('v1 備份含空白及未知欄位，保留主手，每次重載都只退一次核心', () => {
    const { files, store } = storage(v1);
    const { data } = loadSave(store);
    expect(files.get(key + '.v1')).toBe(v1);
    expect(data).toMatchObject({ v: 5, legacyCharacter: true, legacyShrinePending: true, experience: 500, dust: 20, gears: 3 });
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
    expect(data).toMatchObject({ ...v2, presets: v2.presets.map(({points,...p})=>({...p,level:9})), v: 5, legacyCharacter: true, legacyShrinePending: false, experience: 800 });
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
    expect(loadSave(store).data).toMatchObject({ v: 5, gears: 3 });
    expect(files.get(key + '.v1')).toBe(v1);
    expect(files.size).toBe(2);
  });

  it.each([['{bad', 'broken'], ['{"v":6}', 'unknown']])('不覆寫 %s，備份失敗亦鎖寫', (text, expected) => {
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
      legacyCharacter: false, legacyShrinePending: false, experience: 40, dust: 0,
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
    expect(saved).toMatchObject({ experience: 430, dust: 0, legacyShrinePending: true });
    expect(commitDiscovery(saved, 'forest', 'shrine', store)).toEqual({ ok: true, discovered: false, xp: 0, dust: 20 });
    expect(loadSave(store).data).toMatchObject({ experience: 430, dust: 20, legacyShrinePending: false });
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
    expect(loadSave(store).data).toMatchObject({ dust: 20, experience: 410, legacyShrinePending: false });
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
    expect(loadSave(store).data).toMatchObject({ forest: [], frost: v2.frost, legacyShrinePending: true, experience: 500, dust: 40 });
  });
});
describe('P7 等級與轉換',()=>{
  it.each([true,false])('v3 原角色 %s 只折算一次，保留三套合法節點、待啟用資源和首勝',legacyCharacter=>{
    const raw = {...newSave(),v:3,legacyCharacter,dust:80,xp:235,forestWins:['normal/guardian'],
      pendingDust:200,pendingMaterials:8,presets:v2.presets.map(p=>({...p,talents:{vigor:2,invalid:1,quake:1}}))};
    const text=JSON.stringify(raw);
    const {files,store}=storage(text);
    const result=loadSave(store);
    expect(result.migratedFrom).toBe(3);
    expect(files.get(key+'.v3')).toBe(text);
    const p=new Profile(result.data);
    expect(p.level).toBe(legacyCharacter ? 11 : 3);
    expect(p.data).toMatchObject({v:5,experience:legacyCharacter?1035:235,dust:280,materials:8,forestWins:['normal/guardian']});
    expect(p.data).not.toHaveProperty('xp');
    for (const preset of p.data.presets) {
      expect(preset).not.toHaveProperty('points');
      expect(preset.talents).toEqual({vigor:2});
      expect(preset.level).toBe(p.level);
    }
    p.addReward(1000,0);
    expect(writeSave(p.data,store)).toBe(true);
    expect(loadSave(store).data).toEqual(p.data);
    expect(loadSave(store).migratedFrom).toBeUndefined();
  });

  it('v3 備份失敗時不寫入轉換結果，解鎖後再讀可完成',()=>{
    const text=JSON.stringify({...newSave(),v:3,xp:90});
    const {store,files,blocked}=storage(text);
    blocked.add(key+'.v3');
    const result=loadSave(store);
    expect(result.status).toBe('migrationFailed');
    expect(commitKills(result.data,10,store)).toBe(false);
    expect(files.get(key)).toBe(text);
    blocked.clear();
    const p=new Profile(loadSave(store).data);
    expect(p.level).toBe(1);
    expect(commitKills(p.data,5,store)).toBe(true);
    expect(p.level).toBe(2);
    expect(loadSave(store).data.presets.every(l=>l.level===2)).toBe(true);
  });

  it('三難度保底 900＋1000＋1000 到達 Lv.30，升級不改面板和招式',()=>{
    const {store}=storage();
    const p=new Profile(loadSave(store).data);
    const stats=loadoutStats(p.loadout);
    const preview=attackPreview(p.loadout);
    for (const level of ['normal','hard','nightmare'] as const) {
      const wins=['silverfang','mother','sentinel','parasol','golem'].map(id=>level+'/'+id);
      expect(commitKills(p.data,5,store,wins)).toBe(true);
      expect(commitMilestone(p.data,level,'guardian',store)).toBe(true);
      // P8 的五箱經驗試算，不消耗實際箱位。
      Object.assign(p.data,gainExperience(p.data,5*40));
      expect(p.data.experience).toBe({normal:900,hard:1900,nightmare:2900}[level]);
    }
    expect(p.level).toBe(30);
    expect(p.available).toBe(30);
    expect(loadoutStats(p.loadout)).toEqual(stats);
    expect(attackPreview(p.loadout)).toEqual(preview);
    expect(commitKills(p.data,1,store)).toBe(true);
    expect(new Profile(loadSave(store).data).available).toBe(30);
  });
});
