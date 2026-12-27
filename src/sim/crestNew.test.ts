import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dist } from '../combat/shapes';
import { CREST_IDS, defaultHands } from '../progress/build';
import { newSave } from '../progress/profile';
import { T, type CrestId, type EnchantId } from '../tuning';
import type { MobSim } from './mob';
import { NO_INPUT, SIM_DT, SimWorld, type PlayerInput } from './world';

const NEW: CrestId[] = ['wave', 'leap', 'gather', 'starfall', 'swallow', 'uppercut'];

function build(crest: CrestId, enchant: EnchantId | null = null) {
  const world = new SimWorld(3);
  const p = world.addPlayer('p1');
  world.lumiOf(p).setForm(1, true);
  p.setLoadout({ hands: defaultHands(0), free: [crest, null, null, null], enchant, points: { edge: 0, grit: 0, star: 0 } });
  p.reset(0, 0);
  p.facing = 0; // 面向 +Z
  return { world, p };
}
/** 放一隻不會動的雜兵 */
function mob(world: SimWorld, x: number, z: number, kind: 'charger' | 'brute' = 'brute') {
  const m = world.addMob(kind, x, z) as MobSim;
  for (let i = 0; i < 60; i++) m.update(SIM_DT);
  m.pos.set(x, 0, z);
  const update = m.update.bind(m);
  m.update = dt => { const at = m.pos.clone(); update(dt); if (m.state === 'chase') m.pos.copy(at); };
  return m;
}
function cast(world: SimWorld, seconds: number, input: Partial<PlayerInput> = {}) {
  for (let i = 0; i < Math.round(seconds / SIM_DT); i++) world.step(SIM_DT, () => ({ ...NO_INPUT, ...input, skill2: i === 0 }));
}

describe('新紋章', () => {
  // 雜兵不出手，位置與血量才只受招式影響
  const attackers = T.mobs.maxAttackers;
  beforeAll(() => { T.mobs.maxAttackers = 0; });
  afterAll(() => { T.mobs.maxAttackers = attackers; });

  it('六招都登記且一開始就解鎖，舊存檔也拿得到', () => {
    for (const id of NEW) {
      expect(CREST_IDS).toContain(id);
      expect(newSave().crests).toContain(id);
    }
  });

  it('星風斬波打到遠處一整排，每隻一次', () => {
    const { world, p } = build('wave');
    const row = [3, 7, 11].map(z => mob(world, 0, z));
    const off = mob(world, 6, 6);
    cast(world, 0.8);
    for (const m of row) expect(m.hp).toBe(m.maxHp - 30);
    expect(off.hp).toBe(off.maxHp);
    expect(dist(p.pos, { x: 0, z: 0 })).toBeLessThan(0.1);
  });

  it('踏星跳劈躍到遠處砸一圈，空中無敵', () => {
    const { world, p } = build('leap');
    const far = mob(world, 0, 8);
    cast(world, 0.2, { mz: 1 });
    expect(p.invulnerable).toBe(true);
    expect(p.elev).toBeGreaterThan(1);
    cast(world, 0.01);
    cast(world, 0.7);
    expect(p.pos.z).toBeCloseTo(7, 0);
    expect(p.elev).toBe(0);
    expect(far.hp).toBe(far.maxHp - 40);
  });

  it('聚星陣把周圍的怪吸到前方再爆開', () => {
    const { world, p } = build('gather');
    const a = mob(world, -2, 5, 'charger'), b = mob(world, 2, 5, 'charger');
    cast(world, 1.3);
    // 出招會自動瞄準最近的敵人，星核落在面向前方
    const core = { x: Math.sin(p.facing) * 5, z: Math.cos(p.facing) * 5 };
    for (const m of [a, b]) {
      expect(dist(m.pos, core)).toBeLessThan(2);
      expect(m.hp).toBe(m.maxHp - 35);
    }
  });

  it('落星雨在周圍打五下', () => {
    const { world } = build('starfall');
    const m = mob(world, -4, -2);
    cast(world, 1.7);
    expect(m.hp).toBe(m.maxHp - 80);
  });

  it('燕返衝出去再回來，來回各打一次', () => {
    const { world, p } = build('swallow');
    const m = mob(world, 0, 3);
    cast(world, 0.8);
    expect(m.hp).toBe(m.maxHp - 44);
    expect(dist(p.pos, { x: 0, z: 0 })).toBeLessThan(0.3);
  });

  it('挑空斬讓小怪一段時間不能行動，苔岩像不受影響', () => {
    const { world } = build('uppercut');
    const small = mob(world, 0, 2, 'charger'), big = mob(world, 1.5, -1.5);
    cast(world, 0.5);
    expect(small.airborne).toBe(true);
    expect(big.airborne).toBe(false);
    cast(world, 2, {});
    expect(small.airborne).toBe(false);
  });

  it.each(NEW)('%s 會觸發火與冰附魔', id => {
    for (const enchant of ['fire', 'ice'] as const) {
      const { world } = build(id, enchant);
      const at = { wave: [0, 6], leap: [0, 7], gather: [0, 5], starfall: [0, 3], swallow: [0, 3], uppercut: [0, 2] }[id as 'wave'];
      const m = mob(world, at[0], at[1]);
      let lit = false;
      world.bus.on('ignite', () => (lit = true));
      cast(world, 1.8, id === 'leap' ? { mz: 1 } : {});
      if (enchant === 'fire') expect(lit).toBe(true);
      else expect(m.chillT).toBeGreaterThan(0);
    }
  });
});
