import { defaultHands } from '../progress/build';
import { describe, expect, it } from 'vitest';
import { SimWorld, SIM_DT, NO_INPUT, type PlayerInput } from './world';
import type { EventMap, EventName } from './events';
import type { Loadout } from '../progress/build';
import { STAGE } from './trial';
import { T, type CrestId } from '../tuning';
import { dist } from '../combat/shapes';

// 養成：紋章、附魔、三維門檻在戰鬥中的效果。

const inp = (p: Partial<PlayerInput> = {}): PlayerInput => ({ ...NO_INPUT, ...p });
const once = (p: Partial<PlayerInput>) => {
  let first = true;
  return () => (first ? ((first = false), inp(p)) : inp());
};
function run(world: SimWorld, seconds: number, input: () => PlayerInput = () => NO_INPUT): void {
  for (let i = 0; i < Math.round(seconds / SIM_DT); i++) world.step(SIM_DT, input);
}
function build(l: { crest?: CrestId; enchant?: Loadout['enchant']; points?: Partial<Loadout['points']> } = {}) {
  const world = new SimWorld(3);
  const p = world.addPlayer('p1');
  world.lumiOf(p).setForm(1, true); // 癒之型：不會自己攻擊，測起來乾淨
  const free = [l.crest && l.crest !== 'whirl' ? l.crest : null, null, null, null];
  p.setLoadout({ hands: defaultHands(0), free, enchant: l.enchant ?? null, points: { edge: 0, grit: 0, star: 0, ...l.points } });
  p.reset(0, 0);
  const seen: { name: EventName; e: any }[] = [];
  const watch = (...names: EventName[]) => names.forEach((n) => world.bus.on(n, (e: EventMap[EventName]) => seen.push({ name: n, e })));
  const of = (n: EventName) => seen.filter((s) => s.name === n).map((s) => s.e);
  return { world, p, watch, of };
}
const from = (x: number, z: number) => ({ x, y: 0, z }) as never;
const hitMe = (b: ReturnType<typeof build>, dmg = 10) => b.p.receiveEnemyHit(dmg, from(b.p.pos.x, b.p.pos.z - 1));

/** 蓄力到指定秒數再放開 */
function heavy(b: ReturnType<typeof build>, hold: number): void {
  let first = true;
  run(b.world, hold, () => inp({ heavyDown: true, heavy: first && !(first = false) }));
  run(b.world, 0.9);
}

