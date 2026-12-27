import { describe, expect, it } from 'vitest';
import { dist, type Vec2 } from '../combat/shapes';
import { makeAttack, T } from '../tuning';
import { AMBUSH_R, confineDungeon, generateDungeon, GUARD_HALLS } from './dungeon';
import { inCircle } from './trialMap';
import { NO_INPUT, SIM_DT, SimWorld } from './world';

function start(seed = 1) {
  const world = new SimWorld(seed);
  const player = world.addPlayer('p1');
  world.startTraining();
  world.trial.start('dungeon');
  return { world, player, trial: world.trial };
}

/** 不傳送、不改座標。只用移動輸入走到轉角或觸發房間戰鬥。 */
function walk(world: SimWorld, to: Vec2) {
  const { pos } = world.players[0];
  for (let i = 0; i < 600; i++) {
    const d = dist(pos, to);
    if (d < 0.12 || world.trial.phase !== 'explore') return;
    world.step(SIM_DT, () => ({ ...NO_INPUT, mx: (to.x - pos.x) / d, mz: (to.z - pos.z) / d }));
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

/** 走到目的地；路上遇到伏兵就打完再走 */
function travel(world: SimWorld, to: Vec2) {
  walk(world, to);
  if (!world.trial.inAmbush) return;
  clear(world);
  walk(world, to);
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
        const plazas = map.ambushes[stage];
        // 兩個廣場的地板不重疊，整個活動範圍都可走，而且擋在該側支路上
        expect(Math.abs(plazas[0].x - plazas[1].x)).toBeGreaterThanOrEqual(2 * (AMBUSH_R + 1));
        plazas.forEach((c, side) => {
          for (let a = 0; a < 16; a++) {
            const x = c.x + Math.cos(a * Math.PI / 8) * c.r, z = c.z + Math.sin(a * Math.PI / 8) * c.r;
            const p = { x, z };
            confineDungeon(p, map, stage);
            expect(p).toEqual({ x, z });
          }
          expect(fork.paths[side].at(-2)!.x).toBe(c.x);
          expect(c.z - c.r).toBeGreaterThan(room.z + room.r);
        });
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
      for (const point of fork.paths[side]) travel(world, point);
      expect(trial.ambushCleared).toBe(true);
      expect(trial.flowerUsed[i]).toBe(fork.longSide === side);
      expect(player.hp).toBe(player.maxHp - (fork.longSide === side ? 0 : 40));
      travel(world, map.rooms[i]);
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
    for (const point of fork.paths[fork.longSide]) travel(world, point);
    travel(world, map.rooms[0]);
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
    travel(world, map.rooms[0]);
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

  it('伏兵封住廣場，清完才能開守衛廳；倒下後從上一廳重來並重新出現', () => {
    const { world, player, trial } = start();
    const map = trial.dungeon!;
    const plaza = map.ambushes[0][0];
    const enterPlaza = () => { for (const p of map.forks[0].paths[0]) walk(world, p); };

    enterPlaza();
    expect(trial.phase).toBe('fight');
    expect(trial.lock).toEqual(plaza);
    expect(trial.inAmbush).toBe(true);
    wait(world, T.trial.restTime + 0.2);
    expect(world.enemies.filter(e => e.alive)).toHaveLength(6);
    player.receiveEnemyHit(99999, plaza);
    wait(world, T.trial.downTime + 0.2);
    trial.retry();
    expect(trial.ambushCleared).toBe(false);
    expect(trial.lock).toBeNull();
    expect(dist(player.pos, map.start)).toBeLessThan(3);

    enterPlaza();
    expect(trial.lock).toEqual(plaza);
    clear(world);
    expect(trial.stage).toBe(0);
    expect(trial.ambushCleared).toBe(true);
    for (const p of map.forks[0].paths[0].slice(-2)) walk(world, p);
    walk(world, map.rooms[0]);
    expect(trial.lock).toEqual(map.rooms[0]);
    expect(trial.inAmbush).toBe(false);
    player.receiveEnemyHit(99999, map.rooms[0]);
    wait(world, T.trial.downTime + 0.2);
    trial.retry();
    expect(trial.ambushCleared).toBe(true);
    expect(inCircle(player.pos, map.rooms[0], 4)).toBe(true);
    walk(world, map.rooms[0]);
    clear(world);
    expect(trial.stage).toBe(1);
    expect(trial.ambushCleared).toBe(false);
  });

  it('沒打伏兵走到守衛廳不會開戰', () => {
    const { world, player, trial } = start();
    const room = trial.dungeon!.rooms[0];
    player.pos.set(room.x, 0, room.z);
    wait(world, 0.2);
    expect(trial.phase).toBe('explore');
    expect(trial.lock).toBeNull();
  });

  it('地宮雜兵血薄，離開後恢復原值', () => {
    const { world, trial } = start();
    expect(world.addMob('charger', 0, -4).maxHp).toBe(40);
    expect(world.addMob('shooter', 1, -4).hp).toBe(30);
    expect(world.addMob('brute', 2, -4).hp).toBe(150);
    expect(trial.parTime).toBe(480);
    world.startTraining();
    expect(world.addMob('charger', 0, -4).maxHp).toBe(T.mobs.charger.maxHp);
    expect(trial.parTime).toBe(T.trial.parTime);
  });

  it('守衛廳剩 4 隻就放第二波，每清完一處固定掉星塵', () => {
    const { world, player, trial } = start();
    const map = trial.dungeon!;
    // 鋒之型露米會自己打怪，數量斷言改用癒之型
    world.lumiOf(player).setForm(1, true);
    for (const p of map.forks[0].paths[0]) travel(world, p);
    wait(world, 3);
    expect(trial.dust).toBe(T.trial.dungeon.ambushDust);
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
    expect(trial.dust).toBe(T.trial.dungeon.ambushDust + T.trial.dungeon.hallDust);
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
