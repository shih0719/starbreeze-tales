import { describe, expect, it } from 'vitest';
import { dist, type Vec2 } from '../combat/shapes';
import { makeAttack, T } from '../tuning';
import { confineDungeon, generateDungeon, GUARD_HALLS } from './dungeon';
import { inCircle } from './trialMap';
import { NO_INPUT, SIM_DT, SimWorld } from './world';

function start(seed = 1) {
  const world = new SimWorld(seed);
  const player = world.addPlayer('p1');
  world.startTraining();
  world.trial.start('dungeon');
  return { world, player, trial: world.trial };
}

/** 不傳送、不改座標。只用移動輸入走到轉角或觸發房間戰鬥。keep = 保留路上冒出來的怪。 */
function walk(world: SimWorld, to: Vec2, keep = false) {
  const player = world.players[0];
  const { pos } = player;
  for (let i = 0; i < 600; i++) {
    const d = dist(pos, to);
    if (d < 0.12 || world.trial.phase !== 'explore') return;
    world.step(SIM_DT, () => ({ ...NO_INPUT, mx: (to.x - pos.x) / d, mz: (to.z - pos.z) / d }));
    if (keep) player.hp = player.maxHp;
    else if (world.trial.phase === 'explore') strike(world);
  }
  throw new Error(`卡在 (${pos.x}, ${pos.z})，無法抵達 (${to.x}, ${to.z})`);
}

function strike(world: SimWorld) {
  const spec = makeAttack({ name: 'test', damage: 99999, stagger: 0, hitstop: 0 });
  for (const e of world.enemies) if (e.alive) e.receiveHit({ spec, dirX: 0, dirZ: 1, heavy: false, breakBonus: 1, breakExtend: 0 });
}

function wait(world: SimWorld, seconds: number) {
  for (let i = 0; i < seconds / SIM_DT; i++) world.step(SIM_DT, () => NO_INPUT);
}

/** 把目前這場戰鬥的每一波都打完 */
function clear(world: SimWorld) {
  for (let i = 0; i < 20 && world.trial.phase === 'fight'; i++) {
    wait(world, T.trial.restTime + 0.2);
    strike(world);
    wait(world, 0.2);
  }
  expect(world.trial.phase).toBe('explore');
}

