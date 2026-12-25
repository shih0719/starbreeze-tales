import type { HitInfo } from '../../core/types';
import { DEG, facingVec } from '../../combat/shapes';
import type { PlayerSim } from '../player';
import type { SimWorld } from '../world';
import { MapBossSim, type MapBossConfig, type MapBossState } from './mapBoss';

// 地宮 Boss「沉星墓衛 諾克斯」。
//   gauge = 還亮著的墓燈數。每做完一招熄滅一盞，全滅時露出弱點，結束後重新點亮。
//   大盾擋住正面：沒露出弱點時，正面幾乎累積不了破防值。
//   P1：墓鎚重砸、墓道裂痕、沉星、環形震波
//   P2：重砸接回身一擊、裂痕補第二波、沉星圍成一圈、震波多一段且先外後內，另外會躍起墜擊

export const LAMPS = 3;

export const DUNGEON_BOSS: MapBossConfig = {
  radius: 1.5, maxHp: 3600, stagger: { max: 120, breakDuration: 6, decayDelay: 12, decayRate: 5 },
  moveSpeed: 2.4, turnSpeed: 2, keepDist: 3, introTime: 1.8, phase2At: 0.5, phaseTime: 1.8,
  recovery: 0.9, cooldown: 1.1, phase2CooldownMul: 0.7, openEvery: LAMPS, openTime: 4.5, closedMul: 0.45,
};

/** 大盾擋住的角度，與正面的破防值倍率 */
export const SHIELD = { arcDeg: 140, mul: 0.08 };

const SLAM = { range: 5, arcDeg: 130, damage: 18, warn: 1, backFrom: 0.8, backWarn: 0.9, backDamage: 16 };
const FISSURE = { range: 17, width: 1.3, gapDeg: 26, damage: 16, warn: 1.1, nextFrom: 0.9, nextWarn: 0.9 };
const STARS = { range: 1.9, damage: 14, warn: 1.1, count: 5, step: 0.35, ring: 6, ringRadius: 4.2, ringStep: 0.25 };
const RING = { split: 3.6, range: 7.5, damage: 15, warn: 1, step: 0.9 };
/** start～land 為騰空的時間，畫面也會用到 */
export const LEAP = { range: 3.4, damage: 20, start: 0.4, land: 1.2, crossFrom: 1, crossWarn: 0.9, crossRange: 12, crossWidth: 1.4, crossDamage: 15 };

const MOVES = ['slam', 'fissure', 'stars', 'ring', 'leap'] as const;
export type DungeonMove = typeof MOVES[number];

export class DungeonBossSim extends MapBossSim<DungeonMove> {
  readonly boss = 'dungeon';
  private last: DungeonMove | null = null;

  constructor(world: SimWorld, x: number, z: number) {
    super(world, DUNGEON_BOSS, MOVES, x, z);
    this.gauge = LAMPS;
  }

  protected override enter(s: MapBossState): void {
    super.enter(s);
    if (s === 'open' || s === 'broken' || s === 'dead') this.gauge = 0;
    else if (s === 'phase' || (s === 'stalk' && this.casts === 0)) this.gauge = LAMPS;
  }

  protected override afterMove(): void {
    this.gauge = Math.max(0, LAMPS - this.casts);
  }

  /** 攻擊是否打在大盾上 */
  private onShield(h: HitInfo): boolean {
    const f = facingVec(this.facing);
    return -(h.dirX * f.x + h.dirZ * f.z) >= Math.cos((SHIELD.arcDeg / 2) * DEG);
  }

  protected override staggerMul(h: HitInfo): number {
    if (this.coreOpen) return 1;
    return this.onShield(h) ? SHIELD.mul : this.cfg.closedMul;
  }

  protected chooseMove(_target: PlayerSim, gap: number, off: number): DungeonMove | null {
    // 有人賴在側後方：震波逼退
    if (gap <= 4.5 && off > 100 * DEG && this.last !== 'ring') return 'ring';
    if (off > 35 * DEG) return null;
    const near: DungeonMove[] = gap <= 4.5 ? ['slam', 'ring', 'stars'] : ['fissure', 'stars'];
    if (gap > 3 && gap <= 4.5) near.push('fissure');
    if (this.phase === 2 && gap > 4) near.push('leap');
    const pool = near.filter((m) => m !== this.last);
    return pool[Math.floor(this.world.rand() * pool.length)];
  }

