import type { HitInfo } from '../../core/types';
import { angleDiff, angleTo, DEG, dist, facingVec } from '../../combat/shapes';
import type { PlayerSim } from '../player';
import type { SimWorld } from '../world';
import { MapBossSim, type MapBossConfig, type MapBossState } from './mapBoss';

// 赤帆船長 珊瑚錨。
//   gauge = 船錨插入地面的深度。用到船錨的招式各加深一格，第 3 格卡死並露出弱點，拔出後歸零。
//   smash 過頭重砸：往側邊閃；落點的震波要離開（二階段多一圈外擴的浪，要回到落點）
//   chain 鎖鏈迴旋：貼身是安全圈，往內閃（二階段收鏈時再砸腳邊，先內後外）
//   ram   持錨衝撞：往側邊閃（二階段會折返）
//   tide  召來潮水：站在兩道浪之間（二階段第二波換掃原本的通道）
//   claw  蟹螯橫掃：繞到披風側或退開（二階段接著掃背後）

export const HARBOR_BOSS: MapBossConfig = {
  radius: 1.5, maxHp: 3600, stagger: { max: 120, breakDuration: 6, decayDelay: 12, decayRate: 5 },
  moveSpeed: 2.6, turnSpeed: 2.2, keepDist: 3, introTime: 1.8, phase2At: 0.5, phaseTime: 1.8,
  // 弱點由船錨深度決定，次數只是保險
  recovery: 0.9, cooldown: 1.0, phase2CooldownMul: 0.7, openEvery: 6, openTime: 4.5, closedMul: 0.25,
};

export const HARBOR = {
  /** 錨插到第幾格會卡住 */
  stuckAt: 3,
  /** 從披風側打的破防倍率與判定角度 */
  backMul: 0.45,
  backArcDeg: 130,
  smash: { warn: 1.1, width: 2.4, minLen: 6, maxLen: 11, damage: 18, shock: { from: 0.7, warn: 0.9, radius: 3, damage: 14 }, wave: { warn: 0.95, range: 6.5, damage: 14 } },
  chain: { warn: 1.15, inner: 3.6, range: 8, damage: 16, pull: { warn: 0.95, damage: 14 } },
  ram: { warn: 1.0, width: 3.2, dist: 11, damage: 20, back: { pause: 0.15, warn: 0.95 }, before: 0.2, after: 0.15 },
  tide: { warn: 1.1, step: 0.25, width: 3, pitch: 5.6, reach: 14, damage: 14, second: { pause: 0.05, warn: 1.0 } },
  claw: { warn: 0.9, range: 4.8, arcDeg: 150, damage: 15, back: { warn: 0.8, arcDeg: 180 } },
};

export const HARBOR_MOVES = ['smash', 'chain', 'ram', 'tide', 'claw'] as const;
export type HarborMove = typeof HARBOR_MOVES[number];

export class HarborBossSim extends MapBossSim<HarborMove> {
  readonly boss = 'harbor';
  /** 最近兩招，避免一直重複 */
  private recent: HarborMove[] = [];
  /** 這一輪已經用過蟹螯。蟹螯不會讓錨變深，限制次數才不會拖太久 */
  private clawed = false;
  /** 剛進入第二階段，第一招固定是潮水 */
  private surge = false;
  /** 衝撞的折返段已經安排 */
  private returning = false;

  constructor(world: SimWorld, x: number, z: number) {
    super(world, HARBOR_BOSS, HARBOR_MOVES, x, z);
  }

  protected chooseMove(_target: PlayerSim, gap: number, off: number): HarborMove | null {
    if (this.surge) return 'tide';
    let list: HarborMove[];
    if (off > 35 * DEG) {
      if (gap > 5) return null;
      // 有人賴在側後方：用不挑方向的招式
      list = ['chain', 'tide'];
    } else if (gap < 4.8) list = this.clawed ? ['smash', 'chain', 'tide'] : ['claw', 'claw', 'smash', 'chain', 'tide'];
    else if (gap < 8) list = ['smash', 'chain', 'ram', 'tide'];
    else list = ['smash', 'ram', 'tide'];
    const fresh = list.filter((m) => !this.recent.includes(m));
    const from = fresh.length ? fresh : list;
    return from[Math.floor(this.world.rand() * from.length)];
  }

  protected startMove(move: HarborMove, target: PlayerSim): void {
    this.recent = [...this.recent, move].slice(-2);
    if (move === 'claw') this.clawed = true;
    if (move === 'tide') this.surge = false;
    this[move](target);
  }

  protected override afterMove(move: HarborMove): void {
    if (move === 'claw') return;
    this.gauge = Math.min(HARBOR.stuckAt, this.gauge + 1);
    if (this.gauge >= HARBOR.stuckAt) this.openUp();
  }

  protected override enter(s: MapBossState): void {
    // 弱點或破防結束：把錨拔出來
    if (s === 'stalk' && (this.state === 'open' || this.state === 'broken')) {
      this.gauge = 0;
      this.clawed = false;
    }
    super.enter(s);
  }

