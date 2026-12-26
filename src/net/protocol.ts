import { validTree } from '../progress/talents';
import { equipmentRules, validEquipment } from '../progress/equipment';
import { smithRules, validTreasure } from '../progress/smith';
import { T } from '../tuning';
import { CREST_IDS, ENCHANT_IDS, pointsUsed, type Hand, type Loadout } from '../progress/build';
import { also, int, list, nullable, num, obj, oneOf, pair, str, type Check } from './check';
import { eventCheck, type NetEvent } from './events';
import { actCheck, playerCheck, resultCheck, worldCheck } from './snapCheck';
import type { Act, PlayerSnap, WorldSnap } from '../sim/snap';
import type { TrialResult } from '../sim/trial';

// 房主與訪客之間的訊息格式。訊息是 JSON 文字，收到後一律先經過 decode 檢查。

/** 訊息格式有不相容的改動時加 1 */
export const PROTOCOL = 11;

/** 協定支援的人數上限（p1 固定是房主） */
export const SLOTS = ['p1', 'p2', 'p3', 'p4'] as const;
export type Slot = (typeof SLOTS)[number];
export const HOST_SLOT: Slot = 'p1';

/** 第一版實際開放的人數 */
export const ROOM_SIZE = 2;

export const NAME_MAX = 12;

/** 單一訊息的長度上限，超過直接丟棄 */
const MAX_CHARS = 64_000;

/** 房間裡的一位玩家 */
export interface Member {
  id: Slot;
  name: string;
  loadout: Loadout;
}

export type RejectReason = 'full' | 'version' | 'tuning' | 'busy';

/** 兩個方向共用 */
interface SharedMsgs {
  /** 戰鬥事件；at = 送出方的邏輯時間。ep = 場景編號，換場景（重試、離開試煉）時加 1，舊場景的訊息要丟掉 */
  ev: { at: number; ep: number; list: NetEvent[] };
  ping: { id: number };
  pong: { id: number };
}

export interface GuestMsgs extends SharedMsgs {
  /** 連上後的第一個訊息 */
  hello: { protocol: number; tuning: string; name: string; loadout: Loadout };
  /** 換了一套配置 */
  loadout: { loadout: Loadout };
  /** 自己的角色狀態（fast） */
  state: { at: number; ep: number; me: PlayerSnap };
  /** 對房主世界的動作：打中敵人、拉動敵人、擋下攻擊 */
  acts: { ep: number; list: Act[] };
}

export interface HostMsgs extends SharedMsgs {
  welcome: { you: Slot; members: Member[] };
  reject: { reason: RejectReason };
  /** 有人加入、離開或換配置 */
  members: { members: Member[] };
  /** 世界快照（fast） */
  snap: { at: number; ep: number; world: WorldSnap };
  /** 換場景：把自己移到 (x, z) 並回滿狀態。剛加入時也用它開始 */
  warp: { at: number; ep: number; x: number; z: number; world: WorldSnap };
  /** 試煉結算；在 trialClear 事件之前送出 */
  result: { result: TrialResult };
}

type Tagged<M> = { [K in keyof M]: { t: K } & M[K] }[keyof M];
export type GuestMsg = Tagged<GuestMsgs>;
export type HostMsg = Tagged<HostMsgs>;

type Checks<M> = { [K in keyof M]: Check<M[K]> };

const handCheck: Check<Hand> = also(
  obj<Omit<Hand, 'forged'>>({ weapon: int(0, T.weapons.length - 1) }),
  (h: Hand) => h.forged === undefined || (validTreasure(h.forged) && h.forged.kind === 'weapon' && h.forged.base === h.weapon),
);

