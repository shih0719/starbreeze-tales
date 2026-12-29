import { recoverTree, treeError, levelFor, xpPerLevel, spent, type Talent } from './talents';
import { T, type CrestId } from '../tuning';
import { emptyEquipment, forgeBudget, validEquipment, sets, slots, type SetId } from './equipment';
import { FOREST_DUST, MAPS, type Exploration, type SiteId } from '../sim/forest';
import type { TrialKind } from '../sim/trial';
import { copyItem, newWorkshop, readWorkshop, type Treasure, type Workshop } from './smith';
import { CREST_IDS, ENCHANT_IDS, cloneLoadout, defaultHands, type Hand, type Loadout } from './build';

// 玩家的養成進度：星塵、齒輪核心、已解鎖的紋章、三組配置。只有規則，不碰畫面與儲存空間。

export const PRESET_COUNT = 3;

export function validWin(key: unknown): key is string {
  return typeof key === 'string' && /^(normal|hard|nightmare)\/(silverfang|mother|sentinel|parasol|golem|guardian|fenris)$/.test(key);
}

export interface SaveData {
  v: 4;
  /** 舊角色來源標記，起始經驗僅在升版時折算。 */
  legacyCharacter: boolean;
  /** 尚未領取舊版森林祭壇獎勵；與 v3 的祭壇地標獨立。 */
  legacyShrinePending: boolean;
  /** 全角色累計經驗，含舊角色換算的起始經驗。 */
  experience: number;
  forestWins: string[];
  caveUnlocked: boolean;
  pendingDust: number;
  pendingMaterials: number;
  /** 累積星塵，P8 前仍用於裝備強化額度 */
  dust: number;
  /** 還沒用掉的齒輪核心 */
  gears: number;
  workshop: Workshop;
  crests: CrestId[];
  presets: Loadout[];
  active: number;
  lumi: number;
  forest: SiteId[];
  frost: SiteId[];
  best: { time: number; stars: number } | null;
  harborBest: { time: number; stars: number } | null;
  orbitBest: { time: number; stars: number } | null;
  dungeonBest: { time: number; stars: number } | null;
}

/** 每種武器的 I 格：取偏好清單中第一個不是該武器專屬的紋章 */
const defaultFree = (preferred: readonly (CrestId | null)[]) =>
  T.weapons.map(w => preferred.find(c => c !== null && c !== w.crest) ?? null);

/** 三種方向的起始配置，只用到一開始就有的紋章 */
export function newSave(): SaveData {
  return {
    v: 4,
    legacyCharacter: false,
    legacyShrinePending: false,
    experience: 0, forestWins: [], caveUnlocked:false, pendingDust: 0, pendingMaterials: 0,
    dust: 0,
    gears: 0,
    workshop: newWorkshop(),
    crests: ['smash', 'whirl', 'dash', 'guard', 'wave', 'leap', 'gather', 'starfall', 'swallow', 'uppercut'],
    presets: [
      { hands: defaultHands(0), free: defaultFree(['smash', 'dash']), enchant: 'fire', level: 1 },
      { hands: defaultHands(0), free: defaultFree(['whirl', 'smash']), enchant: 'ice', level: 1 },
      { hands: defaultHands(0), free: defaultFree(['dash', 'whirl']), enchant: 'thunder', level: 1 },
    ],
    active: 0,
    lumi: 2,
    forest: [],
    frost: [],
    best: null,
    harborBest: null,
    orbitBest: null,
    dungeonBest: null,
  };
}

/** 等級來自角色經驗，配置攜帶等級供連線驗證，不能各自升級。 */
export function gainExperience(data: SaveData, amount: number) {
  const experience = count(data.experience + count(amount));
  const level = levelFor(experience);
  const presets = data.presets.map(p => p.level === level ? p : {...p,level});
  return {experience, presets};
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const count = (v: unknown, max = Number.MAX_SAFE_INTEGER): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.floor(v))) : 0;

