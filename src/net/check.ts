// 檢查網路收到的資料。另一端可能是舊版本或被改過的程式，所以每個欄位都要確認型別與範圍。

export type Check<V> = (v: unknown) => v is V;

/** 有限的數字，預設範圍足夠涵蓋所有座標與時間 */
export const num =
  (min = -1e6, max = 1e6): Check<number> =>
  (v): v is number =>
    typeof v === 'number' && v >= min && v <= max;

export const int =
  (min: number, max: number): Check<number> =>
  (v): v is number =>
    Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

export const bool: Check<boolean> = (v): v is boolean => typeof v === 'boolean';

export const str =
  (max: number, min = 0): Check<string> =>
  (v): v is string =>
    typeof v === 'string' && v.length >= min && v.length <= max;

export const oneOf =
  <const V extends string | number>(...allowed: V[]): Check<V> =>
  (v): v is V =>
    allowed.includes(v as V);

export const nullable =
  <V>(c: Check<V>): Check<V | null> =>
  (v): v is V | null =>
    v === null || c(v);

export const list =
  <V>(c: Check<V>, max: number): Check<V[]> =>
  (v): v is V[] =>
    Array.isArray(v) && v.length <= max && v.every(c);

export const pair =
  <V>(c: Check<V>): Check<[V, V]> =>
  (v): v is [V, V] =>
    Array.isArray(v) && v.length === 2 && v.every(c);

export const obj =
  <V extends object>(fields: { [K in keyof V]-?: Check<V[K]> }): Check<V> =>
  (v): v is V => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
    for (const k in fields) if (!Object.hasOwn(v, k) || !fields[k]((v as V)[k])) return false;
    return true;
  };

/** 基本形狀正確之後，再加上欄位之間的條件 */
export const also =
  <V>(c: Check<V>, extra: (v: V) => boolean): Check<V> =>
  (v): v is V =>
    c(v) && extra(v);
