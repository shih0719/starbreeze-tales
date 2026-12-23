import { describe, expect, it } from 'vitest';
import { applyWeapon } from '../combat/weapons';
import { T } from '../tuning';
import { combatMotion } from './combatMotion';
import { WeaponAccent } from './weaponAccent';
import { weaponMoves } from './weaponMotion';

const clips = {
  greatsword: ['SlashRight', 'SlashLeft', 'SlashDown', 'SlashRight'],
  hammer: ['SlashDown', 'SlashLeft', 'SlashDown', 'SlashDown'],
  longsword: ['SlashRight', 'SlashLeft', 'SlashDown', 'SlashDown'],
  dagger: ['DaggerStab', 'DaggerStab', 'DaggerStab', 'DaggerStab'],
};
const contact: Record<string, number> = { SlashRight: 21 / 30, SlashLeft: 9 / 18, SlashDown: 18 / 39, DaggerStab: 1 };

describe('緹婭的戰鬥動畫', () => {
  it('四種武器的三段普攻都在判定期間揮刀', () => {
    for (const weapon of T.weapons) {
      T.light.forEach((attack, i) => {
        const spec = applyWeapon(attack, weapon);
        const at = (t: number) => combatMotion({ state: 'attack', spec, t, weapon, chargeT: 0 })!;
        const { startup, active, recovery } = spec;
        expect(at(0).weight).toBe(0);
        const name = clips[weapon.id][i];
        expect(at(startup).name).toBe(name);
        expect(at(startup).weight).toBe(1);
        expect(at(startup).phase).toBeCloseTo(contact[name]);
        expect(at(startup + 0.01).phase).toBeCloseTo(contact[name]);
        if (name === 'DaggerStab') {
          expect(at(startup * 0.5).phase).toBeLessThan(contact[name]);
          expect(at(startup + active / 2).phase).toBeLessThan(contact[name]);
          expect(at(startup + active).phase).toBeCloseTo(0);
        } else expect(at(startup + active / 2).phase).toBeGreaterThan(contact[name]);
        expect(at(startup + active).weight).toBe(1);
        expect(at(startup + active + recovery).weight).toBeCloseTo(0);
      });
    }
  });

  it.each(T.weapons)('$name 的三階重擊從蓄力姿勢接續，命中頓幀時姿勢不變', (weapon) => {
    for (const [i, base] of T.heavy.levels.entries()) {
      const spec = applyWeapon(base, weapon);
      const chargeT = [0.08, 0.6, 1.3][i];
      const held = combatMotion({ state: 'charge', weapon, spec: null, t: chargeT, chargeT })!;
      const at = (t: number) => combatMotion({ state: 'heavy', weapon, spec, t, chargeT })!;
      expect(at(0)).toMatchObject(held);
      const name = clips[weapon.id][3];
      expect(at(spec.startup)).toMatchObject({ name, weight: 1, stroke: 0, phase: contact[name] });
      expect(at(spec.startup)).toEqual(at(spec.startup + 0.01));
    }
  });

  it('換武器與切換招式時只顯示目前的特效，收招後消失', () => {
    const fx = new WeaponAccent();
    for (const weapon of T.weapons) {
      for (const base of [...T.light, ...T.heavy.levels]) {
        const heavy = T.heavy.levels.includes(base);
        const spec = applyWeapon(base, weapon);
        const move = weaponMoves[weapon.id][heavy ? 'heavy' : spec.swing];
        fx.show(move, spec, -0.01, move.color, heavy);
        expect(fx.visible).toBe(false);
        fx.show(move, spec, 0, move.color, heavy);
        expect(fx.visible).toBe(true);
        const visible = fx.children.filter(o => o.visible);
        expect(visible).toHaveLength({ wind: 1, ground: 9, edge: 2, thrust: 4, stab: 2 }[move.accent]);
        fx.show(move, spec, spec.active + spec.recovery, move.color, heavy);
        expect(fx.visible).toBe(false);
      }
    }
  });

  it('閃避取消收招後改播前滾翻，時間到就淡出', () => {
    const player = { weapon: T.weapons[0], chargeT: 0 };
    const at = (phase: number) => combatMotion({ ...player, state: 'dodge', spec: T.light[0], t: T.dodge.duration * phase });
    expect(at(0)?.weight).toBe(0);
    expect(at(0.5)).toEqual({ name: 'Roll', phase: 0.5, weight: 1 });
    expect(at(1)?.weight).toBe(0);
    expect(combatMotion({ ...player, state: 'idle', spec: null, t: 0 })).toBeNull();
  });
});