describe('crests', () => {
  it('崩山 hits hard, goes on cooldown, and cannot be used again until it is over', () => {
    const b = build({ crest: 'smash' });
    const d = b.world.addDummy(0, -1.8, false);
    b.watch('hit', 'crestDenied');
    run(b.world, 1.4, once({ skill2: true }));
    expect(b.of('hit')).toHaveLength(1);
    expect(d.stagger.value).toBeCloseTo(90, 0);
    run(b.world, 0.2, once({ skill2: true }));
    expect(b.of('crestDenied')[0]).toMatchObject({ slot: 1, reason: 'cooldown' });
    run(b.world, 8);
    run(b.world, 1.4, once({ skill2: true }));
    expect(b.of('hit')).toHaveLength(2);
  });

  it('an empty slot does nothing but say so', () => {
    const b = build();
    b.watch('crestDenied');
    run(b.world, 0.1, once({ skill2: true }));
    expect(b.of('crestDenied')).toEqual([{ actor: 'p1', slot: 1, reason: 'empty' }]);
    expect(b.p.state).toBe('idle');
  });

  it('迴風旋 pulls mobs in and hits several times', () => {
    const b = build({ crest: 'whirl' });
    const m = b.world.addMob('shooter', 0, -5);
    run(b.world, 0.7);
    const before = dist(m.pos, b.p.pos);
    b.watch('hit');
    run(b.world, 0.8, once({ skill1: true }));
    expect(dist(m.pos, b.p.pos)).toBeLessThan(before - 1.5);
    expect(b.of('hit').length).toBeGreaterThanOrEqual(2);
  });

  it('疾踏 passes through enemies, hits each once, and cancels both a swing and hitstun', () => {
    const b = build({ crest: 'dash' });
    const d = b.world.addDummy(0, -2.2, false);
    b.watch('hit');
    run(b.world, 0.05, once({ attack: true }));
    expect(b.p.state).toBe('attack');
    run(b.world, 0.5, once({ skill2: true, mz: -1 }));
    expect(b.of('hit')).toHaveLength(1);
    expect(b.p.pos.z).toBeLessThan(d.pos.z - 1);

    const c = build({ crest: 'dash' });
    hitMe(c);
    expect(c.p.state).toBe('hurt');
    run(c.world, 0.05, once({ skill2: true, mx: 1 }));
    expect(c.p.state).toBe('skill');
    c.p.hurtInvulnT = 0;
    expect(hitMe(c)).toBe('dodged');
  });

  it('鐵壁架 blocks one attack and answers it; without an attack nothing happens', () => {
    const b = build({ crest: 'guard' });
    const d = b.world.addDummy(0, -2, false);
    b.watch('hit', 'crestGuard');
    run(b.world, 1.2, once({ skill2: true }));
    expect(b.of('hit')).toHaveLength(0);
    expect(b.p.state).toBe('idle');

    run(b.world, 7);
    run(b.world, 0.2, once({ skill2: true }));
    expect(hitMe(b, 50)).toBe('blocked');
    run(b.world, 1);
    expect(b.p.hp).toBe(100);
    expect(b.of('crestGuard')).toHaveLength(1);
    expect(b.of('hit')).toHaveLength(1);
    expect(d.hp).toBeLessThan(d.maxHp);
    expect(b.p.crest.cooldown('guard')).toBeLessThan(3);
  });

  it('a charging mob that runs into 鐵壁架 is stunned', () => {
    const b = build({ crest: 'guard' });
    b.world.addMob('charger', 0, -4);
    b.watch('enemyDizzy');
    run(b.world, 12, () => inp({ skill2: b.world.enemies.some((e) => 'state' in e && e.state === 'attack') }));
    expect(b.of('enemyDizzy').length).toBeGreaterThan(0);
  });

  it('星裂衝 needs a shattered enemy and leaps to it', () => {
    const b = build({ crest: 'starRush' });
    const d = b.world.addDummy(0, -7, false);
    b.watch('hit', 'crestDenied');
    run(b.world, 0.2, once({ skill2: true }));
    expect(b.of('crestDenied')[0].reason).toBe('noBreak');
    d.stagger.add(9999);
    run(b.world, 0.7, once({ skill2: true }));
    expect(dist(b.p.pos, d.pos)).toBeLessThan(2);
    expect(b.of('hit')).toHaveLength(1);
    expect(b.of('hit')[0].damage).toBe(105);
  });

  it('風車連轉 spends resonance and gives none back', () => {
    const b = build({ crest: 'windmill' });
    b.world.addDummy(0, -1.8, false);
    b.watch('hit', 'crestDenied');
    run(b.world, 0.2, once({ skill2: true }));
    expect(b.of('crestDenied')[0].reason).toBe('resonance');
    b.p.resonance = 60;
    run(b.world, 2, once({ skill2: true }));
    expect(b.of('hit')).toHaveLength(8);
    expect(b.p.resonance).toBe(10);
  });

  it('armored crests take the damage but keep going; others are interrupted', () => {
    for (const [id, state] of [['smash', 'skill'], ['whirl', 'skill'], ['windmill', 'skill']] as [CrestId, string][]) {
      const b = build({ crest: id });
      b.p.resonance = 100;
      run(b.world, 0.1, once(id === 'whirl' ? { skill1: true } : { skill2: true }));
      expect(hitMe(b)).toBe('hit');
      expect(b.p.hp).toBe(90);
      expect(b.p.state, id).toBe(state);
    }
  });

  it('falling during an armored crest still puts the player down in a trial', () => {
    const b = build({ crest: 'smash' });
    b.world.trial.start();
    run(b.world, 0.1, once({ skill2: true }));
    expect(b.p.state).toBe('skill');
    hitMe(b, 999);
    expect(b.p.state).toBe('down');
    run(b.world, 1, () => inp({ skill2: true }));
    expect(b.p.state).toBe('down');
  });

  it('crests light star lamps', () => {
    const b = build({ crest: 'smash' });
    b.world.trial.start();
    b.world.trial.stage = STAGE.lamps;
    b.world.trial.retry();
    b.p.pos.set(0, 0, -53);
    run(b.world, 0.1);
    const l = b.world.trial.lamps[1];
    b.p.pos.set(l.pos.x, 0, l.pos.z + 1.5);
    run(b.world, 0.7, once({ skill2: true }));
    expect(l.lit).toBe(true);
  });
});