// v1～v3 使用同一套舊養成上限，升版不能改用新平衡表驗證舊配置。
const oldGrowth = {
  guardRefund: 1,
  talents: (dust: number) => Math.min(30, 5 + Math.floor(dust / 20)),
  forge: (dust: number) => Math.min(12, 2 + Math.floor(dust / 40)),
};

function readLoadout(raw: unknown, unlocked: readonly CrestId[], dust: number, fallback: Loadout, shop: Workshop, legacy: boolean, level: number): Loadout {
  if (!isObj(raw)) return {...cloneLoadout(fallback),level};
  const pick = (v: unknown): CrestId | null => unlocked.find((c) => c === v) ?? null;
  const itemOf = (ref: unknown) => isObj(ref) ? shop.items.find(t => t.id === ref.id) : undefined;
  const readHand = (h: unknown, d: Hand): Hand => {
    if (!isObj(h)) return { weapon: d.weapon };
    const weapon = count(h.weapon ?? d.weapon, T.weapons.length - 1);
    const item = itemOf(h.forged);
    return { weapon, ...(item?.kind === 'weapon' && item.base === weapon && { forged: copyItem(item) }) };
  };
  let hands: [Hand, Hand];
  let free: (CrestId | null)[];
  if (legacy) {
    // v1 的 preset 本身就帶 weapon / forged，直接當成一手來讀
    const main = readHand(raw, fallback.hands[0]);
    hands = [main, { weapon: main.weapon === 0 ? 1 : 0 }];
    free = Array.isArray(raw.crests) ? defaultFree(raw.crests.map(pick)) : [...fallback.free];
  } else {
    const src = Array.isArray(raw.hands) ? raw.hands : [];
    const main = readHand(src[0], fallback.hands[0]);
    let sub = readHand(src[1], fallback.hands[1]);
    if (sub.weapon === main.weapon) sub = { weapon: main.weapon === 0 ? 1 : 0 };
    hands = [main, sub];
    const wanted = Array.isArray(raw.free) ? raw.free : [];
    free = T.weapons.map((w, i) => {
      const c = pick(wanted[i]);
      return c === w.crest ? null : c;
    });
  }
  const out: Loadout = {
    hands, free,
    enchant: ENCHANT_IDS.find((e) => e === raw.enchant) ?? null,
    level,
  };
  const tree = recoverTree(raw.talents, level);
  if (tree) out.talents = tree;
  if (validEquipment(raw.equipment, oldGrowth.forge(dust))) out.equipment = raw.equipment.map(p => p && { ...p });
  // 配置只依編號從收藏還原，避免同件物品在三套配置中出現相異詞綴。
  const relic = itemOf(raw.relic);
  if (relic?.kind === 'relic') out.relic = copyItem(relic);
  return out;
}

