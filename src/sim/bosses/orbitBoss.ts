import { angleTo, DEG, dist, facingVec, type Vec2 } from '../../combat/shapes';
import type { PlayerSim } from '../player';
import type { SimWorld } from '../world';
import { MapBossSim, type MapBossConfig, type MapBossState } from './mapBoss';

// 觀星者 阿斯特拉：每做完一招校準一道星環（gauge），三道齊後星核墜落、露出弱點。
//   nova   環形星爆：先外圈後內圈，要先貼近再退開；第二階段多一次外圈
//   beams  星軌光束：十字，第二輪轉 45 度；第二階段改為五芒，連轉三輪
//   meteor 流星：落在玩家腳下與前進方向；第二階段先圍一圈，再砸中央，最後往外擴散
//   sweep  瞬移到玩家另一側後橫掃前方；第二階段再反手掃背後

export const ORBIT_BOSS: MapBossConfig = {
  radius: 1.3, maxHp: 3600, stagger: { max: 120, breakDuration: 6, decayDelay: 12, decayRate: 5 },
  moveSpeed: 2.6, turnSpeed: 2.4, keepDist: 3, introTime: 1.8, phase2At: 0.5, phaseTime: 1.8,
  recovery: 0.9, cooldown: 1, phase2CooldownMul: 0.7, openEvery: 3, openTime: 4.5, closedMul: 0.35,
};

export const ORBIT = {
  nova: { split: 3.6, outer: 7.6, first: 1.15, next: 0.8, damage: 16 },
  beams: { width: 1.8, first: 1.1, next: 0.8, damage: 16, starWidth: 1.5, starTurn: 24 },
  meteor: { radius: 2.1, warn: 1, gap: 0.2, damage: 15, lead: 3, ring: 4.2, big: 3.2, bigDamage: 20, wave: 6.4 },
  sweep: { gap: 4.5, blink: 0.55, range: 7, arcDeg: 170, warn: 1.3, next: 0.8, damage: 18 },
};

const MOVES = ['nova', 'beams', 'meteor', 'sweep'] as const;
export type OrbitMove = typeof MOVES[number];

export class OrbitBossSim extends MapBossSim<OrbitMove> {
  readonly boss = 'orbit';
  private last: OrbitMove | null = null;

  constructor(world: SimWorld, x: number, z: number) {
    super(world, ORBIT_BOSS, MOVES, x, z);
  }

  protected chooseMove(_target: PlayerSim, gap: number): OrbitMove {
    // 不連續用同一招；離太遠時環形星爆打不到
    const list = MOVES.filter((m) => m !== this.last && (m !== 'nova' || gap < ORBIT.nova.outer));
    return (this.last = list[Math.floor(this.world.rand() * list.length)]);
  }

  protected startMove(move: OrbitMove, target: PlayerSim): void {
    if (move === 'nova') this.nova();
    else if (move === 'beams') this.beams(angleTo(this.pos, target.pos));
    else if (move === 'meteor') this.meteor(target);
    else this.sweep(target);
  }

  private nova(): void {
    const N = ORBIT.nova;
    const outer = { inner: N.split, range: N.outer, damage: N.damage };
    this.mark({ ...outer, warn: N.first });
    this.mark({ range: N.split, damage: N.damage, from: N.first, warn: N.next });
    if (this.phase === 2) this.mark({ ...outer, from: N.first + N.next, warn: N.next });
  }

  private beams(aim: number): void {
    const B = ORBIT.beams;
    const star = this.phase === 2;
    const count = star ? 5 : 4;
    const turn = (star ? B.starTurn * (this.world.rand() < 0.5 ? 1 : -1) : 45) * DEG;
    for (let round = 0; round < (star ? 3 : 2); round++) {
      const time = round ? { from: B.first + (round - 1) * B.next, warn: B.next } : { warn: B.first };
      for (let i = 0; i < count; i++) {
        const facing = aim + round * turn + (i / count) * Math.PI * 2;
        this.mark({ facing, range: this.edge(facing), width: star ? B.starWidth : B.width, damage: B.damage, ...time });
      }
    }
  }

