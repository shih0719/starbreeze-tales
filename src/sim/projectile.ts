import { T } from '../tuning';
import { SAFE_TRAIL_Z } from './wilderness/roster';
import * as THREE from 'three';
import { circleHit, type Vec2 } from '../combat/shapes';
import { inCircle } from './trialMap';
import { blendPos, type Blend, type ShotSnap } from './snap';
import type { SimWorld } from './world';

// 敵方投射物：直線飛行，命中或被格擋就消失，被閃過則繼續飛。

const LIFE = 4;

export class ProjectileSim {
  readonly pos: THREE.Vector3;
  readonly prevPos: THREE.Vector3;
  removed = false;
  private t = 0;
  private readonly judged = new Set<string>();
  private readonly from = new THREE.Vector3();

  constructor(
    private readonly world: SimWorld,
    readonly id: number,
    x: number,
    z: number,
    readonly dir: Vec2,
    private readonly speed: number,
    readonly radius: number,
    private readonly damage: number,
    readonly arrow = false,
    private readonly onHit?: () => void,
  ) {
    this.pos = new THREE.Vector3(x, 0, z);
    this.prevPos = this.pos.clone();
  }

  update(dt: number): void {
    if (this.removed) return;
    this.prevPos.copy(this.pos);
    this.t += dt;
    this.pos.x += this.dir.x * this.speed * dt;
    this.pos.z += this.dir.z * this.speed * dt;
    if (this.world.mode === 'forest') {
      const test = { x: this.pos.x, z: this.pos.z };
      this.world.confine(test);
      if (test.x !== this.pos.x || test.z !== this.pos.z || test.z > SAFE_TRAIL_Z) {
        this.removed = true;
        return;
      }
    }
    this.judge();
    const life = this.arrow ? (T.boss.arrow.range - T.boss.arrow.muzzle) / this.speed : LIFE;
    if (this.t >= life || !inCircle(this.pos, this.world.area, 1)) this.removed = true;
  }

  /** 有沒有碰到這台電腦負責的玩家 */
  judge(): void {
    for (const p of this.world.victims) {
      if (!p.alive || this.judged.has(p.id) || !circleHit(this.pos, this.radius, p.pos, p.radius)) continue;
      this.judged.add(p.id);
      // 擊退方向沿著飛行方向
      this.from.set(p.pos.x - this.dir.x, 0, p.pos.z - this.dir.z);
      const r = p.receiveEnemyHit(this.damage, this.from);
      if (r === 'hit') this.onHit?.();
      if (r === 'hit' || r === 'blocked') {
        this.removed = true;
        if (this.world.role === 'guest') this.world.outbox.push({ k: 'met', what: 'shot', id: this.id, atk: 0 });
        this.world.bus.emit('projectileHit', { arrow: this.arrow, x: this.pos.x, z: this.pos.z });
        return;
      }
    }
  }

  snap(): ShotSnap {
    return { id: this.id, x: this.pos.x, z: this.pos.z, dx: this.dir.x, dz: this.dir.z, r: this.radius, damage: this.damage, arrow: this.arrow };
  }

  load(b: Blend<ShotSnap>): void {
    this.prevPos.copy(this.pos);
    blendPos(b, this.pos);
  }
}
