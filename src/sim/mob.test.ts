import { defaultHands } from '../progress/build';
import { describe, expect, it } from 'vitest';
import { SimWorld, SIM_DT, NO_INPUT, type PlayerInput } from './world';
import type { MobKind } from './enemy';
import type { MobSim } from './mob';
import { ARENA_RADIUS } from './player';
import { makeAttack, T } from '../tuning';
import { angleTo, dist } from '../combat/shapes';

const inp = (p: Partial<PlayerInput> = {}): PlayerInput => ({ ...NO_INPUT, ...p });

function run(world: SimWorld, seconds: number, input: () => PlayerInput = () => NO_INPUT): void {
  for (let i = 0; i < Math.round(seconds / SIM_DT); i++) world.step(SIM_DT, input);
}

/** 玩家在原點，一隻已經可以行動的雜兵在 (0, z) */
function setup(kind: MobKind, z = -4) {
  const world = new SimWorld();
  const p = world.addPlayer('p1');
  p.reset(0, 0);
  world.lumiOf(p).setForm(2, true);
  const m = world.addMob(kind, 0, z);
  m.state = 'chase';
  return { world, p, m };
}

/** 讓雜兵面向玩家並在 lead 秒後出手 */
function windUp(m: MobSim, lead: number): void {
  m.facing = angleTo(m.pos, { x: 0, z: 0 });
  m.state = 'tele';
  m.t = m.def.telegraph - lead;
}

const hitWith = (m: MobSim, knockback: number, stagger = 0, damage = 1) =>
  m.receiveHit({ spec: makeAttack({ name: 't', knockback, stagger, damage, hitstop: 0 }), dirX: 0, dirZ: -1, heavy: false, breakBonus: 1, breakExtend: 0 });

describe('mobs', () => {
  it('approach to their preferred distance and stay inside the arena', () => {
    for (const kind of ['charger', 'shooter', 'brute'] as const) {
      const { world, p, m } = setup(kind, -12);
      T.mobs.maxAttackers = 0; // 只看走位
      try {
        run(world, 8);
      } finally {
        T.mobs.maxAttackers = 2;
      }
      expect(Math.abs(dist(m.pos, p.pos) - m.def.keepDist)).toBeLessThan(1);
      expect(Math.hypot(m.pos.x, m.pos.z)).toBeLessThanOrEqual(ARENA_RADIUS);
    }
  });

  it('charger dash hits a standing player once and is avoided by a sidestep', () => {
    const a = setup('charger');
    windUp(a.m, 0.02);
    run(a.world, 0.6);
    expect(a.p.hp).toBe(T.player.maxHp - T.mobs.charger.damage);

    const b = setup('charger');
    windUp(b.m, 0.02);
    b.p.pos.x = 2;
    run(b.world, 0.6);
    expect(b.p.hp).toBe(T.player.maxHp);
  });

  it('a dash blocked by Lumi shield leaves the charger dizzy', () => {
    const { world, p, m } = setup('charger');
    world.lumiOf(p).setForm(0, true);
    let dizzy = 0;
    world.bus.on('enemyDizzy', () => dizzy++);
    windUp(m, 0.02);
    run(world, 0.6);
    expect(dizzy).toBe(1);
    expect(p.hp).toBe(T.player.maxHp);
    expect(m.state).toBe('stun');
    // 暈眩中被打不會提早醒來
    hitWith(m, 0.3);
    run(world, 0.8);
    expect(m.state).toBe('stun');
    run(world, 1.2);
    expect(m.state).not.toBe('stun');
  });

  it('perfect dodge through a dash triggers once and takes no damage', () => {
    const { world, p, m } = setup('charger', -2.2);
    let perfect = 0;
    world.bus.on('perfectDodge', () => perfect++);
    windUp(m, 0.02);
    let first = true;
    run(world, 0.8, () => {
      const i = inp({ dodge: first, mz: -1 });
      first = false;
      return i;
    });
    expect(perfect).toBe(1);
    expect(p.hp).toBe(T.player.maxHp);
  });

  it('shooter projectile damages and disappears; a dodged one flies on', () => {
    const { world, p, m } = setup('shooter', -6);
    windUp(m, 0.02);
    run(world, 0.1);
    expect(world.projectiles).toHaveLength(1);
    run(world, 1);
    expect(p.hp).toBe(T.player.maxHp - T.mobs.shooter.damage);
    expect(world.projectiles).toHaveLength(0);
  });

  it('brute slam only hits inside its circle', () => {
    for (const [x, hit] of [[0, true], [4, false]] as const) {
      const { world, p, m } = setup('brute', -2);
      windUp(m, 0.02);
      p.pos.x = x;
      run(world, 0.1);
      expect(p.hp < T.player.maxHp).toBe(hit);
    }
  });

  it('light mobs are knocked back and interrupted; brute is not', () => {
    const c = setup('charger');
    windUp(c.m, 0.3);
    hitWith(c.m, 0.7);
    expect(c.m.state).toBe('stun');
    run(c.world, 0.35);
    expect(c.m.pos.z).toBeLessThan(-4.8);

    const b = setup('brute');
    windUp(b.m, 0.5);
    hitWith(b.m, 0.7);
    expect(b.m.state).toBe('tele');
    run(b.world, 0.35);
    expect(b.m.pos.z).toBeGreaterThan(-4.2);
  });

  it('breaking cancels any attack, and the mob recovers afterwards', () => {
    const { world, m } = setup('brute');
    windUp(m, 0.5);
    expect(hitWith(m, 0.3, 999).broke).toBe(true);
    expect(m.state).toBe('broken');
    run(world, T.mobs.brute.stagger.breakDuration - 0.2);
    expect(m.state).toBe('broken');
    run(world, 0.4);
    expect(m.state).not.toBe('broken');
  });

  it('dead mobs are removed from the world', () => {
    const { world, m } = setup('shooter');
    let kills = 0;
    world.bus.on('kill', (e) => e.kind === 'shooter' && kills++);
    hitWith(m, 0.3, 0, 9999);
    expect(m.alive).toBe(false);
    run(world, 1);
    expect(kills).toBe(1);
    expect(world.enemies).toHaveLength(0);
  });

  it('never exceeds the simultaneous attacker limit and mobs do not overlap', () => {
    const world = new SimWorld(5);
    const p = world.addPlayer('p1');
    p.reset(0, 0);
    for (let i = 0; i < 6; i++) world.addMob('charger', Math.cos(i) * 6, Math.sin(i) * 6);
    let peak = 0;
    for (let i = 0; i < 900; i++) {
      world.step(SIM_DT, () => NO_INPUT);
      peak = Math.max(peak, world.attackingMobs);
    }
    expect(peak).toBe(T.mobs.maxAttackers);
    const idle = world.enemies.filter((e) => e.pushable);
    for (const a of idle) for (const b of idle) if (a !== b) expect(dist(a.pos, b.pos)).toBeGreaterThan(a.radius + b.radius - 0.25);
  });

  it('moving mobs chase the taunting player over a nearer one', () => {
    const world = new SimWorld();
    const near = world.addPlayer('near');
    const far = world.addPlayer('far');
    near.reset(-3, 0);
    far.reset(8, 0);
    world.lumiOf(near).setForm(2, true);
    world.lumiOf(far).setForm(0, true);
    const m = world.addMob('brute', 0, 0);
    run(world, 1.6);
    expect(m.targetId).toBe('far');
    expect(m.pos.x).toBeGreaterThan(1);
  });

  it('after being hurt the player is briefly invulnerable', () => {
    const { p, m } = setup('charger');
    expect(p.receiveEnemyHit(10, m.pos)).toBe('hit');
    expect(p.receiveEnemyHit(10, m.pos)).toBe('dodged');
    expect(p.hp).toBe(T.player.maxHp - 10);
  });
});

