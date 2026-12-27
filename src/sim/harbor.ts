import type { Vec2 } from '../combat/shapes';
import type { Circle } from './trialMap';

// 赤帆斷港。北方為 -Z。碰撞、棧橋、小地圖及導航共用折線和解鎖條件。
const point = (x: number, z: number) => ({ x, z });
export const PIER = { x: -54, z: 32, r: 5 };
export const PORT_ROOMS = [
  { x: -30, z: 12, r: 9, name: '鹽灘' },
  { x: 29, z: 9, r: 10, name: '赤帆號' },
  { x: 11, z: -17, r: 9, name: '舊貨場' },
  { x: -35, z: -42, r: 14, name: '燈塔岬' },
];
const [beach, ship, yard, cape] = PORT_ROOMS;
const fork = point(-14, 17), join = point(6, 16), elbow = point(25, -28);
export const WINCH = { x: 28, z: -48, r: 2.1 };
export const WELLS = [{ x: -6, z: 42, r: 2.1 }, { x: 24, z: -40, r: 1.9 }];
export const TRAILS = [
  { stage: 0, width: 2.8, points: [PIER, point(-41, 30), point(-39, 19), beach] },
  { stage: 1, width: 2.6, points: [beach, fork, join, point(15, 8), ship] },
  { stage: 2, width: 3, points: [ship, point(47, 3), point(51, -14), point(39, -25), elbow, yard] },
  { stage: 3, width: 2.9, points: [yard, point(-4, -15), point(-16, -24), point(-17, -37), cape] },
  { stage: 1, width: 2.2, points: [fork, point(-20, 29), point(-13, 40), WELLS[0], point(3, 43), point(12, 32), join] },
  { stage: 2, width: 2.4, points: [elbow, WELLS[1], WINCH] },
];
/** 路上冒怪點。同一批的多個點是替代路線，走到任一個就冒 */
export const ROAMS = [
  { stage: 0, spots: [point(-40, 24.5)] },
  { stage: 1, spots: [point(-4, 16.5), point(-13, 40)] },
  { stage: 1, spots: [point(10.5, 12)] },
  { stage: 2, spots: [point(49, -5.5)] },
  { stage: 2, spots: [point(32, -26.5)] },
  { stage: 3, spots: [point(-10, -19.5)] },
  { stage: 3, spots: [point(-16.5, -30.5)] },
];

export const trailOpen = (i: number, stage: number, winch: boolean) =>
  TRAILS[i].stage <= stage && (i !== 3 || winch);

export const ISLANDS = [
  PIER, ...PORT_ROOMS, { ...WELLS[0], r: 4.5 }, { ...WINCH, r: 4 },
  { ...elbow, r: 4.1 }, { ...join, r: 3.8 }, { x: 51, z: -14, r: 4.8 },
];

export function portCheckpoint(stage: number): Vec2 {
  const room = PORT_ROOMS[stage], from = TRAILS[stage].points.at(-2)!;
  const k = (room.r + 2) / Math.hypot(from.x - room.x, from.z - room.z);
  return point(room.x + (from.x - room.x) * k, room.z + (from.z - room.z) * k);
}

// 直線段兩端加半圓，斜向移動也能滑過轉角。只有已接通的島才可落腳。
const spans = TRAILS.map(({ points }) => points.slice(1).map((b, j) => {
  const a = points[j], dx = b.x - a.x, dz = b.z - a.z;
  return { a, dx, dz, len2: dx * dx + dz * dz };
}));

export function confineHarbor(p: Vec2, stage: number, winch: boolean): void {
  let x = p.x, z = p.z, best = Infinity;
  function near(cx: number, cz: number, r: number) {
    const dx = p.x - cx, dz = p.z - cz;
    const d = Math.hypot(dx, dz);
    if (d <= r) { best = 0; x = p.x; z = p.z; }
    else if (d - r < best) {
      best = d - r;
      x = cx + dx * r / d;
      z = cz + dz * r / d;
    }
  }
  for (let i = 0; i < TRAILS.length; i++) {
    if (!trailOpen(i, stage, winch)) continue;
    const { width } = TRAILS[i];
    for (const island of islandsByTrail[i]) near(island.x, island.z, island.r);
    for (const { a, dx, dz, len2 } of spans[i]) {
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / len2));
      near(a.x + t * dx, a.z + t * dz, width);
    }
    if (!best) return;
  }
  p.x = x;
  p.z = z;
}

const islandsByTrail = TRAILS.map(({ points }) => ISLANDS.filter(island =>
  points.some(p => p.x === island.x && p.z === island.z)));
