import { defaultHands } from '../../progress/build';
import { NodeIO } from '@gltf-transform/core';
import { describe, expect, it } from 'vitest';
import { angleDiff, angleTo, areaHit, dist, facingVec, type Vec2 } from '../../combat/shapes';
import { makeAttack, T } from '../../tuning';
import { HARBOR_JOINTS } from '../../view/bosses/harborBossView';
import { PORT_ROOMS } from '../harbor';
import { NO_INPUT, SIM_DT, SimWorld, type PlayerInput } from '../world';
import { HARBOR, HARBOR_BOSS, HARBOR_MOVES, HarborBossSim, type HarborMove } from './harborBoss';

const inp = (p: Partial<PlayerInput> = {}): PlayerInput => ({ ...NO_INPUT, ...p });
const run = (w: SimWorld, secs: number, input: () => PlayerInput = () => NO_INPUT) => {
  for (let i = 0; i < Math.round(secs / SIM_DT); i++) w.step(SIM_DT, input);
};

const AREA = { ...PORT_ROOMS[3] };

/** 船長站在燈塔岬中央面向 +Z，玩家在正前方 gap 公尺；force 指定下一招 */
function setup(gap = 4, phase: 1 | 2 = 1, seed = 3) {
  const world = new SimWorld(seed);
  const p = world.addPlayer('p1');
  world.area = AREA;
  world.enemies.length = 0;
  const b = new HarborBossSim(world, AREA.x, AREA.z);
  world.enemies.push(b);
  world.boss = b;
  world.lumiOf(p).setForm(2, true);
  p.reset(AREA.x, AREA.z + gap);
  b.phase = phase;
  b.state = 'stalk';
  return { world, p, b };
}

function cast(b: HarborBossSim, world: SimWorld, move: HarborMove): void {
  const hack = b as unknown as { chooseMove(): HarborMove; cd: number };
  hack.cd = 0;
  hack.chooseMove = () => move;
  b.state = 'stalk';
  run(world, SIM_DT);
  delete (b as unknown as { chooseMove?: unknown }).chooseMove;
  expect(b.state).toBe('cast');
  expect(b.move).toBe(move);
}

const hit = (b: HarborBossSim, stagger: number, damage = 0, dirZ: 1 | -1 = -1) =>
  b.receiveHit({ spec: makeAttack({ name: 't', stagger, damage, hitstop: 0 }), dirX: 0, dirZ, heavy: false, breakBonus: 1, breakExtend: 0 });

/** 出招後讓玩家固定站在某點（相對於場地中央），回傳整招受到的傷害 */
function stand(move: HarborMove, phase: 1 | 2, x: number, z: number, gap = 4): number {
  const { world, p, b } = setup(gap, phase);
  cast(b, world, move);
  let hurt = 0;
  world.bus.on('hurt', (e) => (hurt += e.damage));
  while (b.state === 'cast') {
    p.pos.set(AREA.x + x, 0, AREA.z + z);
    run(world, SIM_DT);
  }
  return hurt;
}