describe('enchants', () => {
  it('fire: only charged heavies leave a burning zone, at most two, and they burn out', () => {
    const b = build({ enchant: 'fire' });
    const d = b.world.addDummy(0, -1.8, false);
    heavy(b, 0.05);
    expect(b.world.zones).toHaveLength(0);
    heavy(b, 0.6);
    expect(b.world.zones).toHaveLength(1);
    const hp = d.hp;
    run(b.world, 0.6);
    expect(d.hp).toBeLessThan(hp);
    heavy(b, 0.6);
    heavy(b, 0.6);
    expect(b.world.zones).toHaveLength(2);
    run(b.world, 4.2);
    expect(b.world.zones).toHaveLength(0);
  });

  it('fire does not hurt the player', () => {
    const b = build({ enchant: 'fire', crest: 'smash' });
    run(b.world, 3, once({ skill2: true }));
    expect(b.p.hp).toBe(100);
  });

  it('ice: slows actions to half speed and stops stagger from draining', () => {
    const b = build();
    const a = b.world.addMob('charger', -8, 0);
    const c = b.world.addMob('charger', 8, 0);
    a.chill(4);
    a.stagger.add(20);
    c.stagger.add(20);
    const [a0, c0] = [a.t, c.t];
    run(b.world, 0.5);
    expect((a.t - a0) / (c.t - c0)).toBeCloseTo(0.5, 1);
    run(b.world, 3.3);
    expect(a.stagger.value).toBe(20);
    expect(c.stagger.value).toBeLessThan(10);
    run(b.world, 0.5);
    expect(a.chillT).toBe(0);
  });

  it('ice does not make a break last longer', () => {
    const b = build();
    const m = b.world.addMob('brute', 0, -8);
    m.stagger.add(9999);
    m.chill(20);
    run(b.world, m.def.stagger.breakDuration + 0.1);
    expect(m.broken).toBe(false);
  });

  it('ice: a charged heavy chills what it hits', () => {
    const b = build({ enchant: 'ice' });
    const d = b.world.addDummy(0, -1.8, false);
    heavy(b, 0.05);
    expect(d.chillT).toBe(0);
    heavy(b, 0.6);
    expect(d.chillT).toBeGreaterThan(2);
  });

  it('thunder: a perfect dodge charges exactly one strike', () => {
    const b = build({ enchant: 'thunder' });
    b.world.addDummy(0, -1.6, false);
    b.watch('lightning', 'thunderReady');
    run(b.world, 0.05, once({ dodge: true, mz: 1 }));
    expect(hitMe(b)).toBe('perfect');
    expect(b.of('thunderReady')).toHaveLength(1);
    run(b.world, 0.4);
    b.p.pos.set(0, 0, 0);
    let i = 0;
    run(b.world, 2, () => inp({ attack: i++ % 6 === 0 }));
    expect(b.of('lightning')).toHaveLength(1);
  });

  it('link skills gain the enchant effect', () => {
    for (const en of ['fire', 'ice', 'thunder'] as const) {
      const b = build({ enchant: en });
      const d = b.world.addDummy(0, -1.8, false);
      d.stagger.add(9999);
      b.p.resonance = 100;
      b.watch('lightning', 'linkStart');
      run(b.world, 1.35, once({ link: true }));
      expect(b.of('linkStart')[0].enchant).toBe(en);
      if (en === 'fire') expect(b.world.zones).toHaveLength(1);
      if (en === 'ice') expect(d.chillT).toBeGreaterThan(4);
      if (en === 'thunder') expect(b.of('lightning')).toHaveLength(1);
    }
  });
});

