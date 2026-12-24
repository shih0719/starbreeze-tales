// 僅供畫面層使用。稀有度沿用 Treasure.tier，附魔不會改動金屬、寶石或刀光。
export const finishes = [
  { name: '翠葉', dark: 0x163d3d, metal: 0x429a79, rim: 0xc8ede0, trim: 0xc79a5d, light: 0xb4ffdb, trail: 0x12b680, glow: 0x45ffc2,
    seal: '四段翠綠葉弧', detail: '青銅鑲邊配上翠綠星核，命中時葉片旋落。' },
  { name: '霜晶', dark: 0x1b3169, metal: 0x307bd5, rim: 0xe3f9ff, trim: 0x80c9ff, light: 0xe5ffff, trail: 0x1d89f5, glow: 0x59eaff,
    seal: '六角冰晶', detail: '冰晶分岔，藍白流光在命中時碎成晶芒。' },
  { name: '暮星', dark: 0x271942, metal: 0x7443bb, rim: 0xe1bfff, trim: 0xd58ef6, light: 0xffcbff, trail: 0x9644ed, glow: 0xe474ff,
    seal: '八枚紫色菱星', detail: '三枚紫晶繞著暗鋼旋轉，命中時紫星向外旋散。' },
  { name: '曜冠', dark: 0x422642, metal: 0xe78720, rim: 0xfff2b3, trim: 0xffc337, light: 0xfffbd2, trail: 0xf5a519, glow: 0xffda4e,
    seal: '十二道金色日芒', detail: '金翼與日輪環繞星核，揮擊時迸出金色星芒。' },
] as const;
export type Finish = typeof finishes[number];
export function finishFor(tier?: number): Finish | undefined {
  return tier === undefined ? undefined : finishes[tier];
}
