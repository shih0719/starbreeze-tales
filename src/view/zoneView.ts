import * as THREE from 'three';
import { T } from '../tuning';
import type { FireZoneSim } from '../sim/effects';
import { ELEMENT } from '../render/fx';

// 燃燒地帶：珊瑚橘的地面加上跳動的火苗。刻意不用紅色外框，避免和敵方預警混淆。

const diskGeo = new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2);
const flameGeo = new THREE.ConeGeometry(0.16, 0.7, 5).translate(0, 0.35, 0);

export class ZoneView {
  private readonly root = new THREE.Group();
  private readonly flames: THREE.Mesh[] = [];
  private readonly diskMat = new THREE.MeshBasicMaterial({ color: ELEMENT.fire, transparent: true, depthWrite: false });
  private readonly outer = new THREE.MeshBasicMaterial({ color: ELEMENT.fire, transparent: true });
  private readonly inner = new THREE.MeshBasicMaterial({ color: 0xffe08a, transparent: true });

  constructor(
    private readonly scene: THREE.Scene,
    private readonly sim: FireZoneSim,
  ) {
    const disk = new THREE.Mesh(diskGeo, this.diskMat);
    disk.position.y = 0.035;
    disk.scale.setScalar(sim.radius);
    this.root.add(disk);
    const n = Math.round(6 + sim.radius * 4);
    for (let i = 0; i < n; i++) {
      // 黃金角排列，火苗平均散佈在圓內
      const a = i * 2.4;
      const r = sim.radius * 0.92 * Math.sqrt((i + 0.5) / n);
      const f = new THREE.Mesh(flameGeo, i % 3 === 0 ? this.inner : this.outer);
      f.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
      this.flames.push(f);
      this.root.add(f);
    }
    this.root.position.copy(sim.pos);
    scene.add(this.root);
  }

  update(): void {
    const { t } = this.sim;
    const k = Math.min(1, t / 0.15) * Math.min(1, Math.max(0, T.enchants.fire.life - t) / 0.6);
    this.diskMat.opacity = 0.38 * k;
    this.outer.opacity = this.inner.opacity = 0.85 * k;
    this.flames.forEach((f, i) => {
      const s = 0.75 + 0.35 * Math.sin(t * (9 + (i % 4)) + i * 1.7);
      f.scale.set(k, Math.max(0.01, s * k), k);
    });
  }

  dispose(): void {
    this.scene.remove(this.root);
    for (const m of [this.diskMat, this.outer, this.inner]) m.dispose();
  }
}
