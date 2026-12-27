import { defaultHands } from '../progress/build';
import { describe, expect, it } from 'vitest';
import { SimWorld, SIM_DT, NO_INPUT, type PlayerInput } from './world';
import { BossSim } from './boss';
import { MapBossSim } from './bosses/mapBoss';
import { MobSim } from './mob';
import type { EnemySim } from './enemy';
import { STAGE, type TrialKind } from './trial';
import { confineHarbor, PORT_ROOMS, portCheckpoint, TRAILS, WELLS, WINCH } from './harbor';
import { arcOpen, confineOrbit, CORE, LANDING, RADIUS, SPRINGS, STATIONS } from './orbit';
import { CHECKPOINTS, HUB, ISLE_E, ISLE_W, LAMPS, PLATES, ROOM_A, ROOM_B, ROOM_BOSS, confineToMap, inCircle } from './trialMap';
import { T, makeAttack } from '../tuning';
import { newSave } from '../progress/profile';
import type { Loadout } from '../progress/build';
import { angleDiff, angleTo, dist, facingVec, type Vec2, areaHit } from '../combat/shapes';

const inp = (p: Partial<PlayerInput> = {}): PlayerInput => ({ ...NO_INPUT, ...p });

function run(world: SimWorld, seconds: number, input: () => PlayerInput = () => NO_INPUT): void {
  for (let i = 0; i < Math.round(seconds / SIM_DT); i++) world.step(SIM_DT, input);
}

function setup(seed = 1, kind: TrialKind = 'wind') {
  const world = new SimWorld(seed);
  const p = world.addPlayer('p1');
  world.trial.start(kind);
  return { world, p, trial: world.trial };
}

/** 直接跳到某個進度 */
function jump(stage: number, seed = 1) {
  const s = setup(seed);
  s.trial.stage = stage;
  s.trial.retry();
  s.trial.retries = 0;
  return s;
}

const walkable = (p: Vec2, angle: number, gate = true) => {
  const q = { ...p };
  confineToMap(q, angle, gate);
  return dist(p, q) < 1e-6;
};

const smash = makeAttack({ name: 't', damage: 99999, stagger: 0, hitstop: 0 });
function killAll(world: SimWorld): void {
  for (const e of world.enemies) if (e.alive) e.receiveHit({ spec: smash, dirX: 0, dirZ: 1, heavy: false, breakBonus: 1, breakExtend: 0 });
}
/** 把這場戰鬥的每一波都打完 */
function clearFight(world: SimWorld): void {
  for (let i = 0; i < 10 && world.trial.phase === 'fight'; i++) {
    run(world, T.trial.restTime + 0.2);
    killAll(world);
    run(world, 0.1);
  }
}
const lightLamp = (l: { receiveHit(h: never): unknown }) => l.receiveHit(undefined as never);

