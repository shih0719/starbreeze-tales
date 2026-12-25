import * as THREE from 'three';
import { T } from '../tuning';
import { COLOR } from '../render/fx';
import type { PickupSim } from '../sim/pickup';
import type { TrialSim } from '../sim/trial';

// 所有試煉共用的戰鬥邊界和掉落物。
export class TrialEffects {
  private readonly group = new THREE.Group();
  private readonly barrier: THREE.Mesh;
  private readonly barrierMat: THREE.MeshBasicMaterial;
  private readonly pickups = new Map<PickupSim, THREE.Mesh>();
  private time = 0;

  constructor(scene: THREE.Scene, private readonly sim: TrialSim) {
    this.barrierMat = new THREE.MeshBasicMaterial({
      color: 0x7fe3dc, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.barrier = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1.6, 72, 1, true), this.barrierMat);
    this.barrier.position.y = 0.8;
    this.group.add(this.barrier);
    scene.add(this.group);
  }

  update(alpha: number, dt: number): void {
    const { sim } = this;
    this.group.visible = sim.active;
    this.time += dt;
    if (sim.lock) {
      this.barrier.position.x = sim.lock.x;
      this.barrier.position.z = sim.lock.z;
      this.barrier.scale.set(sim.lock.r + 0.5, 1, sim.lock.r + 0.5);
    }
    const want = sim.lock ? 0.16 + Math.sin(this.time * 3) * 0.03 : 0;
    this.barrierMat.opacity += (want - this.barrierMat.opacity) * (1 - Math.exp(-6 * dt));
    this.barrier.visible = this.barrierMat.opacity > 0.01;

    this.syncPickups(alpha);
  }

  private syncPickups(alpha: number): void {
    for (const [p, m] of this.pickups) {
      if (this.sim.pickups.includes(p)) continue;
      m.removeFromParent();
      this.pickups.delete(p);
    }
    for (const p of this.sim.pickups) {
      let m = this.pickups.get(p);
      if (!m) {
        m = p.kind === 'gear' ? new THREE.Mesh(gearGeo, gearMat) : new THREE.Mesh(dustGeo, dustMat);
        this.pickups.set(p, m);
        this.group.add(m);
      }
      m.position.lerpVectors(p.prevPos, p.pos, alpha);
      const u = Math.min(1, p.t / T.trial.pickupHold);
      m.position.y = 0.7 + Math.sin(u * Math.PI) * 1.3;
      m.rotation.set(p.t * 3, p.t * 5, 0);
    }
  }
}

const dustGeo = new THREE.OctahedronGeometry(0.17);
const dustMat = new THREE.MeshBasicMaterial({ color: COLOR.charge1 });
const gearGeo = new THREE.TorusGeometry(0.28, 0.12, 6, 8);
const gearMat = new THREE.MeshBasicMaterial({ color: COLOR.perfect });