  protected override onPhase2(): void {
    this.surge = true;
    this.clawed = false;
  }

  /** 折返衝撞：第一段停穩後安排第二段，並在預警期間轉身 */
  protected override think(dt: number): void {
    if (this.state !== 'cast' || this.move !== 'ram' || this.marks.length < 2) return;
    const R = HARBOR.ram;
    const [first, back] = this.marks;
    if (this.t < first.at + R.after + 0.04) return;
    if (!this.returning) {
      this.returning = true;
      const f = facingVec(back.facing);
      const len = back.range - this.radius;
      this.dash({ x: back.x + f.x * len, z: back.z + f.z * len }, back.at - R.before, back.at + R.after);
    }
    const d = angleDiff(back.facing, this.facing);
    this.facing += Math.max(-6 * dt, Math.min(6 * dt, d));
  }

  protected override staggerMul(h: HitInfo): number {
    if (this.coreOpen) return 1;
    const f = facingVec(this.facing);
    return h.dirX * f.x + h.dirZ * f.z >= Math.cos((HARBOR.backArcDeg / 2) * DEG) ? HARBOR.backMul : this.cfg.closedMul;
  }

  // ── 招式 ──

  private smash(target: PlayerSim): void {
    const S = HARBOR.smash;
    const f = facingVec(this.facing);
    const want = Math.max(S.minLen, Math.min(S.maxLen, dist(this.pos, target.pos)));
    const land = this.inArena({ x: this.pos.x + f.x * want, z: this.pos.z + f.z * want });
    this.mark({ range: Math.max(this.radius, dist(this.pos, land)), facing: angleTo(this.pos, land), width: S.width, damage: S.damage, warn: S.warn });
    this.mark({ ...land, range: S.shock.radius, damage: S.shock.damage, from: S.shock.from, warn: S.shock.warn });
    if (this.phase === 2) {
      this.mark({ ...land, inner: S.shock.radius, range: S.wave.range, damage: S.wave.damage, from: S.shock.from + S.shock.warn, warn: S.wave.warn });
    }
  }

  private chain(): void {
    const C = HARBOR.chain;
    this.mark({ inner: C.inner, range: C.range, damage: C.damage, warn: C.warn });
    if (this.phase === 2) this.mark({ range: C.inner, damage: C.pull.damage, from: C.warn, warn: C.pull.warn });
  }

  private ram(target: PlayerSim): void {
    const R = HARBOR.ram;
    this.returning = false;
    const run = (from: { x: number; z: number }, facing: number, start: number, warn: number) => {
      const f = facingVec(facing);
      const to = this.inArena({ x: from.x + f.x * R.dist, z: from.z + f.z * R.dist }, this.radius);
      const m = this.mark({ x: from.x, z: from.z, facing: angleTo(from, to), range: dist(from, to) + this.radius, width: R.width, damage: R.damage, from: start, warn });
      return { to, at: m.at };
    };
    const { to, at } = run(this.pos, this.facing, 0, R.warn);
    this.dash(to, at - R.before, at + R.after);
    if (this.phase === 2) run(to, angleTo(to, target.pos), at + R.back.pause, R.back.warn);
  }

  private tide(target: PlayerSim): void {
    const W = HARBOR.tide;
    const { area } = this.world;
    const r = Math.min(area.r, W.reach);
    const f = facingVec(this.facing);
    // 與行進方向垂直的軸；浪從其中一側依序掃到另一側
    const side = this.world.rand() < 0.5 ? 1 : -1;
    const px = f.z * side, pz = -f.x * side;
    const lane = (o: number, from: number, warn: number) => {
      const half = Math.sqrt(Math.max(0, r * r - o * o)) + 1;
      return this.mark({ x: area.x + px * o - f.x * half, z: area.z + pz * o - f.z * half, range: half * 2, width: W.width, damage: W.damage, from, warn });
    };
    const aim = (target.pos.x - area.x) * px + (target.pos.z - area.z) * pz;
    // 其中一道浪瞄準目標，其餘等距排開
    const wave = (shift: number, start: number, warn: number) => {
      let o = aim + shift;
      while (o - W.pitch > -r) o -= W.pitch;
      while (o < -r) o += W.pitch;
      for (let i = 0; o < r; i++, o += W.pitch) lane(o, start + i * W.step, warn);
    };
    wave(0, 0, W.warn);
    if (this.phase === 2) wave(W.pitch / 2, W.warn + W.step + W.second.pause, W.second.warn);
  }

  private claw(): void {
    const C = HARBOR.claw;
    this.mark({ range: C.range, arcDeg: C.arcDeg, damage: C.damage, warn: C.warn });
    if (this.phase === 2) this.mark({ range: C.range, arcDeg: C.back.arcDeg, facing: this.facing + Math.PI, damage: C.damage, from: C.warn, warn: C.back.warn });
  }
}