describe('星環天文台', () => {
  it('三座星台各自開放相鄰弧橋，未點亮前不可穿越虛空', () => {
    for (let mask = 0; mask < 8; mask++) {
      for (let i = 0; i < 2; i++) {
        const open = !!(mask & (i === 0 ? 3 : 6));
        expect(arcOpen(mask, i)).toBe(open);
        for (let j = 0; j <= 90; j++) {
          const a = (i * 90 + j) * Math.PI / 180;
          const p = { x: -RADIUS * Math.cos(a), z: -RADIUS * Math.sin(a) };
          const q = { ...p };
          confineOrbit(q, mask);
          if (open) expect(dist(p, q)).toBeLessThan(1e-6);
          else if (j === 45) expect(dist(p, q)).toBeGreaterThan(10);
        }
      }
    }
  });

  it('星泉需開橋，滿血不消耗，倒下重試保留進度，重新出發清除進度', () => {
    const { world, trial, p } = setup(9, 'orbit');
    const move = ({ x, z }: Vec2) => { p.pos.set(x, 0, z); run(world, 0.1); };
    expect(world.obstacles).toHaveLength(0);
    expect(trial.flowerReady(0)).toBe(false);
    move(STATIONS[0]);
    clearFight(world);
    expect(trial.orbitMask).toBe(1);
    move(SPRINGS[0]);
    expect(trial.flowerReady(0)).toBe(true);
    p.hp -= 20;
    run(world, 0.1);
    expect(p.hp).toBe(p.maxHp);
    expect(trial.flowerReady(0)).toBe(false);
    move(STATIONS[0]);
    expect(trial.phase).toBe('explore');
    move(STATIONS[1]);
    world.lumiOf(p).setForm(1, true);
    p.receiveEnemyHit(99999, CORE);
    run(world, T.trial.downTime + 0.3);
    expect(trial.phase).toBe('failed');
    trial.retry();
    expect(trial.orbitMask).toBe(1);
    expect(trial.flowerReady(0)).toBe(false);
    expect(trial.dust).toBeGreaterThan(0);
    expect(dist(p.pos, STATIONS[1])).toBeCloseTo(STATIONS[1].r + 3);
    trial.start(trial.kind);
    expect(trial.orbitMask).toBe(0);
    expect(trial.flowerUsed).toEqual([false, false]);
    expect(dist(p.pos, LANDING)).toBe(0);
    world.startTraining();
    expect(trial.orbitMask).toBeNull();
  });
});

/** 踩一下某個機關再走開，等浮橋停下 */
function press(world: SimWorld, i: number): void {
  const p = world.players[0];
  p.pos.set(PLATES[i].x, 0, PLATES[i].z);
  run(world, 0.1);
  p.pos.set(PLATES[i].x, 0, PLATES[i].z + 1.6);
  run(world, T.trial.turnTime + 0.1);
}

describe('trial map', () => {
  it('the L bridge always connects exactly two neighbouring islands', () => {
    const tips: [string, Vec2][] = [
      ['S', { x: 0, z: -27.6 }],
      ['E', { x: 10.4, z: -38 }],
      ['N', { x: 0, z: -48.4 }],
      ['W', { x: -10.4, z: -38 }],
    ];
    const linked = (a: number) => tips.filter(([, p]) => walkable(p, a)).map(([n]) => n).join('');
    expect(linked(Math.PI)).toBe('NW');
    expect(linked(Math.PI * 1.5)).toBe('SW');
    expect(linked(0)).toBe('SE');
    expect(linked(Math.PI / 2)).toBe('EN');
  });

  it('checkpoints, plates and lamps are on solid ground, and the gate blocks the boss bridge', () => {
    for (const p of [...CHECKPOINTS, ...PLATES, ...LAMPS]) expect(walkable(p, Math.PI / 4), JSON.stringify(p)).toBe(true);
    expect(walkable({ x: 0, z: -72 }, 0, false)).toBe(false);
    // 重試點不能一站上去就觸發下一場戰鬥
    expect(inCircle(CHECKPOINTS[2], ROOM_B, -2)).toBe(false);
    expect(inCircle(CHECKPOINTS[3], ROOM_BOSS, -3)).toBe(false);
  });

  it('nobody can cross the void by dodging', () => {
    const { world, p, trial } = jump(STAGE.wind);
    p.pos.set(0, 0, -26);
    let i = 0;
    run(world, 6, () => inp({ mz: -1, dodge: i++ % 5 === 0 }));
    expect(trial.stage).toBe(STAGE.wind);
    expect(inCircle(p.pos, ROOM_A, 0.01)).toBe(true);
  });
});

