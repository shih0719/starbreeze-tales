import { expect, it } from 'vitest';
import { EMPTY_LOADOUT, cloneLoadout } from '../progress/build';
import { Profile, readSave } from '../progress/profile';
import { levelFor, validTree, type Tree } from '../progress/talents';
import { loadoutCheck } from '../net/protocol';
import { T } from '../tuning';
import { NO_INPUT, SIM_DT, SimWorld, type PlayerInput } from './world';

const wind = { stride: 2, haste: 2, chain: 2, chase: 2, echo: 2, dance: 1 };
const mind = { sense: 3, backstab: 3, counter: 2, calm: 1, phantom: 1, trance: 1 };
const might = { vigor: 3, focus: 3, crush: 3, brace: 3, quake: 3, breaker: 1 };

function setup(talents: Tree) {
  const world = new SimWorld();
  const p = world.addPlayer('p1');
  p.setLoadout({ ...EMPTY_LOADOUT, talents });
  world.lumiOf(p).setForm(1, true);
  p.reset(0, 0);
  const d = world.addDummy(0, -1.8, false);
  const hits: string[] = [];
  world.bus.on('hit', e => hits.push(e.source));
  const tick = (input: Partial<PlayerInput> = {}) => world.step(SIM_DT, () => ({ ...NO_INPUT, ...input }));
  return { p, d, tick, hits, world };
}

it('keeps skill points separate, enforces prerequisites, refunds and migrates old presets', () => {
  const profile = new Profile(readSave({...new Profile().data,experience:100})!);
  expect(levelFor(0)).toBe(1);
  expect(levelFor(10000)).toBe(30);
  expect(profile.changeTalent('focus', 1)).toBeTruthy();
  expect(profile.changeTalent('vigor', 1)).toBe('');
  expect(profile.changeTalent('focus', 1)).toBe('');
  expect(profile.changeTalent('vigor', -1)).toBeTruthy();
  const copy = cloneLoadout(profile.loadout);
  expect(profile.changeTalent('focus', -1)).toBe('');
  expect(copy.talents?.focus).toBe(1);
  expect(readSave(profile.data)).toEqual(profile.data);
  profile.selectPreset(1);
  expect(profile.loadout.talents).toBeUndefined();
  profile.loadout.talents = wind;
  expect(readSave(profile.data)?.presets[1].talents).toEqual({stride:2});
  profile.addReward(120, 0);
  expect(profile.level).toBe(2);
  profile.data.experience = 1000;
  expect(readSave(profile.data)?.presets[1].talents).toEqual(wind);
});

it('validates cores, thresholds, and network ranks', () => {
  expect(validTree({ ...wind, ...mind })).toBe(false);
  expect(validTree({ ...wind, haste: 1 })).toBe(false);
  expect(validTree(might)).toBe(true);
  for (const talents of [{ vigor: 4 }, { vigor: 0.2 }, { unknown: 1 }, null, []])
    expect(loadoutCheck({ ...EMPTY_LOADOUT, talents })).toBe(false);
  expect(loadoutCheck({ ...EMPTY_LOADOUT, talents: wind })).toBe(false);
  expect(loadoutCheck({ ...EMPTY_LOADOUT, level:11, talents: wind })).toBe(true);
});

it('extends the light combo, triggers echo once and reconstructs both extra swings remotely', () => {
  const { world, p, tick, hits } = setup(wind);
  const mate = world.addPlayer('p2');
  mate.remote = true;
  const indices = new Set<number>();
  for (let i = 0; i < 180; i++) {
    tick({ attack: i % 5 === 0 && hits.filter(h => h === 'player').length < 5 });
    if (p.state !== 'attack') continue;
    const snap = p.snap();
    indices.add(snap.combo);
    mate.load({ now: snap, next: null, u: 0, age: 0 });
    expect(mate.spec?.startup).toBe(p.spec?.startup);
    expect(mate.spec?.name).toBe(p.spec?.name);
  }
  expect([...indices]).toEqual([0, 1, 2, 3, 4]);
  expect(hits.filter(h => h === 'effect')).toHaveLength(1);
  expect(p.blade.marks).toBe(1);
  expect(p.blade.chain).toBe(5);
  p.blade.tick(2);
  expect(p.blade.chain).toBe(0);
});

it('rewards one perfect dodge per roll and consumes the guaranteed critical only on a direct hit', () => {
  const { p, d, hits } = setup(mind);
  p.state = 'dodge';
  p.t = T.dodge.perfectWindow + 0.03;
  expect(p.receiveEnemyHit(10, d.pos)).toBe('perfect');
  expect(p.receiveEnemyHit(10, d.pos)).toBe('dodged');
  expect(hits).toEqual(['effect']);
  expect(p.blade.marks).toBe(3);
  expect(p.blade.speed).toBeCloseTo(1.2);
  expect(p.resonance).toBe(T.dodge.perfectResonance + 4);
  d.facing = Math.PI;
  const strike = () => p.strike(d, { ...T.light[0], damage: 100 }, { heavy: false, level: 0, resonance: false }).damage;
  expect(strike()).toBe(180);
  expect(strike()).toBe(120);
  expect(p.blade.heavy(T.light[0]).damage).toBe(18);
  expect(p.blade.marks).toBe(0);
  p.reset();
  expect(p.blade.speed).toBe(1);
});

it('applies charge speed, damage reduction, shock and instant charge after breaking', () => {
  const { p, d, tick, hits } = setup(might);
  expect(p.maxHp).toBe(Math.round(T.player.maxHp * 1.1));
  tick({ heavy: true, heavyDown: true });
  p.receiveEnemyHit(20, d.pos);
  expect(p.hp).toBe(p.maxHp - 14);
  p.reset(0, 0);
  tick({ heavy: true, heavyDown: true });
  for (let i = 0; i < 54; i++) tick({ heavyDown: true });
  expect(p.chargeLv).toBe(2);
  for (let i = 0; i < 85; i++) tick();
  expect(hits).toEqual(['player', 'effect']);
  expect(p.blade.marks).toBe(1);
  p.strike(d, { ...T.light[0], stagger: 999 }, { heavy: false, level: 0, resonance: false });
  expect(p.blade.instant).toBe(true);
  tick({ heavy: true });
  expect(p.chargeLv).toBe(2);
  tick();
  expect(p.blade.instant).toBe(false);
});
