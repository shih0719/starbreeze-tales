import { expect, it, vi } from 'vitest';
import { loadAppearance, original, saveAppearance } from './appearance';

it('外觀獨立保存，只讀取合法的六位色碼', () => {
  const data = new Map<string, string>();
  const store = () => ({
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  } as unknown as Storage);
  expect(loadAppearance(store)).toEqual(original);
  const look = { hair: '#acddee', eyes: '#102030', ears: null };
  expect(saveAppearance(look, store)).toBe(true);
  expect(loadAppearance(store)).toEqual(look);
  expect(data.has('starbreeze-tales.save')).toBe(false);
  const getItem = vi.fn(() => '{"hair":"#AAFF00","eyes":"red","ears":123}');
  expect(loadAppearance(() => ({ ...store(), getItem }))).toEqual({ ...original, hair: '#aaff00' });
});

it('無法存取儲存空間時預設用原色，儲存會回報失敗', () => {
  const blocked = (): Storage => { throw new Error('blocked'); };
  expect(loadAppearance(blocked)).toEqual(original);
  expect(saveAppearance(original, blocked)).toBe(false);
});
