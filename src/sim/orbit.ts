import type { Vec2 } from '../combat/shapes';
import { clampCircle, inCircle, type Circle, type Rect } from './trialMap';

// 星環天文台。星盤是原點，三座星台依西、北、東排列。場景和小地圖共用這些尺寸。
export const RADIUS = 38;
export const HALF_WIDTH = 2.8;
export const CORE = { x: 0, z: 0, r: 14 };
export const LANDING = { x: 0, z: 28, r: 5 };
export const STATIONS = [
  { x: -RADIUS, z: 0, r: 10, name: '西・天狼', color: 0x68e8ff },
  { x: 0, z: -RADIUS, r: 11, name: '北・天琴', color: 0xc7a0ff },
  { x: RADIUS, z: 0, r: 10, name: '東・天鷹', color: 0xffad75 },
];
export const SPOKES: Rect[] = [
  { x: 0, z: 0, hx: RADIUS, hz: HALF_WIDTH },
  { x: 0, z: (LANDING.z - RADIUS) / 2, hx: HALF_WIDTH, hz: (LANDING.z + RADIUS) / 2 },
];
const mid = RADIUS / Math.SQRT2;
export const SPRINGS = [-mid, mid].map(x => ({ x, z: -mid, r: 1.7 }));
/** 路上冒怪點：登陸台一批，每座星台一批（直橋或相鄰弧橋上） */
const rim = (turn: number) => ({ x: Math.cos(turn * Math.PI / 6) * RADIUS, z: Math.sin(turn * Math.PI / 6) * RADIUS });
export const ENTRY_SPOT = { x: 0, z: 20 };
export const STATION_SPOTS = [[7], [8, 10], [11]].map((arcs, i) =>
  [{ x: STATIONS[i].x * 0.6, z: STATIONS[i].z * 0.6 }, ...arcs.map(rim)]);
export const lit = (mask: number, i: number) => !!(mask & (1 << i));
export const arcOpen = (mask: number, i: number) => lit(mask, i) || lit(mask, i + 1);

export function stationAt(p: Vec2, mask: number): number {
  return STATIONS.findIndex((room, i) => !lit(mask, i) && inCircle(p, room, -2));
}

export function approach(room: Circle): Vec2 {
  const k = 1 - (room.r + 3) / RADIUS;
  return { x: room.x * k, z: room.z * k };
}

/** 從圓台、直橋與已點亮的四分之一圓弧中選最近的可走位置。 */
export function confineOrbit(p: Vec2, mask: number): void {
  let x = p.x, z = p.z, best = Infinity;
  function consider(a: number, b: number) {
    const d = (a - p.x) ** 2 + (b - p.z) ** 2;
    if (d < best) { best = d; x = a; z = b; }
  }
  for (const room of [CORE, LANDING, ...STATIONS]) {
    const q = { x: p.x, z: p.z };
    clampCircle(q, room);
    consider(q.x, q.z);
  }
  for (const r of SPOKES) {
    consider(Math.max(r.x - r.hx, Math.min(p.x, r.x + r.hx)), Math.max(r.z - r.hz, Math.min(p.z, r.z + r.hz)));
  }
  if (p.z < 0 && arcOpen(mask, p.x < 0 ? 0 : 1)) {
    const d = Math.hypot(p.x, p.z);
    const k = Math.max(RADIUS - HALF_WIDTH, Math.min(d, RADIUS + HALF_WIDTH)) / d;
    consider(p.x * k, p.z * k);
  }
  p.x = x;
  p.z = z;
}
