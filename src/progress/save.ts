import { forestIds } from './equipment';
import { CHESTS } from '../sim/forest';
import { unlocked, type Difficulty, type Major } from '../sim/wilderness/roster';
import { makeFixed } from "./smith";
import { PRESET_COUNT, Profile, gainExperience, validWin, newSave, planDiscovery, readSave, type SaveData } from './profile';
import type { Exploration, SiteId } from '../sim/forest';

const KEY = 'starbreeze-tales.save';
type Store = () => Pick<Storage, 'getItem' | 'setItem'>;
const browserStore: Store = () => localStorage;
const HISTORY = KEY + '.history';
export const MAX_SAVE_BYTES = 1024 * 1024;
type Snapshot = { at: number; reason: '自動' | '手動' | '復原前'; text: string };

export function parseBackup(text: string): SaveData {
  if (new Blob([text]).size > MAX_SAVE_BYTES) throw Error('存檔超過 1 MiB');
  let raw;
  try { raw = JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch { throw Error('檔案不是有效的 JSON'); }
  if (!Number.isInteger(raw?.v) || raw.v < 1 || raw.v > 5) throw Error('不支援這個存檔版本');
  if (!Number.isSafeInteger(raw.dust) || raw.dust < 0 ||
      (raw.v === 5 && (!Array.isArray(raw.presets) || raw.presets.length !== PRESET_COUNT ||
        !raw.presets.every((p: unknown) => p && typeof p === 'object' && !Array.isArray(p)) ||
        !Array.isArray(raw.crests) || !Array.isArray(raw.workshop?.stock) || !Array.isArray(raw.workshop?.items)))) {
    throw Error('存檔內容不完整');
  }
  const data = readSave(raw);
  if (!data) throw Error('無法讀取這份存檔');
  return data;
}

export function saveHistory(store: Store = browserStore): Snapshot[] {
  const raw = store().getItem(HISTORY);
  if (!raw) return [];
  const list = JSON.parse(raw);
  if (!Array.isArray(list)) throw Error('歷史紀錄損毀');
  return list.filter(s => Number.isSafeInteger(s?.at) && typeof s.text === 'string' &&
    ['自動','手動','復原前'].includes(s.reason)).slice(0,5);
}

function snapshot(storage: ReturnType<Store>, text: string, reason: Snapshot['reason']) {
  const list = saveHistory(() => storage);
  const at = Date.now();
  if (reason === '自動' && list.length && (list[0].text === text ||
      (at >= list[0].at && at - list[0].at < 300_000))) return;
  const next = [{ at, reason, text }, ...list.filter(s => s.text !== text)].slice(0,5);
  storage.setItem(HISTORY, JSON.stringify(next));
}

export type LoadStatus = 'ok' | 'new' | 'broken' | 'unknown' | 'unavailable' | 'migrationFailed';

// 狀態只跟著本次載入的實例，不序列化。未載入的實例只能建立空存檔。
interface Session {
  expected: string | null;
  broken?: boolean;
  locked?: boolean;
  pending?: { kind: Exploration; id: SiteId } | { kind:'milestone'; key:string } | { kind: 'kills'; count: number; receipt: string };
}
const sessions = new WeakMap<SaveData, Session>();

export function manualBackup(data: SaveData, store: Store = browserStore) {
  const session = sessions.get(data);
  if (session?.locked || session?.pending) throw Error('主檔受保護或仍有未完成的存檔');
  snapshot(store(), JSON.stringify(data), '手動');
}

export function restoreBackup(data: SaveData, text: string, store: Store = browserStore) {
  const next = parseBackup(text);
  const session = sessions.get(data);
  if (session?.pending || (session?.locked && !session.broken)) throw Error('主檔受保護，無法覆寫');
  const storage = store();
  const previous = storage.getItem(KEY);
  if (previous !== (session?.expected ?? null)) throw Error('存檔已在其他分頁變更，請重新整理');
  if (session?.broken && previous !== null) backup(storage, 'broken', previous);
  else if (previous !== null) snapshot(storage, previous, '復原前');
  if (storage.getItem(KEY) !== previous) throw Error('主檔已變更，已取消復原');
  storage.setItem(KEY, JSON.stringify(next));
  // Reload creates a fresh profile. Never let an old frame overwrite the replacement.
  sessions.set(data, { expected: null, locked: true });
}

// 保留原文（含空白、未知欄位），同一份原檔重試不多佔空間，也不覆蓋別的備份。
function backup(storage: ReturnType<Store>, name: string, text: string) {
  for (let i = 0; ; i++) {
    const key = KEY + '.' + name + (i ? '.' + i : '');
    const previous = storage.getItem(key);
    if (previous === text) return;
    if (previous === null) {
      storage.setItem(key, text);
      return;
    }
  }
}

export function loadSave(store: Store = browserStore): { data: SaveData; status: LoadStatus; migratedFrom?: number } {
  let storage: ReturnType<Store>;
  let text: string | null;
  function locked(status: LoadStatus, data = newSave()) {
    sessions.set(data, { expected: status === 'broken' ? text : null, locked: true, broken: status === 'broken' });
    return { data, status };
  }
  try {
    storage = store();
    text = storage.getItem(KEY);
  } catch {
    return locked('unavailable');
  }
  if (text === null) return { data: newSave(), status: 'new' };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    raw = null;
  }
  const version = raw && typeof raw === 'object' && 'v' in raw ? raw.v : undefined;
  if (typeof version === 'number' && ![1, 2, 3, 4, 5].includes(version)) return locked('unknown');
  const data = readSave(raw);
  if (!data) {
    try {
      backup(storage, 'broken', text);
    } catch {
      // 備份空間不足，主檔仍保留原文。
    }
    return locked('broken');
  }
  if (version !== data.v) {
    try {
      backup(storage, 'v' + version, text);
      const migrated = JSON.stringify(data);
      if (storage.getItem(KEY) !== text) return locked('migrationFailed', data);
      storage.setItem(KEY, migrated);
      text = migrated;
    } catch {
      return locked('migrationFailed', data);
    }
  }
  sessions.set(data, { expected: text });
  return { data, status: 'ok', ...(typeof version === 'number' && version !== data.v && {migratedFrom:version}) };
}

