import { defaultHands } from '../../progress/build';
import { NodeIO } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { angleTo, areaHit, dist, facingVec, type Vec2 } from '../../combat/shapes';
import { makeAttack, T } from '../../tuning';
import { ORBIT_JOINTS } from '../../view/bosses/orbitBossView';
import { CORE } from '../orbit';
import { NO_INPUT, SIM_DT, SimWorld, type PlayerInput } from '../world';
import { MAX_MARKS, type Mark } from './mapBoss';
import { ORBIT, ORBIT_BOSS, OrbitBossSim, type OrbitMove } from './orbitBoss';

const MOVES: OrbitMove[] = ['nova', 'beams', 'meteor', 'sweep'];
const inp = (p: Partial<PlayerInput>): PlayerInput => ({ ...NO_INPUT, ...p });

function run(w: SimWorld, secs: number, input: () => PlayerInput = () => NO_INPUT): void {
  for (let i = 0; i < Math.round(secs / SIM_DT); i++) w.step(SIM_DT, input);
}

function setup(phase: 1 | 2 = 1, seed = 1, at: Vec2 = { x: 0, z: 4 }, from: Vec2 = { x: 0, z: 0 }) {
  const world = new SimWorld(seed);
  const p = world.addPlayer('p1');
  world.area = CORE;
  const b = new OrbitBossSim(world, from.x, from.z);
  world.enemies.push(b);
  world.boss = b;
  p.reset(at.x, at.z);
  // 癒之型不會攻擊，頓幀才不會打亂時間
  world.lumiOf(p).setForm(1, true);
  b.state = 'stalk';
  b.phase = phase;
  b.facing = angleTo(b.pos, p.pos);
  return { world, p, b };
}
type Setup = ReturnType<typeof setup>;

/** 指定下一招並立刻出手 */
function cast({ world, b }: Setup, move: OrbitMove): Mark[] {
  const any = b as unknown as { chooseMove(): OrbitMove; cd: number };
  any.chooseMove = () => move;
  any.cd = 0;
  world.step(SIM_DT, () => NO_INPUT);
  expect(b.state).toBe('cast');
  expect(b.move).toBe(move);
  return b.marks;
}

const hit = (b: OrbitBossSim, stagger: number, damage = 0) =>
  b.receiveHit({ spec: makeAttack({ name: 't', stagger, damage, hitstop: 0 }), dirX: 0, dirZ: 1, heavy: false, breakBonus: 1, breakExtend: 0 });

/** 站在 at，只看第 index 個標記落下前後扣了多少血 */
function damageAt(move: OrbitMove, phase: 1 | 2, index: number, at: (m: Mark, all: Mark[]) => Vec2): number {
  const s = setup(phase);
  const m = cast(s, move)[index];
  const spot = at(m, s.b.marks);
  run(s.world, m.at - s.b.t - 0.04);
  const before = (s.p.hp = T.player.maxHp);
  (s.p as unknown as { hurtInvulnT: number }).hurtInvulnT = 0;
  s.p.pos.set(spot.x, 0, spot.z);
  run(s.world, 0.06);
  return before - s.p.hp;
}
const away = (m: Vec2, angle: number, d: number): Vec2 => ({ x: m.x + Math.sin(angle) * d, z: m.z + Math.cos(angle) * d });

