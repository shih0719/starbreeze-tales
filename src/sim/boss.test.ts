import { defaultHands } from '../progress/build';
import { describe, expect, it } from 'vitest';
import { SimWorld, SIM_DT, NO_INPUT, type PlayerInput } from './world';
import { makeAttack, T } from '../tuning';
import { angleDiff, angleTo, dist, facingVec } from '../combat/shapes';
import type { BossSim } from './boss';

const inp = (p: Partial<PlayerInput> = {}): PlayerInput => ({ ...NO_INPUT, ...p });

function run(world: SimWorld, seconds: number, input: () => PlayerInput = () => NO_INPUT): void {
  for (let i = 0; i < Math.round(seconds / SIM_DT); i++) world.step(SIM_DT, input);
}

/** 卡隆在原點面向 +Z，玩家在正前方 4m */
function setup(form = 2) {
  const world = new SimWorld();
  const p = world.addPlayer('p1');
  const b = world.startBoss();
  p.reset(0, 4);
  world.lumiOf(p).setForm(form, true);
  b.pos.set(0, 0, 0);
  b.facing = 0;
  b.state = 'stalk';
  return { world, p, b };
}

/** dirZ = 1：從背後打（攻擊方向與卡隆面向相同） */
const hit = (b: BossSim, dirZ: 1 | -1, stagger = 20, damage = 1) =>
  b.receiveHit({ spec: makeAttack({ name: 't', stagger, damage, hitstop: 0 }), dirX: 0, dirZ, heavy: false, breakBonus: 1, breakExtend: 0 });

function windUp(b: BossSim, move: BossSim['move']): void {
  b.move = move;
  b.state = 'tele';
  b.t = b.telegraph - 0.02;
}

