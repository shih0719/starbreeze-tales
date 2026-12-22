import { describe, expect, it } from 'vitest';
import { SimWorld, SIM_DT, NO_INPUT, type PlayerInput } from './world';
import { EventBus } from './events';
import { selectTarget } from './targeting';
import { FixedStep } from '../core/loop';
import { T } from '../tuning';

// 邏輯層的無頭測試：不需要瀏覽器、不需要 WebGL。

const inp = (p: Partial<PlayerInput> = {}): PlayerInput => ({ ...NO_INPUT, ...p });

function run(world: SimWorld, steps: number, input: (i: number, id: string) => PlayerInput = () => NO_INPUT): void {
  for (let i = 0; i < steps; i++) world.step(SIM_DT, (id) => input(i, id));
}

/** 一個玩家站在不會攻擊的木樁前 */
function setup(attacker = false) {
  const world = new SimWorld();
  const p = world.addPlayer('p1');
  const d = world.addDummy(0, -2.5, attacker);
  p.reset(0, -0.4);
  return { world, p, d };
}

describe('combat sim', () => {
  it('three-hit combo + Lv2 heavy breaks the dummy (greatsword)', () => {
    const { world, p, d } = setup();
    const events: string[] = [];
    world.bus.on('hit', (e) => {
      if (e.source === 'player') events.push('hit');
    });
    world.bus.on('break', () => events.push('break'));

    // 每隔幾步按一次普攻，打完三段
    const hits = () => events.filter((e) => e === 'hit').length;
    run(world, 120, (i) => inp({ attack: i % 6 === 0 && hits() < 3 }));
    expect(events.filter((e) => e === 'hit')).toHaveLength(3);
    expect(p.state).toBe('idle');

    // 按住重擊 1.1 秒再放開
    run(world, 66, (i) => inp({ heavy: i === 0, heavyDown: true }));
    expect(p.chargeLv).toBe(2);
    run(world, 30, () => inp());
    expect(events).toContain('break');
    expect(d.stagger.broken).toBe(true);
  });

  it('hitstop freezes only the attacker and target, not the world', () => {
    const { world, p, d } = setup();
    const far = world.addDummy(8, -8, true);
    far.atkT = 0;
    let hitAt = -1;
    world.bus.on('hit', () => (hitAt = world.time));
    run(world, 30, (i) => inp({ attack: i === 0 }));
    expect(hitAt).toBeGreaterThan(0);

    // 命中當下雙方都有頓幀
    const w = new SimWorld();
    const p2 = w.addPlayer('p1');
    const d2 = w.addDummy(0, -2.5, false);
    const other = w.addDummy(8, -8, true);
    p2.reset(0, -0.4);
    let checked = false;
    w.bus.on('hit', () => {
      checked = true;
      expect(p2.hitstop).toBeGreaterThan(0);
      expect(d2.hitstop).toBeGreaterThan(0);
      expect(other.hitstop).toBe(0);
    });
    const before = other.atkT;
    run(w, 30, (i) => inp({ attack: i === 0 }));
    expect(checked).toBe(true);
    // 遠處的木樁計時沒有被凍結
    expect(other.atkT - before).toBeCloseTo(30 * SIM_DT, 5);
    expect(p.alive && d.alive).toBe(true);
  });

  it('perfect dodge avoids damage and emits event; no dodge takes damage', () => {
    for (const [lead, expectPerfect, expectHurt] of [
      [0.08, true, false],
      [-1, false, true],
    ] as const) {
      const { world, p, d } = setup(true);
      p.reset(0, 0);
      let perfect = false;
      let hurt = false;
      world.bus.on('perfectDodge', () => (perfect = true));
      world.bus.on('hurt', () => (hurt = true));
      d.atk = 'tele';
      d.atkT = T.dummy.telegraph - (lead > 0 ? lead : 0.01);
      run(world, 40, (i) => inp({ dodge: lead > 0 && i === 0 }));
      expect(perfect).toBe(expectPerfect);
      expect(hurt).toBe(expectHurt);
      expect(p.hp).toBe(expectHurt ? T.player.maxHp - T.dummy.attackDamage : T.player.maxHp);
    }
  });

  it('Lumi shield blocks one hit fully and then reduces damage', () => {
    const { world, p, d } = setup(true);
    p.reset(0, 0);
    const lumi = world.lumiOf(p);
    lumi.setForm(0, true);
    let blocked = 0;
    world.bus.on('blocked', () => blocked++);
    for (let k = 0; k < 2; k++) {
      d.atk = 'tele';
      d.atkT = T.dummy.telegraph - 0.01;
      run(world, 3);
    }
    expect(blocked).toBe(1);
    expect(p.hp).toBe(T.player.maxHp - Math.round(T.dummy.attackDamage * (1 - T.lumi.shield.reduction)));
  });

  it('enemy AoE hits every player in range', () => {
    const world = new SimWorld();
    const a = world.addPlayer('a');
    const b = world.addPlayer('b');
    const d = world.addDummy(0, 0, true);
    a.reset(1.5, 0);
    b.reset(-1.5, 0);
    world.lumiOf(a).setForm(2, true);
    world.lumiOf(b).setForm(2, true);
    d.atk = 'tele';
    d.atkT = T.dummy.telegraph - 0.01;
    run(world, 3);
    expect(a.hp).toBeLessThan(T.player.maxHp);
    expect(b.hp).toBeLessThan(T.player.maxHp);
  });

  it('enemy targets the taunting (shield) player first', () => {
    const world = new SimWorld();
    const near = world.addPlayer('near');
    const far = world.addPlayer('far');
    const d = world.addDummy(0, 0, false);
    near.reset(2, 0);
    far.reset(6, 0);
    world.lumiOf(near).setForm(2, true);
    world.lumiOf(far).setForm(0, true);
    run(world, 1);
    expect(d.targetId).toBe('far');
    world.lumiOf(far).setForm(2, true);
    run(world, 1);
    expect(d.targetId).toBe('near');
  });

  it('is deterministic for the same input sequence', () => {
    const play = () => {
      const { world, p, d } = setup(true);
      const seq = (i: number) =>
        inp({ mx: Math.sin(i * 0.1), mz: -0.5, attack: i % 9 === 0, dodge: i % 47 === 0, heavy: i % 120 === 60, heavyDown: i % 120 >= 60 && i % 120 < 100 });
      run(world, 600, seq);
      return [p.pos.x, p.pos.z, p.hp, d.hp, d.stagger.value, world.lumiOf(p).pos.x].map((n) => n.toFixed(6)).join(',');
    };
    expect(play()).toBe(play());
  });
});

