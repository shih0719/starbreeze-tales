import { angleTo, circleHit, dist, facingVec, sectorHit, type Vec2 } from '../combat/shapes';
import { clampCircle } from './trialMap';
import type { SimWorld } from './world';
import type { EnemySim } from './enemy';

export const PATTERNS = ['cross', 'spin', 'dash', 'throw', 'fan', 'bolt', 'wave', 'leap'] as const;
export type Pattern = typeof PATTERNS[number];
export const FAN_DEG = 120;
const RETURN_TIME = 0.45;
const IMPACT_TIME = 0.32;
const SPIN_TICK = 0.45;
/** 每秒擴散的基準半徑數，調整最遠距離時維持原來的閃避時機。 */
const WAVE_SPEED = 2.8 / 1.35;

// 尺寸以木樁的基準半徑為單位，時間以秒為單位。預警、命中和演出共用同一份出招資料。
const ranges: Record<Pattern, number> = {
  cross: 2.5, spin: 1, dash: 3, throw: 0.65, fan: 1.6, bolt: 0.55, wave: 3.2, leap: 1,
};

/** 圓形角色與以原點為中心的矩形相交 */
function boxHit(x: number, z: number, halfX: number, halfZ: number, radius: number): boolean {
  return Math.hypot(Math.max(0, Math.abs(x) - halfX), Math.max(0, Math.abs(z) - halfZ)) <= radius;
}

export class EnemyAttack {
  readonly origin: Vec2;
  readonly center: Vec2;
  readonly facing: number;
  readonly range: number;
  readonly halfWidth: number;
  readonly duration: number;
  private readonly hit = new Set<string>();
  private elapsed = 0;

  constructor(
    readonly kind: Pattern, enemy: EnemySim, target: Vec2, size: number,
    readonly windup: number, readonly damage: number, world: SimWorld,
  ) {
    this.origin = { x: enemy.pos.x, z: enemy.pos.z };
    this.facing = angleTo(this.origin, target);
    this.range = size * ranges[kind];
    this.halfWidth = size * 0.3;
    this.center = this.origin;
    if (kind === 'throw' || kind === 'bolt' || kind === 'leap') {
      this.center = { x: target.x, z: target.z };
      if (kind === 'leap') clampCircle(this.center, world.area, enemy.radius);
    } else if (kind === 'dash') {
      const f = facingVec(this.facing);
      this.center = { x: this.origin.x + f.x * this.range, z: this.origin.z + f.z * this.range };
      clampCircle(this.center, world.area, enemy.radius);
      this.range = dist(this.origin, this.center);
    }
    this.duration = kind === 'dash' ? 0.55 : kind === 'wave' ? ranges.wave / WAVE_SPEED : kind === 'spin' ? SPIN_TICK * 4 : IMPACT_TIME;
    world.bus.emit('telegraph', { enemy: enemy.id, ...this.center, radius: this.range });
  }

  get warning(): boolean { return this.elapsed < this.windup; }
  get progress(): number { return Math.min(1, this.elapsed / this.windup); }
  get flight(): number { return Math.max(0, (this.progress - 0.3) / 0.7); }
  get active(): number { return Math.max(0, Math.min(1, (this.elapsed - this.windup) / this.duration)); }
  get moving(): boolean { return this.kind === 'leap' || this.kind === 'dash'; }
  get returning(): number { return Math.max(0, Math.min(1, (this.elapsed - this.windup - this.duration) / RETURN_TIME)); }
  get waveRadius(): number { return this.range * this.active; }
  get height(): number {
    if (this.returning > 0) return 4 * this.returning * (1 - this.returning);
    return this.kind === 'leap' ? 12 * this.flight * (1 - this.flight) : 0;
  }

  /** 只在出手的那一步觸發瞬發攻擊。持續招式的判定依邏輯時間推進。 */
  step(dt: number, enemy: EnemySim, world: SimWorld): boolean {
    if (dt <= 0) return false;
    const before = this.elapsed - this.windup;
    this.elapsed += dt;
    const t = this.elapsed - this.windup;
    const { kind, origin, center, facing, range, halfWidth } = this;
    if (this.moving) {
      const u = (kind === 'leap' ? this.flight : this.active) * (1 - this.returning);
      enemy.pos.x = origin.x + (center.x - origin.x) * u;
      enemy.pos.z = origin.z + (center.z - origin.z) * u;
    }
    if (this.warning) return false;
    const at = { enemy: enemy.id, ...origin, facing };
    if (before < 0) {
      enemy.atkSeq++;
      if (kind === 'dash') world.bus.emit('mobDash', at);
      else if (kind === 'fan') world.bus.emit('bossSweep', { ...at, range, side: 1 });
      else if (kind === 'leap' || kind === 'throw' || kind === 'bolt') {
        world.bus.emit('enemyStrike', { enemy: enemy.id, ...center, radius: range });
      } else world.bus.emit('enemyStrike', { enemy: enemy.id, ...origin, radius: halfWidth });
    }

    if (kind === 'dash' && before < this.duration) {
      // 掃過前後兩個位置之間的區段，避免穿過玩家。格擋、閃避也消耗這一次判定。
      const f = facingVec(facing);
      const start = range * Math.max(0, before / this.duration);
      const end = range * this.active;
      for (const p of world.victims) {
        const x = p.pos.x - origin.x, z = p.pos.z - origin.z;
        const along = x * f.x + z * f.z, side = x * f.z - z * f.x;
        if (!p.alive || this.hit.has(p.id) || !boxHit(side, along - (start + end) / 2, halfWidth, (end - start) / 2, p.radius)) continue;
        this.hit.add(p.id);
        p.receiveEnemyHit(this.damage, origin);
      }
    } else if (kind === 'wave' && before < this.duration) {
      for (const p of world.victims) {
        const d = dist(p.pos, origin);
        if (!p.alive || this.hit.has(p.id) || d > this.waveRadius + p.radius || d < this.waveRadius * 0.9 - p.radius) continue;
        this.hit.add(p.id);
        p.receiveEnemyHit(this.damage, origin);
      }
    } else if (kind === 'spin' ? t < this.duration && Math.floor(t / SPIN_TICK) !== Math.floor(before / SPIN_TICK) : before < 0) {
      for (const p of world.victims) {
        if (!p.alive) continue;
        const x = p.pos.x - origin.x, z = p.pos.z - origin.z;
        const hit = kind === 'cross'
          ? boxHit(x, z, range, halfWidth, p.radius) || boxHit(x, z, halfWidth, range, p.radius)
          : kind === 'fan' ? sectorHit(origin, facing, range, FAN_DEG, p.pos, p.radius)
          : circleHit(center, range, p.pos, p.radius);
        if (hit) p.receiveEnemyHit(this.damage, center);
      }
    }
    return t >= this.duration + (this.moving ? RETURN_TIME : 0);
  }
}
