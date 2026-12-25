// null 代表保留原貼圖。外觀與戰鬥配置分開，換裝、重置場地都不影響它。
export const parts = ['hair', 'eyes', 'ears'] as const;
export type Part = typeof parts[number];
export type Appearance = Record<Part, string | null>;
export const original: Appearance = { hair: null, eyes: null, ears: null };

const key = 'starbreeze-tales.appearance.v1';

export function loadAppearance(store: () => Storage = () => localStorage): Appearance {
  const result = { ...original };
  try {
    const raw = JSON.parse(store().getItem(key) ?? 'null');
    for (const part of parts) {
      const value = raw?.[part];
      if (typeof value === 'string' && /^#[\da-f]{6}$/i.test(value)) result[part] = value.toLowerCase();
    }
  } catch {
    // 儲存空間受限或資料破損時，仍可用原色進入遊戲。
  }
  return result;
}

export function saveAppearance(colors: Appearance, store: () => Storage = () => localStorage): boolean {
  try {
    store().setItem(key, JSON.stringify(colors));
    return true;
  } catch {
    return false;
  }
}
