import { T, type CrestId, type EnchantId } from '../tuning';

// 營地介面用的名稱與說明；數字直接取自 tuning，調整數值後說明會跟著變。

export const CREST_ICON: Record<CrestId, string> = { smash: '⛰', whirl: '🌀', dash: '💨', guard: '🛡', starRush: '🌠', windmill: '🎡',
  wave: '🌙', leap: '🦶', gather: '✴', starfall: '☄', swallow: '🕊', uppercut: '⤴' };

export function crestText(id: CrestId): string {
  const c = T.crests[id];
  const total = c.hits.reduce((n, h) => n + h.damage, 0);
  const cd = c.cost > 0 ? `消耗 ${c.cost} 共鳴` : `冷卻 ${c.cooldown} 秒`;
  const element = '會觸發火、冰附魔。';
  switch (id) {
    case 'smash':
      return `蓄力下劈，傷害 ${total}、破防值 ${c.hits[0].stagger}。施放中不會被打斷，也會觸發火、冰附魔。${cd}`;
    case 'whirl':
      return `原地旋轉斬，把周圍雜兵拉過來，最多打 ${c.hits.length} 下。施放中不會被打斷。${cd}`;
    case 'dash':
      return `突進斬，可以穿過敵人，突進中無敵。能取消出招和受傷硬直。${cd}`;
    case 'guard':
      return `架勢持續 ${T.crest.guardWindow} 秒，擋下攻擊後立刻反擊，破防值 ${c.hits[0].stagger}。擋下衝撞會讓對方暈眩。${cd}，成功時剩一半`;
    case 'starRush':
      return `只能對星碎中的敵人使用：從遠處躍向目標，傷害 ${total}。${cd}`;
    case 'windmill':
      return `邊移動邊旋斬，共 ${c.hits.length} 下。施放中不會被打斷。${cd}`;
    case 'wave':
      return `揮出往前飛 ${c.dist} 格的月牙，貫穿沿路敵人，傷害 ${total}。${element}${cd}`;
    case 'leap':
      return `朝移動方向躍出最遠 ${c.dist} 格，落地砸一圈，傷害 ${total}。空中無敵。${element}${cd}`;
    case 'gather':
      return `在前方丟出星核，把周圍雜兵吸成一團後爆開，傷害 ${total}。${element}${cd}`;
    case 'starfall':
      return `周圍連續落下星光 ${c.hits.length} 次，總傷害 ${total}。施放中不會被打斷。${element}${cd}`;
    case 'swallow':
      return `衝出去再折返，來回各打一次，傷害各 ${total}。衝刺中無敵。${element}${cd}`;
    case 'uppercut':
      return `把周圍小怪挑起 ${T.crest.launchTime} 秒不能行動，傷害 ${total}。苔岩像與 Boss 不受影響。${element}${cd}`;
  }
}

export const ENCHANT_NAME: Record<EnchantId, string> = { fire: '火', ice: '冰', thunder: '雷' };
export const ENCHANT_ICON: Record<EnchantId, string> = { fire: '🔥', ice: '❄', thunder: '⚡' };

export function enchantText(id: EnchantId | null): string {
  const e = T.enchants;
  switch (id) {
    case 'fire':
      return `重擊蓄力至一階以上、使用崩山或清群與機動紋章，留下燃燒地帶 ${e.fire.life} 秒，蓄力越滿越大。聯攜技最後一擊會留下大範圍火焰。`;
    case 'ice':
      return `重擊蓄力至一階以上、使用崩山或清群與機動紋章，命中後讓敵人動作變慢 ${e.ice.time} 秒，期間破防值不會下降。聯攜技會冰住整群敵人。`;
    case 'thunder':
      return `完美閃避後 ${e.thunder.window} 秒內，下一擊必定落雷，傷害 ${e.thunder.damage}、破防值 ${e.thunder.stagger}。聯攜技最後一擊也會落雷。`;
    default:
      return '不使用附魔。';
  }
}

/** 聯攜技名稱後面的附魔變化，依露米型態（盾、癒、鋒） */
export const LINK_VARIANT: Record<EnchantId, readonly [string, string, string]> = {
  fire: ['爆炎', '灼花', '隕火'],
  ice: ['冰封', '霜花', '冰槍'],
  thunder: ['麻痺', '雷花', '雷柱'],
};
