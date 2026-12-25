import { T } from '../../tuning';
import type { TrialKind } from '../trial';

// 每張地圖的 Boss 名稱與提示文字。風車試煉和訓練場都是卡隆。

export type MapBossKind = Exclude<TrialKind, 'wind'>;

export interface BossInfo {
  name: string;
  /** 進入第二階段的橫幅 */
  phaseText: string;
  /** 弱點露出的橫幅 */
  openText: string;
  /** 血條旁的提示：平常／弱點露出 */
  hint: string;
  openHint: string;
}

export const BOSS_INFO: Record<TrialKind, BossInfo> = {
  wind: { name: T.boss.name, phaseText: '齒輪暴走！', openText: '核心外露！繞到背後', hint: '破防要打背後的核心', openHint: '核心外露：攻擊背後' },
  dungeon: { name: '沉星墓衛 諾克斯', phaseText: '墓燈全亮！', openText: '墓燈熄滅！全力進攻', hint: '等待墓燈熄滅', openHint: '墓燈熄滅：全力進攻' },
  orbit: { name: '觀星者 阿斯特拉', phaseText: '星軌錯位！', openText: '星核墜落！全力進攻', hint: '等待星核墜落', openHint: '星核墜落：全力進攻' },
  harbor: { name: '赤帆船長 珊瑚錨', phaseText: '怒潮來襲！', openText: '船錨卡住！全力進攻', hint: '等待船錨卡住', openHint: '船錨卡住：全力進攻' },
};