describe('boss', () => {
  it('fires a delayed lightning arrow at range and keeps the locked heading', () => {
    for (const dodge of [false, true]) {
      const { world, p, b } = setup();
      p.reset(0, 9);
      run(world, T.boss.arrow.telegraph - 0.15);
      expect(b.move).toBe('arrow');
      expect(world.projectiles).toHaveLength(0);
      if (dodge) p.pos.x = 3;
      run(world, 0.25);
      expect(world.projectiles[0].snap().arrow).toBe(true);
      run(world, 0.5);
      expect(p.hp).toBe(T.player.maxHp - (dodge ? 0 : T.boss.arrow.damage));
    }
  });

  it('stagger only builds from behind, in full only while the core is open', () => {
    const { b } = setup();
    hit(b, -1);
    expect(b.stagger.value).toBe(0);
    hit(b, 1);
    expect(b.stagger.value).toBeCloseTo(20 * T.boss.closedCoreMul);
    b.stagger.reset();
    b.state = 'vent';
    hit(b, 1);
    expect(b.stagger.value).toBe(20);
    hit(b, -1);
    expect(b.stagger.value).toBe(20);
    expect(b.hp).toBe(T.boss.maxHp - 4); // 正面仍會扣血
  });

  it('overheats after several attacks, and breaking it interrupts everything', () => {
    const { world, b } = setup();
    let opened = 0;
    world.bus.on('coreOpen', () => opened++);
    run(world, 14);
    expect(opened).toBeGreaterThan(0);
    b.state = 'vent';
    expect(hit(b, 1, 999).broke).toBe(true);
    expect(b.state).toBe('broken');
    run(world, T.boss.stagger.breakDuration + 0.6);
    expect(b.state).not.toBe('broken');
  });

  it('sweep hits in front but not behind; quake hits all around', () => {
    for (const [move, z, damage] of [
      ['sweep', 3, T.boss.sweep.damage],
      ['sweep', -3, 0],
      ['quake', -3, T.boss.quake.damage],
    ] as const) {
      const { world, p, b } = setup();
      p.pos.set(0, 0, z);
      windUp(b, move);
      run(world, 0.1);
      expect(p.hp, `${move} ${z}`).toBe(T.player.maxHp - damage);
    }
  });

  it('a blocked charge leaves it dizzy with the core open', () => {
    const { world, p, b } = setup(0);
    windUp(b, 'charge');
    run(world, 0.6);
    expect(b.state).toBe('dizzy');
    expect(b.coreOpen).toBe(true);
    expect(p.hp).toBe(T.player.maxHp);
  });

  it('enters phase 2 at half HP, summons whirlwinds and sweeps twice', () => {
    const { world, b } = setup();
    const seen: string[] = [];
    world.bus.on('bossPhase', () => seen.push('phase'));
    world.bus.on('gale', () => seen.push('gale'));
    hit(b, -1, 0, T.boss.maxHp / 2);
    run(world, T.boss.phaseTime + T.boss.gale.telegraph + 0.2);
    expect(seen).toEqual(['phase', 'gale']);
    expect(b.phase).toBe(2);
    expect(world.hazards).toHaveLength(T.boss.gale.count);

    let sweeps = 0;
    world.bus.on('bossSweep', () => sweeps++);
    windUp(b, 'sweep');
    run(world, T.boss.sweep.followTelegraph + 0.1);
    expect(sweeps).toBe(2);
    expect(b.state).toBe('recover');
  });

  it('a whirlwind hurts repeatedly, but Lumi shield dispels it', () => {
    for (const [form, left] of [[2, true], [0, false]] as const) {
      const { world, p, b } = setup(form);
      b.phase = 2;
      windUp(b, 'gale');
      run(world, 0.05);
      const h = world.hazards[0];
      world.hazards.length = 1;
      world.enemies.length = 0;
      h.pos.copy(p.pos);
      h.t = T.boss.gale.armTime;
      run(world, 0.05);
      expect(world.hazards.includes(h)).toBe(left);
      expect(p.hp).toBe(left ? T.player.maxHp - T.boss.gale.damage : T.player.maxHp);
    }
  });

  it('dying clears whirlwinds and returns to training', () => {
    const { world, b } = setup();
    b.phase = 2;
    windUp(b, 'gale');
    run(world, 0.05);
    hit(b, -1, 0, 99999);
    expect(b.alive).toBe(false);
    expect(world.hazards).toHaveLength(0);
    run(world, 3);
    expect(world.boss).toBeNull();
    expect(world.enemies.map((e) => e.kind)).toEqual(['dummy']);
  });

  it('switching between boss, waves and training leaves nothing behind', () => {
    const { world } = setup();
    world.waves.start();
    expect(world.boss).toBeNull();
    run(world, 3);
    world.startBoss();
    expect(world.waves.active).toBe(false);
    expect(world.enemies.map((e) => e.kind)).toEqual(['boss']);
    world.waves.stop();
    expect(world.enemies.map((e) => e.kind)).toEqual(['dummy']);
  });

  /** 核心外露時會繞到背後的機器人；flank = false 則永遠正面硬打 */
  function fight(weapon: number, flank: boolean) {
    const world = new SimWorld(7);
    const p = world.addPlayer('p1');
    p.setLoadout({ ...p.loadout, hands: defaultHands(weapon) });
    const b = world.startBoss();
    let breaks = 0;
    let damage = 0;
    let dead = false;
    world.bus.on('break', () => breaks++);
    world.bus.on('hurt', (e) => (damage += e.damage));
    world.bus.on('kill', () => (dead = true));
    const input = (): PlayerInput => {
      const i = Math.round(world.time / SIM_DT);
      const want = flank && b.coreOpen && b.state !== 'broken';
      const a = angleTo(b.pos, p.pos);
      const behind = Math.abs(angleDiff(a, b.facing + Math.PI)) < 0.7;
      let tx = b.pos.x;
      let tz = b.pos.z;
      if (want && !behind) {
        // 沿著圓周往背後繞
        const s = angleDiff(b.facing + Math.PI, a) > 0 ? 0.6 : -0.6;
        const v = facingVec(a + s);
        tx += v.x * 2.4;
        tz += v.z * 2.4;
      }
      const d = Math.hypot(tx - p.pos.x, tz - p.pos.z) || 1;
      const walk = (want && !behind) || dist(p.pos, b.pos) > 2.3 ? 1 : 0;
      return inp({
        mx: ((tx - p.pos.x) / d) * walk,
        mz: ((tz - p.pos.z) / d) * walk,
        attack: !(want && !behind) && dist(p.pos, b.pos) < 3.4 && i % 6 === 0,
        link: i % 30 === 0,
      });
    };
    while (!dead && world.time < 400) run(world, 0.5, input);
    return { time: world.time, breaks, damage, dead };
  }

  it('can be beaten with every weapon, and going for the core is faster', () => {
    const rows = T.weapons.map((w, i) => ({ w: w.name, flank: fight(i, true), front: fight(i, false) }));
    for (const r of rows) {
      expect(r.flank.dead, r.w).toBe(true);
      expect(r.flank.breaks, r.w).toBeGreaterThan(0);
      expect(r.front.breaks, r.w).toBe(0);
      expect(r.flank.time, r.w).toBeLessThan(r.front.time);
    }
  });
});
