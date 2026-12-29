import { T } from '../tuning';
import { attributes } from './equipment';

// 素材索引同武器種類。陣列順序是存檔格式的一部分。
export const materials = ['赤鐵', '岩晶', '風銀', '夜砂'] as const;
export const types = ['大劍', '巨錘', '長劍', '短匕'] as const;
export const rarities = ['精製', '稀有', '史詩', '傳說'] as const;
export const relicNames = ['卡隆的熔爐心', '卡隆的齒輪盾', '卡隆的引雷針'] as const;
export const smithRules = {
  weaponBase: 10, weaponPerUnit: 20,
  qualityBase: [60, 30, 9, 1], qualityPerExtra: [-15, 5, 7, 3],
  trialQuality: [0, 65, 28, 7], trainingQuality: [60, 30, 9, 1],
  trainingRelic: 25,
  units: { power: 1, impact: 2, hp: 3, window: 2, charge: 2, haste: 1 },
  weaponPower: [2, 4, 6, 8], heavy: [4, 6, 8, 10], heal: [2, 3, 4, 5], link: [5, 8, 11, 14],
};
type Key = keyof typeof smithRules.units;
const keys = Object.keys(smithRules.units) as Key[];
export interface Treasure {
  id: number;
  kind: 'weapon' | 'relic';
  base: number;
  tier: number;
  mods: { key: Key; roll: number }[];
  recipe: number[];
  level?:number;
}
export interface Workshop { stock: number[]; items: Treasure[] }
export const newWorkshop = (): Workshop => ({ stock: [3, 1, 1, 1], items: [] });
export type Random = () => number;
const index = (n: unknown, size: number): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < size;
const recipeOK = (raw: unknown): raw is number[] =>
  Array.isArray(raw) && raw.length === 3 && raw.every(n => index(n, materials.length));

export function validTreasure(raw: unknown): raw is Treasure {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const t = raw as Treasure;
  if(t.level!==undefined){
    if(!recipeOK(t.recipe)||![10,20,30].includes(t.level)||!Number.isSafeInteger(t.id)||t.id<=0) return false;
    const def=fixedWeapon(t.recipe,t.level,t.id)!;
    return Object.keys(t).length===7 && t.kind==='weapon' && t.tier===def.tier && t.base===def.base &&
      JSON.stringify(t.mods)===JSON.stringify(def.mods);
  }
  if (Object.keys(t).length !== 6 || !Number.isSafeInteger(t.id) || t.id <= 0 || !index(t.tier, rarities.length)) return false;
  if (t.kind === 'weapon') {
    if (!index(t.base, types.length) || !recipeOK(t.recipe)) return false;
  } else if (t.kind !== 'relic' || !index(t.base, relicNames.length) || !Array.isArray(t.recipe) || t.recipe.length) return false;
  return Array.isArray(t.mods) && t.mods.length === t.tier + 1 &&
    t.mods.every(m => m && typeof m === 'object' && Object.keys(m).length === 2 &&
      keys.includes(m.key) && index(m.roll, 4) && m.roll > 0) &&
    new Set(t.mods.map(m => m.key)).size === t.mods.length;
}

export function copyItem(t: Treasure): Treasure {
  return { ...t, recipe: [...t.recipe], mods: t.mods.map(m => ({ ...m })) };
}

export function readWorkshop(raw: unknown): Workshop {
  if (raw === undefined) return newWorkshop();
  const data = raw as Partial<Workshop> | null;
  const stock = materials.map((_, i) => {
    const n = data?.stock?.[i];
    return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : 0;
  });
  const items: Treasure[] = [];
  const seen = new Set<number>();
  if (Array.isArray(data?.items)) for (const t of data.items) {
    if (!validTreasure(t) || seen.has(t.id)) continue;
    seen.add(t.id);
    items.push(copyItem(t));
  }
  return { stock, items };
}

export function recipeOdds(recipe: number[]) {
  if (!recipeOK(recipe)) return null;
  const extra = new Set(recipe).size - 1;
  const counts = materials.map((_, i) => recipe.filter(x => x === i).length);
  return {
    counts,
    weapons: counts.map(n => smithRules.weaponBase + smithRules.weaponPerUnit * n),
    quality: smithRules.qualityBase.map((base, i) => base + extra * smithRules.qualityPerExtra[i]),
  };
}

// 亂數由外部注入，與戰鬥亂數分離。所有權重皆以百分比表示。
function pick(weights: number[], rng: Random) {
  const roll = Math.floor(rng() * 100);
  let total = 0;
  for (const [i, weight] of weights.entries()) {
    total += weight;
    if (roll < total) return i;
  }
  throw new Error('Invalid smith weights');
}

function createItem(shop: Workshop, kind: Treasure['kind'], base: number, tier: number, recipe: number[], rng: Random): Treasure {
  const pool = [...keys];
  const mods = Array.from({ length: tier + 1 }, () => ({
    key: pool.splice(Math.floor(rng() * pool.length), 1)[0],
    roll: 1 + Math.floor(rng() * 3),
  }));
  const taken = new Set(shop.items.map(t => t.id));
  let id = shop.items.length + 1;
  while (taken.has(id)) id++;
  return { id, kind, base, tier, mods, recipe: [...recipe] };
}

