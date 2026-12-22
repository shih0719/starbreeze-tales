import type { AttackSpec, WeaponDef } from '../tuning';

/** 把武器倍率套到招式上，回傳實際使用的招式數值（純函式） */
export function applyWeapon(spec: AttackSpec, w: WeaponDef): AttackSpec {
  const k = 1 / Math.max(0.05, w.speed);
  return {
    ...spec,
    startup: spec.startup * k,
    active: spec.active * k,
    recovery: spec.recovery * k,
    damage: Math.round(spec.damage * w.damage),
    stagger: spec.stagger * w.stagger,
    range: spec.range * w.range,
    arcDeg: Math.min(360, spec.arcDeg * w.arc),
    lunge: spec.lunge * w.lunge,
    hitstop: spec.hitstop * w.hitstop,
    shake: spec.shake * w.shake,
    offset: spec.offset * w.range,
  };
}
