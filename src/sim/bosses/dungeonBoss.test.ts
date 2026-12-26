import { defaultHands } from '../../progress/build';
import { NodeIO } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { angleDiff, angleTo, areaHit, dist, facingVec } from '../../combat/shapes';
import { makeAttack, T } from '../../tuning';
import { DUNGEON_JOINTS } from '../../view/bosses/dungeonBossView';
import { NO_INPUT, SIM_DT, SimWorld, type PlayerInput } from '../world';
import { DUNGEON_BOSS, DungeonBossSim, LAMPS, LEAP, SHIELD, type DungeonMove } from './dungeonBoss';

const MOVES: DungeonMove[] = ['slam', 'fissure', 'stars', 'ring', 'leap'];

const run = (w: SimWorld, secs: number, input: () => PlayerInput = () => NO_INPUT) => {
  for (let i = 0; i < Math.round(secs / SIM_DT); i++) w.step(SIM_DT, input);
};

/** 諾克斯在原點面向 +Z，玩家在正前方 4m */
function setup(phase: 1 | 2 = 1, seed = 1) {
  const world = new SimWorld(seed);
  const p = world.addPlayer('p1');
  const b = new DungeonBossSim(world, 0, 0);
  world.enemies.length = 0;
  world.enemies.push(b);
  world.boss = b;
  p.reset(0, 4);
  world.lumiOf(p).setForm(2, true);
  b.state = 'stalk';
  b.phase = phase;
  return { world, p, b };
}

/** dirZ = -1：打在正面；1：從背後打 */
const hit = (b: DungeonBossSim, dirX: number, dirZ: number, stagger = 20, damage = 1) =>
  b.receiveHit({ spec: makeAttack({ name: 't', stagger, damage, hitstop: 0 }), dirX, dirZ, heavy: false, breakBonus: 1, breakExtend: 0 });

/** 從出招跑到結束，玩家固定站在 (x, z)，回傳受到的傷害次數 */
function stand(move: DungeonMove, phase: 1 | 2, x: number, z: number) {
  const { world, p, b } = setup(phase);
  let hurt = 0;
  world.bus.on('hurt', () => hurt++);
  b['begin'](move, p);
  p.reset(x, z);
  for (let i = 0; i < 600 && b.state === 'cast'; i++) {
    p.hp = T.player.maxHp;
    p.pos.set(x, 0, z);
    run(world, SIM_DT);
  }
  expect(b.state).toBe('recover');
  return hurt;
}

