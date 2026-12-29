import { describe, expect, it } from 'vitest';
import { dist, type Vec2 } from '../combat/shapes';
import { newSave, readSave } from '../progress/profile';
import { FOREST, GROVES, POOLS, SITES, TRAILHEAD, confineForest, forestExploration, type SiteId } from './forest';
import { commitDiscovery, loadSave } from '../progress/save';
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
  it('從南邊出發，四地標可先到祭壇，每處只記錄一次', () => {
    const { world, player, visits, walk } = setup();
    world.forest.start([]);
    expect(dist(player.pos, TRAILHEAD)).toBe(0);
    expect(world.forest.roster).toHaveLength(64);
    expect(world.enemies.every(e => dist(e.pos, TRAILHEAD) > 7)).toBe(true);
    walk(SITES.shrine);
    expect(visits).toEqual(['shrine']);
    expect(forestExploration(visits)).toBe(5);
    for (const id of ['crystal', 'arch', 'mushroom'] as const) {
      walk(SITES[id]);
      expect(visits.at(-1)).toBe(id);
      walk(SITES.shrine);
    }
    expect(visits).toEqual(['shrine', 'crystal', 'arch', 'mushroom']);
    expect(forestExploration(visits)).toBe(20);
    world.startTraining();
    expect(world.forest.active).toBe(false);
    expect(world.enemies[0].kind).toBe('dummy');
    world.forest.start(readSave({ ...newSave(), forest: visits })!.forest);
    walk(SITES.shrine);
    expect(visits).toHaveLength(4);
  });

  it('舊存檔從零開始，讀取部分進度時忽略重複、未知或尚未開放的地點', () => {
    expect(readSave({ v: 1, dust: 43 })).toMatchObject({ forest: [], dust: 43 });
    const raw = JSON.stringify({ v: 1, forest: ['arch', 'arch', 'unknown', 'shrine', 'crystal'] });
    const files = new Map([['starbreeze-tales.save', raw]]);
    const store = () => ({
      getItem: (key: string) => files.get(key) ?? null,
      setItem: (key: string, value: string) => files.set(key, value),
    }) as unknown as Storage;
    const { data } = loadSave(store);
    const { world, visits, walk } = setup();
    world.forest.start(data.forest, 'forest', {
      legacyShrinePending: data.legacyShrinePending,
      commit: (kind, id) => commitDiscovery(data, kind, id, store),
    });
    walk(SITES.shrine);
    expect(loadSave(store).data).toMatchObject({ dust: 0, experience: 410, legacyShrinePending: true });
    walk(SITES.mushroom);
    walk(SITES.shrine);
    expect(visits).toEqual(['shrine', 'mushroom', 'shrine']);
    expect(loadSave(store).data).toMatchObject({ dust: 20, experience: 420, legacyShrinePending: false });
  });

  it('地標保存失敗時停住，重試成功後才標記和通知', () => {
    const { world, player, visits } = setup();
    let writable = false;
    world.forest.start([], 'forest', { commit: () => writable ? { ok: true, dust: 0 } : { ok: false } });
    world.placePlayers(0, 0);
    world.step(SIM_DT, () => NO_INPUT);
    expect(world.forest.saveBlocked).toBe(true);
    expect(world.forest.found.size).toBe(0);
    expect(visits).toEqual([]);
    world.step(SIM_DT, () => ({ ...NO_INPUT, mx: 1 }));
    expect(player.pos.x).toBe(0);
    writable = true;
    world.forest.commitVisit();
    world.forest.commitVisit();
    expect(visits).toEqual(['shrine']);
    expect(world.forest.saveBlocked).toBe(false);
  });

  it('進圖後無法切入試煉或訓練，離場時清空本趟資料', () => {
    const { world } = setup();
    world.forest.start(['crystal']);
    world.waves.start();
    world.trial.start();
    expect(world.mode).toBe('forest');
    expect(world.waves.active || world.trial.active).toBe(false);
    expect(() => world.startBoss()).toThrow();
    world.startTraining();
    expect(world.mode).toBe('training');
    expect(world.forest.found.size).toBe(0);
    world.forest.start([], 'frost');
    expect(world.mode).toBe('frost');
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
