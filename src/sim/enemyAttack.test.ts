import { describe, expect, it, vi } from 'vitest';
import { PATTERNS } from './enemyAttack';
import type { PracticeMode } from './dummy';
import { NO_INPUT, SIM_DT, SimWorld } from './world';

function setup(mode: PracticeMode, x = 0, z = 2) {
  const world = new SimWorld();
  const p = world.addPlayer('p');
  p.reset(x, z);
  world.lumiOf(p).setForm(2, true);
  const d = world.addDummy(0, 0);
  const run = (n: number) => {
    for (let i = 0; i < n; i++) world.step(SIM_DT, () => NO_INPUT);
  };
  d.practice(mode);
  run(1);
  return { world, p, d, run };
}

describe('training dummy attack patterns', () => {
  it.each(PATTERNS)('%s warns before damage and resets after use', (kind) => {
    const { d, p, run } = setup(kind);
    expect(d.cast?.kind).toBe(kind);
    run(59);
    expect(p.hp).toBe(p.maxHp);
    expect(d.cast?.warning).toBe(true);
    run(120);
    expect(p.hp).toBeLessThan(p.maxHp);
    expect(d.cast).toBeNull();
    expect(d.pos.length()).toBeCloseTo(0);
  });

  it.each(['throw', 'bolt', 'leap'] as const)('%s locks the landing point during windup', (kind) => {
    const { d, p, run } = setup(kind, 3, 4);
    run(40);
    p.pos.set(-3, 0, 4);
    expect(d.cast?.center).toEqual({ x: 3, z: 4 });
    if (kind === 'leap') expect(d.cast!.height).toBeGreaterThan(2);
    run(20);
    if (kind === 'leap') expect(d.pos.x).toBeCloseTo(3);
    expect(p.hp).toBe(p.maxHp);
  });

  it('cross has safe diagonals and hits only once at the overlap', () => {
    const { world, p, run } = setup('cross', 3, 3);
    const other = world.addPlayer('other');
    other.reset(0.85, 0.85);
    const hit = vi.spyOn(other, 'receiveEnemyHit');
    run(90);
    expect(p.hp).toBe(p.maxHp);
    expect(hit).toHaveBeenCalledTimes(1);
  });

  it('fan locks its direction and leaves the back open', () => {
    const { p, run } = setup('fan', 3, 0);
    p.pos.set(-2, 0, 0);
    run(65);
    expect(p.hp).toBe(p.maxHp);
  });

  it('wave reaches 10 units at the original speed and stops short of 11', () => {
    const { world, p, d, run } = setup('wave', 0, 10);
    const outside = world.addPlayer('outside');
    outside.reset(11, 0);
    const miss = vi.spyOn(outside, 'receiveEnemyHit');
    run(141);
    expect(d.cast?.waveRadius).toBeCloseTo(8.96);
    expect(p.hp).toBe(p.maxHp);
    run(15);
    expect(p.hp).toBeLessThan(p.maxHp);
    expect(miss).not.toHaveBeenCalled();
  });

  it('expanding wave has a safe interior and only one contact per player', () => {
    const { p, run } = setup('wave', 0, 7);
    const hit = vi.spyOn(p, 'receiveEnemyHit');
    run(94);
    expect(hit).not.toHaveBeenCalled();
    p.pos.set(0, 0, 1.5);
    run(10);
    expect(hit).not.toHaveBeenCalled();
    p.pos.set(0, 0, 7);
    run(40);
    expect(hit).toHaveBeenCalledTimes(1);
  });

  it('spin pulses repeatedly while a player stays inside', () => {
    const { p, run } = setup('spin');
    const hit = vi.spyOn(p, 'receiveEnemyHit').mockReturnValue('blocked');
    run(180);
    expect(hit).toHaveBeenCalledTimes(4);
  });

  it('a dash cannot hit again after being dodged', () => {
    const { p, run } = setup('dash', 4, 3);
    const hit = vi.spyOn(p, 'receiveEnemyHit').mockReturnValue('dodged');
    run(140);
    expect(hit).toHaveBeenCalledTimes(1);
  });

  it('cycle includes all eight and switching modes cancels a moving attack', () => {
    const { p, d, run } = setup('cycle', 0, 6);
    const order = [];
    for (let i = 0; i < 2700 && order.length < 9; i++) {
      const old = d.cast;
      run(1);
      if (old !== d.cast && old) order.push(old.kind);
    }
    expect(order).toEqual([...PATTERNS, 'cross']);
    d.practice('leap');
    run(45);
    expect(d.pos.z).toBeGreaterThan(0);
    d.practice('off');
    expect(d.cast).toBeNull();
    expect(d.pos.z).toBe(0);
    const hp = p.hp;
    run(360);
    expect(p.hp).toBe(hp);
  });

  it('perfect dodge works during the strike and prevents damage', () => {
    const { p, world, run } = setup('bolt');
    const perfect = vi.fn();
    world.bus.on('perfectDodge', perfect);
    run(58);
    world.step(SIM_DT, () => ({ ...NO_INPUT, dodge: true }));
    run(4);
    expect(p.hp).toBe(p.maxHp);
    expect(perfect).toHaveBeenCalledOnce();
  });
});