describe('trial flow', () => {
  it('entering the first room locks it until every wave is dead', () => {
    const { world, p, trial } = setup();
    expect(trial.phase).toBe('explore');
    p.pos.set(0, 0, -14);
    run(world, 0.1);
    expect(trial.phase).toBe('fight');
    run(world, 3, () => inp({ mz: 1 }));
    expect(inCircle(p.pos, ROOM_A, 0.01)).toBe(true); // 走不出去
    for (let i = 0; i < T.trial.roomA.length; i++) {
      run(world, T.trial.restTime + 0.1);
      expect(world.enemies.length).toBeGreaterThan(0);
      for (const e of world.enemies) expect(inCircle(e.pos, ROOM_A)).toBe(true);
      killAll(world);
      run(world, 0.6);
    }
    expect(trial.stage).toBe(STAGE.wind);
    expect(trial.lock).toBeNull();
  });

  it('each step on a plate turns the bridge once; from every isle the way on is reachable', () => {
    const { world, trial } = jump(STAGE.wind);
    let turns = 0;
    world.bus.on('windPlate', () => turns++);
    world.players[0].pos.set(PLATES[0].x, 0, PLATES[0].z);
    run(world, 4); // 一直站著只算一次
    expect(turns).toBe(1);
    expect(angleDiff(trial.hubAngle, Math.PI * 1.5)).toBeCloseTo(0);
    for (const plate of [0, 1, 2]) {
      const seen = new Set<number>();
      for (let i = 0; i < 4; i++) {
        press(world, plate);
        seen.add(Math.round((((trial.hubAngle / (Math.PI / 2)) % 4) + 4) % 4) % 4);
      }
      expect(seen.size, `plate ${plate}`).toBe(4);
    }
  });

  it('plates do nothing before the first fight is won', () => {
    const { world, p } = setup();
    let turns = 0;
    world.bus.on('windPlate', () => turns++);
    p.pos.set(PLATES[0].x, 0, PLATES[0].z);
    run(world, 1);
    expect(turns).toBe(0);
  });

  it('players standing on the bridge are carried along', () => {
    const { world, p, trial } = jump(STAGE.wind);
    trial.hubAngle = 0;
    press(world, 0);
    // 站上浮橋後由另一名玩家踩機關
    const other = world.addPlayer('p2');
    other.reset(PLATES[0].x, PLATES[0].z + 2);
    const a = trial.hubAngle;
    const v = facingVec(a);
    p.pos.set(HUB.x + v.x * 6, 0, HUB.z + v.z * 6);
    run(world, 0.05);
    other.pos.z = PLATES[0].z;
    run(world, T.trial.turnTime + 0.1);
    const w = facingVec(a + Math.PI / 2);
    expect(p.pos.x).toBeCloseTo(HUB.x + w.x * 6, 3);
    expect(p.pos.z).toBeCloseTo(HUB.z + w.z * 6, 3);
  });

  function lampRoom() {
    const s = jump(STAGE.lamps);
    s.p.pos.set(0, 0, -53);
    run(s.world, 0.1);
    expect(s.trial.phase).toBe('fight');
    return s;
  }

  it('a swing lights a lamp without dealing damage or building resonance', () => {
    const { world, p, trial } = lampRoom();
    let hits = 0;
    world.bus.on('hit', () => hits++);
    p.pos.set(LAMPS[1].x, 0, LAMPS[1].z + 1.5);
    let first = true;
    run(world, 0.4, () => inp({ attack: first && !(first = false) }));
    expect(trial.litLamps).toBe(1);
    expect(hits).toBe(0);
    expect(p.resonance).toBe(0);
    world.clearEnemies();
    run(world, T.trial.lampBurn + 0.1, () => (world.clearEnemies(), NO_INPUT));
    expect(trial.litLamps).toBe(0);
  });

  it('lighting all three shatters the enemies, stays lit, and opens the gate once the room is clear', () => {
    const { world, trial } = lampRoom();
    run(world, T.trial.restTime + 1);
    expect(world.enemies.length).toBeGreaterThan(0);
    trial.lamps.forEach(lightLamp);
    run(world, 0.05);
    expect(world.enemies.every((e) => e.broken)).toBe(true);
    for (let i = 0; i < 40 && trial.stage === STAGE.lamps; i++) {
      killAll(world);
      run(world, 0.5);
    }
    expect(trial.litLamps).toBe(3);
    expect(trial.gateOpen).toBe(true);
  });

  it('killing everything is not enough while the lamps are dark', () => {
    const { world, trial } = lampRoom();
    for (let i = 0; i < 20; i++) {
      killAll(world);
      run(world, 0.5);
    }
    expect(trial.stage).toBe(STAGE.lamps);
    expect(trial.phase).toBe('fight');
  });

  it('going down fails the trial; retry restarts the area with full HP and only keeps saved dust', () => {
    const { world, p, trial } = lampRoom();
    run(world, T.trial.restTime + 0.2);
    trial.dust = 7;
    trial.lamps.forEach(lightLamp);
    p.receiveEnemyHit(9999, p.pos.clone().setX(1));
    expect(p.state).toBe('down');
    expect(p.hp).toBe(0);
    world.lumiOf(p).setForm(1, true);
    run(world, T.trial.downTime + 5, () => inp({ attack: true, dodge: true, mx: 1, link: true }));
    expect(trial.phase).toBe('failed');
    expect(p.hp).toBe(0); // 癒之型不會把人救回來
    const t = trial.time;
    trial.retry();
    expect(trial.phase).toBe('explore');
    expect(trial.stage).toBe(STAGE.lamps);
    expect(p.hp).toBe(T.player.maxHp);
    expect(world.enemies).toHaveLength(0);
    expect([trial.dust, trial.litLamps, trial.retries, trial.time]).toEqual([0, 0, 1, t]);
  });

  it('killing the boss drops rewards and leads to the results', () => {
    const { world, p, trial } = jump(STAGE.boss);
    const rewards: number[] = [];
    world.bus.on('trainingLoot', () => rewards.push(-1));
    world.bus.on('trialBank', e => rewards.push(e.gears));
    p.pos.set(0, 0, -80);
    run(world, 0.1);
    expect(trial.phase).toBe('boss');
    expect(inCircle(world.boss!.pos, ROOM_BOSS)).toBe(true);
    killAll(world);
    expect(trial.phase).toBe('loot');
    run(world, 6);
    expect(trial.phase).toBe('result');
    expect(world.boss).toBeNull();
    expect(world.enemies).toHaveLength(0); // 不會冒出訓練木樁
    expect(trial.result).toMatchObject({ stars: [true, true, true], gears: 1, dust: T.trial.dust.boss + 3 * T.trial.starBonus });
    expect(rewards).toEqual([1]);
  });

  it('leaving at any point puts everything back to training', () => {
    for (const leave of ['startTraining', 'startBoss', 'waves'] as const) {
      const { world, p, trial } = lampRoom();
      if (leave === 'waves') world.waves.start();
      else world[leave]();
      expect(trial.active).toBe(false);
      expect(dist(p.pos, { x: 0, z: 0 })).toBeLessThan(5);
      expect(world.targets.some((t) => t.prop)).toBe(false);
      run(world, 3);
      for (const e of world.enemies) expect(inCircle(e.pos, world.area)).toBe(true);
    }
  });
});

