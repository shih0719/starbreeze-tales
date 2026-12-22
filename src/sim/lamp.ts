import * as THREE from 'three';
import { T } from '../tuning';
import type { HitInfo, HitResult, Hittable } from '../core/types';
import type { SimWorld } from './world';

// 星燈：被緹婭打中就點亮，一段時間後熄滅；三座同時亮著就永久點亮。

export class LampSim implements Hittable {
  readonly id: number;
  readonly pos: THREE.Vector3;
  readonly radius = 0.5;
  readonly prop = true;
  readonly broken = false;
  /** 剩餘燃燒時間；0 = 熄滅 */
  burn = 0;
  /** 三座同時點亮後不再熄滅 */
  fixed = false;

  constructor(
    private readonly world: SimWorld,
    readonly index: number,
    x: number,
    z: number,
  ) {
    this.id = world.nextEnemyId();
    this.pos = new THREE.Vector3(x, 0, z);
  }

  get lit(): boolean {
    return this.fixed || this.burn > 0;
  }

  /** 還可以被攻擊（重新點亮會補滿時間） */
  get alive(): boolean {
    return !this.fixed;
  }

  receiveHit(_h: HitInfo): HitResult {
    this.burn = T.trial.lampBurn;
    this.world.bus.emit('lampLit', { index: this.index, x: this.pos.x, z: this.pos.z });
    return { damage: 0, broke: false, wasBroken: false };
  }

  holdBreak(): void {}

  update(dt: number): void {
    if (this.fixed || this.burn <= 0) return;
    this.burn = Math.max(0, this.burn - dt);
    if (this.burn === 0) this.world.bus.emit('lampOut', { index: this.index, x: this.pos.x, z: this.pos.z });
  }

  reset(): void {
    this.burn = 0;
    this.fixed = false;
  }
}
