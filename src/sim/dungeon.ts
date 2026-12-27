import type { Vec2 } from '../combat/shapes';
import type { Circle, Rect } from './trialMap';

// 北為 -Z。石磚邊長 2，所有地板邊緣都對齊磚縫，場景與小地圖直接使用 floors。
export const HALL_HALF = 4;
export const GUARD_HALLS = 3;
const EDGE = 0.6;

export interface Fork {
  split: Vec2;
  join: Vec2;
  /** 兩條折線都包含分流與匯流點，依序為西、東。 */
  paths: [Vec2[], Vec2[]];
  longSide: 0 | 1;
}

export interface Dungeon {
  seed: number;
  start: Vec2;
  floors: Rect[];
  forks: Fork[];
  springs: Circle[];
  /** 路上冒怪點：[段][第幾批] = 西、東支路各一點。 */
  roams: [Vec2, Vec2][][];
  /** 前三間為守衛廳，最後一間為 Boss 房。半徑是戰鬥時的活動範圍。 */
  rooms: Circle[];
}

/** 一次開局只用一個亂數。每段取八個位元，訪客可從同一個種子重建整座地宮。 */
export function generateDungeon(seed: number): Dungeon {
  const start = { x: 0, z: 0 };
  const floors: Rect[] = [{ ...start, hx: 6, hz: 6 }];
  const forks: Fork[] = [];
  const springs: Circle[] = [];
  const rooms: Circle[] = [];
  const roams: [Vec2, Vec2][][] = [];

  function corridor(a: Vec2, b: Vec2): void {
    floors.push({
      x: (a.x + b.x) / 2, z: (a.z + b.z) / 2,
      hx: Math.abs(a.x - b.x) / 2 + HALL_HALF, hz: Math.abs(a.z - b.z) / 2 + HALL_HALF,
    });
  }

  function chamber(from: Vec2, distance: number, half: number): Circle {
    const room = { x: from.x, z: from.z - distance, r: half - 1 };
    corridor(from, room);
    floors.push({ x: room.x, z: room.z, hx: half, hz: half });
    rooms.push(room);
    return room;
  }

  /** 沿折線走到全長的 f 倍處 */
  function along(points: Vec2[], f: number): Vec2 {
    const lengths = points.slice(1).map((b, i) => Math.hypot(b.x - points[i].x, b.z - points[i].z));
    let left = f * lengths.reduce((a, b) => a + b, 0);
    let i = 0;
    while (left > lengths[i]) left -= lengths[i++];
    const a = points[i], b = points[i + 1], k = left / lengths[i];
    return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k };
  }

  let previous = start;
  for (let i = 0; i < GUARD_HALLS; i++) {
    const bits = (seed >>> (8 * i)) & 255;
    const split = { x: previous.x, z: previous.z - (i === 0 ? 16 : 24) };
    const join = {
      x: split.x + (bits & 1 ? -1 : 1) * (bits & 2 ? 8 : 4),
      z: split.z - 40 - 4 * ((bits >> 2) & 3),
    };
    corridor(previous, split);
    const longSide = bits & 16 ? 1 : 0;
    // 每條支路只往北或橫移。轉角始終在分流、匯流點同一側，兩路不會意外交叉。
    function path(side: 0 | 1): Vec2[] {
      const sign = side === 0 ? -1 : 1;
      const long = side === longSide;
      const reach = long ? (bits & 32 ? 30 : 26) : (bits & 64 ? 18 : 14);
      const outer = sign * (Math.max(sign * split.x, sign * join.x) + reach);
      const bend = long ? 12 : i % 2 ? 6 : 0;
      const inner = outer - sign * bend;
      const x1 = bits & 128 ? outer : inner;
      const x2 = bits & 128 ? inner : outer;
      const points = [split, { x: x1, z: split.z }];
      if (bend) {
        const z = (split.z + join.z) / 2;
        points.push({ x: x1, z }, { x: x2, z });
        if (long) springs.push({ x: (x1 + x2) / 2, z, r: 2.2 });
      }
      points.push({ x: x2, z: join.z }, join);
      for (let j = 1; j < points.length; j++) corridor(points[j - 1], points[j]);
      return points;
    }
    const paths: [Vec2[], Vec2[]] = [path(0), path(1)];
    forks.push({ split, join, paths, longSide });
    // 前後半段各一批，位置隨種子變動
    roams.push([0, 1].map((batch) => {
      const [west, east] = paths.map((p, side) => {
        const roll = (Math.imul(seed + 1, 0x9e3779b1) >>> (8 * batch + 4 * side)) & 15;
        return along(p, 0.15 + 0.45 * batch + 0.25 * roll / 15);
      });
      return [west, east] as [Vec2, Vec2];
    }));
    previous = chamber(join, 22, i === GUARD_HALLS - 1 ? 12 : 10);
  }
  chamber(previous, 48, 16);
  return { seed, start, floors, forks, springs, roams, rooms };
}

/** 貼著石牆滑動，未清空的守衛廳北門不可穿越。 */
export function confineDungeon(p: Vec2, map: Dungeon, stage: number): void {
  const room = map.rooms[stage];
  p.z = Math.max(p.z, room.z - room.r);
  let x = p.x, z = p.z, best = Infinity;
  for (const f of map.floors) {
    const dx = Math.max(0, Math.abs(p.x - f.x) - f.hx + EDGE);
    const dz = Math.max(0, Math.abs(p.z - f.z) - f.hz + EDGE);
    if (dx === 0 && dz === 0) return;
    const d = dx * dx + dz * dz;
    if (d >= best) continue;
    best = d;
    x = p.x - Math.sign(p.x - f.x) * dx;
    z = p.z - Math.sign(p.z - f.z) * dz;
  }
  p.x = x;
  p.z = z;
}
