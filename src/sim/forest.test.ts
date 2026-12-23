import { describe, expect, it } from 'vitest';
import { dist, type Vec2 } from '../combat/shapes';
import { newSave, readSave } from '../progress/profile';
import { FOREST, GROVES, POOLS, SITES, TRAILHEAD, confineForest, type SiteId } from './forest';
import { NO_INPUT, SIM_DT, SimWorld } from './world';

function setup() {
  const world = new SimWorld();
  const player = world.addPlayer('p1');
  world.startTraining();
  const visits: SiteId[] = [];
  world.bus.on('forestDiscovery', ({ id }) => visits.push(id));
  function walk(to: Vec2) {
    for (let i = 0; i < 600; i++) {
      const d = dist(player.pos, to);
      if (d < 0.2) return;
      const mx = (to.x - player.pos.x) / d;
      const mz = (to.z - player.pos.z) / d;
      world.step(SIM_DT, () => ({ ...NO_INPUT, mx, mz }));
    }
    throw new Error(`無法走到 (${to.x}, ${to.z})`);
  }
  return { world, player, visits, walk };
}

describe('蕨光之森', () => {
  it('從南邊出發，祭壇等三處都發現後才啟動，每處只觸發一次', () => {
    const { world, player, visits, walk } = setup();
    world.forest.start([]);
    expect(dist(player.pos, TRAILHEAD)).toBe(0);
    expect(world.enemies).toHaveLength(0);
    walk(SITES.shrine);
    expect(visits).toEqual([]);
    for (const id of ['crystal', 'arch', 'mushroom'] as const) {
      walk(SITES[id]);
      expect(visits.at(-1)).toBe(id);
      walk(SITES.shrine);
    }
    expect(visits).toEqual(['crystal', 'arch', 'mushroom', 'shrine']);
    world.startTraining();
    expect(world.forest.active).toBe(false);
    expect(world.enemies[0].kind).toBe('dummy');
    world.forest.start(readSave({ ...newSave(), forest: visits })!.forest);
    walk(SITES.shrine);
    expect(visits).toHaveLength(4);
  });

  it('舊存檔從零開始，讀取部分進度時忽略重複、未知或尚未開放的地點', () => {
    expect(readSave({ v: 1, dust: 43 })).toMatchObject({ forest: [], dust: 43 });
    const data = readSave({ v: 1, forest: ['arch', 'arch', 'unknown', 'shrine', 'crystal'] })!;
    const { world, visits, walk } = setup();
    world.forest.start(data.forest);
    walk(SITES.shrine);
    walk(SITES.mushroom);
    walk(SITES.shrine);
    expect(visits).toEqual(['mushroom', 'shrine']);
  });

  it('無法穿過水面、密林或走出外圍', () => {
    for (const c of [...GROVES, ...POOLS]) {
      const p = { x: c.x, z: c.z };
      confineForest(p);
      expect(dist(p, c)).toBeCloseTo(c.r);
    }
    const { world, player } = setup();
    world.forest.start([]);
    for (let i = 0; i < 120; i++) world.step(SIM_DT, () => ({ ...NO_INPUT, mz: 1 }));
    expect(player.pos.z).toBeCloseTo(FOREST.r);
  });

  it('連線或戰鬥中不能切換到森林', () => {
    const { world } = setup();
    for (const role of ['host', 'guest'] as const) {
      world.role = role;
      world.forest.start([]);
      expect(world.forest.active).toBe(false);
    }
    world.role = 'solo';
    world.waves.start();
    world.forest.start([]);
    expect(world.forest.active).toBe(false);
    world.startBoss();
    world.forest.start([]);
    expect(world.forest.active).toBe(false);
    world.trial.start();
    world.forest.start([]);
    expect(world.forest.active).toBe(false);
  });
});
