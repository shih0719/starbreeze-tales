import type { Vec2 } from '../combat/shapes';
import { clampCircle, type Circle } from './trialMap';

export const LANDING = { x: 0, z: 21, r: 5 };
export const BELLS = ['dusk', 'snow', 'dawn'] as const;
export const FROST_SITES = {
  dusk: { x: -19, z: 0, r: 2, name: '暮色風鈴' },
  snow: { x: 0, z: 0, r: 2, name: '初雪風鈴' },
  dawn: { x: 19, z: 0, r: 2, name: '晨曦風鈴' },
  shrine: { x: 0, z: -20, r: 2.4, name: '霜鈴祭壇' },
};
const [west, center, east, north] = [...BELLS, 'shrine' as const].map(id => ({ ...FROST_SITES[id], r: 6 }));
export const ISLANDS = [LANDING, west, center, east, north];
export const BRIDGES = [
  [LANDING, west], [LANDING, east], [west, center], [east, center], [center, north],
];
export const HALF_WIDTH = 1.65;

// 串接島心的線段向兩側加寬，端點落在島內。取所有島、橋之中最近的可走點。
export function confineFrost(p: Vec2): void {
  let best = Infinity;
  const nearest = { ...p };
  function consider(c: Circle) {
    const q = { ...p };
    clampCircle(q, c);
    const d = Math.hypot(q.x - p.x, q.z - p.z);
    if (d < best) {
      best = d;
      nearest.x = q.x;
      nearest.z = q.z;
    }
  }
  for (const island of ISLANDS) consider(island);
  for (const [a, b] of BRIDGES) {
    const dx = b.x - a.x, dz = b.z - a.z;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz)));
    consider({ x: a.x + dx * t, z: a.z + dz * t, r: HALF_WIDTH });
  }
  p.x = nearest.x;
  p.z = nearest.z;
}
