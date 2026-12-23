import type { Tree } from './talents';
import { T, type CrestId, type EnchantId, type StatId } from '../tuning';

// 一套配置（武器 ＋ 紋章 ×2 ＋ 附魔 ＋ 三維配點）與它換算出的能力。
// 全部是純資料與純函式：可以存檔，之後多人連線也能直接傳送。

export const CREST_IDS: readonly CrestId[] = ['smash', 'whirl', 'dash', 'guard', 'starRush', 'windmill'];
export const ENCHANT_IDS: readonly EnchantId[] = ['fire', 'ice', 'thunder'];
export const STAT_IDS: readonly StatId[] = ['edge', 'grit', 'star'];

export interface Loadout {
  weapon: number;
  talents?: Tree;
  crests: [CrestId | null, CrestId | null];
  enchant: EnchantId | null;
  points: Record<StatId, number>;
}

export const EMPTY_LOADOUT: Readonly<Loadout> = { weapon: 0, crests: [null, null], enchant: null, points: { edge: 0, grit: 0, star: 0 } };

export const cloneLoadout = (l: Loadout): Loadout => ({ weapon: l.weapon, ...(l.talents && { talents: { ...l.talents } }), crests: [...l.crests], enchant: l.enchant, points: { ...l.points } });

export const pointsUsed = (l: Loadout): number => STAT_IDS.reduce((n, id) => n + l.points[id], 0);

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
