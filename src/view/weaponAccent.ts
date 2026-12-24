import * as THREE from 'three';
import type { AttackSpec } from '../tuning';
import { DAGGER_TIP, type WeaponMove } from './weaponMotion';

// 附在角色朝向下，沿用 PlayerView 的釋放流程。所有武器共用這些幾何，不逐刀建立物件。
export class WeaponAccent extends THREE.Group {
  private readonly tint = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  private readonly core = new THREE.MeshBasicMaterial({ color: 0xfff7db, transparent: true, depthWrite: false });
  private readonly arc = new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 48, 1, -Math.PI / 2 - 1.1, 2.2).rotateX(-Math.PI / 2), this.tint);
  private readonly ring = new THREE.Mesh(new THREE.RingGeometry(0.84, 1, 48).rotateX(-Math.PI / 2), this.tint);
  private readonly lines = Array.from({ length: 8 }, (_, i) => new THREE.Mesh(new THREE.OctahedronGeometry(1), i % 2 ? this.core : this.tint));

  constructor() {
    super();
    this.add(this.arc, this.ring, ...this.lines);
    this.visible = false;
  }

  /** t 從判定開始算起，停頓或取消時跟著角色動作一起停。 */
  show(move: WeaponMove, spec: AttackSpec, t: number, color: number, heavy: boolean, coreColor = 0xfff7db): void {
    const u = t / (spec.active + (move.accent === 'stab' ? 0 : Math.min(spec.recovery * 0.45, heavy ? 0.22 : 0.12)));
    this.visible = u >= 0 && u < 1;
    if (!this.visible) return;
    for (const child of this.children) child.visible = false;
    const grow = 1 - (1 - u) ** 3;
    const fade = 1 - u * u;
    const reach = spec.range;
    const side = Math.sign(move.end.y) || 1;
    this.tint.color.setHex(color);
    this.core.color.setHex(coreColor);
    this.tint.opacity = 0.8 * fade;
    this.core.opacity = 0.96 * fade;
    const line = (i: number, x: number, y: number, z: number, r: number, length: number) => {
      const m = this.lines[i];
      m.visible = true;
      m.position.set(x, y, z);
      m.scale.set(r, r, length);
      m.rotation.set(0, 0, 0);
      return m;
    };
    switch (move.accent) {
      case 'wind': {
        this.arc.visible = true;
        this.arc.position.y = 0.85 - grow * 0.25;
        this.arc.scale.setScalar(reach * (0.72 + grow * 0.28));
        this.arc.rotation.set(0, side * (grow - 0.5) * 0.95, -side * 0.18, 'YXZ');
        break;
      }
      case 'ground': {
        const z = spec.offset || reach * 0.62;
        const size = reach * (heavy ? 0.8 : 0.54) * (0.22 + 0.78 * grow);
        this.ring.visible = true;
        this.ring.position.set(0, 0.055, z);
        this.ring.scale.setScalar(size);
        for (let i = 0; i < 8; i++) {
          const a = i * Math.PI / 4 + 0.15;
          line(i, Math.sin(a) * size * 0.57, 0.07, z + Math.cos(a) * size * 0.57, 0.05 * fade, size * 0.39).rotation.y = a;
        }
        break;
      }
      case 'thrust': {
        const length = reach * (0.36 + 0.14 * grow);
        const z = reach - length;
        line(0, 0, 0.98, z, (heavy ? 0.18 : 0.11) * fade, length);
        line(1, 0, 1.03, z, 0.055 * fade, length);
        for (const i of [-1, 1]) line(i + 3, i * (0.13 + u * 0.22), 0.98, z, 0.035 * fade, length * 0.72);
        break;
      }
      case 'stab': {
        // 直接掛在握點，光痕沿刀尖的 +Z 延伸，抽刀時同步縮短。
        const length = (heavy ? 0.38 : 0.26) * fade;
        const z = DAGGER_TIP + length * 0.3;
        line(0, 0, 0, z, 0.075 * fade, length);
        line(1, 0, 0.015, z, 0.032 * fade, length * 1.08);
        break;
      }
      case 'edge': {
        const x = side * grow * 0.36;
        const z = reach * 0.68;
        const angle = -side * Math.sign(move.end.x) * 0.52;
        const outer = line(0, x, 0.95, z, 0.055 * fade, reach * 0.64);
        outer.rotation.set(0, Math.PI / 2, angle, 'ZYX');
        line(1, x, 0.97, z, 0.024 * fade, reach * 0.64).rotation.copy(outer.rotation);
        break;
      }
    }
  }
}