function persist(data: SaveData, next: SaveData, store: Store): boolean {
  const session = sessions.get(data);
  if (session?.locked) return false;
  try {
    const storage = store();
    const text = JSON.stringify(next);
    if (storage.getItem(KEY) !== (session?.expected ?? null)) return false;
    storage.setItem(KEY, text);
    sessions.set(data, { expected: text });
    // A failed optional snapshot must not invalidate an already committed reward.
    if (session?.expected !== text) {
      try { snapshot(storage, text, '自動'); } catch { /* 主檔仍可用 */ }
    }
    return true;
  } catch {
    return false;
  }
}

export function writeSave(data: SaveData, store: Store = browserStore): boolean {
  return !sessions.get(data)?.pending && persist(data, data, store);
}

export function commitMilestone(data: SaveData, level: Difficulty, result: Major | 'cave', store: Store = browserStore, seed?:number) {
  const session = sessions.get(data);
  const pending = session?.pending;
  const key = level + '/' + result;
  if (session?.locked || !unlocked(data.forestWins, level) ||
      (pending && (pending.kind !== 'milestone' || pending.key !== key))) return false;
  const next = { ...data };
  if (result === 'cave') next.caveUnlocked = true;
  else {
    if (!validWin(key) || (result === 'fenris' && !data.caveUnlocked)) return false;
    const first = !data.forestWins.includes(key);
    const guardian = result === 'guardian';
    const bonus = guardian ? (level === 'normal' ? 300 : 400) : 40;
    Object.assign(next, gainExperience(data, (guardian ? 100 : 60) + (first ? bonus : 0)));
    if (first) {
      next.forestWins = [...data.forestWins, key];
      if (guardian) next.dust = Math.min(Number.MAX_SAFE_INTEGER, data.dust + 200);
    }
  }
  if(result!=='cave' && seed!==undefined) loot(next,level,1,1,seed);
  if (!persist(data,next,store)) {
    sessions.set(data,{ expected:session?.expected ?? null, pending:{kind:'milestone',key} });
    return false;
  }
  Object.assign(data,next);
  return true;
}

type DiscoveryResult = { ok: true; discovered: boolean; xp: number; dust: number } | { ok: false };

/** 本趟名冊去重，同一邏輯步的多殺合併成一筆。 */
export function commitKills(data: SaveData, count: number, store: Store = browserStore, wins: string[] = [], bonus = 0, drop?:{level:Difficulty;seed:number;id:number}): boolean {
  const session = sessions.get(data);
  const pending = session?.pending;
  if(drop && (drop.id!==data.lootId || !unlocked(data.forestWins,drop.level) ||
      wins.some(key=>!key.startsWith(drop.level+'/')))) return false;
  const receipt = JSON.stringify([wins, bonus,drop]);
  if (wins.some(key => /\/(guardian|fenris)$/.test(key)) || !wins.every(validWin) || wins.length > count || new Set(wins).size !== wins.length ||
      !Number.isSafeInteger(bonus) || bonus < 0 || bonus > count * 3) return false;
  if (session?.locked || !Number.isSafeInteger(count) || count <= 0 ||
      (pending && (pending.kind !== 'kills' || pending.count !== count || pending.receipt !== receipt))) return false;
  const mini = (key: string) => key.endsWith('/parasol') || key.endsWith('/golem');
  const first = wins.filter(id => !data.forestWins.includes(id));
  const baseXp = (count - wins.length) * 2 + wins.reduce((sum,key) => sum + (mini(key) ? 30 : 15), 0);
  const firstXp = first.reduce((sum,key) => sum + (mini(key) ? 45 : 35), 0);
  const next = {
    ...data, forestWins: [...data.forestWins, ...first],
    ...gainExperience(data, baseXp + firstXp),
    dust: Math.min(Number.MAX_SAFE_INTEGER, data.dust + first.length * 40 + bonus),
    materials: Math.min(Number.MAX_SAFE_INTEGER, data.materials + first.length * 4),
  };
  if(drop){ next.lootId++; loot(next,drop.level,count,wins.length,drop.seed); }
  if (!persist(data, next, store)) {
    sessions.set(data, { expected: session?.expected ?? null, pending: { kind: 'kills', count, receipt } });
    return false;
  }
  Object.assign(data, next);
  return true;
}

