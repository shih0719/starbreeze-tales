import type { Tree } from './talents';
import { equipmentBonus, type Equipment } from './equipment';
import { applyWeapon } from '../combat/weapons';
import { copyItem, treasureBonus, weaponFor, type Treasure } from './smith';
import { T, type AttackSpec, type CrestId, type EnchantId, type StatId } from '../tuning';

// 一套配置（武器、裝備、紋章、附魔、三維、被動）與它換算出的能力。
// 全部是純資料與純函式：可以存檔，之後多人連線也能直接傳送。

export const CREST_IDS: readonly CrestId[] = ['smash', 'whirl', 'dash', 'guard', 'wave', 'leap', 'gather', 'starfall', 'swallow', 'uppercut', 'starRush', 'windmill'];
export const ENCHANT_IDS: readonly EnchantId[] = ['fire', 'ice', 'thunder'];
export const STAT_IDS: readonly StatId[] = ['edge', 'grit', 'star'];

export interface Hand {
  weapon: number;
  forged?: Treasure;
}

export type CrestPair = [CrestId, CrestId | null];

export interface Loadout {
  /** 主手、副手；類型必須不同 */
  hands: [Hand, Hand];
  /** 各武器類型的 I 格 */
  free: (CrestId | null)[];
  talents?: Tree;
  equipment?: Equipment;
  relic?: Treasure;
  enchant: EnchantId | null;
  points: Record<StatId, number>;
}

export const defaultHands = (main: number): [Hand, Hand] => [{ weapon: main }, { weapon: main === 0 ? 1 : 0 }];

export const EMPTY_LOADOUT: Readonly<Loadout> = {
  hands: defaultHands(0), free: [null, null, null, null], enchant: null, points: { edge: 0, grit: 0, star: 0 },
};

export const crestsOf = (l: Loadout, hand: 0 | 1): CrestPair => {
  const w = l.hands[hand].weapon;
  return [T.weapons[w].crest, l.free[w] ?? null];
};

const copyHand = (h: Hand): Hand => ({ weapon: h.weapon, ...(h.forged && { forged: copyItem(h.forged) }) });

export const cloneLoadout = (l: Loadout): Loadout => ({
  hands: [copyHand(l.hands[0]), copyHand(l.hands[1])], free: [...l.free],
  ...(l.talents && { talents: { ...l.talents } }),
  ...(l.equipment && { equipment: l.equipment.map(p => p && { ...p }) }),
  ...(l.relic && { relic: copyItem(l.relic) }),
  enchant: l.enchant, points: { ...l.points },
});

/** 營地與模擬共用同一份常駐能力，條件式傷害在出招時才套用。 */
export function loadoutStats(l: Loadout, hand: 0 | 1 = 0) {
  const s = deriveStats(l.points);
  const b = equipmentBonus(l.equipment);
  const extra = treasureBonus(l.hands[hand].forged, l.relic);
  for (const key of Object.keys(extra) as (keyof typeof extra)[]) b[key] += extra[key];
  s.damageMul += b.power / 100;
  s.staggerMul += b.impact / 100;
  s.maxHp = Math.round((s.maxHp + b.hp) * [1, 1.04, 1.07, 1.10][l.talents?.vigor ?? 0]);
  s.perfectBonus += (l.talents?.sense ?? 0) * 0.015 + b.window / 1000;
  s.dodgeHeal += b.heal;
  s.cooldownMul -= b.haste / 100;
  s.resonanceMul += b.charge / 100;
  return { ...s, heavyMul: 1 + b.heavy / 100, linkMul: 1 + b.link / 100 };
}

export const pointsUsed = (l: Loadout): number => STAT_IDS.reduce((n, id) => n + l.points[id], 0);

export function applyPower(spec: AttackSpec, stats: BuildStats, boost = 1): AttackSpec {
  return { ...spec, damage: Math.round(spec.damage * stats.damageMul * boost), stagger: spec.stagger * stats.staggerMul };
}

export function applyHeavy(spec: AttackSpec, crush: number, empowered: boolean, fullMultiplier: number): AttackSpec {
  const marked = Math.round(spec.damage * (empowered ? 1.5 : 1));
  return { ...spec, damage: Math.round(marked * fullMultiplier), stagger: spec.stagger * [1, 1.1, 1.18, 1.25][crush] };
}

/** 不含條件增益、星紋、額外震波或敵方狀態的單次直接命中。 */
export function attackPreview(l: Loadout, stats = loadoutStats(l), hand: 0 | 1 = 0) {
  const scale = (spec: AttackSpec) => applyPower(applyWeapon(spec, weaponFor(l.hands[hand])), stats);
  return {
    light: scale(T.light[0]),
    heavy: applyHeavy(scale(T.heavy.levels[2]), l.talents?.crush ?? 0, false, stats.heavyMul),
  };
}

/** 配點換算出的能力 */
export interface BuildStats {
  damageMul: number;
  staggerMul: number;
  maxHp: number;
  /** 完美閃避窗口增加的秒數 */
  perfectBonus: number;
  cooldownMul: number;
  resonanceMul: number;
  maxResonance: number;
  /** 露米切換冷卻減少的秒數 */
  lumiCut: number;
  /** 鋒 5：蓄力重擊附帶衝擊波 */
  shock: boolean;
  /** 鋒 10：對星碎中的敵人有機率暴擊 */
  crit: boolean;
  /** 韌 5：完美閃避回復的 HP */
  dodgeHeal: number;
  /** 韌 10：受傷硬直中可以閃避，受傷後的無敵也更長 */
  tech: boolean;
}

export function deriveStats(points: Record<StatId, number>): BuildStats {
  const { edge, grit, star } = T.stats;
  const [t1, t2] = T.growth.tiers;
  return {
    damageMul: 1 + points.edge * edge.damage,
    staggerMul: 1 + points.edge * edge.stagger,
    shock: points.edge >= t1,
    crit: points.edge >= t2,
    maxHp: T.player.maxHp + points.grit * grit.hp,
    perfectBonus: points.grit * grit.window,
    dodgeHeal: points.grit >= t1 ? grit.dodgeHeal : 0,
    tech: points.grit >= t2,
    cooldownMul: 1 - points.star * star.cooldown,
    resonanceMul: 1 + points.star * star.resonance,
    lumiCut: points.star >= t1 ? star.lumiCut : 0,
    maxResonance: 100 * (points.star >= t2 ? star.linkStock : 1),
  };
}
