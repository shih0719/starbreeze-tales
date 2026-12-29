// 傷害計算與星碎倍率。

export interface DamageInput {
  damage: number;
  stagger: number;
}

export interface DamageOutput {
  damage: number;
  stagger: number;
}

export function resolveDamage(
  spec: DamageInput,
  targetBroken: boolean,
  breakDamageMul: number,
  weaponBreakBonus = 1,
): DamageOutput {
  return {
    damage: Math.round(spec.damage * (targetBroken ? breakDamageMul * weaponBreakBonus : 1)),
    // 星碎期間不再累積破防值
    stagger: targetBroken ? 0 : spec.stagger,
  };
}
