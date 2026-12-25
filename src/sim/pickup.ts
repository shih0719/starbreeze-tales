import * as THREE from 'three';
import { T } from '../tuning';
import { dist } from '../combat/shapes';
import { blendPos, blendT, type Blend, type PickupSnap } from './snap';
import type { SimWorld } from './world';

// 獎勵掉落物：先向外彈開，再自動飛向最近的玩家。

export type PickupKind = 'dust' | 'gear';

export class PickupSim {
  readonly pos: THREE.Vector3;
  readonly prevPos: THREE.Vector3;
  removed = false;
  t = 0;
  id: number;

  constructor(
    private readonly world: SimWorld,
    readonly kind: PickupKind,
    readonly amount: number,
    x: number,
    z: number,
    private readonly dirX: number,
    private readonly dirZ: number,
  ) {
    this.id = world.nextObjectId();
    this.pos = new THREE.Vector3(x, 0, z);
    this.prevPos = this.pos.clone();
  }

  snap(): PickupSnap {
    return { id: this.id, kind: this.kind, x: this.pos.x, z: this.pos.z, t: this.t };
  }

  load(b: Blend<PickupSnap>): void {
    this.prevPos.copy(this.pos);
    blendPos(b, this.pos);
    this.t = blendT(b);
  }

  /** 回傳 true = 這一步被撿到 */
  update(dt: number): boolean {
    this.prevPos.copy(this.pos);
    this.t += dt;
    const hold = T.trial.pickupHold;
    if (this.t < hold) {
      const v = 5 * (1 - this.t / hold);
      this.pos.x += this.dirX * v * dt;
      this.pos.z += this.dirZ * v * dt;
      return false;
    }
    let best = null;
    let bd = Infinity;
    for (const p of this.world.players) {
      const d = dist(this.pos, p.pos);
      if (p.alive && d < bd) {
        bd = d;
        best = p;
      }
    }
    if (!best) {
      // 全隊和卡隆同時倒下時，已進入結算的掉落物直接入帳。
      this.removed = this.world.trial.phase === 'loot';
      return this.removed;
    }
    // 越飛越快，玩家一直跑也追得上
    const step = (4 + (this.t - hold) * 22) * dt;
    if (bd <= step + 0.5) {
      this.removed = true;
      return true;
    }
    this.pos.x += ((best.pos.x - this.pos.x) / bd) * step;
    this.pos.z += ((best.pos.z - this.pos.z) / bd) * step;
    return false;
  }
}