describe('赤帆斷港', () => {
  it('未過關不能抄近路，單靠絞盤或清空貨場皆不能走上吊橋', () => {
    const accessible = (v: Vec2, stage: number, winch: boolean) => {
      const p = { x: v.x, z: v.z };
      confineHarbor(p, stage, winch);
      return dist(p, v) < 0.001;
    };
    expect(accessible(WELLS[0], 0, false)).toBe(false);
    expect(accessible(WINCH, 1, false)).toBe(false);
    expect(accessible(WINCH, 2, false)).toBe(true);
    for (const [i, room] of PORT_ROOMS.entries()) {
      if (i) expect(accessible(room, i - 1, true)).toBe(false);
      expect(accessible(room, i, true)).toBe(true);
      expect(accessible(portCheckpoint(i), i, true)).toBe(true);
      expect(inCircle(portCheckpoint(i), room)).toBe(false);
    }
    for (const p of TRAILS[3].points.slice(1)) expect(accessible(p, 3, false)).toBe(false);
  });

  it('泉水用完不能重領，絞盤只啟動一次，重試保留絞盤，重新開始則重設', () => {
    const { world, trial, p } = setup(55, 'harbor');
    trial.stage = 2;
    const move = (to: Vec2) => { p.pos.set(to.x, 0, to.z); run(world, 0.1); };
    let pulls = 0;
    world.bus.on('portWinch', () => pulls++);
    p.hp -= 20;
    move(WELLS[1]);
    expect(p.hp).toBe(p.maxHp);
    p.hp -= 20;
    move(WELLS[1]);
    expect(p.hp).toBe(p.maxHp - 20);
    move(WINCH);
    move(PORT_ROOMS[2]);
    expect(trial.phase).toBe('fight');
    trial.retry();
    expect(trial.winch).toBe(true);
    expect(trial.flowerReady(1)).toBe(false);
    expect(dist(p.pos, portCheckpoint(2))).toBeLessThan(0.01);
    move(WINCH);
    expect(pulls).toBe(1);
    trial.start(trial.kind);
    expect(trial.winch).toBe(false);
    expect(trial.flowerUsed).toEqual([false, false]);
    world.startTraining();
    expect(trial.winch).toBeNull();
  });
});

