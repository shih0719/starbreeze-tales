import * as THREE from 'three';
import type { FireZoneSim } from '../sim/effects';

// 燃燒地帶只標示持續傷害的範圍。
const diskGeo = new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2);
const diskMat = new THREE.MeshBasicMaterial({ color: 0xff8a4c, transparent: true, opacity: 0.25, depthWrite: false });

export class ZoneView {
  private readonly disk = new THREE.Mesh(diskGeo, diskMat);

  constructor(private readonly scene: THREE.Scene, sim: FireZoneSim) {
    this.disk.position.set(sim.pos.x, 0.035, sim.pos.z);
    this.disk.scale.setScalar(sim.radius);
    scene.add(this.disk);
  }

  dispose(): void {
    this.scene.remove(this.disk);
  }
}