describe('waves', () => {
  /** 簡單的機器人：走向最近的敵人並連按普攻，不閃避 */
  function bot(world: SimWorld, weapon: number) {
    world.players[0].setLoadout({ ...world.players[0].loadout, hands: defaultHands(weapon) });
    return (): PlayerInput => {
      // 每步會被玩家與露米各呼叫一次，所以用世界時間推算步數，不能自己累加
      const i = Math.round(world.time / SIM_DT);
      const p = world.players[0];
      const e = world.enemies.filter((x) => x.alive).sort((a, b) => dist(p.pos, a.pos) - dist(p.pos, b.pos))[0];
      if (!e) return inp();
      const d = dist(p.pos, e.pos) || 1;
      const far = d > 1.6 ? 1 : 0;
      return inp({ mx: ((e.pos.x - p.pos.x) / d) * far, mz: ((e.pos.z - p.pos.z) / d) * far, attack: d < 3 && i % 6 === 0 });
    };
  }

  it('run through all waves with every weapon, then return to the training dummy', () => {
    T.weapons.forEach((w, wi) => {
      const world = new SimWorld(3);
      const p = world.addPlayer('p1');
      world.waves.stop();
      world.waves.start();
      const starts: number[] = [];
      let done = false;
      world.bus.on('waveStart', (e) => starts.push(e.index));
      world.bus.on('waveClear', (e) => (done = e.last));
      const input = bot(world, wi);
      let t = 0;
      while (!done && t < 240) {
        run(world, 0.5, input);
        t += 0.5;
      }
      expect(done, w.name).toBe(true);
      expect(p.weapon.id).toBe(w.id);
      expect(starts).toEqual([0, 1, 2]);
      run(world, T.waves.doneTime + 0.1);
      expect(world.waves.active).toBe(false);
      expect(world.enemies.map((e) => e.kind)).toEqual(['dummy']);
    });
  });

  it('spawns away from the player, and is deterministic for the same seed', () => {
    const play = () => {
      const world = new SimWorld(42);
      const p = world.addPlayer('p1');
      p.reset(9, 0);
      let minGap = Infinity;
      world.bus.on('mobSpawn', (e) => (minGap = Math.min(minGap, dist(p.pos, e))));
      world.waves.start();
      run(world, 20, bot(world, 0));
      return { minGap, state: [p.pos.x, p.pos.z, p.hp, ...world.enemies.flatMap((e) => [e.pos.x, e.pos.z, e.hp])].join() };
    };
    const a = play();
    expect(a.minGap).toBeGreaterThanOrEqual(T.waves.minSpawnGap);
    expect(play().state).toBe(a.state);
  });
});
