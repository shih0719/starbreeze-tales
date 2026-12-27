import type { Vec2 } from '../combat/shapes';
import type { Circle, Rect } from './trialMap';

// 北為 -Z。石磚邊長 2，所有地板邊緣都對齊磚縫，場景與小地圖直接使用 floors。
export const HALL_HALF = 4;
export const GUARD_HALLS = 5;
/** 伏兵廣場封鎖時的活動半徑 */
export const AMBUSH_R = 9;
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
  /** 每段的伏兵廣場，依序為西、東。 */
  ambushes: [Circle, Circle][];
  /** 前五間為守衛廳，最後一間為 Boss 房。半徑是戰鬥時的活動範圍。 */
  rooms: Circle[];
}

/** 一次開局只用一個亂數。24 位元切成五個重疊的 8 位元窗口，訪客可從同一個種子重建整座地宮。 */
export function generateDungeon(seed: number): Dungeon {
  const start = { x: 0, z: 0 };
  const floors: Rect[] = [{ ...start, hx: 6, hz: 6 }];
  const forks: Fork[] = [];
  const springs: Circle[] = [];
  const rooms: Circle[] = [];
  const ambushes: [Circle, Circle][] = [];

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

  function plaza(x: number, z: number): Circle {
    floors.push({ x, z, hx: AMBUSH_R + 1, hz: AMBUSH_R + 1 });
    return { x, z, r: AMBUSH_R };
  }

  let previous = start;
  for (let i = 0; i < GUARD_HALLS; i++) {
    const bits = (seed >>> (4 * i)) & 255;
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
    // 廣場放在匯流前最後一段直路上，走哪條都會經過
    const [west, east] = paths.map((p) => plaza(p[p.length - 2].x, join.z + 12));
    ambushes.push([west, east]);
    previous = chamber(join, 22, i === GUARD_HALLS - 1 ? 12 : 10);
  }
  chamber(previous, 48, 16);
  return { seed, start, floors, forks, springs, ambushes, rooms };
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
