import type { Vec2 } from '../../combat/shapes';
import type { MobKind } from '../enemy';
import { T, type MobDef } from '../../tuning';

export const SAFE_TRAIL_Z = 42;
export const species = {
  slime: { base: 'brute', name: '草原史萊姆', hp: 45, speed: 2.2, reach: 4.5, radius: .48, damage: 6 },
  wolf: { base: 'charger', name: '森林狼', hp: 70, speed: 4.1, reach: 5, radius: .52, damage: 10 },
  cap: { base: 'shooter', name: '月傘菇精', hp: 55, speed: 2.6, reach: 7, radius: .45, damage: 4 },
  sprite: { base: 'shooter', name: '水晶精靈', hp: 65, speed: 3, reach: 9, radius: .45, damage: 8 },
  tree: { base: 'brute', name: '腐化樹人', hp: 150, speed: 2, reach: 6, radius: .8, damage: 16 },
} as const;
export type Species = keyof typeof species;
export const elites = { silverfang: '銀牙狼王', mother: '劇毒菇母', sentinel: '晶簇守衛' };
export const minis = { parasol: '巨型月傘菇', golem: '水晶魔像' };
export type Mini = keyof typeof minis;
export type Elite = keyof typeof elites;
export const bosses = { guardian:'腐化森林守護者', fenris:'星蝕狼王・芬里斯' };
export type Major = keyof typeof bosses;
export const difficulties = {normal:'普通',hard:'困難',nightmare:'噩夢'};
export const levels = Object.keys(difficulties) as Difficulty[];
export function unlocked(wins: readonly string[], level: Difficulty) {
  return level === 'normal' || wins.includes(levels[levels.indexOf(level)-1] + '/guardian');
}
export type Difficulty = 'normal' | 'hard' | 'nightmare';
export const strongholds: Record<string, string> = {
  fungi: '月傘菇林', ruins: '遺跡營地', mine: '礦窟',
};
export interface Spawn extends Vec2 {
  id: string;
  species: Species;
  side: number;
  elite?: Elite;
  mini?: Mini;
  major?: Major;
  post?: string;
  source?: 'summon' | 'split';
}

export function stats(key: Species): MobDef {
  const s = species[key];
  const base: MobKind = s.base;
  const d = T.mobs[base];
  const soft = key === 'slime' ? T.mobs.charger : d;
  const telegraph = key === 'cap' ? 1.15 : d.telegraph;
  return {
    ...d, name: s.name, maxHp: s.hp, radius: s.radius, moveSpeed: s.speed, attackRange: s.reach,
    damage: s.damage, stagger: soft.stagger, knockbackTaken: soft.knockbackTaken, flinchAt: soft.flinchAt,
    keepDist: key === 'cap' ? 5 : d.keepDist,
    attackRadius: key === 'slime' ? 1.45 : key === 'cap' ? 2 : d.attackRadius,
    telegraph, aimLock: telegraph,
    recovery: key === 'tree' ? 1.6 : d.recovery,
  };
}

// 地點與個體代號固定，增刪或重排名冊不影響其他出生點。
function pack(kind: Species, location: string, points: Record<string, [number, number]>): Spawn[] {
  return Object.entries(points).map(([code, [x, z]]) => ({
    id: location + '-' + code, species: kind, post: strongholds[location], x, z, side: code.charCodeAt(0) % 2 ? 1 : -1,
  }));
}
export const ROSTER: readonly Spawn[] = [
  ...pack('slime', 'trail', { a:[2,35], b:[-3,32], c:[4,29], d:[-4,25], e:[3,22], f:[-3,18], g:[2,14] }),
  ...pack('slime', 'meadow', { a:[-12,27], b:[-15,24], c:[11,25], d:[15,29], e:[-6,39], f:[7,41] }),
  ...pack('slime', 'camp', { a:[21,27], b:[29,32] }),
  ...pack('wolf', 'den', { a:[-23,29], b:[-27,27], c:[-31,23], d:[-24,21], e:[-27,16], f:[-32,13], g:[-25,34], h:[-33,31] }),
  ...pack('wolf', 'ruins', { a:[25,24], b:[29,19], c:[21,13], d:[24,16] }),
  ...pack('cap', 'fungi', { a:[-24,7], b:[-28,9], c:[-32,5], d:[-22,1], e:[-24,-6], f:[-31,-6], g:[-36,-2], h:[-18,5], i:[-15,0], j:[-10,2] }),
  ...pack('cap', 'ruin-edge', { a:[33,25], b:[26,34] }),
  ...pack('sprite', 'spring', { a:[22,8], b:[26,5], c:[22,-2], d:[15,1], e:[25,-10] }),
  ...pack('sprite', 'mine', { a:[23,-18], b:[30,-21], c:[24,-27], d:[17,-25], e:[34,-26] }),
  ...pack('tree', 'gate', { a:[2,-12], b:[-4,-16], c:[5,-20], d:[-9,-26], e:[11,-23], f:[2,-30], g:[-6,-33], h:[8,-30] }),
  { id:'parasol', mini:'parasol', species:'cap', x:-33, z:-8, side:1, post:strongholds.fungi },
  { id:'golem', mini:'golem', species:'tree', x:32, z:-29, side:-1, post:strongholds.mine },
  { id:'silverfang', elite:'silverfang', species:'wolf', x:-27, z:24, side:1 },
  { id:'mother', elite:'mother', species:'cap', x:-23, z:4, side:-1, post:strongholds.fungi },
  { id:'guardian', major:'guardian', species:'tree', x:0,z:-41,side:1 },
  { id:'fenris', major:'fenris', species:'wolf', x:-26,z:-24,side:1 },
  { id:'sentinel', elite:'sentinel', species:'sprite', x:8, z:-21, side:1 },
];

