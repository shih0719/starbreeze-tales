import { describe, expect, it, vi } from 'vitest';
import { laneHit } from '../../combat/shapes';
import { worldCheck } from '../../net/snapCheck';
import { Replica } from '../../net/replica';
import { makeAttack, T } from '../../tuning';
import { type TrialKind } from '../trial';
import { NO_INPUT, SIM_DT, SimWorld } from '../world';
import { createMapBoss } from '.';
import { MapBossSim } from './mapBoss';
import type { MapBossKind } from './info';

const run = (w: SimWorld, secs: number) => {
  for (let i = 0; i < Math.round(secs / SIM_DT); i++) w.step(SIM_DT, () => NO_INPUT);
};

function arena(kind: MapBossKind) {
  const world = new SimWorld();
  const p = world.addPlayer('p1');
  const boss = createMapBoss(world, kind, 0, 0);
  world.enemies.push(boss);
  world.boss = boss;
  p.reset(0, 4);
  return { world, p, boss };
}

describe('地圖 Boss 共用部分', () => {
  it.each(['dungeon', 'orbit', 'harbor', 'wind'] as TrialKind[])('%s 的最後一戰叫出正確的 Boss', (kind) => {
    const world = new SimWorld();
    world.addPlayer('p1');
    world.trial.start(kind);
    world.trial.stage = world.trial.bossStage;
    world.spawnTrialBoss();
    const b = world.boss!;
    expect(b instanceof MapBossSim ? b.boss : 'wind').toBe(kind);
  });

  it.each(['wind', 'dungeon', 'orbit', 'harbor'] as TrialKind[])('訓練場可叫出 %s 的 Boss，全程留在場內，擊破後掉素材並回到木樁', (kind) => {
    const world = new SimWorld();
    const p = world.addPlayer('p1');
    world.startTraining();
    const loot: number[] = [];
    world.bus.on('trainingLoot', (e) => loot.push(e.enemy));
    const b = world.startBoss(kind);
    expect(b.boss).toBe(kind);
    for (let i = 0; i < 40; i++) {
      p.hp = T.player.maxHp;
      run(world, 0.5);
      expect(Math.hypot(b.pos.x, b.pos.z)).toBeLessThanOrEqual(world.area.r);
    }
    b.receiveHit({ spec: makeAttack({ name: 't', stagger: 0, damage: 99999, hitstop: 0 }), dirX: 0, dirZ: 1, heavy: false, breakBonus: 1, breakExtend: 0 });
    run(world, 3);
    expect(loot).toEqual([b.id]);
    expect(world.enemies.map((e) => e.kind)).toEqual(['dummy']);
  });

  it.each(['dungeon', 'orbit', 'harbor'] as const)('%s 出招中的快照通過網路檢查，訪客重建後標記相同', (kind) => {
    const { world, p, boss } = arena(kind);
    for (let i = 0; i < 3600 && !(boss.state === 'cast' && boss.marks.length); i++) {
      p.hp = T.player.maxHp;
      run(world, SIM_DT);
    }
    expect(boss.marks.length).toBeGreaterThan(0);
    const snap = JSON.parse(JSON.stringify(world.snap()));
    expect(worldCheck(snap)).toBe(true);
    const guest = new SimWorld();
    guest.role = 'guest';
    new Replica(guest, () => {}).apply({ now: snap, next: null, u: 0, age: 0 }, SIM_DT, 'p2');
    const copy = guest.boss as MapBossSim;
    expect(copy.boss).toBe(kind);
    expect(copy.marks).toEqual(boss.marks);
    expect(copy.move).toBe(boss.move);
  });

  it('環形內圈與直線外側是安全的', () => {
    const { world, p, boss } = arena('orbit');
    boss.pos.set(0, 0, 9);
    const ring = { x: 0, z: 0, facing: 0, range: 6, arcDeg: null, inner: 3, damage: 10, fromX: 0, fromZ: 0 };
    p.reset(0, 1);
    world.attackArea(ring);
    expect(p.hp).toBe(T.player.maxHp);
    p.reset(0, 4);
    world.attackArea(ring);
    expect(p.hp).toBe(T.player.maxHp - 10);
    expect(laneHit({ x: 0, z: 0 }, 0, 8, 2, { x: 0.9, z: 7 }, 0.4)).toBe(true);
    expect(laneHit({ x: 0, z: 0 }, 0, 8, 2, { x: 1.5, z: 7 }, 0.4)).toBe(false);
    expect(laneHit({ x: 0, z: 0 }, 0, 8, 2, { x: 0, z: -0.5 }, 0.4)).toBe(false);
  });

  it('同時落下的多道直線只發出一次落下音效', () => {
    const { world, boss } = arena('orbit');
    const strikes: number[] = [];
    world.bus.on('enemyStrike', () => strikes.push(boss.t));
    boss.state = 'stalk';
    vi.spyOn(boss as any, 'chooseMove').mockReturnValue('beams');
    for (let i = 0; i < 600 && (boss.state as string) !== 'recover'; i++) run(world, SIM_DT);
    expect(boss.state).toBe('recover');
    expect(strikes).toHaveLength(2);
  });

  it('擊破後清掉標記並移除', () => {
    const { world, boss } = arena('harbor');
    boss.receiveHit({ spec: makeAttack({ name: 't', stagger: 0, damage: 99999, hitstop: 0 }), dirX: 0, dirZ: 1, heavy: false, breakBonus: 1, breakExtend: 0 });
    expect(boss.alive).toBe(false);
    expect(boss.marks).toEqual([]);
    run(world, 3);
    expect(world.boss).toBeNull();
  });
});
