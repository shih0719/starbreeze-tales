import * as THREE from 'three';
import { T } from '../tuning';
import type { WhirlwindSim } from '../sim/whirlwind';
import { COLOR } from '../render/fx';
import { WindVortex } from '../render/vfx';

// 旋風：底部紅圈標示傷害範圍。

/** 消失前幾秒開始縮小。素材自己的收尾會往外擴散，看起來比傷害範圍大，所以不用 */
const SHRINK = 0.5;
const baseGeo = new THREE.RingGeometry(0.88, 1, 40).rotateX(-Math.PI / 2);
const fillGeo = new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2);

export class WhirlwindView {
  private readonly root = new THREE.Group();
  private readonly wind: WindVortex;
  private readonly baseMat = new THREE.MeshBasicMaterial({ color: COLOR.danger, transparent: true, opacity: 0.9, depthWrite: false });
  private readonly fillMat = new THREE.MeshBasicMaterial({ color: COLOR.danger, transparent: true, opacity: 0.25, depthWrite: false });

  constructor(
    private readonly scene: THREE.Scene,
    readonly sim: WhirlwindSim,
  ) {
    this.wind = new WindVortex(sim.radius, (sim.id % 5) * 0.9);
    this.root.add(this.wind.group);
    const base = new THREE.Mesh(baseGeo, this.baseMat);
    const fill = new THREE.Mesh(fillGeo, this.fillMat);
    base.position.y = 0.05;
    fill.position.y = 0.04;
    base.scale.setScalar(sim.radius);
    fill.scale.setScalar(sim.radius);
    this.root.add(base, fill);
    this.root.position.copy(sim.pos);
    scene.add(this.root);
  }

  update(alpha: number, dt: number): void {
    const { sim } = this;
    this.root.position.lerpVectors(sim.prevPos, sim.pos, alpha);
    this.wind.update(dt);
    this.wind.setRadius(sim.radius * Math.max(0.01, Math.min(1, (T.boss.gale.life - sim.t) / SHRINK)));
    // 出現時長高，消失前變淡
    const grow = Math.min(1, sim.t / T.boss.gale.armTime);
    this.root.scale.set(1, Math.max(0.01, grow), 1);
    const fade = Math.min(1, (T.boss.gale.life - sim.t) / 0.8);
    this.baseMat.opacity = 0.9 * fade * grow;
    this.fillMat.opacity = 0.25 * fade * grow;
  }

  dispose(): void {
    this.scene.remove(this.root);
    this.wind.dispose();
    this.baseMat.dispose();
    this.fillMat.dispose();
  }
}
