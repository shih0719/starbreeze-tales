export const slots = ['頭冠', '戰衣', '護腕', '長靴'] as const;
export const sets = ['ember', 'grove', 'sky'] as const;
const fullBonus = { ember: 'heavy', grove: 'heal', sky: 'link' } as const;
export type SetId = typeof sets[number];
export interface Piece { set: SetId; rank: number }
export type Equipment = (Piece | null)[];
export const emptyEquipment = (): Equipment => slots.map(() => null);
export const attributes = {
  power: ['傷害', '%'], impact: ['失衡', '%'], hp: ['生命', ''],
  window: ['完閃', 'ms'], charge: ['共鳴獲取', '%'], haste: ['武技冷卻', '%'],
} as const;
type Attribute = keyof typeof attributes;
type Stat = readonly [Attribute, number];
interface SetRule {
  name: string;
  pieces: readonly [Stat, Stat, Stat, Stat];
  pair: Stat;
  full: number;
}
export const equipmentRules = {
  maxRank: 3, initial: 2, dustPerRank: 40,
  sets: {
    ember: { name: '熾羽', pieces: [['power', 2], ['hp', 4], ['impact', 3], ['power', 1]], pair: ['impact', 10], full: 20 },
    grove: { name: '森佑', pieces: [['window', 3], ['hp', 6], ['power', 1], ['window', 2]], pair: ['hp', 15], full: 8 },
    sky: { name: '星潮', pieces: [['charge', 3], ['hp', 3], ['haste', 2], ['charge', 2]], pair: ['charge', 12], full: 25 },
  } satisfies Record<SetId, SetRule>,
};
export const maxForge = slots.length * equipmentRules.maxRank;
export const forgeBudget = (dust: number) => Math.min(maxForge, equipmentRules.initial + Math.floor(dust / equipmentRules.dustPerRank));
export const forgeUsed = (gear: Equipment) => gear.reduce((sum, piece) => sum + (piece?.rank ?? 0), 0);
export const countSet = (gear: Equipment, id: SetId) => gear.filter(p => p?.set === id).length;

export function validEquipment(raw: unknown, budget = maxForge): raw is Equipment {
  return Array.isArray(raw) && raw.length === slots.length && raw.every(p => p === null ||
    (typeof p === 'object' && !Array.isArray(p) && Object.keys(p).length === 2 &&
      sets.includes(p.set) && Number.isInteger(p.rank) && p.rank >= 0 && p.rank <= equipmentRules.maxRank))
    && forgeUsed(raw) <= budget;
}

export function equipmentBonus(gear: Equipment = []) {
  const bonus = { power: 0, impact: 0, hp: 0, window: 0, charge: 0, haste: 0, heavy: 0, heal: 0, link: 0 };
  gear.forEach((p, i) => {
    if (!p) return;
    const [key, value] = equipmentRules.sets[p.set].pieces[i];
    bonus[key] += value * (1 + p.rank);
  });
  for (const id of sets) {
    const rule = equipmentRules.sets[id];
    const count = countSet(gear, id);
    const [key, value] = rule.pair;
    if (count >= 2) bonus[key] += value;
    if (count === slots.length) bonus[fullBonus[id]] = rule.full;
  }
  return bonus;
}