export const loadoutCheck: Check<Loadout> = also(
  obj<Omit<Loadout, 'talents' | 'equipment' | 'relic'>>({
    hands: pair(handCheck),
    free: list(nullable(oneOf(...CREST_IDS)), T.weapons.length),
    enchant: nullable(oneOf(...ENCHANT_IDS)),
    points: obj({ edge: int(0, T.growth.statMax), grit: int(0, T.growth.statMax), star: int(0, T.growth.statMax) }),
  }),
  (l: Loadout) => l.hands[0].weapon !== l.hands[1].weapon &&
    l.free.length === T.weapons.length && l.free.every((c, i) => c !== T.weapons[i].crest) &&
    (l.equipment === undefined || validEquipment(l.equipment)) &&
    (l.relic === undefined || (validTreasure(l.relic) && l.relic.kind === 'relic' && l.hands.every(h => h.forged?.id !== l.relic!.id))) &&
    (l.talents === undefined || validTree(l.talents)) && pointsUsed(l) <= T.growth.maxPoints,
);

const slot = oneOf(...SLOTS);
const name = str(NAME_MAX, 1);
const members = list(obj<Member>({ id: slot, name, loadout: loadoutCheck }), SLOTS.length);
const time = num(0, 1e7);
const ep = int(0, 1e9);
const pos = num(-1000, 1000);

const shared: Checks<SharedMsgs> = {
  ev: obj({ at: time, ep, list: list(eventCheck, 256) }),
  ping: obj({ id: int(0, 1e9) }),
  pong: obj({ id: int(0, 1e9) }),
};

const GUEST_CHECKS: Checks<GuestMsgs> = {
  ...shared,
  // 版本不同時其他欄位可能也不同，所以版本檢查在 decode 之外處理（見 helloVersion）
  hello: obj({ protocol: int(0, 1e6), tuning: str(16), name, loadout: loadoutCheck }),
  loadout: obj({ loadout: loadoutCheck }),
  state: obj({ at: time, ep, me: playerCheck }),
  acts: obj({ ep, list: list(actCheck, 256) }),
};

const HOST_CHECKS: Checks<HostMsgs> = {
  ...shared,
  welcome: obj({ you: slot, members }),
  reject: obj({ reason: oneOf('full', 'version', 'tuning', 'busy') }),
  members: obj({ members }),
  snap: obj({ at: time, ep, world: worldCheck }),
  warp: obj({ at: time, ep, x: pos, z: pos, world: worldCheck }),
  result: obj({ result: resultCheck }),
};

/** 小數保留到千分之一就夠用，可以省下大約一半的流量 */
export function encode(msg: GuestMsg | HostMsg): string {
  return JSON.stringify(msg, (_k, v: unknown) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v));
}

function parse(data: string): Record<string, unknown> | null {
  if (data.length > MAX_CHARS) return null;
  try {
    const v: unknown = JSON.parse(data);
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function decode<M>(data: string, checks: Checks<M>): Tagged<M> | null {
  const v = parse(data);
  if (!v || typeof v.t !== 'string' || !Object.hasOwn(checks, v.t)) return null;
  return checks[v.t as keyof M](v) ? (v as Tagged<M>) : null;
}

/** 房主收到訪客的訊息；格式不對回傳 null */
export const decodeGuest = (data: string): GuestMsg | null => decode<GuestMsgs>(data, GUEST_CHECKS);

/** 訪客收到房主的訊息；格式不對回傳 null */
export const decodeHost = (data: string): HostMsg | null => decode<HostMsgs>(data, HOST_CHECKS);

/** 只讀 hello 的版本號：版本不同時整個訊息可能解不開，但仍要能告訴對方原因 */
export function helloVersion(data: string): number | null {
  const v = parse(data);
  return v && v.t === 'hello' && typeof v.protocol === 'number' ? v.protocol : null;
}

/** 數值表的指紋。雙方數值不同時傷害與判定會對不上，所以不能一起玩；音量與除錯選項不算 */
export function tuningHash(): string {
  const { audio: _a, debug: _d, shakeScale: _s, ...rules } = T;
  let h = 0x811c9dc5;
  for (const c of JSON.stringify([rules, equipmentRules, smithRules])) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  return h.toString(16);
}

/** 玩家輸入的名字：去掉控制字元與頭尾空白，太長就截斷 */
export function cleanName(raw: string, fallback = '旅人'): string {
  const s = [...raw.replace(/\p{C}/gu, '').trim()];
  let out = '';
  for (const c of s) if (out.length + c.length <= NAME_MAX) out += c;
  return out || fallback;
}
