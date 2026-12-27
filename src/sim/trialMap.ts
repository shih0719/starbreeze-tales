import type { Vec2 } from '../combat/shapes';

// 試煉「風車殘響之間」的地圖資料。邏輯層用來判斷哪裡可以走，畫面層用同一份資料擺模型。
// 北方是 -Z。範圍都是「角色中心點」可以到達的範圍，畫面上的地板會再大一點。

export interface Circle {
  x: number;
  z: number;
  r: number;
}

/** 沿座標軸的長方形，hx / hz 為半寬 */
export interface Rect {
  x: number;
  z: number;
  hx: number;
  hz: number;
}

export const START: Circle = { x: 0, z: 0, r: 5 };
/** 第一戰 + 第一個風向機關 */
export const ROOM_A: Circle = { x: 0, z: -19, r: 8.5 };
/** 星燈之間 */
export const ROOM_B: Circle = { x: 0, z: -58.5, r: 10 };
export const ROOM_BOSS: Circle = { x: 0, z: -88.5, r: 13.5 };
/** 途中的小島：東邊是必經路線，西邊有回復用的風鈴花 */
export const ISLE_E: Circle = { x: 15.5, z: -38, r: 5 };
export const ISLE_W: Circle = { x: -14.5, z: -38, r: 4 };

export const BRIDGE_A: Rect = { x: 0, z: -8, hx: 1.5, hz: 4 };
/** Boss 門後的橋，星燈全亮且清完敵人才會開 */
export const BRIDGE_BOSS: Rect = { x: 0, z: -71.75, hx: 1.6, hz: 4.25 };

/** L 形旋轉浮橋：兩條橋臂夾 90 度，每次轉 90 度，永遠連著相鄰的兩座島 */
export const HUB = { x: 0, z: -38, r: 2.4, arm: 11.2, half: 1.5 };
/** 起始角度：連著北、西，從第一座島過不去 */
export const HUB_START = Math.PI;

export const PLATES: readonly Circle[] = [
  { x: 4, z: -23.5, r: 0.9 },
  { x: 17, z: -40.5, r: 0.9 },
  { x: -15, z: -40.2, r: 0.9 },
];

export const LAMPS: readonly Vec2[] = [
  { x: 0, z: -64.5 },
  { x: -5.6, z: -55.5 },
  { x: 5.6, z: -55.5 },
];

export const FLOWERS: readonly Circle[] = [
  { x: -16, z: -36.6, r: 0.8 },
  { x: 4.2, z: -65.8, r: 0.8 },
];

/** 路上冒怪點。同一批的多個點是替代路線，走到任一個就冒 */
export const ROAMS: readonly { stage: number; spots: Vec2[] }[] = [
  { stage: 0, spots: [{ x: 0, z: -8 }] },
  { stage: 1, spots: [{ x: HUB.x, z: HUB.z }] },
  { stage: 1, spots: [{ x: ISLE_E.x, z: ISLE_E.z }, { x: ISLE_W.x, z: ISLE_W.z }] },
];

/** 重試時的出生點，依進度排列 */
export const CHECKPOINTS: readonly Vec2[] = [
  { x: 0, z: 2.5 },
  { x: 0, z: -19 },
  { x: 0, z: -49.6 },
  { x: 0, z: -72 },
];

export function inCircle(p: Vec2, c: Circle, pad = 0): boolean {
  return Math.hypot(p.x - c.x, p.z - c.z) <= c.r + pad;
}

/** 把點拉回圓內（就地修改） */
export function clampCircle(p: Vec2, c: Circle, pad = 0): void {
  const max = c.r - pad;
  const dx = p.x - c.x;
  const dz = p.z - c.z;
  const d = Math.hypot(dx, dz);
  if (d <= max) return;
  p.x = c.x + (dx * max) / d;
  p.z = c.z + (dz * max) / d;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** 世界座標 → 浮橋座標（角度 0 時橋臂朝南與朝東） */
function toHub(p: Vec2, angle: number): Vec2 {
  const x = p.x - HUB.x;
  const z = p.z - HUB.z;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: x * c - z * s, z: x * s + z * c };
}

function fromHub(p: Vec2, angle: number): Vec2 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: HUB.x + p.x * c + p.z * s, z: HUB.z - p.x * s + p.z * c };
}

/** 浮橋上離 p 最近的點 */
function nearestOnHub(p: Vec2, angle: number): Vec2 {
  const l = toHub(p, angle);
  const h = HUB.half;
  const disc = { ...l };
  clampCircle(disc, { x: 0, z: 0, r: HUB.r });
  const south = { x: clamp(l.x, -h, h), z: clamp(l.z, -h, HUB.arm) };
  const east = { x: clamp(l.x, -h, HUB.arm), z: clamp(l.z, -h, h) };
  return fromHub(nearest(l, [disc, south, east]), angle);
}

function nearest(p: Vec2, cands: readonly Vec2[]): Vec2 {
  let best = cands[0];
  let bd = Infinity;
  for (const c of cands) {
    const d = Math.hypot(c.x - p.x, c.z - p.z);
    if (d < bd) {
      bd = d;
      best = c;
    }
  }
  return best;
}

const same = (a: Vec2, b: Vec2) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.z - b.z) < 1e-6;

function groundPoints(p: Vec2, gateOpen: boolean): Vec2[] {
  const out = [START, ROOM_A, ROOM_B, ROOM_BOSS, ISLE_E, ISLE_W].map((c) => {
    const q = { x: p.x, z: p.z };
    clampCircle(q, c);
    return q;
  });
  for (const r of gateOpen ? [BRIDGE_A, BRIDGE_BOSS] : [BRIDGE_A]) {
    out.push({ x: clamp(p.x, r.x - r.hx, r.x + r.hx), z: clamp(p.z, r.z - r.hz, r.z + r.hz) });
  }
  return out;
}

/** 把點拉回最近的可走範圍（就地修改） */
export function confineToMap(p: Vec2, hubAngle: number, gateOpen: boolean): void {
  const q = nearest(p, [...groundPoints(p, gateOpen), nearestOnHub(p, hubAngle)]);
  p.x = q.x;
  p.z = q.z;
}

/** 站在浮橋上（不包含橋臂與島重疊的部分） */
export function onHub(p: Vec2, hubAngle: number): boolean {
  return same(p, nearestOnHub(p, hubAngle)) && !groundPoints(p, true).some((q) => same(p, q));
}

/** 跟著浮橋轉動 */
export function carryByHub(p: Vec2, from: number, to: number): void {
  const q = fromHub(toHub(p, from), to);
  p.x = q.x;
  p.z = q.z;
}
