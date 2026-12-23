import { MathUtils } from 'three';
import type { PlayerSim } from '../sim/player';
import { T, type SwingKind } from '../tuning';
import { weaponMoves } from './weaponMotion';

// 30 fps。右手揮到身前的幀對齊第一個傷害判定，頓幀時刀刃才會停在目標上。
const slashes = {
  hR: { name: 'SlashRight', start: 17, contact: 21, end: 25, last: 30 },
  hL: { name: 'SlashLeft', start: 5, contact: 9, end: 13, last: 18 },
  v: { name: 'SlashDown', start: 14, contact: 18, end: 22, last: 39 },
} as const satisfies Record<SwingKind, { name: string; start: number; contact: number; end: number; last: number }>;

export const combatClips = new Set<string>(['Roll', 'DaggerStab', ...Object.values(slashes).map(s => s.name)]);

/** 用邏輯時間取樣，攻速、頓幀與連線同步都跟隨玩家狀態。 */
export function combatMotion({ state, t, spec, chargeT, weapon }: Pick<PlayerSim, 'state' | 't' | 'spec' | 'chargeT' | 'weapon'>) {
  if (state === 'dodge') {
    const phase = MathUtils.clamp(t / T.dodge.duration, 0, 1);
    return { name: 'Roll', phase, weight: MathUtils.smoothstep(Math.min(phase, 1 - phase), 0, 0.16) };
  }
  if (state !== 'attack' && state !== 'heavy' && state !== 'charge') return null;
  const moves = weaponMoves[weapon.id];
  const move = state === 'attack' && spec ? moves[spec.swing] : moves.heavy;
  if (move.clip === 'stab') {
    // 收臂待刺 → 伸直命中 → 沿原路抽回。接下一刺前保持屈肘，不回到背刀姿勢。
    const name = 'DaggerStab';
    if (state === 'charge') return { name, phase: 0, weight: 0.82 * MathUtils.smoothstep(t, 0, 0.24) };
    if (!spec) return null;
    const { startup, active, recovery } = spec;
    const wind = startup * 0.35;
    const prep = wind > 0 ? Math.min(1, t / wind) : 1;
    const held = state === 'heavy' ? 0.82 * MathUtils.smoothstep(chargeT, 0, 0.24) : 0;
    const release = t - startup - active;
    const weight = release < 0 ? MathUtils.lerp(held, 1, prep) : 1 - MathUtils.smoothstep(release, 0, recovery || 0.001);
    const hold = Math.min(1 / 60, active * 0.4);
    const phase = t < startup
      ? MathUtils.smoothstep(t, wind, startup)
      : 1 - MathUtils.smoothstep(t - startup, hold, active);
    return { name, phase, weight, prep, stroke: t < startup ? phase - 1 : 1 - phase };
  }
  const { name, start, contact, end, last } = slashes[move.clip];
  const holdFrame = start - 2;
  if (state === 'charge') {
    const lift = MathUtils.smoothstep(t, 0, 0.24);
    return { name, phase: holdFrame * lift / last, weight: 0.82 * lift };
  }
  if (!spec) return null;
  const { startup, active, recovery } = spec;
  const heavy = state === 'heavy';
  const lift = heavy ? MathUtils.smoothstep(chargeT, 0, 0.24) : 0;
  const hammer = weapon.id === 'hammer';
  const wind = startup * (heavy ? 0.38 : hammer ? 0.62 : 0.54);
  // stroke 從蓄勢的 -1 到接觸的 0，再到揮完的 1。刀光和骨架共用這條時間軸。
  if (t < wind) {
    const prep = t / wind;
    const weight = MathUtils.lerp(0.82 * lift, 1, MathUtils.smoothstep(prep, 0, 1));
    return { name, phase: MathUtils.lerp(holdFrame * lift, start, prep) / last, weight, prep, stroke: -1 };
  }
  if (t < startup) {
    const u = (t - wind) / (startup - wind);
    const sweep = hammer || heavy ? u * u : u;
    return { name, phase: MathUtils.lerp(start, contact, sweep) / last, weight: 1, prep: 1, stroke: sweep - 1 };
  }
  const follow = move.accent === 'thrust' ? contact + 0.6 : end;
  if (t < startup + active) {
    // 第一次判定可能落在起始時間後的一個邏輯步內，讓命中頓幀仍停在正前方。
    const hold = Math.min(1 / 60, active * 0.35);
    const u = Math.max(0, t - startup - hold) / (active - hold);
    const stroke = 1 - (1 - u) ** 2;
    return { name, phase: MathUtils.lerp(contact, follow, stroke) / last, weight: 1, prep: 1, stroke };
  }
  const u = recovery > 0 ? MathUtils.clamp((t - startup - active) / recovery, 0, 1) : 1;
  const release = MathUtils.smoothstep(u, hammer ? 0.2 : 0, 1);
  const to = move.accent === 'thrust' ? start : last;
  return { name, phase: MathUtils.lerp(follow, to, release) / last, weight: 1 - MathUtils.smoothstep(u, 0.18, 1), prep: 1, stroke: 1 };
}