  protected startMove(move: DungeonMove, target: PlayerSim): void {
    this.last = move;
    const p2 = this.phase === 2;
    if (move === 'slam') this.slam(p2);
    else if (move === 'fissure') this.fissure(p2);
    else if (move === 'stars') this.fallingStars(target, p2);
    else if (move === 'ring') this.shockRing(p2);
    else this.leap(target);
  }

  /** 正面扇形；二階段再回身砸背後，兩側始終安全 */
  private slam(p2: boolean): void {
    const s = SLAM;
    this.mark({ range: s.range, arcDeg: s.arcDeg, damage: s.damage, warn: s.warn });
    if (p2) this.mark({ range: s.range, arcDeg: s.arcDeg, facing: this.facing + Math.PI, damage: s.backDamage, from: s.backFrom, warn: s.backWarn });
  }

  /** 扇狀裂痕，站在縫隙間；二階段第二波裂在縫隙上，要換位置 */
  private fissure(p2: boolean): void {
    const s = FISSURE;
    const lanes = (n: number, from: number, warn: number) => {
      for (let i = 0; i < n; i++) {
        this.mark({ range: s.range, width: s.width, facing: this.facing + (i - (n - 1) / 2) * s.gapDeg * DEG, damage: s.damage, from, warn });
      }
    };
    lanes(p2 ? 5 : 3, 0, s.warn);
    if (p2) lanes(4, s.nextFrom, s.nextWarn);
  }

  /** 第一顆落在玩家腳下，其餘依序落在周圍；二階段繞成一圈，最後一顆回到中心 */
  private fallingStars(target: PlayerSim, p2: boolean): void {
    const s = STARS;
    const c = { x: target.pos.x, z: target.pos.z };
    const drop = (x: number, z: number, from: number) => this.mark({ ...this.inArena({ x, z }), range: s.range, damage: s.damage, from, warn: s.warn });
    const base = this.world.rand() * Math.PI * 2;
    for (const p of this.world.players) if (p.alive) drop(p.pos.x, p.pos.z, 0);
    if (p2) {
      const turn = this.world.rand() < 0.5 ? 1 : -1;
      for (let i = 0; i < s.ring; i++) {
        const f = facingVec(base + (turn * i * Math.PI * 2) / s.ring);
        drop(c.x + f.x * s.ringRadius, c.z + f.z * s.ringRadius, (i + 1) * s.ringStep);
      }
      drop(c.x, c.z, (s.ring + 1) * s.ringStep);
      return;
    }
    for (let i = 1; i < s.count; i++) {
      const f = facingVec(base + i * 2.4);
      const r = 2.2 + this.world.rand() * 2.4;
      drop(c.x + f.x * r, c.z + f.z * r, i * s.step);
    }
  }

  /** 先震中央、再震外圈；二階段改成外、內、外 */
  private shockRing(p2: boolean): void {
    const s = RING;
    for (let i = 0; i < (p2 ? 3 : 2); i++) {
      const outer = i % 2 === (p2 ? 0 : 1);
      this.mark({ range: outer ? s.range : s.split, inner: outer ? s.split : 0, damage: s.damage, from: i * s.step, warn: s.warn });
    }
  }

  /** 跳到玩家的位置砸下，落點再往四個斜角裂開 */
  private leap(target: PlayerSim): void {
    const s = LEAP;
    const at = this.inArena(target.pos, this.radius);
    this.dash(at, s.start, s.land);
    this.mark({ ...at, range: s.range, damage: s.damage, warn: s.land });
    for (let i = 0; i < 4; i++) {
      this.mark({ ...at, range: s.crossRange, width: s.crossWidth, facing: this.facing + (i + 0.5) * (Math.PI / 2), damage: s.crossDamage, from: s.crossFrom, warn: s.crossWarn });
    }
  }
}
