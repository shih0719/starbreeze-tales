import { MathUtils } from 'three';
import type { PlayerSim } from '../sim/player';
import { T, type SwingKind } from '../tuning';

// 30 fps，幀數以剪輯後的片段起點計。揮刀區間對應判定開始和結束。
const slashes = {
  hR: { name: 'SlashRight', start: 17, end: 25, last: 30 },
  hL: { name: 'SlashLeft', start: 5, end: 13, last: 18 },
  v: { name: 'SlashDown', start: 14, end: 22, last: 39 },
} as const satisfies Record<SwingKind, { name: string; start: number; end: number; last: number }>;

export const combatClips = new Set<string>(['Roll', ...Object.values(slashes).map(s => s.name)]);

/** 用邏輯時間取樣，攻速、頓幀與連線同步都跟隨玩家狀態。 */
export function combatMotion({ state, t, spec }: Pick<PlayerSim, 'state' | 't' | 'spec'>) {
  if (state === 'dodge') {
    const phase = MathUtils.clamp(t / T.dodge.duration, 0, 1);
    return { name: 'Roll', phase, weight: MathUtils.smoothstep(Math.min(phase, 1 - phase), 0, 0.16) };
  }
  if ((state !== 'attack' && state !== 'heavy') || !spec) return null;
  const { name, start, end, last } = slashes[spec.swing];
  const { startup, active, recovery } = spec;
  if (t < startup) {
    const u = t / startup;
    return { name, phase: u * start / last, weight: MathUtils.smoothstep(u, 0, 0.55) };
  }
  if (t < startup + active) {
    return { name, phase: MathUtils.lerp(start, end, (t - startup) / active) / last, weight: 1 };
  }
  const u = recovery > 0 ? MathUtils.clamp((t - startup - active) / recovery, 0, 1) : 1;
  return { name, phase: MathUtils.lerp(end, last, u) / last, weight: 1 - MathUtils.smoothstep(u, 0.18, 1) };
}