// 兩條南岸路線 × 兩種解鎖順序。透過實際移動輸入跑完每個轉角。
function harborRoutes(detour: boolean, winchFirst: boolean) {
  const routes = TRAILS.slice(0, 4).map(t => t.points.slice(0, -1));
  if (detour) routes[1].splice(1, 2, ...TRAILS[4].points);
  const spur = TRAILS[5].points;
  const trip = [...spur, ...spur.slice(0, -1).reverse()];
  if (winchFirst) routes[2].splice(-1, 1, ...trip);
  else routes[3].splice(1, 0, ...trip, PORT_ROOMS[2]);
  return routes;
}

/** 從入口打到結算的機器人；skill = 看到預警時閃得掉的比例 */
function playThrough(seed: number, weapon: number, skill = 0.8, form = 2, loadout?: Loadout, kind: TrialKind = 'wind', order = [0, 1, 2]) {
  const { world, p, trial } = setup(seed, kind);
  // 相鄰星台走外環，東西兩端互換時走中央直橋。
  const orbitRoutes = order.map((to, i): Vec2[] => {
    const from = order[i - 1];
    if (i === 0 || Math.abs(from - to) !== 1) return [CORE];
    return Array.from({ length: 8 }, (_, j) => {
      const a = (from + (to - from) * j / 8) * Math.PI / 2;
      return { x: -RADIUS * Math.cos(a), z: -RADIUS * Math.sin(a) };
    });
  });
  const harbor = kind === 'harbor' ? harborRoutes(!!(seed & 1), !!(seed & 2)) : null;
  const routes = trial.dungeon?.forks.map((fork, i) => [...fork.paths[(seed + i) % 2]]);
  p.setLoadout({ ...(loadout ?? p.loadout), hands: defaultHands(weapon) });
  const log: string[] = [];
  world.bus.on('roomClear', (e) => log.push(`${e.stage}@${trial.time.toFixed(0)}`));
  world.bus.on('trialFail', () => log.push(`fail@${trial.time.toFixed(0)}`));
  let steps = 0;
  let judged = '';
  let willDodge = false;
  /** 預警快結束且自己在危險範圍附近時，往側邊閃 */
  const leadOf = (e: EnemySim): number => {
    if (e instanceof BossSim && e.state === 'tele') return e.telegraph - e.t;
    if (e instanceof MobSim && e.state === 'tele') return e.def.telegraph - e.t;
    // 地圖 Boss：只看已經預警、而且會打到自己的標記
    if (e instanceof MapBossSim && e.state === 'cast') {
      return Math.min(Infinity, ...e.marks.filter((m) => m.from <= e.t && m.at > e.t && areaHit(m, p.pos, p.radius)).map((m) => m.at - e.t));
    }
    return Infinity;
  };
  const evade = (): boolean => {
    for (const e of world.enemies) {
      const lead = leadOf(e);
      if (lead > 0.1 || (dist(e.pos, p.pos) > 7 && !(e instanceof MapBossSim))) continue;
      const key = `${e.id}@${Math.round((world.time + lead) * 5)}`;
      if (key !== judged) willDodge = world.rand() < skill;
      judged = key;
      if (willDodge) return true;
    }
    return world.hazards.some((h) => dist(h.pos, p.pos) < 1.5 && world.rand() < skill * 0.2);
  };
  const go = (to: Vec2): Partial<PlayerInput> => {
    const d = dist(p.pos, to) || 1;
    return d < 0.15 ? {} : { mx: (to.x - p.pos.x) / d, mz: (to.z - p.pos.z) / d };
  };
  /** 紋章冷卻好就用；鐵壁架只在對方快出手時用，風車連轉留到共鳴夠再用 */
  const skills = (i: number, near: boolean, foe?: EnemySim): Partial<PlayerInput> => {
    const ready = (s: 0 | 1): boolean => {
      const id = p.crests[s];
      if (!id || i % 20 !== s * 10 || p.crest.cooldown(id) > 0) return false;
      if (id === 'starRush') return !!foe?.broken;
      if (id === 'windmill') return near && p.resonance >= T.crests.windmill.cost;
      return near && (id !== 'guard' || leadOf(foe!) < 0.4);
    };
    return { skill1: ready(0), skill2: ready(1) };
  };
  const input = (): PlayerInput => {
    const i = Math.round(world.time / SIM_DT);
    // 預警快結束時先停手，慢武器才來得及閃
    const tick = i % 6 === 0 && !world.enemies.some((e) => leadOf(e) < 0.45 && dist(e.pos, p.pos) < 7);
    if (i <= 1) return inp({ lumiSelect: form });
    if (evade()) return inp({ dodge: true, mx: Math.cos(p.facing), mz: -Math.sin(p.facing) });
    if (trial.phase === 'fight') {
      const dark = trial.activeLamps.filter((l) => !l.lit).sort((a, b) => dist(a.pos, p.pos) - dist(b.pos, p.pos))[0];
      const foe = world.enemies.filter((e) => e.alive).sort((a, b) => dist(a.pos, p.pos) - dist(b.pos, p.pos))[0];
      const tg = dark ?? foe;
      if (!tg) return NO_INPUT as PlayerInput;
      const near = dist(p.pos, tg.pos) < tg.radius + 1.7;
      return inp({ ...go(tg.pos), attack: near && tick, link: i % 30 === 0, ...skills(i, near && !dark, foe) });
    }
    if (trial.phase === 'boss' && world.boss) {
      const b = world.boss;
      const behind = Math.abs(angleDiff(angleTo(b.pos, p.pos), b.facing + Math.PI)) < 0.7;
      if (b.coreOpen && !b.broken && !behind) {
        const a = angleTo(b.pos, p.pos);
        const v = facingVec(a + (angleDiff(b.facing + Math.PI, a) > 0 ? 0.6 : -0.6));
        return inp(go({ x: b.pos.x + v.x * 2.4, z: b.pos.z + v.z * 2.4 }));
      }
      return inp({ ...(dist(p.pos, b.pos) > 2.3 ? go(b.pos) : {}), attack: dist(p.pos, b.pos) < 3.4 && tick, link: i % 30 === 0, ...skills(i, dist(p.pos, b.pos) < 3.4, b) });
    }
    if (trial.phase !== 'explore') return NO_INPUT as PlayerInput;
    // 路上冒出來的怪貼身了就先打
    const ambusher = world.enemies.find((e) => e.alive && dist(e.pos, p.pos) < e.radius + 1.7);
    if (ambusher && !trial.turning) return inp({ ...go(ambusher.pos), attack: tick, ...skills(i, true, ambusher) });
    if (harbor) {
      const route = harbor[trial.stage];
      if (route.length && dist(p.pos, route[0]) < 0.2) route.shift();
      return inp(go(route[0] ?? PORT_ROOMS[trial.stage]));
    }
    if (trial.orbitMask !== null) {
      if (trial.gateOpen) return inp(go(CORE));
      const route = orbitRoutes[trial.stage];
      if (route.length && dist(p.pos, route[0]) < 0.2) route.shift();
      return inp(go(route[0] ?? STATIONS[order[trial.stage]]));
    }
    if (trial.dungeon) {
      const route = routes?.[trial.stage];
      if (route?.length && dist(p.pos, route[0]) < 0.2) route.shift();
      return inp(go(route?.[0] ?? trial.dungeon.rooms[trial.stage]));
    }
    if (trial.stage === STAGE.entrance) return inp(go(ROOM_A));
    if (trial.stage === STAGE.boss) return inp(go(p.pos.z > -66 ? { x: 0, z: -67.8 } : ROOM_BOSS));
    // 浮橋謎題
    if (trial.turning) return NO_INPUT as PlayerInput;
    const q = Math.round((((trial.hubAngle / (Math.PI / 2)) % 4) + 4) % 4) % 4;
    if (inCircle(p.pos, ROOM_A) && q !== 0) return inp(go(trial.plateDown[0] ? ROOM_A : PLATES[0]));
    if (inCircle(p.pos, ISLE_E) && q !== 1) return inp(go(trial.plateDown[1] ? ISLE_E : PLATES[1]));
    if (q === 0) return inp(go(p.pos.z > -36.6 ? (Math.abs(p.pos.x) > 0.8 ? { x: 0, z: -26 } : { x: 0, z: -38 }) : ISLE_E));
    if (inCircle(p.pos, ROOM_B, 0.5)) return inp(go(ROOM_B));
    return inp(go(p.pos.x > 1 ? HUB : ROOM_B));
  };
  while (trial.phase !== 'result' && steps++ < 1500) {
    run(world, 0.5, input);
    if (trial.phase === 'failed') trial.retry();
  }
  return { trial, log, world };
}

