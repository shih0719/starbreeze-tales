import { newSave, readSave, type SaveData } from './profile';

// 本機存檔（localStorage）。無法使用時遊戲照常進行，只是不會保留進度。

const KEY = 'starbreeze-tales.save';
const BACKUP_KEY = 'starbreeze-tales.save.broken';

export type LoadStatus = 'ok' | 'new' | 'broken' | 'unavailable';

export function loadSave(store: () => Storage = () => localStorage): { data: SaveData; status: LoadStatus } {
  let text: string | null;
  try {
    text = store().getItem(KEY);
  } catch {
    return { data: newSave(), status: 'unavailable' };
  }
  if (text === null) return { data: newSave(), status: 'new' };
  try {
    const data = readSave(JSON.parse(text));
    if (data) return { data, status: 'ok' };
  } catch {
    // 不是 JSON，照下面的方式處理
  }
  // 讀不懂的存檔先另外留一份，不直接蓋掉
  try {
    store().setItem(BACKUP_KEY, text);
  } catch {
    // 空間不足時只能放棄備份
  }
  return { data: newSave(), status: 'broken' };
}

export function writeSave(data: SaveData, store: () => Storage = () => localStorage): boolean {
  try {
    store().setItem(KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}
