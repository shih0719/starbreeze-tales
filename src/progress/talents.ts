export const paths = [
  { name: '破軍', nodes: ['vigor', 'focus', 'crush', 'brace', 'quake', 'breaker'] },
  { name: '疾風', nodes: ['stride', 'haste', 'chain', 'chase', 'echo', 'dance'] },
  { name: '劍心', nodes: ['sense', 'backstab', 'counter', 'calm', 'phantom', 'trance'] },
] as const;

export type Talent = typeof paths[number]['nodes'][number];
export type Tree = Partial<Record<Talent, number>>;
export const talentInfo: Record<Talent, [string, string]> = {
  vigor: ['強健體魄', '最大生命 +4／7／10%。'],
  focus: ['凝聚力量', '蓄力速度 +8／14／20%。'],
  crush: ['破甲重擊', '重擊失衡值 +10／18／25%。滿級攻擊星碎目標有 30% 機率暴擊。'],
  brace: ['不動如山', '蓄力期間減傷 10／20／30%。'],
  quake: ['大地震顫', '滿蓄力命中時震波造成 12／24／36 基礎傷害，冷卻 1 秒。'],
  breaker: ['破軍之魂', '造成星碎後，下次重擊立即滿蓄力。'],
  stride: ['輕盈步伐', '移速 +4／7／10%，含蓄力移動。滿級可在受傷硬直中閃避，受傷無敵延長 0.4 秒。'],
  haste: ['迅捷劍術', '普攻速度 +4／8／12%。'],
  chain: ['連擊心得', '每次直接命中增傷 1／2／3%，最多五層，2 秒未命中歸零。'],
  chase: ['乘風追擊', '閃避後首次普攻突進距離 +0.4／0.8／1.2。滿級露米切換冷卻縮短 3 秒。'],
  echo: ['劍影', '第三段普攻命中時，殘影追加 8／16／24 基礎傷害，冷卻 0.6 秒。'],
  dance: ['無盡劍舞', '第三段普攻後可接第四段旋斬與第五段落星劈。'],
  sense: ['敏銳直覺', '完美閃避窗口延長 15／30／45 毫秒。滿級完美閃避回復 12 生命。'],
  backstab: ['洞悉弱點', '背後直接攻擊增傷 8／14／20%。'],
  counter: ['反擊本能', '完美閃避後 2／4／6 秒內下一次直接命中必定暴擊。'],
  calm: ['靜心', '完美閃避額外獲得 4／8／12 共鳴。滿級可儲存兩次聯攜。'],
  phantom: ['瞬影', '完美閃避時殘影攻擊周圍敵人，造成 12／24／36 基礎傷害，冷卻 1 秒。'],
  trance: ['無我境界', '完美閃避立即補滿星紋，3 秒內普攻速度 +20%。'],
};

export const maxTalents = 30;
export const xpPerLevel = 100;
export const levelFor = (experience: number) => Math.min(maxTalents, 1 + Math.floor(Math.max(0,experience) / xpPerLevel));
export function progressText(experience: number) {
  const level = levelFor(experience);
  return 'Lv.' + level + (level === maxTalents ? ' 滿級' : '　經驗 ' + experience % xpPerLevel + '／' + xpPerLevel);
}
export const spent = (tree: Tree) => Object.values(tree).reduce((sum, rank) => sum + rank, 0);
export const pathCost = (tree: Tree, nodes: readonly Talent[]) => nodes.reduce((s, id) => s + (tree[id] ?? 0), 0);

// 存檔、營地與連線共用驗證，退點也需保留前置節點。
export function treeError(tree: Tree, budget: number): string {
  let cores = 0;
  for (const { nodes } of paths) {
    for (const [i, id] of nodes.entries()) {
      const rank = tree[id];
      if (rank === undefined) continue;
      const core = i === 5;
      if (!Number.isInteger(rank) || rank < 1 || rank > (core ? 1 : 3)) return '已達等級上限';
      if (i && !tree[nodes[i - 1]]) return '前一個節點至少需 1 點';
      if (core && pathCost(tree, nodes) - rank < 10) return '此分支需先投入 10 點';
      if (core && ++cores > 1) return '只能啟用一個核心，請先退回原核心';
    }
  }
  return spent(tree) > budget ? '技能點不足' : '';
}

export function validTree(raw: unknown, budget = maxTalents): raw is Tree {
  return !!raw && typeof raw === 'object' && !Array.isArray(raw)
    && Object.keys(raw).every(k => Object.hasOwn(talentInfo, k))
    && !treeError(raw, budget);
}
// 本機讀檔可保留合法的分支，網路輸入仍須整份通過 validTree。
export function recoverTree(raw: unknown, budget: number): Tree | undefined {
  if (validTree(raw,budget)) return {...raw};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  const tree: Tree = {};
  for (const {nodes} of paths) {
    for (const id of nodes) {
      const rank = (raw as Tree)[id];
      if (!rank || !Number.isInteger(rank) || rank < 1 || rank > 3) break;
      const next = Math.min(rank, budget - spent(tree));
      if (!next || treeError({...tree,[id]:next},budget)) break;
      tree[id] = next;
    }
  }
  return spent(tree) ? tree : undefined;
}