describe('trial from start to finish', () => {
  it.each([40, 41, 42, 43])('赤帆斷港路線 %i 以初始裝備從南岸到燈塔完成結算', seed => {
    const { trial, log, world } = playThrough(seed, 0, 0.85, 1, newSave().presets[0], 'harbor');
    expect(trial.phase, JSON.stringify([log, world.players[0].pos, trial.stage])).toBe('result');
    expect(trial.gateOpen).toBe(true);
    expect(trial.lock).toEqual(PORT_ROOMS[3]);
    expect(trial.result?.gears).toBe(1);
  });

  it.each([[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]])(
    '星環天文台依序走訪 %i → %i → %i，用起始配置從入口打到結算', (a, b, c) => {
      const { trial, log } = playThrough(31 + a, 0, 0.85, 1, newSave().presets[0], 'orbit', [a, b, c]);
      expect(trial.phase, log.join(' ')).toBe('result');
      expect(trial.orbitMask).toBe(7);
      expect(trial.lock).toEqual(CORE);
      expect(trial.result?.gears).toBe(1);
      expect(log.filter(entry => !entry.startsWith('fail'))).toHaveLength(3);
    },
  );

  it('沉星地宮可使用初始配置，靠移動與戰鬥輸入從入口打到結算', { timeout: 20000 }, () => {
    newSave().presets.forEach((loadout, i) => {
      const { trial, log } = playThrough(31 + i, 0, 0.8, i === 0 ? 1 : 2, loadout, 'dungeon');
      expect(trial.phase, log.join(' ')).toBe('result');
      expect(trial.result?.gears).toBe(1);
    });
  });

  it('can be completed with every weapon', { timeout: 20000 }, () => {
    const rows = T.weapons.map((w, i) => {
      const r = playThrough(11 + i, i);
      return { w: w.name, phase: r.trial.phase, stage: r.trial.stage, pos: r.world.players[0].pos.toArray(), ...r.trial.result, log: r.log.join(' ') };
    });
    for (const r of rows) expect(r.phase, JSON.stringify(r)).toBe('result');
  });

  it('can be completed with each starting preset', { timeout: 20000 }, () => {
    newSave().presets.forEach((l, i) => {
      const r = playThrough(21 + i, 0, 0.8, 2, l);
      expect(r.trial.phase, JSON.stringify(l)).toBe('result');
    });
  });
});