/** 舊版隨機成品相容性測試用。營地使用 makeFixed。 */
export function craft(shop: Workshop, recipe: number[], rng: Random = Math.random): Treasure | null {
  const odds = recipeOdds(recipe);
  if (!odds || odds.counts.some((n, i) => shop.stock[i] < n)) return null;
  const item = createItem(shop, 'weapon', pick(odds.weapons, rng), pick(odds.quality, rng), recipe, rng);
  shop.stock = shop.stock.map((n, i) => n - odds.counts[i]);
  shop.items.unshift(item);
  return item;
}

export function bossLoot(shop: Workshop, trial: boolean, rng: Random = Math.random) {
  const drops = Array.from({ length: trial ? 3 : 1 }, () => Math.floor(rng() * materials.length));
  const relic = trial || rng() * 100 < smithRules.trainingRelic
    ? createItem(shop, 'relic', Math.floor(rng() * relicNames.length),
      pick(trial ? smithRules.trialQuality : smithRules.trainingQuality, rng), [], rng)
    : null;
  for (const n of drops) shop.stock[n]++;
  if (relic) shop.items.unshift(relic);
  return { drops, relic };
}

export function treasureBonus(weapon?: Treasure, relic?: Treasure) {
  const b = { power: 0, impact: 0, hp: 0, window: 0, charge: 0, haste: 0, heavy: 0, heal: 0, link: 0 };
  for (const item of [weapon, relic]) {
    if (!item) continue;
    for (const m of item.mods) b[m.key] += smithRules.units[m.key] * m.roll;
  }
  if (relic) {
    const key = (['heavy', 'heal', 'link'] as const)[relic.base];
    b[key] = smithRules[key][relic.tier];
  }
  return b;
}

export function itemName(t: Treasure): string {
  return (t.level?'Lv.'+t.level+' ':'')+rarities[t.tier] + '・' + (t.kind === 'weapon' ? '星鍛' + types[t.base] : relicNames[t.base]);
}

function weaponPower(t:Treasure){
  return smithRules.weaponPower[t.tier]+(t.level ? (t.level-10)/5 : 0);
}

export function itemText(t: Treasure): string {
  const main = t.kind === 'weapon' ? '武器傷害 +' + weaponPower(t) + '%' :
    ['滿蓄增傷 +' + smithRules.heavy[t.tier] + '%', '完閃回血 +' + smithRules.heal[t.tier], '聯攜增傷 +' + smithRules.link[t.tier] + '%'][t.base];
  return [main, ...t.mods.map(({ key, roll }) => {
    const [name, unit] = attributes[key];
    return name + (key === 'haste' ? ' −' : ' +') + smithRules.units[key] * roll + unit;
  })].join('　');
}

export function weaponFor(l: { weapon: number; forged?: Treasure }) {
  const base = T.weapons[l.weapon];
  return l.forged ? { ...base, name: itemName(l.forged), damage: base.damage * (1 + weaponPower(l.forged) / 100) } : base;
}

export function recipeCounts(recipe:number[]){
  return recipeOK(recipe)?materials.map((_,i)=>recipe.filter(n=>n===i).length):null;
}
export function fixedWeapon(recipe:number[],level:number,id=1):Treasure|null {
  const counts=recipeCounts(recipe);
  if(!counts || ![10,20,30].includes(level)) return null;
  const base=counts.indexOf(Math.max(...counts));
  const key=(['power','impact','charge','haste'] as const)[base];
  return {kind:'weapon',base,id,tier:base,level,recipe:[...recipe].sort(),mods:[{key,roll:level/10}]};
}
type Inventory=Pick<import('./profile').SaveData,'forestWins'|'presets'|'dust'|'workshop'>;
export function previewFixed(data:Inventory,recipe:number[]){
  return fixedWeapon(recipe,data.forestWins.includes('hard/guardian')?30:data.forestWins.includes('normal/guardian')?20:10);
}
export function makeFixed(data:Inventory,recipe:number[]){
  const item=previewFixed(data,recipe);
  const {items,stock}=data.workshop;
  const counts=recipeCounts(recipe);
  if(!item||!counts||counts.some((n,i)=>n>stock[i])||data.dust<40) return null;
  const old=items.find(t=>t.level && t.base===item.base);
  if(old && old.level!>=item.level!) return null;
  if(old) item.id=old.id;
  else while(items.some(t=>t.id===item.id)) item.id++;
  data.dust-=40;
  data.workshop.stock=stock.map((n,i)=>n-counts[i]);
  if(old) Object.assign(old,item);
  else items.unshift(item);
  for(const preset of data.presets) for(const h of preset.hands)
    if(h.forged?.id===item.id) h.forged=copyItem(item);
  return item;
}