describe('沉星墓衛 諾克斯', () => {
  it.each([
    ['重砸正面', 'slam', 1, 0, 3.5, true],
    ['重砸側面', 'slam', 1, 3.5, -0.5, false],
    ['重砸背後', 'slam', 1, 0, -3.5, false],
    ['二階段重砸背後', 'slam', 2, 0, -3.5, true],
    ['二階段重砸側面', 'slam', 2, 3.5, 0, false],
    ['裂痕上', 'fissure', 1, 0, 8, true],
    ['裂痕縫隙', 'fissure', 1, 8 * Math.sin(0.227), 8 * Math.cos(0.227), false],
    ['二階段第二波裂在縫隙', 'fissure', 2, 8 * Math.sin(0.227), 8 * Math.cos(0.227), true],
    ['裂痕背後', 'fissure', 2, 0, -4, false],
    ['沉星中心', 'stars', 1, 0, 4, true],
    ['沉星外', 'stars', 1, 0, 13.5, false],
    ['震波中央', 'ring', 1, 0, 2.2, true],
    ['震波外圈', 'ring', 1, 0, 6, true],
    ['震波範圍外', 'ring', 1, 0, 9, false],
    ['墜擊落點', 'leap', 2, 0, 6.5, true],
    ['墜擊十字之間', 'leap', 2, 0, 10, false],
  ] as const)('%s', (_, move, phase, x, z, hurts) => {
    expect(stand(move, phase, x, z) > 0).toBe(hurts);
  });

  it.each([1, 2] as const)('震波先後兩段，跟著安全圈移動就不會受傷（階段 %i）', (phase) => {
    const { world, p, b } = setup(phase);
    b['begin']('ring', p);
    while (b.state === 'cast') {
      const next = b.marks.find((m) => m.at > b.t);
      p.pos.set(0, 0, next && next.inner > 0 ? 2.6 : 5);
      run(world, SIM_DT);
    }
    expect(p.hp).toBe(T.player.maxHp);
  });

  it('每招的標記都合乎預警與範圍限制，而且走得出去', () => {
    for (const phase of [1, 2] as const) for (const move of MOVES) for (let seed = 1; seed <= 12; seed++) {
      const { p, b } = setup(phase, seed);
      p.reset(0, 2 + seed);
      b['begin'](move, p);
      expect(b.marks.length).toBeGreaterThan(0);
      expect(b.marks.length).toBeLessThanOrEqual(16);
      // 以走路速度逐步推算能到達的格子，直到最後一個標記落下都要有安全的位置
      const C = 0.5;
      const N = 31;
      const open = (i: number, j: number) => Math.hypot(i - 15, j - 15) * C * 2 <= 15 - p.radius;
      const at = (i: number, j: number) => ({ x: (i - 15) * C * 2, z: (j - 15) * C * 2 });
      let reach = new Set<number>([15 * N + Math.round(15 + p.pos.z)]);
      let t = 0;
      for (const time of [...new Set(b.marks.map((m) => m.at))]) {
        for (const m of b.marks) expect(m.at - m.from).toBeGreaterThanOrEqual(0.6);
        const walk = (time - t) * T.moveSpeed * 0.85;
        const due = b.marks.filter((m) => m.at === time);
        const next = new Set<number>();
        for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
          if (!open(i, j)) continue;
          const q = at(i, j);
          if (due.some((m) => areaHit(m, q, p.radius))) continue;
          for (const k of reach) if (dist(q, at(Math.floor(k / N), k % N)) <= walk) { next.add(i * N + j); break; }
        }
        expect(next.size, `${move} P${phase} 種子 ${seed}`).toBeGreaterThan(0);
        reach = next;
        t = time;
      }
    }
  });

  it('每做完一招熄滅一盞墓燈，全滅時露出弱點，之後重新點亮', () => {
    const { world, p, b } = setup();
    const seen: number[] = [b.gauge];
    let opened = 0;
    world.bus.on('coreOpen', () => opened++);
    for (let i = 0; i < 3600 && !opened; i++) {
      p.hp = T.player.maxHp;
      run(world, SIM_DT);
      if (b.gauge !== seen[seen.length - 1]) seen.push(b.gauge);
    }
    expect(seen).toEqual([3, 2, 1, 0]);
    expect(b.state).toBe('open');
    // 露米的攻擊會造成頓幀，實際時間可能稍長
    for (let i = 0; i < 1200 && b.coreOpen; i++) run(world, SIM_DT);
    expect(b.coreOpen).toBe(false);
    expect(b.gauge).toBe(LAMPS);
  });

  it('大盾擋住正面的破防值，側背面較高，弱點露出時全額', () => {
    const { b } = setup();
    const gain = (x: number, z: number) => {
      b.stagger.reset();
      hit(b, x, z);
      return b.stagger.value;
    };
    expect(gain(0, -1)).toBeCloseTo(20 * SHIELD.mul);
    expect(gain(1, 0)).toBeCloseTo(20 * DUNGEON_BOSS.closedMul);
    expect(gain(0, 1)).toBeCloseTo(20 * DUNGEON_BOSS.closedMul);
    expect(gain(0, 1)).toBeGreaterThan(gain(0, -1) * 4);
    b.state = 'open';
    expect(gain(0, -1)).toBe(20);
  });

  it('半血進入第二階段：墓燈全亮，每一招的標記都改變，並多出墜擊', () => {
    const { world, p, b } = setup();
    b.gauge = 1;
    hit(b, 0, -1, 0, DUNGEON_BOSS.maxHp / 2);
    run(world, 0.1);
    expect(b.state).toBe('phase');
    expect(b.gauge).toBe(LAMPS);
    run(world, DUNGEON_BOSS.phaseTime);
    expect(b.phase).toBe(2);
    const count = (phase: 1 | 2, move: DungeonMove) => {
      const s = setup(phase);
      s.b['begin'](move, s.p);
      return s.b.marks.length;
    };
    for (const m of ['slam', 'fissure', 'stars', 'ring'] as const) expect(count(2, m), m).toBeGreaterThan(count(1, m));
    const picks = (phase: 1 | 2) => {
      const s = setup(phase);
      return new Set(Array.from({ length: 60 }, () => s.b['chooseMove'](p, 8, 0)));
    };
    expect(picks(1).has('leap')).toBe(false);
    expect(picks(2).has('leap')).toBe(true);
  });

  it('墜擊移動到標記的落點', () => {
    const { world, p, b } = setup(2);
    p.reset(0, 8);
    b['begin']('leap', p);
    p.reset(9, 0);
    run(world, LEAP.land + 0.05);
    expect(b.pos.z).toBeCloseTo(8);
    expect(b.marks[0]).toMatchObject({ x: 0, z: 8 });
  });

  it('被破防與擊破時清空標記，墓燈熄滅', () => {
    for (const kill of [false, true]) {
      const { world, p, b } = setup();
      b['begin']('fissure', p);
      expect(b.marks.length).toBeGreaterThan(0);
      if (kill) hit(b, 0, 1, 0, 99999);
      else expect(hit(b, 0, 1, 999).broke).toBe(true);
      expect(b.state).toBe(kill ? 'dead' : 'broken');
      expect(b.marks).toEqual([]);
      expect(b.gauge).toBe(0);
      run(world, 1.5);
      expect(p.hp).toBe(T.player.maxHp);
      if (kill) continue;
      run(world, DUNGEON_BOSS.stagger.breakDuration);
      expect(b.gauge).toBe(LAMPS);
    }
  });

  /** 看標記閃避、弱點露出時全力進攻的機器人 */
  function fight(weapon: number, seed = 7) {
    const { world, p, b } = setup(1, seed);
    p.setLoadout({ ...p.loadout, hands: defaultHands(weapon) });
    p.reset(0, 6);
    let breaks = 0;
    let damage = 0;
    let dead = false;
    world.bus.on('break', () => breaks++);
    world.bus.on('hurt', (e) => (damage += e.damage));
    world.bus.on('kill', () => (dead = true));
    const input = (): PlayerInput => {
      const i = Math.round(world.time / SIM_DT);
      const lead = b.state === 'cast' ? Math.min(Infinity, ...b.marks.filter((m) => m.from <= b.t && m.at > b.t && areaHit(m, p.pos, p.radius)).map((m) => m.at - b.t)) : Infinity;
      if (lead < 0.12) return { ...NO_INPUT, dodge: true, mx: Math.cos(p.facing), mz: -Math.sin(p.facing) };
      // 平常繞到側背，避開大盾
      const a = angleTo(b.pos, p.pos);
      const side = angleDiff(a, b.facing);
      const flank = !b.coreOpen && Math.abs(side) < 1.4;
      const v = facingVec(a + (side >= 0 ? 0.6 : -0.6));
      const to = flank ? { x: b.pos.x + v.x * 2.5, z: b.pos.z + v.z * 2.5 } : b.pos;
      const d = dist(p.pos, to) || 1;
      const gap = dist(p.pos, b.pos);
      const walk = flank || gap > 2.4 ? 1 : 0;
      return {
        ...NO_INPUT, mx: ((to.x - p.pos.x) / d) * walk, mz: ((to.z - p.pos.z) / d) * walk,
        attack: lead > 0.45 && gap < 3.4 && i % 6 === 0, link: i % 30 === 0,
      };
    };
    while (!dead && p.alive && world.time < 400) run(world, 0.5, input);
    return { time: world.time, breaks, damage, dead };
  }

  it('四種武器都能擊敗牠', { timeout: 20000 }, () => {
    const rows = T.weapons.map((w, i) => ({ w: w.name, ...fight(i) }));
    console.log(rows.map((r) => `${r.w} ${r.time.toFixed(1)} 秒，破防 ${r.breaks} 次，受傷 ${r.damage}`).join('\n'));
    for (const r of rows) {
      expect(r.dead, r.w).toBe(true);
      expect(r.breaks, r.w).toBeGreaterThan(0);
    }
  });

  it('模型含有畫面用到的所有關節，三角面在上限內', async () => {
    const root = (await new NodeIO().read('public/models/bosses/dungeon.glb')).getRoot();
    const names = root.listNodes().map((n) => n.getName());
    for (const j of DUNGEON_JOINTS) expect(names, j).toContain(j);
    const tris = root.listMeshes().flatMap((m) => m.listPrimitives()).reduce((n, p) => n + p.getIndices()!.getCount() / 3, 0);
    expect(tris).toBeLessThan(12000);
  });
});