export function weight(home: Spawn) {
  return home.source || home.major ? 0 : home.mini ? 10 : home.elite ? 5 : 1;
}
export const total = ROSTER.reduce((sum, home) => sum + weight(home), 0);
export const threshold = Math.ceil(total / 5);

export function definition(home: Spawn) {
  const d = stats(home.species);
  if (home.source) return { ...d, radius:d.radius * .7, maxHp:Math.ceil(d.maxHp / 3), damage:4 };
  if (home.major) return {
    ...d, name:bosses[home.major], maxHp:home.major === 'guardian' ? 2700 : 2200,
    radius:d.radius * 2, damage:16, knockbackTaken:0, flinchAt:Infinity,
    stagger:{max:220, breakDuration:4, decayDelay:5, decayRate:6},
    aimLock:2, attackRadius:3.5, telegraph:1, recovery:1.2,
  };
  if (home.mini) return {
    ...d, name:minis[home.mini], maxHp:home.mini === 'golem' ? 620 : 500,
    radius:d.radius * 1.75, attackRadius:3.2, attackRange:home.mini === 'golem' ? 4 : 8,
    damage:18, telegraph:1.3, aimLock:1.3, recovery:1.6, knockbackTaken:.15,
  };
  if (!home.elite) return d;
  return { ...d, name:elites[home.elite], radius:d.radius * 1.45, maxHp:320,
    attackRadius:home.elite === 'mother' ? 3.5 : d.attackRadius,
    recovery:home.elite === 'silverfang' ? .35 : d.recovery };
}

const pool = ['狂暴','吸血','冰霜','雷鳴','熔岩','分裂','自爆','召喚','守護','瞬移'] as const;
export type Affix = typeof pool[number];
const conflicts: Affix[][] = [['分裂','自爆'],['召喚','分裂'],['瞬移','熔岩']];

export function stream(seed: number, key: string) {
  let state = seed ^ 2166136261;
  for (const c of key) state = Math.imul(state ^ c.charCodeAt(0), 16777619);
  return () => {
    state = (state + 0x9e3779b9) | 0;
    let n = Math.imul(state ^ (state >>> 16), 0x21f0aaad);
    n = Math.imul(n ^ (n >>> 15), 0x735a2d97);
    return ((n ^ (n >>> 15)) >>> 0) / 2 ** 32;
  };
}

export function roll(seed: number, difficulty: Difficulty, home: Spawn): Affix[] {
  if (home.source) return [];
  const random = stream(seed, 'affix/' + home.id);
  const tier = {normal:1, hard:2, nightmare:3}[difficulty];
  // 主戰只抽不會中斷招式或遮蔽弱點的詞綴。
  if (home.major) {
    if (home.major === 'fenris') return [];
    const safe: Affix[] = ['狂暴','冰霜','吸血'];
    return Array.from({length:tier-1}, () => safe.splice(Math.floor(random()*safe.length),1)[0]);
  }
  const count = home.elite || home.mini ? tier : tier === 1 || random() >= .12 ? 0 : 1 + Math.floor(random() * (tier - 1));
  const result: Affix[] = [];
  while (result.length < count) {
    const allowed = pool.filter(a => !result.includes(a) &&
      !conflicts.some(pair => pair.includes(a) && pair.some(b => result.includes(b))));
    result.push(allowed[Math.floor(random() * allowed.length)]);
  }
  return result;
}
