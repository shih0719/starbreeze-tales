import { angleTo, dist } from '../combat/shapes';
import { NO_INPUT, type PlayerInput, type SimWorld } from './world';

// 練習夥伴：由程式操作的第二位玩家，不連線也能檢查多人的畫面與規則。

export const MATE_ID = 'p2';

/** 靠近最近的敵人後輪流普攻、重擊、用紋章與閃避；沒有敵人就跟著隊友 */
export function mateInput(world: SimWorld, id: string): PlayerInput {
  const me = world.players.find((p) => p.id === id);
  if (!me || !me.alive) return NO_INPUT;
  const foes = world.enemies.filter((e) => e.alive).sort((a, b) => dist(me.pos, a.pos) - dist(me.pos, b.pos));
  const foe = foes[0];
  const to = foe ?? world.players.find((p) => p.id !== id && p.alive);
  if (!to) return NO_INPUT;
  const gap = dist(me.pos, to.pos) - to.radius;
  const walk = gap > (foe ? 1.4 : 2.5) ? 1 : 0;
  const a = angleTo(me.pos, to.pos);
  const input: PlayerInput = { ...NO_INPUT, mx: Math.sin(a) * walk, mz: Math.cos(a) * walk };
  if (!foe || gap > 2) return input;
  // 每 8 秒一輪
  const step = Math.round(world.time * 60) % 480;
  return {
    ...input,
    attack: step < 240 && step % 12 === 0,
    heavy: step === 250,
    heavyDown: step >= 250 && step < 320,
    dodge: step === 370,
    skill1: step === 400,
    link: step % 60 === 0,
  };
}
