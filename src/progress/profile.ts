import { validTree, treeError, talentBudget, type Talent } from './talents';
import { T, type CrestId, type StatId } from '../tuning';
import { emptyEquipment, forgeBudget, validEquipment, sets, slots, type SetId } from './equipment';
import { MAPS, type Exploration, type SiteId } from '../sim/forest';
import type { TrialKind } from '../sim/trial';
import { copyItem, newWorkshop, readWorkshop, type Treasure, type Workshop } from './smith';
import { CREST_IDS, ENCHANT_IDS, STAT_IDS, cloneLoadout, defaultHands, pointsUsed, type Hand, type Loadout } from './build';

// 玩家的養成進度：星塵、齒輪核心、已解鎖的紋章、三組配置。只有規則，不碰畫面與儲存空間。

export const PRESET_COUNT = 3;

export interface SaveData {
  v: 2;
  /** 累積拿到的星塵（不會被花掉，用來換算配點） */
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

/** 三種方向的起始配置，只用到一開始就有的紋章與配點 */
export function newSave(): SaveData {
  return {
    v: 2,
    dust: 0,
    gears: 0,
    workshop: newWorkshop(),
    crests: ['smash', 'whirl', 'dash', 'guard', 'wave', 'leap', 'gather', 'starfall', 'swallow', 'uppercut'],
    presets: [
      { hands: defaultHands(0), free: defaultFree(['smash', 'dash']), enchant: 'fire', points: { edge: 5, grit: 0, star: 0 } },
      { hands: defaultHands(0), free: defaultFree(['whirl', 'smash']), enchant: 'ice', points: { edge: 0, grit: 5, star: 0 } },
      { hands: defaultHands(0), free: defaultFree(['dash', 'whirl']), enchant: 'thunder', points: { edge: 0, grit: 0, star: 5 } },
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

export function pointsFor(dust: number): number {
  const g = T.growth;
  return Math.min(g.maxPoints, g.startPoints + Math.floor(dust / g.dustPerPoint));
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const count = (v: unknown, max = Number.MAX_SAFE_INTEGER): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.floor(v))) : 0;

function readLoadout(raw: unknown, unlocked: readonly CrestId[], dust: number, fallback: Loadout, shop: Workshop, legacy: boolean): Loadout {
  if (!isObj(raw)) return cloneLoadout(fallback);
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
  const pts = isObj(raw.points) ? raw.points : {};
  const out: Loadout = {
    hands, free,
    enchant: ENCHANT_IDS.find((e) => e === raw.enchant) ?? null,
    points: { edge: count(pts.edge, T.growth.statMax), grit: count(pts.grit, T.growth.statMax), star: count(pts.star, T.growth.statMax) },
  };
  // 點數超過擁有的量（存檔被改過，或日後調整了規則）：全部退回重配
  if (validTree(raw.talents, talentBudget(dust))) out.talents = { ...raw.talents };
  if (validEquipment(raw.equipment, forgeBudget(dust))) out.equipment = raw.equipment.map(p => p && { ...p });
  // 配置只依編號從收藏還原，避免同件物品在三套配置中出現相異詞綴。
  const relic = itemOf(raw.relic);
  if (relic?.kind === 'relic') out.relic = copyItem(relic);
  if (pointsUsed(out) > pointsFor(dust)) out.points = { edge: 0, grit: 0, star: 0 };
  return out;
}

/** 把讀到的內容整理成合法存檔；完全不是存檔時回傳 null */
export function readSave(raw: unknown): SaveData | null {
  if (!isObj(raw) || (raw.v !== 1 && raw.v !== 2)) return null;
  const legacy = raw.v === 1;
  const base = newSave();
  const owned = Array.isArray(raw.crests) ? raw.crests : [];
  const crests = CREST_IDS.filter((c) => base.crests.includes(c) || owned.includes(c));
  const dust = count(raw.dust);
  const discoveries = (kind: Exploration) => {
    const entries = raw[kind];
    const { targets } = MAPS[kind];
    const found = targets.filter(id => Array.isArray(entries) && entries.includes(id));
    if (found.length === targets.length && Array.isArray(entries) && entries.includes('shrine')) found.push('shrine');
    return found;
  };
  // 舊存檔的武器是全角色共用，第一次讀取時沿用到每一組配置。
  const legacyWeapon = count(raw.weapon, T.weapons.length - 1);
  const presets = Array.isArray(raw.presets) ? raw.presets : [];
  const workshop = readWorkshop(raw.workshop);
  const readBest = (b: unknown) => isObj(b) && typeof b.time === 'number' && b.time > 0 && Number.isFinite(b.time)
    ? { time: b.time, stars: count(b.stars, 3) } : null;
  // 鐵壁架改為直接解鎖，v1 花過的核心退還一次
  const refund = legacy && owned.includes('guard') ? T.growth.gearsPerCrest : 0;
  return {
    v: 2,
    dust,
    gears: count(raw.gears) + refund,
    crests,
    workshop,
    presets: base.presets.map((d, i) => readLoadout(presets[i], crests, dust,
      legacy ? { ...d, hands: defaultHands(legacyWeapon) } : d, workshop, legacy)),
    active: count(raw.active, PRESET_COUNT - 1),
    lumi: count(raw.lumi, 2),
    forest: discoveries('forest'),
    frost: discoveries('frost'),
    best: readBest(raw.best),
    harborBest: readBest(raw.harborBest),
    orbitBest: readBest(raw.orbitBest),
    dungeonBest: readBest(raw.dungeonBest),
  };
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

  get points(): number {
    return pointsFor(this.data.dust);
  }

  get pointsLeft(): number {
    return this.points - pointsUsed(this.loadout);
  }

  /** 距離下一點還差多少星塵；已滿回傳 0 */
  get dustToNext(): number {
    const g = T.growth;
    return this.points >= g.maxPoints ? 0 : g.dustPerPoint - (this.data.dust % g.dustPerPoint);
  }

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

  addPoint(id: StatId, delta: 1 | -1): boolean {
    const p = this.loadout.points;
    const next = p[id] + delta;
    if (next < 0 || next > T.growth.statMax || (delta > 0 && this.pointsLeft <= 0)) return false;
    p[id] = next;
    return true;
  }

  changeTalent(id: Talent, delta: 1 | -1): string {
    const tree = { ...this.loadout.talents };
    const next = (tree[id] ?? 0) + delta;
    if (next < 0) return '尚未學習';
    if (next) tree[id] = next;
    else delete tree[id];
    const error = treeError(tree, talentBudget(this.data.dust));
    if (!error) this.loadout.talents = tree;
    return error;
  }

  resetPoints(): void {
    for (const id of STAT_IDS) this.loadout.points[id] = 0;
  }

  /** 收下試煉獎勵，回傳增加的配點數 */
  addReward(dust: number, gears: number): number {
    const before = this.points;
    this.data.dust += dust;
    this.data.gears += gears;
    return this.points - before;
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
