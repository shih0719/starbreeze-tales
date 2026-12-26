import { expect, it } from 'vitest';
import { FROST_SITES, LANDING } from './frost';
import { inCircle } from './trialMap';
import { NO_INPUT, SIM_DT, SimWorld } from './world';

it.each(['dusk', 'dawn'] as const)('從南島按住斜方向鍵可抵達 %s 風鈴並原路回島', (id) => {
  const bell = FROST_SITES[id];
  const world = new SimWorld();
  const player = world.addPlayer('p1');
  world.startTraining();
  world.forest.start([], 'frost');
  // 鍵盤只能走 45 度斜線，不能精確沿橋心前進。
  for (const direction of [1, -1]) {
    const target = direction === 1 ? bell : LANDING;
    const mx = Math.sign(bell.x) * direction * Math.SQRT1_2;
    const mz = -direction * Math.SQRT1_2;
    for (let frame = 0; frame < 600 && !inCircle(player.pos, target); frame++) {
      world.step(SIM_DT, () => ({ ...NO_INPUT, mx, mz }));
    }
    expect(inCircle(player.pos, target)).toBe(true);
    expect(world.forest.found.has(id)).toBe(true);
  }
});
