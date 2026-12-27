import { describe, expect, it } from 'vitest';
import { dist } from '../combat/shapes';
import { makeAttack, T, type MobGroup } from '../tuning';
import { TRIAL_KINDS, type TrialKind } from './trial';
import { NO_INPUT, SIM_DT, SimWorld } from './world';

function start(kind: TrialKind) {
  const world = new SimWorld(1);
  const player = world.addPlayer('p1');
  world.trial.start(kind);
  return { world, player, trial: world.trial };
}
const step = (world: SimWorld, seconds: number) => {
  for (let i = 0; i < seconds / SIM_DT; i++) world.step(SIM_DT, () => NO_INPUT);
};
const count = (waves: MobGroup[][]) => waves.flat().reduce((n, g) => n + g.count, 0);
const ROOMS: Record<TrialKind, () => MobGroup[][]> = {
  wind: () => [...T.trial.roomA, ...T.trial.roomB],
  dungeon: () => T.trial.dungeon.guards.flat(),
  orbit: () => T.trial.orbit.waves.flat(),
  harbor: () => T.trial.harbor.waves.flat(),
};
/** 進度推到指定區域，讓該區的冒怪點開放 */
const open = (world: SimWorld, i: number) => {
  const { trial } = world;
  // 星台冒怪點可能在弧橋上：點亮其他星台讓橋接通
  if (trial.orbitMask !== null) {
    trial.orbitMask = i === 0 ? 0 : 7 & ~(1 << (i - 1));
    return;
  }
  trial.stage = trial.roams[i].stage;
  if (trial.kind === 'harbor') trial.winch = trial.stage >= 3;
};

describe.each(TRIAL_KINDS)('%s 路上冒怪', (kind) => {
  it('雜兵總數 72，血量比訓練場低', () => {
    const { world, trial } = start(kind);
    const batch = count([T.trial.roam]);
    expect(count(ROOMS[kind]()) + trial.roams.length * batch).toBe(72);
    expect(world.addMob('charger', 0, 0).maxHp).toBe(40);
  });

  it('每個冒怪點都可走，走近冒一批且不封路，只冒一次', () => {
    const n = start(kind).trial.roams.length;
    for (let i = 0; i < n; i++) {
      for (let side = 0; side < start(kind).trial.roams[i].spots.length; side++) {
        const { world, player, trial } = start(kind);
        open(world, i);
        const spot = trial.roams[i].spots[side];
        const p = { ...spot };
        trial.confine(p);
        expect(dist(p, spot)).toBeLessThan(1e-6);
        player.pos.set(spot.x, 0, spot.z);
        step(world, SIM_DT);
        expect(world.enemies.filter(e => e.alive)).toHaveLength(5);
        expect(trial.lock).toBeNull();
        step(world, 0.5);
        expect(world.enemies).toHaveLength(5);
        for (const e of world.enemies) {
          const q = { x: e.pos.x, z: e.pos.z };
          trial.confine(q);
          expect(dist(q, e.pos)).toBeLessThan(1e-6);
        }
      }
    }
  });

  it('路上倒下後重試，同一批會再冒出來', () => {
    const { world, player, trial } = start(kind);
    open(world, 0);
    const spot = trial.roams[0].spots[0];
    const visit = () => {
      player.pos.set(spot.x, 0, spot.z);
      step(world, SIM_DT);
      expect(world.enemies.filter(e => e.alive)).toHaveLength(5);
    };
    visit();
    const spec = makeAttack({ name: 't', damage: 99999, stagger: 0, hitstop: 0 });
    player.receiveEnemyHit(spec.damage, player.pos);
    step(world, T.trial.downTime + 0.2);
    trial.retry();
    expect(world.enemies).toHaveLength(0);
    visit();
  });
});
