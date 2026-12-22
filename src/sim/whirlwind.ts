import * as THREE from 'three';
import { T } from '../tuning';
import { angleDiff, angleTo, circleHit, facingVec } from '../combat/shapes';
import { clampCircle } from './trialMap';
import { selectTarget } from './targeting';
import { blendPos, blendT, type Blend, type WindSnap } from './snap';
import type { SimWorld } from './world';

// 卡隆 P2 的旋風：緩慢追著玩家，碰到會受傷但不會消失；被露米的盾格擋就會消散。

export class WhirlwindSim {
  readonly pos: THREE.Vector3;
  readonly prevPos: THREE.Vector3;
  removed = false;
  t = 0;
  /** 每位玩家下次可以再被判定的時間 */
  private readonly nextHit = new Map<string, number>();

  id: number;

  constructor(
    private readonly world: SimWorld,
    x: number,
    z: number,
    private heading: number,
  ) {
    this.id = world.nextObjectId();
    this.pos = new THREE.Vector3(x, 0, z);
    this.prevPos = this.pos.clone();
  }

  get radius(): number {
    return T.boss.gale.radius;
  }

  /** 剛出現時還沒有傷害，讓玩家有時間拉開 */
  get armed(): boolean {
    return this.t >= T.boss.gale.armTime;
  }

  update(dt: number): void {
    const g = T.boss.gale;
    this.prevPos.copy(this.pos);
    this.t += dt;
    if (this.t >= g.life) {
      this.removed = true;
      return;
    }

    const tg = selectTarget(this.pos, this.world.players, 60, T.lumi.shield.tauntRange);
    if (tg) {
      const max = g.turnSpeed * dt;
      this.heading += Math.max(-max, Math.min(max, angleDiff(angleTo(this.pos, tg.pos), this.heading)));
    }
    const f = facingVec(this.heading);
    this.pos.x += f.x * g.speed * dt;
    this.pos.z += f.z * g.speed * dt;
    clampCircle(this.pos, this.world.area);
    this.judge();
  }

  /** 有沒有碰到這台電腦負責的玩家 */
  judge(): void {
    const g = T.boss.gale;
    if (!this.armed) return;
    for (const p of this.world.victims) {
      if (!p.alive || this.t < (this.nextHit.get(p.id) ?? 0) || !circleHit(this.pos, g.radius, p.pos, p.radius)) continue;
      const res = p.receiveEnemyHit(g.damage, this.pos);
      this.nextHit.set(p.id, this.t + (res === 'hit' ? 1.2 : 0.5));
      if (res === 'blocked') {
        this.removed = true;
        if (this.world.role === 'guest') this.world.outbox.push({ k: 'met', what: 'wind', id: this.id, atk: 0 });
        this.world.bus.emit('whirlwindEnd', { x: this.pos.x, z: this.pos.z });
        return;
      }
    }
  }

  snap(): WindSnap {
    return { id: this.id, x: this.pos.x, z: this.pos.z, t: this.t };
  }

  load(b: Blend<WindSnap>): void {
    this.prevPos.copy(this.pos);
    blendPos(b, this.pos);
    this.t = blendT(b);
  }
}
