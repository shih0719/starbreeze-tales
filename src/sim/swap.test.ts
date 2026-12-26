import { expect, it } from 'vitest';
import { EMPTY_LOADOUT, type Loadout } from '../progress/build';
import { NO_INPUT, SIM_DT, SimWorld, type PlayerInput } from './world';

function setup(over: Partial<Loadout> = {}) {
  const world = new SimWorld(3);
  const p = world.addPlayer('p1');
  world.lumiOf(p).setForm(1, true);
  p.setLoadout({ ...EMPTY_LOADOUT, free: ['smash', null, null, null], ...over });
  p.reset(0, 0);
  const tick = (input: Partial<PlayerInput> = {}, steps = 1) => {
    for (let i = 0; i < steps; i++) world.step(SIM_DT, () => ({ ...NO_INPUT, ...input }));
  };
  return { world, p, tick };
}

it('待機時立即切換，紋章跟著換，一秒內不能再切', () => {
  const { p, tick } = setup();
  expect(p.crests).toEqual(['whirl', 'smash']);
  tick({ swap: true });
  expect(p.hand).toBe(1);
  expect(p.crests).toEqual(['smash', null]);
  tick({ swap: true });
  tick({}, 30);
  expect(p.hand).toBe(1);
  tick({}, 40);
  tick({ swap: true });
  expect(p.hand).toBe(0);
});

it('前搖與判定中暫存，進入後搖才換，下一擊從第一段開始', () => {
  const { p, tick } = setup();
  tick({ attack: true });
  tick({}, 5);
  tick({ swap: true });
  expect(p.hand).toBe(0);
  tick({}, 10);
  expect(p.hand).toBe(1);
  expect(p.state).toBe('idle');
  tick({ attack: true });
  expect(p.snap().combo).toBe(0);
});

it('蓄力中切換會取消蓄力', () => {
  const { p, tick } = setup();
  tick({ heavy: true, heavyDown: true });
  tick({ heavyDown: true }, 30);
  tick({ heavyDown: true, swap: true });
  expect(p.state).toBe('idle');
  expect(p.hand).toBe(1);
  expect(p.chargeT).toBe(0);
});

it('閃避、受傷、紋章施放中不切換，按鍵也不留到之後', () => {
  for (const start of ['dodge', 'hurt', 'skill'] as const) {
    const { p, tick } = setup();
    if (start === 'dodge') tick({ dodge: true });
    if (start === 'hurt') p.receiveEnemyHit(5, { x: 0, z: -1 });
    if (start === 'skill') tick({ skill1: true });
    expect(p.state).toBe(start);
    tick({ swap: true });
    tick({}, 90);
    expect(p.hand).toBe(0);
  }
});

it('切換不重置紋章冷卻、星紋、共鳴與雷附魔', () => {
  const { p, tick } = setup();
  tick({ skill1: true });
  tick({}, 120);
  p.blade.marks = 3;
  p.blade.instant = true;
  p.resonance = 40;
  p.thunderT = 4;
  const cd = p.crest.cooldown('whirl');
  expect(cd).toBeGreaterThan(0);
  tick({ swap: true });
  expect(p.crest.cooldown('whirl')).toBeCloseTo(cd - SIM_DT);
  expect([p.blade.marks, p.blade.instant, p.resonance]).toEqual([3, true, 40]);
  expect(p.thunderT).toBeGreaterThan(3.9);
});

it('生命依比例換算，重置與重新套用配置回到主手', () => {
  const { p, tick } = setup();
  p.hp = p.maxHp / 2;
  tick({ swap: true });
  expect(p.hp / p.maxHp).toBeCloseTo(0.5);
  p.reset();
  expect(p.hand).toBe(0);
  tick({ swap: true });
  p.setLoadout(p.loadout);
  expect(p.hand).toBe(0);
});