describe('觀星者 阿斯特拉', () => {
  it('環形星爆先打外圈再打內圈', () => {
    const { split, outer, damage } = ORBIT.nova;
    expect(damageAt('nova', 1, 0, (m) => away(m, 1, 5))).toBe(damage);
    expect(damageAt('nova', 1, 0, (m) => away(m, 1, split - 0.6))).toBe(0);
    expect(damageAt('nova', 1, 0, (m) => away(m, 1, outer + 0.6))).toBe(0);
    expect(damageAt('nova', 1, 1, (m) => away(m, 1, 2.5))).toBe(damage);
    expect(damageAt('nova', 1, 1, (m) => away(m, 1, split + 0.6))).toBe(0);
  });

  it('星軌光束只打到光束上，第二輪轉到原本的空隙', () => {
    const { damage, width } = ORBIT.beams;
    const side = (off: number) => (m: Mark) => away(away(m, m.facing, 5), m.facing + Math.PI / 2, off);
    for (const i of [0, 4]) {
      expect(damageAt('beams', 1, i, side(0))).toBe(damage);
      expect(damageAt('beams', 1, i, side(width / 2 + 0.6))).toBe(0);
    }
    // 第一輪的空隙中央，第二輪會被打中
    const gap = (_: Mark, all: Mark[]) => away(all[0], all[0].facing + Math.PI / 4, 6);
    expect(damageAt('beams', 1, 0, gap)).toBe(0);
    expect(damageAt('beams', 1, 4, gap)).toBe(damage);
  });

  it('流星依序落在玩家腳下與前進方向，離開圓圈就安全', () => {
    const { radius, damage, lead } = ORBIT.meteor;
    expect(damageAt('meteor', 1, 0, (m) => m)).toBe(damage);
    expect(damageAt('meteor', 1, 0, (m, all) => away(m, angleTo(all[1], m), radius + 0.6))).toBe(0);
    const s = setup();
    run(s.world, 0.2, () => inp({ mx: 1 }));
    s.b.state = 'stalk';
    const any = s.b as unknown as { chooseMove(): OrbitMove; cd: number };
    any.chooseMove = () => 'meteor';
    any.cd = 0;
    s.world.step(SIM_DT, () => inp({ mx: 1 }));
    const [a, b] = s.b.marks;
    expect(b.x - a.x).toBeCloseTo(lead, 1);
    expect(b.at).toBeGreaterThan(a.at);
  });

  it('瞬移到玩家另一側橫掃，途中不推擠玩家；背後與遠處安全', () => {
    const { damage, range } = ORBIT.sweep;
    expect(damageAt('sweep', 1, 0, (m) => away(m, m.facing, 4))).toBe(damage);
    expect(damageAt('sweep', 1, 0, (m) => away(m, m.facing + Math.PI, 2.5))).toBe(0);
    expect(damageAt('sweep', 1, 0, (m) => away(m, m.facing, range + 0.6))).toBe(0);
    for (let seed = 1; seed <= 20; seed++) {
      const a = seed * 2.4;
      const s = setup(1, seed, away(CORE, a, (seed * 5) % 13), away(CORE, a + 2, 5));
      const start = s.p.pos.clone();
      cast(s, 'sweep');
      run(s.world, 1);
      expect(s.p.pos.distanceTo(start)).toBeLessThan(0.01);
      expect(dist(s.b.pos, s.p.pos)).toBeGreaterThan(3.2);
      expect(s.b.facing).toBe(s.b.marks[0].facing);
    }
  });

  it('第二階段的招式會改變', () => {
    const shape = (move: OrbitMove, phase: 1 | 2) => cast(setup(phase), move).map((m) => ({ ...m }));
    expect(shape('nova', 1)).toHaveLength(2);
    expect(shape('nova', 2).map((m) => m.inner > 0)).toEqual([true, false, true]);
    expect(shape('beams', 1)).toHaveLength(8);
    expect(shape('beams', 2)).toHaveLength(15);
    expect(shape('meteor', 1)).toHaveLength(5);
    const rain = shape('meteor', 2);
    expect(rain).toHaveLength(8);
    expect(rain[7].inner).toBe(ORBIT.meteor.big);
    expect(shape('sweep', 1)).toHaveLength(1);
    const [a, b] = shape('sweep', 2);
    expect(Math.abs(b.facing - a.facing)).toBeCloseTo(Math.PI);
    expect(damageAt('sweep', 2, 1, (m) => away(m, m.facing, 3))).toBe(ORBIT.sweep.damage);
  });

  it('校準三道星環後露出弱點，結束後歸零', () => {
    const { world, p, b } = setup();
    const seen: number[] = [];
    let opened = 0;
    world.bus.on('coreOpen', () => opened++);
    while (!opened && world.time < 40) {
      p.hp = T.player.maxHp;
      if (seen[seen.length - 1] !== b.gauge) seen.push(b.gauge);
      world.step(SIM_DT, () => NO_INPUT);
    }
    expect(seen).toEqual([0, 1, 2, 3]);
    expect(b.state).toBe('open');
    expect(b.gauge).toBe(3);
    run(world, ORBIT_BOSS.openTime + 0.1);
    expect(b.coreOpen).toBe(false);
    expect(b.gauge).toBe(0);
  });

  it('懸浮時破防值累積較慢，星核墜落後完整累積', () => {
    const { b } = setup();
    hit(b, 20);
    expect(b.stagger.value).toBeCloseTo(20 * ORBIT_BOSS.closedMul);
    b.stagger.reset();
    b.state = 'open';
    hit(b, 20);
    expect(b.stagger.value).toBe(20);
  });

  it('半血進入第二階段並重新校準', () => {
    const { world, b } = setup();
    b.gauge = 2;
    hit(b, 0, ORBIT_BOSS.maxHp / 2);
    run(world, ORBIT_BOSS.phaseTime + 0.05);
    expect(b.phase).toBe(2);
    expect(b.gauge).toBe(0);
  });

  it('被破防或擊破時清空標記，破防結束後重新校準', () => {
    for (const kill of [false, true]) {
      const s = setup();
      s.b.gauge = 1;
      cast(s, 'beams');
      hit(s.b, kill ? 0 : 999, kill ? 99999 : 0);
      expect(s.b.marks).toEqual([]);
      expect(s.b.state).toBe(kill ? 'dead' : 'broken');
      run(s.world, 3);
      expect(s.p.hp).toBe(T.player.maxHp);
      if (kill) continue;
      run(s.world, ORBIT_BOSS.stagger.breakDuration - 2.9);
      expect(s.b.gauge).toBe(0);
    }
  });

  it('每一招只靠走路都有躲開的路線，標記至少預警 0.6 秒', { timeout: 30000 }, () => {
    const CELL = 0.3;
    const SLICE = 0.1;
    const reach = T.moveSpeed * SLICE;
    const steps: [number, number][] = [];
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) if (Math.hypot(i, j) * CELL <= reach) steps.push([i, j]);
    for (const move of MOVES) for (const phase of [1, 2] as const) for (let seed = 1; seed <= 12; seed++) {
      // 起點涵蓋場中到場邊；前 0.25 秒當成反應時間，站著不動
      const start = away(CORE, seed * 2.4, (seed * 5) % 14);
      const s = setup(phase, seed, start, away(CORE, seed * 1.1 + 1, (seed * 7) % 12));
      if (dist(s.b.pos, start) < 1.8) continue;
      const marks = cast(s, move).map((m) => ({ ...m }));
      const label = `${move} 第 ${phase} 階段 #${seed}`;
      expect(marks.length, label).toBeLessThanOrEqual(MAX_MARKS);
      for (const m of marks) expect(m.at - m.from, label).toBeGreaterThanOrEqual(0.6);
      const origin = { x: s.p.pos.x, z: s.p.pos.z };
      let cells = new Map<string, [number, number]>([['0,0', [0, 0]]]);
      const end = marks[marks.length - 1].at;
      for (let t = s.b.t; t < end;) {
        s.p.hp = T.player.maxHp;
        run(s.world, SLICE);
        const next = t + SLICE;
        const due = marks.filter((m) => m.at > t - 0.02 && m.at <= next + 0.02);
        const out = new Map<string, [number, number]>();
        for (const [i, j] of cells.values()) for (const [di, dj] of t < 0.25 ? [[0, 0]] : steps) {
          const key = `${i + di},${j + dj}`;
          if (out.has(key)) continue;
          const q = { x: origin.x + (i + di) * CELL, z: origin.z + (j + dj) * CELL };
          if (dist(q, CORE) > CORE.r || dist(q, s.b.pos) < s.b.radius + s.p.radius) continue;
          if (!due.some((m) => areaHit(m, q, s.p.radius))) out.set(key, [i + di, j + dj]);
        }
        cells = out;
        expect(cells.size, `${label} 在 ${next.toFixed(1)} 秒無路可走`).toBeGreaterThan(0);
        t = next;
      }
    }
  });

  /** 看得到標記的機器人：快落下時用閃避穿過，其餘時間貼身攻擊 */
  function fight(weapon: number, skill: number) {
    const world = new SimWorld(7);
    const p = world.addPlayer('p1');
    p.setLoadout({ ...p.loadout, hands: defaultHands(weapon) });
    world.area = CORE;
    const b = new OrbitBossSim(world, 0, -6);
    world.enemies.push(b);
    world.boss = b;
    p.reset(0, 4);
    let breaks = 0;
    let damage = 0;
    let dead = false;
    world.bus.on('break', () => breaks++);
    world.bus.on('hurt', (e) => (damage += e.damage));
    world.bus.on('kill', () => (dead = true));
    let judged = -1;
    let dodge = false;
    const input = (): PlayerInput => {
      const i = Math.round(world.time / SIM_DT);
      const lead = b.state === 'cast'
        ? Math.min(...b.marks.filter((m) => m.from <= b.t && m.at > b.t && areaHit(m, p.pos, p.radius)).map((m) => m.at - b.t))
        : Infinity;
      if (lead <= 0.1) {
        const key = b.atkSeq * 100 + Math.round((b.t + lead) * 10);
        if (key !== judged) dodge = world.rand() < skill;
        judged = key;
        const f = facingVec(p.facing + Math.PI / 2);
        if (dodge) return inp({ dodge: true, mx: f.x, mz: f.z });
      }
      const d = dist(p.pos, b.pos);
      const f = facingVec(angleTo(p.pos, b.pos));
      const walk = d > 2.3 ? 1 : 0;
      return inp({ mx: f.x * walk, mz: f.z * walk, attack: d < 3.4 && lead > 0.45 && i % 6 === 0, link: i % 30 === 0 });
    };
    while (!dead && world.time < 400) run(world, 0.5, input);
    return { time: world.time, breaks, damage, dead };
  }

  it('四種武器都能擊敗', { timeout: 20000 }, () => {
    const rows = T.weapons.map((w, i) => ({ w: w.name, ...fight(i, 0.85) }));
    console.info(rows.map((r) => `${r.w} ${r.time.toFixed(0)}s 破防 ${r.breaks} 承傷 ${r.damage}`).join('、'));
    for (const r of rows) {
      expect(r.dead, r.w).toBe(true);
      expect(r.breaks, r.w).toBeGreaterThan(0);
      expect(r.time, r.w).toBeLessThan(300);
    }
  });

  it('模型含有畫面用到的所有關節', async () => {
    const nodes = (await new NodeIO().read('public/models/bosses/orbit.glb')).getRoot().listNodes();
    const names = nodes.map((n) => n.getName());
    for (const j of ORBIT_JOINTS) expect(names).toContain(j);
    for (const j of ['core', 'ring1', 'ring2', 'ring3', 'staff', 'orb']) expect(names).toContain(`${j}_glow`);
    const triangles = nodes.reduce((n, o) => n + (o.getMesh()?.listPrimitives().reduce((k, q) => k + q.getIndices()!.getCount() / 3, 0) ?? 0), 0);
    expect(triangles).toBeLessThan(12000);
  });
});
