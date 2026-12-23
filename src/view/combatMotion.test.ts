import { describe, expect, it } from 'vitest';
import { applyWeapon } from '../combat/weapons';
import { T } from '../tuning';
import { combatMotion } from './combatMotion';

describe('緹婭的戰鬥動畫', () => {
  it('四種武器的三段普攻都在判定期間揮刀', () => {
    for (const weapon of T.weapons) {
      T.light.forEach((attack, i) => {
        const spec = applyWeapon(attack, weapon);
        const at = (t: number) => combatMotion({ state: 'attack', spec, t })!;
        const { startup, active, recovery } = spec;
        expect(at(0).weight).toBe(0);
        expect(at(startup).name).toBe(['SlashRight', 'SlashLeft', 'SlashDown'][i]);
        expect(at(startup).weight).toBe(1);
        expect(at(startup + active / 2).phase).toBeCloseTo([21 / 30, 9 / 18, 18 / 39][i]);
        expect(at(startup + active).weight).toBe(1);
        expect(at(startup + active + recovery).weight).toBeCloseTo(0);
      });
    }
  });

  it('每段蓄力釋放後都使用下劈，停在同一邏輯時間時姿勢不變', () => {
    for (const spec of T.heavy.levels) {
      const sample = () => combatMotion({ state: 'heavy', spec, t: spec.startup + spec.active / 2 });
      expect(sample()).toMatchObject({ name: 'SlashDown', weight: 1 });
      expect(sample()).toEqual(sample());
      expect(combatMotion({ state: 'charge', spec, t: 0.2 })).toBeNull();
    }
  });

  it('閃避取消收招後改播前滾翻，時間到就淡出', () => {
    const at = (phase: number) => combatMotion({ state: 'dodge', spec: T.light[0], t: T.dodge.duration * phase });
    expect(at(0)?.weight).toBe(0);
    expect(at(0.5)).toEqual({ name: 'Roll', phase: 0.5, weight: 1 });
    expect(at(1)?.weight).toBe(0);
    expect(combatMotion({ state: 'idle', spec: null, t: 0 })).toBeNull();
  });
});