describe('赤帆船長 珊瑚錨', () => {
  it('每一招站在範圍內會受傷，站在安全位置不會', () => {
    const { smash, chain, ram, claw } = HARBOR;
    const rows: [HarborMove, number, number, number, number][] = [
      // 招式、x、z、玩家原本的距離、預期傷害
      ['smash', 0, 3, 8, smash.damage],
      ['smash', 2.5, 3, 8, 0],
      ['smash', 2.5, 8, 8, smash.shock.damage],
      ['smash', 0, -3, 8, 0],
      ['chain', 5, 0, 4, chain.damage],
      ['chain', 2.9, 0, 4, 0],
      ['chain', 0, 9, 4, 0],
      ['ram', 0, 9, 8, ram.damage],
      ['ram', 2.6, 6, 8, 0],
      ['claw', 0, 4, 4, claw.damage],
      ['claw', 0, -3, 4, 0],
      ['claw', 0, 6, 4, 0],
    ];
    for (const [move, x, z, gap, damage] of rows) expect(stand(move, 1, x, z, gap), `${move} ${x},${z}`).toBe(damage);
  });

  it('潮水：平行直線依序落下，浪上會受傷、兩道浪之間安全', () => {
    const { world, b } = setup();
    cast(b, world, 'tide');
    expect(b.marks.length).toBeGreaterThanOrEqual(5);
    expect(new Set(b.marks.map((m) => m.facing)).size).toBe(1);
    b.marks.slice(1).forEach((m, i) => expect(m.at).toBeGreaterThan(b.marks[i].at));
    expect(stand('tide', 1, 0, 6)).toBe(HARBOR.tide.damage);
    expect(stand('tide', 1, HARBOR.tide.pitch / 2, 6)).toBe(0);
    expect(stand('tide', 1, -HARBOR.tide.pitch / 2, -6)).toBe(0);
  });

  it('衝撞會真的移動，二階段折返並轉身', () => {
    for (const phase of [1, 2] as const) {
      const { world, p, b } = setup(8, phase);
      cast(b, world, 'ram');
      p.pos.set(AREA.x + 6, 0, AREA.z - 6);
      const [first, back] = b.marks;
      run(world, first.at + 0.3 - b.t);
      expect(b.pos.z - AREA.z).toBeCloseTo(HARBOR.ram.dist, 1);
      if (phase === 1) continue;
      run(world, back.at + 0.2 - b.t);
      expect(b.pos.z - AREA.z).toBeLessThan(3);
      expect(Math.abs(angleDiff(b.facing, back.facing))).toBeLessThan(0.05);
    }
  });

  it('進入第二階段後，每一招都多一段，原本的安全位置不再安全', () => {
    for (const move of HARBOR_MOVES) {
      const one = setup(8), two = setup(8, 2);
      cast(one.b, one.world, move);
      cast(two.b, two.world, move);
      expect(two.b.marks.length, move).toBeGreaterThan(one.b.marks.length);
    }
    expect(stand('smash', 2, 4.5, 8, 8)).toBe(HARBOR.smash.wave.damage);
    expect(stand('chain', 2, 2.9, 0)).toBe(HARBOR.chain.pull.damage);
    expect(stand('tide', 2, HARBOR.tide.pitch / 2, 6)).toBe(HARBOR.tide.damage);
    expect(stand('claw', 2, 0, -3)).toBe(HARBOR.claw.damage);
  });

  it('不論站在哪裡，跑步就躲得開每一招的每一段', () => {
    // 以格點推算：每個時刻能站的位置往外擴，落下時把範圍內的位置刪掉
    const step = 0.7, reaction = 0.3;
    for (const phase of [1, 2] as const) for (const move of HARBOR_MOVES) for (const [bx, gap] of [[0, 3], [0, 8], [-7, 7], [8, 4]]) {
      const { world, p, b } = setup(gap, phase);
      b.pos.x += bx;
      p.pos.x += bx;
      cast(b, world, move);
      const ok = (q: Vec2) => dist(q, AREA) <= AREA.r - 0.4;
      let spots: Vec2[] = [{ x: p.pos.x, z: p.pos.z }];
      let at = reaction;
      for (const m of b.marks) {
        expect(m.at - m.from).toBeGreaterThanOrEqual(0.6);
        const reach = Math.max(0, m.at - at) * T.moveSpeed * 0.9;
        at = Math.max(at, m.at);
        const next: Vec2[] = [];
        for (let x = -14; x <= 14; x += step) for (let z = -14; z <= 14; z += step) {
          const q = { x: AREA.x + x, z: AREA.z + z };
          if (ok(q) && dist(q, b.pos) > b.radius + 0.45 && !areaHit(m, q, 0.45) && spots.some((s) => dist(s, q) <= reach)) next.push(q);
        }
        spots = [...spots.filter((q) => !areaHit(m, q, 0.45)), ...next];
        expect(spots.length, `${move} P${phase} ${bx},${gap} @${m.at}`).toBeGreaterThan(0);
      }
    }
  });

  it('用錨的招式讓錨越插越深，第三格露出弱點，拔出後歸零', () => {
    const { world, p, b } = setup();
    let opened = 0;
    world.bus.on('coreOpen', () => opened++);
    const finish = (move: HarborMove) => {
      cast(b, world, move);
      while (b.state === 'cast') { p.hp = p.maxHp; run(world, SIM_DT); }
    };
    finish('smash');
    expect(b.gauge).toBe(1);
    finish('claw');
    expect(b.gauge).toBe(1);
    finish('chain');
    expect([b.gauge, b.coreOpen, opened]).toEqual([2, false, 0]);
    finish('tide');
    expect([b.gauge, b.coreOpen, opened]).toEqual([3, true, 1]);
    run(world, HARBOR_BOSS.openTime - 0.1);
    expect([b.state, b.gauge]).toEqual(['open', 3]);
    // 露米的攻擊會造成頓幀，結束時間略有出入
    for (let i = 0; i < 60 && b.coreOpen; i++) run(world, SIM_DT);
    expect([b.coreOpen, b.gauge]).toEqual([false, 0]);
  });

  it('自由戰鬥時，弱點最久四招就會出現一次', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 6; seed++) {
      const { world, p, b } = setup(4, seed % 2 ? 1 : 2, seed);
      let casts = 0, most = 0, opened = 0;
      world.bus.on('telegraph', () => { most = Math.max(most, ++casts); seen.add(b.move); });
      world.bus.on('coreOpen', () => { opened++; casts = 0; });
      for (let i = 0; i < 90 / SIM_DT; i++) {
        p.hp = p.maxHp;
        const gap = i % 1200 < 600 ? 3 : 9;
        const a = i * 0.004;
        p.pos.set(AREA.x + Math.sin(a) * gap, 0, AREA.z + Math.cos(a) * gap);
        run(world, SIM_DT);
      }
      expect(opened).toBeGreaterThanOrEqual(4);
      expect(most).toBeLessThanOrEqual(4);
    }
    expect(seen.size).toBe(HARBOR_MOVES.length);
  });

  it('破防值：平常很低、披風側稍高、錨卡住時全額', () => {
    const { b } = setup();
    const gain = (dirZ: 1 | -1) => {
      b.stagger.reset();
      hit(b, 20, 0, dirZ);
      return b.stagger.value;
    };
    expect(gain(-1)).toBeCloseTo(20 * HARBOR_BOSS.closedMul);
    expect(gain(1)).toBeCloseTo(20 * HARBOR.backMul);
    b.state = 'open';
    expect(gain(-1)).toBe(20);
    expect(gain(1)).toBe(20);
  });

  it('半血進入第二階段，第一招是潮水', () => {
    const { world, p, b } = setup();
    let roar = 0;
    world.bus.on('bossPhase', () => roar++);
    hit(b, 0, HARBOR_BOSS.maxHp / 2);
    run(world, HARBOR_BOSS.phaseTime + 0.2);
    expect([roar, b.phase]).toEqual([1, 2]);
    for (let i = 0; i < 300 && b.state !== 'cast'; i++) { p.hp = p.maxHp; run(world, SIM_DT); }
    expect(b.move).toBe('tide');
  });

  it('破防打斷出招並清空標記，恢復後拔錨；擊破也清空', () => {
    const { world, p, b } = setup();
    cast(b, world, 'smash');
    b.gauge = 2;
    expect(hit(b, 9999).broke).toBe(true);
    expect([b.state, b.marks.length]).toEqual(['broken', 0]);
    run(world, 1);
    expect(p.hp).toBe(p.maxHp);
    run(world, HARBOR_BOSS.stagger.breakDuration - 0.9);
    expect([b.coreOpen, b.gauge]).toEqual([false, 0]);
    cast(b, world, 'tide');
    hit(b, 0, 99999);
    expect([b.alive, b.marks.length]).toEqual([false, 0]);
  });

  /** 看得懂預警的機器人：反應 0.25 秒後往最近的安全點走，來不及才翻滾 */
  function fight(weapon: number) {
    const world = new SimWorld(7 + weapon);
    const p = world.addPlayer('p1');
    p.setLoadout({ ...p.loadout, hands: defaultHands(weapon) });
    world.area = AREA;
    world.enemies.length = 0;
    const b = new HarborBossSim(world, AREA.x, AREA.z - 5);
    world.enemies.push(b);
    world.boss = b;
    p.reset(AREA.x, AREA.z + 5);
    let breaks = 0, damage = 0, dead = false;
    world.bus.on('break', () => breaks++);
    world.bus.on('hurt', (e) => { damage += e.damage; });
    world.bus.on('kill', () => (dead = true));
    const input = (): PlayerInput => {
      const i = Math.round(world.time / SIM_DT);
      const threats = b.state === 'cast' ? b.marks.filter((m) => b.t >= m.from + 0.25 && b.t < m.at) : [];
      const unsafe = (q: Vec2) => threats.some((m) => areaHit(m, q, 0.6));
      if (unsafe(p.pos)) {
        for (let r = 0.4; r < 8; r += 0.4) for (let k = 0; k < 24; k++) {
          const f = facingVec((k * Math.PI) / 12);
          const q = { x: p.pos.x + f.x * r, z: p.pos.z + f.z * r };
          if (dist(q, AREA) > AREA.r - 0.5 || dist(q, b.pos) < b.radius + 0.6 || unsafe(q)) continue;
          const left = Math.min(...threats.filter((m) => areaHit(m, p.pos, 0.6)).map((m) => m.at - b.t));
          return inp({ mx: f.x, mz: f.z, dodge: left < 0.12 });
        }
      }
      const d = dist(p.pos, b.pos);
      const f = facingVec(angleTo(p.pos, b.pos));
      const next = { x: p.pos.x + f.x * 0.4, z: p.pos.z + f.z * 0.4 };
      const walk = d > b.radius + 1.2 && !unsafe(next) ? 1 : 0;
      return inp({ mx: f.x * walk, mz: f.z * walk, attack: d < b.radius + 2 && i % 6 === 0, link: i % 30 === 0 });
    };
    while (!dead && p.alive && world.time < 400) run(world, 0.5, input);
    return { time: world.time, breaks, damage, dead };
  }

  it('四種武器的機器人都能擊敗牠', { timeout: 20000 }, () => {
    const rows = T.weapons.map((w, i) => ({ w: w.name, ...fight(i) }));
    console.log(rows.map((r) => `${r.w}：${r.time.toFixed(0)} 秒、破防 ${r.breaks} 次、受傷 ${r.damage.toFixed(0)}`).join('\n'));
    for (const r of rows) {
      expect(r.dead, JSON.stringify(r)).toBe(true);
      expect(r.breaks, r.w).toBeGreaterThan(0);
    }
  });

  it('模型包含畫面用到的所有關節', async () => {
    const doc = await new NodeIO().read('public/models/bosses/harbor.glb');
    const names = doc.getRoot().listNodes().map((n) => n.getName());
    expect(HARBOR_JOINTS.filter((j) => !names.includes(j))).toEqual([]);
    expect(names).toContain('anchor_glow');
    const tris = doc.getRoot().listMeshes().reduce((n, m) => n + m.listPrimitives()[0].getIndices()!.getCount() / 3, 0);
    expect(tris).toBeLessThanOrEqual(12000);
  });
});
