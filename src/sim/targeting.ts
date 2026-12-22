import { dist, type Vec2 } from '../combat/shapes';

// 敵人從多位玩家中選擇目標：嘲諷中（露米盾之型）且在嘲諷範圍內的玩家優先，否則選最近的。

export interface Targetable {
  readonly id: string;
  readonly pos: Vec2;
  readonly alive: boolean;
  readonly taunting: boolean;
}

export function selectTarget<C extends Targetable>(from: Vec2, candidates: readonly C[], range: number, tauntRange: number): C | null {
  let best: C | null = null;
  let bestScore = Infinity;
  for (const c of candidates) {
    if (!c.alive) continue;
    const d = dist(from, c.pos);
    if (d > range) continue;
    const score = c.taunting && d <= tauntRange ? d - 1e6 : d;
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}
