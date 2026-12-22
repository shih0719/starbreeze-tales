import { describe, expect, it } from 'vitest';
import { angleDiff, circleHit, sectorHit } from './shapes';
import { StaggerMeter } from './stagger';
import { resolveDamage } from './damage';

describe('shapes', () => {
  it('angleDiff wraps around', () => {
    expect(angleDiff(Math.PI - 0.1, -Math.PI + 0.1)).toBeCloseTo(-0.2);
    expect(angleDiff(0.5, 0.2)).toBeCloseTo(0.3);
  });

  it('sector hits target in front, misses behind', () => {
    const o = { x: 0, z: 0 };
    expect(sectorHit(o, 0, 2, 90, { x: 0, z: 1.5 }, 0.3)).toBe(true);
    expect(sectorHit(o, 0, 2, 90, { x: 0, z: -1.5 }, 0.3)).toBe(false);
    expect(sectorHit(o, 0, 2, 90, { x: 0, z: 2.6 }, 0.3)).toBe(false);
  });

  it('sector edge is padded by target radius', () => {
    const o = { x: 0, z: 0 };
    // 目標中心在 50° 方向（扇形半角 45°），半徑讓它擦到邊
    const p = { x: Math.sin(50 * Math.PI / 180) * 1.5, z: Math.cos(50 * Math.PI / 180) * 1.5 };
    expect(sectorHit(o, 0, 2, 90, p, 0.0)).toBe(false);
    expect(sectorHit(o, 0, 2, 90, p, 0.3)).toBe(true);
  });

  it('circle hit includes both radii', () => {
    expect(circleHit({ x: 0, z: 0 }, 1, { x: 1.4, z: 0 }, 0.5)).toBe(true);
    expect(circleHit({ x: 0, z: 0 }, 1, { x: 1.6, z: 0 }, 0.5)).toBe(false);
  });
});

describe('stagger', () => {
  const cfg = { max: 100, breakDuration: 5, decayDelay: 2, decayRate: 10 };

  it('breaks when full and recovers after duration', () => {
    const s = new StaggerMeter(cfg);
    expect(s.add(60)).toBe(false);
    expect(s.add(40)).toBe(true);
    expect(s.broken).toBe(true);
    expect(s.add(50)).toBe(false); // 星碎期間不再累積
    s.update(5.01);
    expect(s.broken).toBe(false);
    expect(s.value).toBe(0);
  });

  it('break extension is capped per break', () => {
    const s = new StaggerMeter(cfg);
    expect(s.extend(1, 2)).toBe(0); // 未星碎時不延長
    s.add(100);
    expect(s.extend(1.5, 2)).toBe(1.5);
    expect(s.extend(1.5, 2)).toBeCloseTo(0.5);
    expect(s.breakTimer).toBeCloseTo(7);
    s.update(7.01);
    s.add(100);
    expect(s.extend(1, 2)).toBe(1); // 新的星碎重新計算
  });

  it('hold pauses the break countdown without using the extend cap', () => {
    const s = new StaggerMeter(cfg);
    s.add(100);
    s.hold(1.2);
    expect(s.breakTimer).toBeCloseTo(6.2);
    expect(s.extend(2, 2)).toBe(2);
  });

  it('decays only after delay', () => {
    const s = new StaggerMeter(cfg);
    s.add(50);
    s.update(1.9);
    expect(s.value).toBe(50);
    s.update(1.0);
    expect(s.value).toBeLessThan(50);
  });
});

describe('damage', () => {
  it('applies weapon break bonus only on broken targets', () => {
    expect(resolveDamage({ damage: 20, stagger: 10 }, false, 1.5, 1.6).damage).toBe(20);
    expect(resolveDamage({ damage: 20, stagger: 10 }, true, 1.5, 1.6).damage).toBe(48);
  });

  it('applies break multiplier and stops stagger while broken', () => {
    expect(resolveDamage({ damage: 20, stagger: 10 }, false, 1.5)).toEqual({ damage: 20, stagger: 10 });
    expect(resolveDamage({ damage: 20, stagger: 10 }, true, 1.5)).toEqual({ damage: 30, stagger: 0 });
  });
});

import { applyWeapon } from './weapons';
import { T } from '../tuning';

describe('weapons', () => {
  const base = T.light[0];
  const byId = (id: string) => T.weapons.find((w) => w.id === id)!;
  const cycle = (s: typeof base) => s.startup + s.active + s.recovery;

  it('hammer is slower, dagger is fastest', () => {
    const h = cycle(applyWeapon(base, byId('hammer')));
    const l = cycle(applyWeapon(base, byId('longsword')));
    const d = cycle(applyWeapon(base, byId('dagger')));
    const g = cycle(applyWeapon(base, byId('greatsword')));
    expect(h).toBeGreaterThan(g);
    expect(l).toBeLessThan(g);
    expect(d).toBeLessThan(l);
  });

  it('keeps light-combo DPS within 15% of the greatsword', () => {
    const dps = (id: string) => {
      const specs = T.light.map((s) => applyWeapon(s, byId(id)));
      return specs.reduce((a, s) => a + s.damage, 0) / specs.reduce((a, s) => a + cycle(s), 0);
    };
    const ref = dps('greatsword');
    for (const id of ['hammer', 'longsword', 'dagger']) {
      expect(Math.abs(dps(id) / ref - 1)).toBeLessThan(0.15);
    }
  });
});
