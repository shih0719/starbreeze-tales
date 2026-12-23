import * as THREE from 'three';
import type { ProjectileSim } from '../sim/projectile';
import { lightningArrow } from '../render/vfx';
import { COLOR } from '../render/fx';

// 孢子彈：紅色外殼（敵方危險色）包著亮核，地面有影子圈幫助判斷位置。

const shellGeo = new THREE.SphereGeometry(1, 14, 10);
const coreGeo = new THREE.SphereGeometry(0.55, 10, 8);
const ringGeo = new THREE.RingGeometry(0.8, 1, 24).rotateX(-Math.PI / 2);
const shellMat = new THREE.MeshBasicMaterial({ color: COLOR.danger, transparent: true, opacity: 0.75, depthWrite: false });
const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
const ringMat = new THREE.MeshBasicMaterial({ color: COLOR.danger, transparent: true, opacity: 0.6, depthWrite: false });

export class ProjectileView {
  private readonly root = new THREE.Group();
  private readonly orb = new THREE.Group();
  private readonly arrow?: ReturnType<typeof lightningArrow>;
  private t = 0;

  constructor(
    private readonly scene: THREE.Scene,
    readonly sim: ProjectileSim,
  ) {
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.05;
    ring.scale.setScalar(sim.radius);
    if (sim.arrow) {
      this.arrow = lightningArrow(this.orb, sim.dir.x, sim.dir.z);
      this.arrow.update(this.arrow.lifecycle.start ?? 1.2);
    } else this.orb.add(new THREE.Mesh(shellGeo, shellMat), new THREE.Mesh(coreGeo, coreMat));
    this.orb.position.y = 0.85;
    this.root.add(this.orb, ring);
    this.root.position.copy(sim.pos);
    scene.add(this.root);
  }

  update(alpha: number, dt: number): void {
    this.t += dt;
    this.root.position.lerpVectors(this.sim.prevPos, this.sim.pos, alpha);
    if (this.arrow) return this.arrow.update(dt);
    this.orb.scale.setScalar(this.sim.radius * (1 + Math.sin(this.t * 22) * 0.12));
  }

  dispose(): void {
    this.arrow?.dispose();
    this.scene.remove(this.root);
  }
}