/** 失敗時只允許重送同一次到訪。地標、經驗與舊獎一起保存後才發出收據。 */
export function commitDiscovery(data: SaveData, kind: Exploration, id: SiteId, store: Store = browserStore): DiscoveryResult {
  const session = sessions.get(data);
  const pending = session?.pending;
  if (session?.locked || (pending && (pending.kind !== kind || pending.id !== id))) return { ok: false };
  const plan = planDiscovery(data, kind, id);
  if (!plan) return { ok: false };
  const { next, discovered, xp, dust } = plan;
  if (discovered || dust) {
    if (!persist(data, next, store)) {
      sessions.set(data, { expected: session?.expected ?? null, pending: { kind, id } });
      return { ok: false };
    }
    Object.assign(data, next);
  }
  return { ok: true, discovered, xp, dust };
}

/** 放棄尚未保存的到訪，保留最後成功提交的進度。 */
export function cancelDiscovery(data: SaveData): void {
  const session = sessions.get(data);
  if (session) delete session.pending;
}

const itemLevel = {normal:10,hard:20,nightmare:30};
function award(data:SaveData,id:string,level:number) {
  if(data.collection[id]>=level) { data.materials++; return; }
  data.collection[id]=level;
  for(const build of data.presets) build.equipment?.forEach((p,i)=>{
    if(p?.level && p.set+i===id) p.level=level;
  });
}

// 在待寫入的副本上發獎，失敗重試沿用同一亂數起點。
function loot(next:SaveData,difficulty:Difficulty,count:number,named:number,seed:number) {
  const roll=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2**32);
  next.presets=structuredClone(next.presets);
  next.collection={...next.collection};
  next.workshop={...next.workshop,stock:[...next.workshop.stock]};
  for(let i=0;i<count;i++){
    const rare=i<named;
    if(roll()<(rare?0.8:0.12)) next.dust+=rare?5:1;
    if(roll()<(rare?1:0.2)) next.workshop.stock[Math.floor(roll()*4)]++;
    if(roll()<(rare?0.65:0.08)){
      const pool=rare && roll()<0.7 ? ['ember2','ember3','grove0','grove1'] : forestIds;
      award(next,pool[Math.floor(roll()*pool.length)],itemLevel[difficulty]);
    }
  }
}

export function commitChest(data:SaveData,difficulty:Difficulty,id:string,store:Store=browserStore){
  const key=difficulty+'/'+id;
  if(sessions.get(data)?.pending || !CHESTS.some(c=>c.id===id) || data.opened.includes(key) ||
    !unlocked(data.forestWins,difficulty)) return false;
  const level=itemLevel[difficulty];
  const missing=forestIds.filter(k=>!(data.collection[k]>=level));
  const remaining=CHESTS.filter(c=>!data.opened.includes(difficulty+'/'+c.id)).length;
  const next=structuredClone(data);
  Object.assign(next,gainExperience(next,40));
  next.opened.push(key);
  next.dust+=40;
  next.materials++;
  next.workshop.stock=next.workshop.stock.map(n=>n+1);
  for(const k of missing.slice(0,Math.ceil(missing.length/remaining))) award(next,k,level);
  if(!persist(data,next,store)) return false;
  Object.assign(data,next);
  return true;
}

export function commitMap(data:SaveData,change:number[]|'event',store:Store=browserStore){
  if(sessions.get(data)?.pending) return false;
  const next=change==='event'?{...data,...gainExperience(data,20),dust:data.dust+10}
    :{...data,fog:[...new Set([...data.fog,...change])]};
  if(!persist(data,next,store)) return false;
  Object.assign(data,next);
  return true;
}

type Order = {kind:'forge'; slot:number; rank:number} | {kind:'halo'} | {kind:'weapon'; recipe:number[];level:number};
export function purchase(data:SaveData,id:number,order:Order,store:Store=browserStore){
  if(id!==data.purchaseId || sessions.get(data)?.pending) return '交易已過期';
  const next=structuredClone(data);
  const profile=new Profile(next);
  if(order.kind==='weapon'){
    const item=makeFixed(next,order.recipe);
    if(!item||item.level!==order.level) return '已持有、進度變更或資源不足';
  }else{
    const error=order.kind==='halo'?profile.unlockHalo():profile.forge(order.slot,1,order.rank);
    if(error) return error;
  }
  next.purchaseId++;
  if(!persist(data,next,store)) return '存檔失敗，未扣款';
  Object.assign(data,next);
  return '';
}