  /** 從自己往指定方向到場地邊緣的距離 */
  private edge(facing: number): number {
    const { area } = this.world;
    const f = facingVec(facing);
    const x = this.pos.x - area.x;
    const z = this.pos.z - area.z;
    const b = x * f.x + z * f.z;
    return Math.sqrt(Math.max(0, b * b + area.r ** 2 - x * x - z * z)) - b + 0.6;
  }

  private meteor(tg: PlayerSim): void {
    const M = ORBIT.meteor;
    const { x, z } = tg.pos;
    const moving = dist(tg.pos, tg.prevPos) > 0.01;
    const ahead = moving ? angleTo(tg.prevPos, tg.pos) : this.world.rand() * Math.PI * 2;
    const drop = (a: number, r: number, i: number) => {
      const f = facingVec(a);
      const p = this.inArena({ x: x + f.x * r, z: z + f.z * r });
      this.mark({ ...p, range: M.radius, damage: M.damage, from: i * M.gap, warn: M.warn });
    };
    if (this.phase === 1) {
      drop(0, 0, 0);
      drop(ahead, M.lead, 1);
      for (let i = 2; i < 5; i++) drop(ahead + (i - 1) * Math.PI / 2, M.lead + this.world.rand(), i);
      return;
    }
    for (let i = 0; i < 6; i++) drop(ahead + i * Math.PI / 3, M.ring, i);
    const from = 1.1;
    const at = this.mark({ x, z, range: M.big, damage: M.bigDamage, from, warn: 1.5 }).at;
    this.mark({ x, z, inner: M.big, range: M.wave, damage: M.damage, from: at, warn: 0.8 });
  }

  private sweep(tg: PlayerSim): void {
    const S = ORBIT.sweep;
    const to = this.blinkSpot(tg.pos);
    const facing = angleTo(to, tg.pos);
    const area = { ...to, range: S.range, arcDeg: S.arcDeg, damage: S.damage };
    // 瞬間抵達，途中不會推擠玩家
    this.dash(to, S.blink, S.blink);
    this.mark({ ...area, facing, warn: S.warn });
    if (this.phase === 2) this.mark({ ...area, facing: facing + Math.PI, from: S.warn, warn: S.next });
  }

  /** 玩家另一側的落點：與玩家保持距離，路線也不穿過玩家（訪客端會補間位移） */
  private blinkSpot(p: Vec2): Vec2 {
    const base = angleTo(p, this.pos);
    const side = this.world.rand() < 0.5 ? 1 : -1;
    let best: Vec2 = this.pos;
    let top = -Infinity;
    for (let i = 0; i < 9; i++) {
      const f = facingVec(base + side * (120 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 30) * DEG);
      const q = this.inArena({ x: p.x + f.x * ORBIT.sweep.gap, z: p.z + f.z * ORBIT.sweep.gap }, this.radius);
      const travel = dist(this.pos, q);
      const score = 4 * Math.min(1.9, this.clearance(q, p)) + 2 * dist(q, p) + 0.5 * Math.min(6, travel);
      if (score <= top + 0.01) continue;
      top = score;
      best = q;
    }
    return best;
  }

  /** 從目前位置直線到 q，途中離 p 最近的距離 */
  private clearance(q: Vec2, p: Vec2): number {
    const dx = q.x - this.pos.x;
    const dz = q.z - this.pos.z;
    const u = Math.max(0, Math.min(1, ((p.x - this.pos.x) * dx + (p.z - this.pos.z) * dz) / (dx * dx + dz * dz || 1)));
    return Math.hypot(this.pos.x + dx * u - p.x, this.pos.z + dz * u - p.z);
  }

  protected override think(): void {
    // 瞬移後直接面向橫掃方向
    if (this.state === 'cast' && this.move === 'sweep' && this.t >= ORBIT.sweep.blink) this.facing = this.marks[0].facing;
  }

  protected override afterMove(): void {
    this.gauge = this.casts;
  }

  protected override onPhase2(): void {
    this.gauge = 0;
  }

  protected override enter(s: MapBossState): void {
    // 弱點或破防結束，重新校準
    if (s === 'stalk' && this.coreOpen) this.gauge = 0;
    super.enter(s);
  }
}
