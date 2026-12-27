import type { CrestId } from '../tuning';
import type { MobKind } from './enemy';
import type { PlayerState } from './player';
import type { MobState } from './mob';
import type { BossMove, BossState } from './boss';
import type { MapBossKind } from './bosses/info';
import type { MapBossState, Mark } from './bosses/mapBoss';
import type { DummyAtk } from './dummy';
import type { BladeMode } from './lumi';
import type { PickupKind } from './pickup';
import type { TrialPhase } from './trial';
import type { WavePhase } from './waves';

// 連線用的狀態快照：全部是純資料。由各個 Sim 自己匯出（snap）與套用（load）。

/** 這台電腦在模擬中的角色。solo 與 host 模擬整個世界；guest 只模擬自己的角色，其餘照房主的快照 */
export type SimRole = 'solo' | 'host' | 'guest';

/** 前後兩份快照之間的位置。next 為 null 時停在 now */
export interface Blend<S> {
  now: S;
  next: S | null;
  /** now 與 next 之間的比例 0..1 */
  u: number;
  /** now 之後已經過的秒數 */
  age: number;
}

export interface LumiSnap {
  form: number;
  x: number;
  y: number;
  z: number;
  ready: boolean;
  mode: BladeMode;
  linking: boolean;
}

export interface PlayerSnap {
  id: string;
  /** 拿主手 0 或副手 1 */
  hand: 0 | 1;
  x: number;
  z: number;
  facing: number;
  state: PlayerState;
  t: number;
  hp: number;
  /** 第幾次揮擊；改變時代表出了新的一招 */
  swing: number;
  combo: number;
  lightSpeed: number;
  chargeLv: number;
  chargeT: number;
  crest: CrestId | null;
  countered: boolean;
  linkForm: number;
  elev: number;
  invuln: number;
  perfect: boolean;
  thunder: number;
  lumi: LumiSnap;
}

interface EnemyBase {
  id: number;
  x: number;
  z: number;
  facing: number;
  hp: number;
  /** 破防條 */
  bar: number;
  broken: boolean;
  hitstop: number;
  chill: number;
  target: string | null;
  /** 目前狀態經過的時間 */
  t: number;
  /** 第幾次出手 */
  atk: number;
}

export interface MobSnap extends EnemyBase {
  kind: MobKind;
  state: MobState;
  stun: number;
}

export interface BossSnap extends EnemyBase {
  kind: 'boss';
  boss: 'wind';
  state: BossState;
  move: BossMove;
  side: 1 | -1;
  phase: 1 | 2;
  follow: boolean;
}

/** 地宮、天文台、斷港的 Boss */
export interface MapBossSnap extends EnemyBase {
  kind: 'boss';
  boss: MapBossKind;
  state: MapBossState;
  move: string;
  phase: 1 | 2;
  gauge: number;
  marks: Mark[];
}

export interface DummySnap extends EnemyBase {
  kind: 'dummy';
  state: DummyAtk;
  respawn: number;
}

export type EnemySnap = MobSnap | BossSnap | MapBossSnap | DummySnap;
export type EnemyCommon = EnemyBase;

export interface ShotSnap {
  arrow: boolean;
  id: number;
  x: number;
  z: number;
  dx: number;
  dz: number;
  r: number;
  damage: number;
}

export interface WindSnap {
  id: number;
  x: number;
  z: number;
  t: number;
}

export interface PickupSnap extends WindSnap {
  kind: PickupKind;
}

export interface TrialSnap {
  winch: boolean | null;
  orbitMask: number | null;
  dungeonSeed: number | null;
  phase: TrialPhase;
  stage: number;
  time: number;
  retries: number;
  dust: number;
  /** 已通過的區域拿到的星塵；房主離開時訪客仍可帶回 */
  saved: number;
  gears: number;
  hub: number;
  turning: boolean;
  plates: boolean[];
  flowers: boolean[];
  lamps: { burn: number; fixed: boolean }[];
  lock: { x: number; z: number; r: number } | null;
}

export interface WorldSnap {
  time: number;
  players: PlayerSnap[];
  enemies: EnemySnap[];
  shots: ShotSnap[];
  winds: WindSnap[];
  pickups: PickupSnap[];
  trial: TrialSnap;
  /** 敵人血量倍率 */
  enemyHp: number;
  wave: { phase: WavePhase; index: number };
}

/** 訪客想對房主世界做的事。訪客先在自己的畫面上預測結果，實際由房主結算 */
export type Act =
  | {
      k: 'hit';
      target: number;
      damage: number;
      stagger: number;
      hitstop: number;
      knockback: number;
      dirX: number;
      dirZ: number;
      heavy: boolean;
      breakBonus: number;
      breakExtend: number;
    }
  | { k: 'hold'; target: number; secs: number }
  | { k: 'chill'; target: number; secs: number }
  | { k: 'pull'; target: number; x: number; z: number; amount: number }
  | { k: 'launch'; target: number; secs: number }
  /** 自己擋下（或被打中）了某個移動中的攻擊：衝撞、孢子、旋風 */
  | { k: 'met'; what: 'enemy' | 'shot' | 'wind'; id: number; atk: number };

const lerp = (a: number, b: number, u: number) => a + (b - a) * u;

/** 超過這個距離視為瞬間移動，不做插值 */
const JUMP = 6;

/** 插值後的位置（就地寫入 out） */
export function blendPos<S extends { x: number; z: number }>(b: Blend<S>, out: { x: number; z: number }): void {
  const { now, next, u } = b;
  const near = next !== null && Math.hypot(next.x - now.x, next.z - now.z) < JUMP;
  out.x = near ? lerp(now.x, next.x, u) : now.x;
  out.z = near ? lerp(now.z, next.z, u) : now.z;
}

/** 插值後的狀態時間：同一個狀態內平順前進，狀態換了就從這份快照繼續往後算 */
export function blendT<S extends { t: number; state?: string }>({ now, next, u, age }: Blend<S>): number {
  return next && next.state === now.state && next.t >= now.t ? lerp(now.t, next.t, u) : now.t + age;
}

export function blendNum<S>({ now, next, u }: Blend<S>, get: (s: S) => number): number {
  return next ? lerp(get(now), get(next), u) : get(now);
}