describe('沉星地宮', () => {
  it('從訓練場進入地宮，直走到第一個岔口，不能穿牆抄近路', () => {
    const { world, player, trial } = start();
    expect(world.obstacles).toHaveLength(0);
    for (let i = 0; i < 240; i++) world.step(SIM_DT, () => ({ ...NO_INPUT, mz: -1, dodge: i % 30 === 0 }));
    expect(trial.phase).toBe('explore');
    expect(player.pos.z).toBeLessThanOrEqual(trial.dungeon!.forks[0].split.z);
    expect(player.pos.z).toBeGreaterThan(trial.dungeon!.forks[0].split.z - 4);
  });

  it('逐段窮舉 256 種地形，兩路連通、繞路有泉水，最短路線也有一分鐘的步程', () => {
    for (let bits = 0; bits < 256; bits++) {
      const map = generateDungeon(bits * 0x010101);
      expect(map.forks).toHaveLength(GUARD_HALLS);
      expect(map.rooms).toHaveLength(GUARD_HALLS + 1);
      let length = 0;
      for (const [stage, fork] of map.forks.entries()) {
        const from = stage === 0 ? map.start : map.rooms[stage - 1];
        const room = map.rooms[stage];
        // 兩批冒怪點都在該側支路上，離分流與匯流口夠遠
        for (const spots of map.roams[stage]) {
          expect(spots).toHaveLength(2);
          for (const p of spots) {
            const q = { ...p };
            confineDungeon(q, map, stage);
            expect(q).toEqual(p);
            expect(dist(p, fork.split)).toBeGreaterThan(T.trial.dungeon.roamRange);
            expect(dist(p, fork.join)).toBeGreaterThan(T.trial.dungeon.roamRange);
          }
        }
        const distances = fork.paths.map((path, side) => {
          expect(path[0]).toEqual(fork.split);
          expect(path.at(-1)).toEqual(fork.join);
          const steps = [from, ...path, room];
          let n = 0, spring = false;
          for (let i = 1; i < steps.length; i++) {
            const a = steps[i - 1], b = steps[i];
            const d = dist(a, b);
            expect(b.z).toBeLessThanOrEqual(a.z);
            for (let k = 0; k <= d; k++) {
              const x = a.x + (b.x - a.x) * k / d, z = a.z + (b.z - a.z) * k / d;
              const p = { x, z };
              confineDungeon(p, map, stage);
              if (p.x !== x || p.z !== z) throw new Error(`地形 ${bits} 在 (${x}, ${z}) 斷開`);
              spring ||= inCircle(p, map.springs[stage]);
            }
            n += d;
          }
          expect(spring).toBe(side === fork.longSide);
          return n;
        });
        expect(distances[fork.longSide]).toBeGreaterThan(Math.min(...distances));
        length += Math.min(...distances);
        const north = { x: room.x, z: room.z - room.r - 5 };
        confineDungeon(north, map, stage);
        expect(north.z).toBeGreaterThanOrEqual(room.z - room.r);
      }
      expect(length + dist(map.rooms[GUARD_HALLS - 1], map.rooms[GUARD_HALLS])).toBeGreaterThanOrEqual(60 * T.moveSpeed);
    }
  });

  it.each([0, 5, 10, 15, 16, 21, 26, 31])('選路組合 %i 可從入口走到卡隆並結算一次', (route) => {
    const { world, player, trial } = start(70 + route);
    const map = trial.dungeon!;
    const rewards: number[] = [];
    world.bus.on('trialBank', e => rewards.push(e.gears));
    world.bus.on('trainingLoot', () => rewards.push(-1));
    for (const [i, fork] of map.forks.entries()) {
      const side = (route >> i) & 1;
      player.hp = player.maxHp - 40;
      for (const point of fork.paths[side]) walk(world, point);
      expect(trial.flowerUsed[i]).toBe(fork.longSide === side);
      expect(player.hp).toBe(player.maxHp - (fork.longSide === side ? 0 : 40));
      walk(world, map.rooms[i]);
      expect(trial.phase).toBe('fight');
      expect(trial.lock).toEqual(map.rooms[i]);
      expect(trial.activeLamps).toHaveLength(0);
      expect(trial.platesActive).toBe(false);
      wait(world, T.trial.restTime + 0.2);
      expect(world.enemies.some(e => e.alive)).toBe(true);
      clear(world);
      expect(trial.stage).toBe(i + 1);
      expect(trial.lock).toBeNull();
    }
    walk(world, map.rooms[GUARD_HALLS]);
    expect(trial.phase).toBe('boss');
    expect(trial.lock).toEqual(map.rooms[GUARD_HALLS]);
    expect(inCircle(world.boss!.pos, map.rooms[GUARD_HALLS])).toBe(true);
    strike(world);
    wait(world, 6);
    expect(trial.phase).toBe('result');
    expect(trial.result).toMatchObject({ gears: 1, retries: 0 });
    world.startTraining();
    expect(rewards).toEqual([1]);
    expect(trial.dungeon).toBeNull();
    expect(world.enemies.map(e => e.kind)).toEqual(['dummy']);
  });

  it('倒下後原圖原門重試，從頭開始才重抽，離開後可進入風車試煉', () => {
    const { world, player, trial } = start();
    const map = trial.dungeon!;
    const fork = map.forks[0];
    player.hp = 30;
    for (const point of fork.paths[fork.longSide]) walk(world, point);
    walk(world, map.rooms[0]);
    world.lumiOf(player).setForm(1, true);
    player.receiveEnemyHit(99999, { x: 0, z: 0 });
    wait(world, T.trial.downTime + 0.2);
    expect(trial.phase).toBe('failed');
    trial.retry();
    expect(trial.dungeon).toBe(map);
    expect(trial.flowerUsed[0]).toBe(true);
    expect(player.hp).toBe(player.maxHp);
    expect(trial.phase).toBe('explore');
    expect(inCircle(player.pos, map.rooms[0], 4)).toBe(true);
    walk(world, map.rooms[0]);
    expect(trial.phase).toBe('fight');
    trial.start(trial.kind);
    expect(trial.dungeon!.seed).not.toBe(map.seed);
    expect(trial.flowerUsed).toEqual(Array(GUARD_HALLS).fill(false));
    world.startTraining();
    trial.start();
    expect(trial.dungeon).toBeNull();
    expect(trial.flowerUsed).toHaveLength(2);
    expect(world.obstacles).toEqual(trial.lamps);
  });

  /** 保留怪物走左路，直到第一批冒出來 */
  const toFirstBatch = (world: SimWorld) => {
    for (const p of world.trial.dungeon!.forks[0].paths[0]) {
      if (world.enemies.some(e => e.alive)) return;
      walk(world, p, true);
    }
  };
  const onFloor = (world: SimWorld, p: Vec2) => {
    const q = { x: p.x, z: p.z };
    confineDungeon(q, world.trial.dungeon!, world.trial.stage);
    return dist(p, q) < 1e-6;
  };

  it('路上冒出一批怪，不封路，追擊時不穿牆', () => {
    const { world, player, trial } = start();
    toFirstBatch(world);
    expect(trial.phase).toBe('explore');
    expect(trial.lock).toBeNull();
    const mobs = world.enemies.filter(e => e.alive);
    expect(mobs).toHaveLength(5);
    for (const e of mobs) expect(dist(e.pos, player.pos)).toBeLessThan(12);
    for (let i = 0; i < 240; i++) {
      player.hp = player.maxHp;
      world.step(SIM_DT, () => NO_INPUT);
      for (const e of world.enemies) if (e.alive) expect(onFloor(world, e.pos)).toBe(true);
    }
  });

  it('沒清掉的怪跟進守衛廳，清完整廳才開門', () => {
    const { world, trial } = start();
    const map = trial.dungeon!;
    for (const p of map.forks[0].paths[0]) walk(world, p, true);
    walk(world, map.rooms[0], true);
    expect(trial.phase).toBe('fight');
    expect(world.enemies.filter(e => e.alive)).toHaveLength(10);
    wait(world, 0.1);
    for (const e of world.enemies) expect(inCircle(e.pos, map.rooms[0])).toBe(true);
    clear(world);
    expect(trial.stage).toBe(1);
  });

  it('路上倒下會重新冒怪，守衛廳倒下不重冒', () => {
    const { world, player, trial } = start();
    const map = trial.dungeon!;
    const die = () => {
      player.receiveEnemyHit(99999, player.pos);
      wait(world, T.trial.downTime + 0.2);
      trial.retry();
    };
    toFirstBatch(world);
    die();
    expect(world.enemies.filter(e => e.alive)).toHaveLength(0);
    toFirstBatch(world);
    expect(world.enemies.filter(e => e.alive)).toHaveLength(5);
    strike(world);
    for (const p of map.forks[0].paths[0].slice(-2)) walk(world, p);
    walk(world, map.rooms[0]);
    die();
    walk(world, map.forks[0].join, true);
    expect(world.enemies.filter(e => e.alive)).toHaveLength(0);
  });

  it('地宮雜兵血薄，離開後恢復原值', () => {
    const { world, trial } = start();
    expect(world.addMob('charger', 0, -4).maxHp).toBe(40);
    expect(world.addMob('shooter', 1, -4).hp).toBe(30);
    expect(world.addMob('brute', 2, -4).hp).toBe(150);
    expect(trial.parTime).toBe(300);
    world.startTraining();
    expect(world.addMob('charger', 0, -4).maxHp).toBe(T.mobs.charger.maxHp);
    expect(trial.parTime).toBe(T.trial.parTime);
  });

  it('守衛廳剩 4 隻就放第二波，清完固定掉星塵', () => {
    const { world, player, trial } = start();
    const map = trial.dungeon!;
    // 鋒之型露米會自己打怪，數量斷言改用癒之型
    world.lumiOf(player).setForm(1, true);
    for (const p of map.forks[0].paths[0]) walk(world, p);
    expect(trial.dust).toBe(0);
    walk(world, map.rooms[0]);
    wait(world, T.trial.restTime + 0.2);
    const first = world.enemies.filter(e => e.alive);
    expect(first).toHaveLength(5);
    const spec = makeAttack({ name: 'test', damage: 99999, stagger: 0, hitstop: 0 });
    first[0].receiveHit({ spec, dirX: 0, dirZ: 1, heavy: false, breakBonus: 1, breakExtend: 0 });
    wait(world, T.trial.restTime + 0.2);
    expect(world.enemies.filter(e => e.alive)).toHaveLength(9);
    strike(world);
    wait(world, 3);
    expect(trial.stage).toBe(1);
    expect(trial.dust).toBe(T.trial.dungeon.hallDust);
  });

  it('和卡隆同一幀倒下，已進入掉落階段仍能收完獎勵，不會卡在王房', () => {
    const { world, player, trial } = start();
    trial.stage = GUARD_HALLS;
    const bossRoom = trial.nextRoom;
    player.pos.set(bossRoom.x, 0, bossRoom.z);
    wait(world, 0.1);
    expect(trial.phase).toBe('boss');
    player.receiveEnemyHit(99999, world.boss!.pos);
    // 敵人出手後，玩家留下的燃燒地帶仍可能在同一幀擊破卡隆。
    strike(world);
    expect(player.alive).toBe(false);
    expect(trial.phase).toBe('loot');
    wait(world, 6);
    expect(trial.phase).toBe('result');
    expect(trial.pickups).toHaveLength(0);
    expect(trial.result?.gears).toBe(1);
  });
});
