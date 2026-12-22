// 傷害計算（純函式，方便測試）。M0 只處理星碎倍率；之後三維屬性、附魔在這裡接入。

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