describe('link skills', () => {
  /** 木樁已星碎、共鳴已滿 */
  function ready(form: number) {
    const { world, p, d } = setup(true);
    p.reset(0, 0);
    world.lumiOf(p).setForm(form, true);
    d.stagger.add(1000);
    p.resonance = 100;
    return { world, p, d };
  }

  it('is denied without resonance or without a broken enemy', () => {
    const reasons: string[] = [];
    const { world, p, d } = setup();
    world.bus.on('linkDenied', (e) => reasons.push(e.reason));
    run(world, 2, (i) => inp({ link: i === 0 }));
    p.resonance = 100;
    run(world, 2, (i) => inp({ link: i === 0 }));
    expect(reasons).toEqual(['resonance', 'noBreak']);
    expect(p.resonance).toBe(100);
    expect(d.hp).toBe(T.dummy.maxHp);
  });

  for (const [form, name] of [[0, '風壁破城'], [1, '花嵐迴斬'], [2, '星狐天墜']] as const) {
    it(`form ${form}: ${name} deals damage, costs resonance, keeps break, ends idle`, () => {
      const { world, p, d } = ready(form);
      const started: string[] = [];
      let finals = 0;
      world.bus.on('linkStart', (e) => started.push(e.name));
      world.bus.on('linkHit', (e) => e.final && finals++);
      d.stagger.breakTimer = 0.2; // 星碎快結束了，聯攜技要能把它撐住
      run(world, 1, () => inp({ link: true }));
      expect(started).toEqual([name]);
      expect(p.resonance).toBe(0);
      expect(p.state).toBe('link');

      // 演出中木樁的攻擊打不到緹婭
      d.atk = 'tele';
      d.atkT = T.dummy.telegraph - 0.01;
      run(world, 3);
      expect(p.hp).toBe(T.player.maxHp);

      run(world, 120);
      expect(finals).toBe(1);
      expect(p.state).toBe('idle');
      expect(p.elev).toBe(0);
      // 演出期間星碎沒有結束，最後一擊有吃到星碎加成
      const total = T.link.moves[(['shield', 'heal', 'blade'] as const)[form]].hits.reduce((a, h) => a + h.damage, 0);
      expect(T.dummy.maxHp - d.hp).toBeGreaterThanOrEqual(Math.floor(total * T.stagger.breakDamageMul) - 2);
    });
  }

  it('heal move restores HP; shield move recharges block', () => {
    const h = ready(1);
    h.p.hp = 50;
    run(h.world, 100, (i) => inp({ link: i === 0 }));
    expect(h.p.hp).toBeGreaterThanOrEqual(50 + T.link.moves.heal.heal - 1);

    const s = ready(0);
    const lumi = s.world.lumiOf(s.p);
    lumi.blockReady = false;
    lumi.blockT = 9;
    run(s.world, 100, (i) => inp({ link: i === 0 }));
    expect(lumi.blockReady).toBe(true);
  });
});

describe('targeting', () => {
  const mk = (id: string, x: number, taunting = false) => ({ id, pos: { x, z: 0 }, alive: true, taunting });
  it('picks nearest, prefers taunting within taunt range, ignores out of range', () => {
    expect(selectTarget({ x: 0, z: 0 }, [mk('a', 3), mk('b', 1)], 10, 5)?.id).toBe('b');
    expect(selectTarget({ x: 0, z: 0 }, [mk('a', 3, true), mk('b', 1)], 10, 5)?.id).toBe('a');
    expect(selectTarget({ x: 0, z: 0 }, [mk('a', 8, true), mk('b', 1)], 10, 5)?.id).toBe('b');
    expect(selectTarget({ x: 0, z: 0 }, [mk('a', 12)], 10, 5)).toBeNull();
  });
});

describe('infrastructure', () => {
  it('FixedStep runs whole steps and returns interpolation alpha', () => {
    const loop = new FixedStep(1 / 60);
    let n = 0;
    const a1 = loop.advance(0.05, () => n++);
    expect(n).toBe(3);
    expect(a1).toBeCloseTo(0, 5);
    const a2 = loop.advance(1 / 120, () => n++);
    expect(n).toBe(3);
    expect(a2).toBeCloseTo(0.5, 5);
  });

  it('FixedStep caps catch-up steps', () => {
    const loop = new FixedStep(1 / 60, 5);
    let n = 0;
    loop.advance(2, () => n++);
    expect(n).toBe(5);
  });

  it('EventBus unsubscribes', () => {
    const bus = new EventBus();
    let c = 0;
    const off = bus.on('dodge', () => c++);
    bus.emit('dodge', { actor: 'x' });
    off();
    bus.emit('dodge', { actor: 'x' });
    expect(c).toBe(1);
  });
});
