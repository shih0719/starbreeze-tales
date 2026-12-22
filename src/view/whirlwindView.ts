import * as THREE from 'three';
import { T } from '../tuning';
import type { WhirlwindSim } from '../sim/whirlwind';
import { COLOR } from '../render/fx';

// 旋風：由下往上變寬的旋轉圈，底部紅圈標示傷害範圍。

const RINGS = 6;
const HEIGHT = 2.6;
const ringGeo = new THREE.TorusGeometry(1, 0.09, 6, 28, Math.PI * 1.6).rotateX(Math.PI / 2);
const baseGeo = new THREE.RingGeometry(0.88, 1, 40).rotateX(-Math.PI / 2);
const fillGeo = new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2);

export class WhirlwindView {
  private readonly root = new THREE.Group();
  private readonly rings: THREE.Mesh[] = [];
  private readonly windMat = new THREE.MeshBasicMaterial({ color: 0xd8fff4, transparent: true, opacity: 0.8, depthWrite: false });
  private readonly baseMat = new THREE.MeshBasicMaterial({ color: COLOR.danger, transparent: true, opacity: 0.9, depthWrite: false });
  private readonly fillMat = new THREE.MeshBasicMaterial({ color: COLOR.danger, transparent: true, opacity: 0.25, depthWrite: false });

  constructor(
    private readonly scene: THREE.Scene,
    readonly sim: WhirlwindSim,
  ) {
    for (let i = 0; i < RINGS; i++) {
      const r = new THREE.Mesh(ringGeo, this.windMat);
      const u = i / (RINGS - 1);
      r.position.y = 0.2 + u * HEIGHT;
      r.scale.setScalar(0.35 + u * 0.65);
      r.rotation.y = i * 1.3;
      this.rings.push(r);
      this.root.add(r);
    }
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
    this.rings.forEach((r, i) => {
      r.rotation.y += dt * (10 - i);
      r.position.x = Math.sin(sim.t * 5 + i * 0.8) * 0.1;
    });
    // 出現時長高，消失前變淡
    const grow = Math.min(1, sim.t / T.boss.gale.armTime);
    this.root.scale.set(1, Math.max(0.01, grow), 1);
    const fade = Math.min(1, (T.boss.gale.life - sim.t) / 0.8);
    this.windMat.opacity = 0.8 * fade * grow;
    this.baseMat.opacity = 0.9 * fade * grow;
    this.fillMat.opacity = 0.25 * fade * grow;
  }

  dispose(): void {
    this.scene.remove(this.root);
    this.windMat.dispose();
    this.baseMat.dispose();
    this.fillMat.dispose();
  }
}