describe('stat tiers', () => {
  it('鋒 raises damage; at 5 charged heavies send out a shockwave, at 10 broken enemies take crits', () => {
    const b = build({ points: { edge: 5 } });
    const far = b.world.addDummy(0, -5.2, false);
    b.world.addDummy(0, -1.8, false);
    b.watch('hit');
    heavy(b, 0.6);
    expect(b.of('hit').some((e) => e.target === far.id && e.source === 'effect')).toBe(true);

    const c = build({ points: { edge: 10 } });
    const d = c.world.addDummy(0, -1.6, false);
    c.watch('hit');
    let i = 0;
    run(c.world, 20, () => {
      if (!d.broken) d.stagger.add(9999);
      d.hp = d.maxHp;
      return inp({ attack: i++ % 6 === 0 });
    });
    const hits = c.of('hit').filter((e) => e.source === 'player');
    const rate = hits.filter((e) => e.crit).length / hits.length;
    expect(rate).toBeGreaterThan(0.12);
    expect(rate).toBeLessThan(0.5);
  });

  it('韌 raises HP; at 5 perfect dodges heal, at 10 hitstun can be dodged out of', () => {
    const b = build({ points: { grit: 5 } });
    expect(b.p.maxHp).toBe(120);
    expect(b.p.hp).toBe(120);
    b.p.hp = 50;
    run(b.world, 0.05, once({ dodge: true }));
    hitMe(b);
    expect(b.p.hp).toBe(62);

    for (const [grit, state] of [[9, 'hurt'], [10, 'dodge']] as const) {
      const c = build({ points: { grit } });
      hitMe(c);
      run(c.world, 0.2, () => inp({ dodge: true }));
      expect(c.p.state).toBe(state);
    }
  });

  it('星 shortens cooldowns; at 5 Lumi switches sooner, at 10 two link skills can be stored', () => {
    const b = build({ crest: 'smash', points: { star: 10 } });
    expect(b.p.crest.cooldownMax('smash')).toBeCloseTo(7.2);
    const lumi = b.world.lumiOf(b.p);
    lumi.setForm(0);
    expect(lumi.switchCd).toBe(5);
    b.p.gainResonance(999);
    expect(b.p.resonance).toBe(200);
    b.p.setLoadout({ hands: defaultHands(0), free: [null, null, null, null], enchant: null, points: { edge: 0, grit: 0, star: 0 } });
    expect(b.p.resonance).toBe(100);
  });
});

describe('trial rewards', () => {
  it('leaving keeps dust from cleared areas once, and nothing from the current one', () => {
    const b = build();
    b.watch('trialBank');
    b.world.trial.start();
    b.world.startTraining();
    expect(b.of('trialBank')).toHaveLength(0);

    b.world.trial.start();
    b.p.pos.set(0, 0, -14);
    for (let i = 0; i < 40 && b.world.trial.stage === STAGE.entrance; i++) {
      for (const e of b.world.enemies) e.hp = 1;
      for (const e of b.world.enemies) if (e.alive) e.receiveHit({ spec: { ...T.light[0], damage: 999 }, dirX: 0, dirZ: 1, heavy: false, breakBonus: 1, breakExtend: 0 });
      run(b.world, 0.5);
    }
    expect(b.world.trial.stage).toBe(STAGE.wind);
    b.world.trial.start();
    b.world.startTraining();
    expect(b.of('trialBank')).toEqual([{ dust: T.trial.hallDust.wind, gears: 0 }]);
  });

  it('clearing banks the full amount exactly once', () => {
    const b = build();
    b.watch('trialBank');
    b.world.trial.start();
    b.world.trial.stage = STAGE.boss;
    b.world.trial.retry();
    b.p.pos.set(0, 0, -80);
    run(b.world, 0.1);
    b.world.boss!.receiveHit({ spec: { ...T.light[0], damage: 99999 }, dirX: 0, dirZ: 1, heavy: false, breakBonus: 1, breakExtend: 0 });
    run(b.world, 6);
    b.world.startTraining();
    expect(b.of('trialBank')).toHaveLength(1);
    expect(b.of('trialBank')[0].gears).toBe(1);
  });
});
