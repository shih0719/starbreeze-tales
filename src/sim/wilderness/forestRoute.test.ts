import { describe, expect, it } from 'vitest';
import { dist, type Vec2 } from '../../combat/shapes';
import { commitChest, commitDiscovery, loadSave } from '../../progress/save';
import {
  CAMP, CAPS, CAVE, CAVE_GATES, CAVE_WALL_RADIUS, CHESTS, FOREST, FOXES, GEMS, GROVES,
  JUNCTION, MINE, PILLARS, POOLS, ROADS, RUINS, SITES, STONE, TRAILHEAD, TREE_COURT,
  WOLVES, confineForest,
} from '../forest';
import { inCircle } from '../trialMap';
import { NO_INPUT, SIM_DT, SimWorld } from '../world';

function enter(legacy = false) {
  const files = new Map<string, string>();
  if (legacy) files.set('starbreeze-tales.save', JSON.stringify({ v: 2, forest: ['arch'] }));
  const store = () => ({
    getItem: (k: string) => files.get(k) ?? null,
    setItem: (k: string, v: string) => files.set(k, v),
  });
  const { data } = loadSave(store);
  const world = new SimWorld();
  const player = world.addPlayer('p1');
  world.startTraining();
  world.forest.start(data.forest, 'forest', {
    openChest:id=>commitChest(data,'normal',id,store),
    legacyShrinePending: data.legacyShrinePending,
    commit: (kind, id) => commitDiscovery(data, kind, id, store),
  });
  const pos = player.pos;
  const reached = new Set<string>();

  // 八方向循路，遇阻時普攻清路，使用癒之型維持續航。
  world.lumiOf(player).setForm(1, true);
  function walk(to: Vec2) {
    for (let frame = 0; frame < 1500; frame++) {
      const x = to.x - pos.x, z = to.z - pos.z;
      if (Math.hypot(x, z) < 0.15) return;
      const mx = Math.abs(x) < 0.1 ? 0 : Math.sign(x);
      const mz = Math.abs(z) < 0.1 ? 0 : Math.sign(z);
      const scale = mx && mz ? Math.SQRT1_2 : 1;
      const attack = frame % 16 === 0 && world.enemies.some(e => e.alive && dist(e.pos, pos) < 2);
      world.step(SIM_DT, () => ({ ...NO_INPUT, mx: mx * scale, mz: mz * scale, attack }));
      if (!world.forest.active) throw Error('途中倒下，目的地 ' + JSON.stringify(to));
      world.forest.interact('寶箱');
      for (const chest of CHESTS) if (inCircle(pos, chest)) reached.add(chest.id);
    }
    throw new Error(`從 (${pos.x}, ${pos.z}) 走不到 (${to.x}, ${to.z})`);
  }
  return { world, pos, walk, reached, store };
}

const chest = (id: typeof CHESTS[number]['id']) => CHESTS.find(c => c.id === id)!;
const circuit = [
  JUNCTION, WOLVES, chest('wolves'), WOLVES, SITES.mushroom, chest('mushroom'), SITES.mushroom,
  SITES.shrine, SITES.arch, chest('arch'), SITES.arch, TREE_COURT, SITES.arch,
  MINE, SITES.crystal, chest('crystal'), SITES.crystal, CAMP, chest('camp'), CAMP, JUNCTION,
];

describe.each(['新檔', '舊檔'])('蕨光之森 %s', (version) => {
  it.each(['西', '東'])('從南側往%s環行，經五箱、三地標、祭壇與樹庭返回入口', (side) => {
    const { world, walk, reached, pos, store } = enter(version === '舊檔');
    expect(dist(pos, TRAILHEAD)).toBe(0);
    expect(world.forest.found.has('arch')).toBe(version === '舊檔');
    for (const stop of side === '西' ? circuit : [...circuit].reverse()) walk(stop);
    expect(reached).toEqual(new Set(['wolves', 'mushroom', 'camp', 'crystal', 'arch']));
    expect(world.forest.found).toEqual(new Set(Object.keys(SITES)));
    walk(SITES.shrine);
    walk(TRAILHEAD);
    world.startTraining();
    expect(world.forest.active).toBe(false);
    expect(world.enemies[0].kind).toBe('dummy');
    const { data } = loadSave(store);
    expect(new Set(data.forest)).toEqual(new Set(Object.keys(SITES)));
    expect(data.opened).toHaveLength(5);
    expect(data.dust).toBe(version === '舊檔' ? 220 : 200);
  });
});

it.each([
  { from: SITES.mushroom, gate: CAVE_GATES[0], mx: 0, mz: -1 },
  { from: SITES.arch, gate: CAVE_GATES[1], mx: -1, mz: 0 },
])('從 $from.name 走到封印，閃避與持續前進均進不了洞穴', ({ from, gate, mx, mz }) => {
  const { world, walk, pos } = enter();
  walk(JUNCTION);
  walk(SITES.shrine);
  walk(from);
  walk(gate);
  for (let frame = 0; frame < 120; frame++) {
    world.step(SIM_DT, () => ({ ...NO_INPUT, mx, mz, dodge: frame === 0 }));
    expect(dist(pos, CAVE)).toBeGreaterThanOrEqual(CAVE_WALL_RADIUS - 1e-6);
  }
  expect(dist(pos, gate)).toBeLessThan(1);
});

it('未解封時整圈無缺口，解封後南門與東門可走，其他方向仍有石壁', () => {
  for (let angle = 0; angle < 360; angle++) {
    const a = angle * Math.PI / 180;
    const p = { x: CAVE.x + 11.9 * Math.cos(a), z: CAVE.z + 11.9 * Math.sin(a) };
    const locked = { ...p };
    confineForest(locked);
    expect(dist(locked, CAVE)).toBeCloseTo(CAVE_WALL_RADIUS);
    confineForest(p, true);
    if (angle === 0 || angle === 90) expect(dist(p, CAVE)).toBeCloseTo(11.9);
    if (angle % 45 === 0 && angle !== 0 && angle !== 90) expect(dist(p, CAVE)).toBeCloseTo(CAVE_WALL_RADIUS);
  }
});

it('解封後所有步道中線連續可走，包含洞穴兩側至中心', () => {
  for (const [start, control, end] of ROADS) {
    for (let i = 0; i <= 100; i++) {
      const t = i / 100, u = 1 - t;
      const p = {
        x: u * u * start.x + 2 * u * t * control.x + t * t * end.x,
        z: u * u * start.z + 2 * u * t * control.z + t * t * end.z,
      };
      const q = { ...p };
      confineForest(q, true);
      expect(dist(p, q)).toBeLessThan(1e-6);
    }
  }
});

it('障礙互不重疊且位於森林邊界內，一次碰撞修正即可回到可走區', () => {
  const solid = [STONE, ...RUINS, ...PILLARS, ...FOXES, ...CAPS, ...GEMS, ...GROVES, ...POOLS, { ...CAVE, r: CAVE_WALL_RADIUS }];
  for (const [i, c] of solid.entries()) {
    expect(dist(c, FOREST) + c.r).toBeLessThan(FOREST.r);
    for (const other of solid.slice(i + 1)) expect(dist(c, other)).toBeGreaterThan(c.r + other.r);
    const p = { x: c.x, z: c.z };
    confineForest(p);
    expect(dist(p, c)).toBeCloseTo(c.r);
  }
});