/** 把讀到的內容整理成合法存檔；完全不是存檔時回傳 null */
export function readSave(raw: unknown): SaveData | null {
  if (!isObj(raw) || (raw.v !== 1 && raw.v !== 2 && raw.v !== 3 && raw.v !== 4)) return null;
  const modern = raw.v === 3 || raw.v === 4;
  const earned = raw.v === 4 ? raw.experience : raw.xp;
  if (modern && (typeof raw.legacyCharacter !== 'boolean' || typeof raw.legacyShrinePending !== 'boolean'
    || !Array.isArray(raw.forest) || !Array.isArray(raw.frost) || !Number.isSafeInteger(earned))) return null;
  const legacy = raw.v === 1;
  const base = newSave();
  const owned = Array.isArray(raw.crests) ? raw.crests : [];
  const crests = CREST_IDS.filter((c) => base.crests.includes(c) || owned.includes(c));
  const dust = count(raw.dust);
  const discoveries = (kind: Exploration): SiteId[] => {
    const entries = raw[kind];
    if (!Array.isArray(entries)) return [];
    const { targets } = MAPS[kind];
    const openShrine = kind === 'forest' && modern;
    const shrine = openShrine || targets.every(id => entries.includes(id));
    return [...new Set<SiteId>(entries.filter(id => id === 'shrine' ? shrine : targets.includes(id)))];
  };
  const forest = discoveries('forest');
  const legacyCharacter = !modern || raw.legacyCharacter === true;
  const initial = raw.v !== 4 && legacyCharacter ? (oldGrowth.talents(dust) - 1) * xpPerLevel : 0;
  const experience = count(initial + (modern ? count(earned) : 0));
  // 舊存檔的武器是全角色共用，第一次讀取時沿用到每一組配置。
  const legacyWeapon = count(raw.weapon, T.weapons.length - 1);
  const presets = Array.isArray(raw.presets) ? raw.presets : [];
  const workshop = readWorkshop(raw.workshop);
  const readBest = (b: unknown) => isObj(b) && typeof b.time === 'number' && b.time > 0 && Number.isFinite(b.time)
    ? { time: b.time, stars: count(b.stars, 3) } : null;
  // 鐵壁架改為直接解鎖，v1 花過的核心退還一次
  const refund = legacy && owned.includes('guard') ? oldGrowth.guardRefund : 0;
  return {
    v: 4,
    legacyCharacter,
    legacyShrinePending: modern ? legacyCharacter && raw.legacyShrinePending === true : !forest.includes('shrine'),
    caveUnlocked: modern && raw.caveUnlocked === true,
    forestWins: modern && Array.isArray(raw.forestWins) ? [...new Set(raw.forestWins.filter(validWin))] : [],
    pendingDust: modern ? count(raw.pendingDust) : 0,
    pendingMaterials: modern ? count(raw.pendingMaterials) : 0,
    experience,
    dust,
    gears: count(raw.gears, Number.MAX_SAFE_INTEGER - refund) + refund,
    crests,
    workshop,
    presets: base.presets.map((d, i) => readLoadout(presets[i], crests, dust,
      legacy ? { ...d, hands: defaultHands(legacyWeapon) } : d, workshop, legacy, levelFor(experience))),
    active: count(raw.active, PRESET_COUNT - 1),
    lumi: count(raw.lumi, 2),
    forest,
    frost: discoveries('frost'),
    best: readBest(raw.best),
    harborBest: readBest(raw.harborBest),
    orbitBest: readBest(raw.orbitBest),
    dungeonBest: readBest(raw.dungeonBest),
  };
}

/** 根據已提交進度規劃一次到訪。舊玩家可能已發現祭壇，但尚未回來領取舊獎。 */
export function planDiscovery(data: SaveData, kind: Exploration, id: SiteId) {
  const found = data[kind];
  const { targets } = MAPS[kind];
  const shrine = id === 'shrine';
  const ready = shrine && targets.every(site => found.includes(site));
  if (!shrine && !targets.includes(id)) return null;
  if (shrine && kind === 'frost' && !ready) return null;
  const discovered = !found.includes(id);
  const reward = ready && (kind === 'forest' ? data.legacyShrinePending : discovered);
  const xp = kind === 'forest' && discovered ? 10 : 0;
  const dust = reward ? FOREST_DUST : 0;
  const next: SaveData = {
    ...data,
    [kind]: discovered ? [...found, id] : found,
    legacyShrinePending: data.legacyShrinePending && !(kind === 'forest' && reward),
    ...gainExperience(data,xp),
    dust: count(data.dust + dust),
  };
  return { next, discovered, xp, dust };
}

/** 裝上或卸下一件寶物後的配置，以及受影響的那一手。營地預覽共用 */
export function withTreasure(l: Loadout, item: Treasure, hand: 0 | 1): { next: Loadout; hand: 0 | 1 } {
  const next = cloneLoadout(l);
  if (item.kind === 'relic') {
    if (next.relic?.id === item.id) delete next.relic;
    else next.relic = copyItem(item);
    return { next, hand };
  }
  const worn = next.hands.findIndex(h => h.forged?.id === item.id);
  if (worn >= 0) {
    delete next.hands[worn].forged;
    return { next, hand: worn as 0 | 1 };
  }
  const same = next.hands.findIndex(h => h.weapon === item.base);
  const at = (same < 0 ? hand : same) as 0 | 1;
  next.hands[at] = { weapon: item.base, forged: copyItem(item) };
  return { next, hand: at };
}

export class Profile {
  constructor(public data: SaveData = newSave()) {}

  get loadout(): Loadout {
    return this.data.presets[this.data.active];
  }

  get level() { return levelFor(this.data.experience); }
  get available() { return this.level - spent(this.loadout.talents ?? {}); }

  selectPreset(i: number): void {
    this.data.active = ((i % PRESET_COUNT) + PRESET_COUNT) % PRESET_COUNT;
  }

  unlocked(id: CrestId): boolean {
    return this.data.crests.includes(id);
  }

  unlockCrest(id: CrestId): boolean {
    if (this.unlocked(id) || this.data.gears < T.growth.gearsPerCrest) return false;
    this.data.gears -= T.growth.gearsPerCrest;
    this.data.crests.push(id);
    return true;
  }

  equipFree(weapon: number, id: CrestId | null): boolean {
    const def = T.weapons[weapon];
    if (!def || (id !== null && (!this.unlocked(id) || id === def.crest))) return false;
    this.loadout.free[weapon] = id;
    return true;
  }

  /** 選到另一手正拿著的類型時，兩手對調 */
  equipWeapon(hand: 0 | 1, index: number): boolean {
    if (!Number.isInteger(index) || !T.weapons[index]) return false;
    const hands = this.loadout.hands;
    if (hands[hand ? 0 : 1].weapon === index) hands.reverse();
    else hands[hand] = { weapon: index };
    return true;
  }

  toggleTreasure(id: number, hand: 0 | 1 = 0): boolean {
    const item = this.data.workshop.items.find(t => t.id === id);
    if (!item) return false;
    this.data.presets[this.data.active] = withTreasure(this.loadout, item, hand).next;
    return true;
  }

  setEnchant(id: Loadout['enchant']): void {
    this.loadout.enchant = id;
  }

  equip(slot: number, set: SetId | null): void {
    if (!Number.isInteger(slot) || !slots[slot] || (set !== null && !sets.includes(set))) return;
    const gear = this.loadout.equipment ??= emptyEquipment();
    gear[slot] = set && { set, rank: gear[slot]?.rank ?? 0 };
  }

  forge(slot: number, delta: 1 | -1): string {
    if (!Number.isInteger(slot) || !slots[slot]) return '無效的部位';
    const gear = this.loadout.equipment;
    const p = gear?.[slot];
    if (!gear || !p) return '請先穿戴裝備';
    const next = gear.slice();
    next[slot] = { ...p, rank: p.rank + delta };
    if (!validEquipment(next, forgeBudget(this.data.dust))) return delta < 0 ? '已是基礎等級' : '已達上限或強化點不足';
    this.loadout.equipment = next;
    return '';
  }

  resetForge(): void {
    for (const p of this.loadout.equipment ?? []) if (p) p.rank = 0;
  }

  changeTalent(id: Talent, delta: 1 | -1): string {
    const tree = { ...this.loadout.talents };
    const next = (tree[id] ?? 0) + delta;
    if (next < 0) return '尚未學習';
    if (next) tree[id] = next;
    else delete tree[id];
    const error = treeError(tree, this.level);
    if (!error) this.loadout.talents = tree;
    return error;
  }

  resetTalents() { delete this.loadout.talents; }

  addReward(dust: number, gears: number): void {
    this.data.dust += dust;
    this.data.gears += gears;
  }

  /** 記錄通關成績；星數優先，其次比時間。回傳是否刷新 */
  record(time: number, stars: number, kind: TrialKind = 'wind'): boolean {
    const key = ({ wind: 'best', dungeon: 'dungeonBest', orbit: 'orbitBest', harbor: 'harborBest' } as const)[kind];
    const b = this.data[key];
    if (b && (stars < b.stars || (stars === b.stars && time >= b.time))) return false;
    this.data[key] = { time, stars };
    return true;
  }
}
