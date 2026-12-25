import * as THREE from 'three';
import { OUTLINE_COLOR, toon } from '../render/toon';

// 三張舊地圖的特色物件共用：同形狀的零件合成一次繪製。只負責畫面，沒有碰撞。

export const SHAPES = {
  box: new THREE.BoxGeometry(),
  /** 直徑 1、高 1 */
  pole: new THREE.CylinderGeometry(0.5, 0.5, 1, 10),
  /** 上窄下寬的柱，底部直徑 1 */
  taper: new THREE.CylinderGeometry(0.36, 0.5, 1, 8),
  cone: new THREE.ConeGeometry(0.5, 1, 9),
  rock: new THREE.DodecahedronGeometry(0.5),
  gem: new THREE.OctahedronGeometry(0.5),
  ball: new THREE.SphereGeometry(0.5, 12, 8),
  /** 半球，直徑 1、高 0.5，底面在 y = 0 */
  dome: new THREE.SphereGeometry(0.5, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2),
  /** 外徑約 1.16 的圓環，立在 XY 平面 */
  ring: new THREE.TorusGeometry(0.5, 0.08, 6, 20),
};

export interface PartOptions {
  /** 旋轉順序 YXZ：先擺斜，再轉方向 */
  yaw?: number;
  pitch?: number;
  roll?: number;
  /** 自發光零件：不受光照影響，不描邊、不投影 */
  glow?: boolean;
}

type Vec3 = readonly [number, number, number];

interface Entry {
  geo: THREE.BufferGeometry;
  glow: boolean;
  matrices: THREE.Matrix4[];
  colors: number[];
}

const outlineMat = new THREE.MeshBasicMaterial({ color: OUTLINE_COLOR, side: THREE.BackSide });

export class PropBatch {
  private readonly entries = new Map<string, Entry>();

  /** pos 為零件中心，size 為三軸尺寸 */
  put(geo: THREE.BufferGeometry, color: number, pos: Vec3, size: Vec3, opts: PartOptions = {}): void {
    const { yaw = 0, pitch = 0, roll = 0, glow = false } = opts;
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(...pos),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ')),
      new THREE.Vector3(...size),
    );
    const key = `${geo.uuid}:${glow}`;
    let entry = this.entries.get(key);
    if (!entry) this.entries.set(key, (entry = { geo, glow, matrices: [], colors: [] }));
    entry.matrices.push(matrix);
    entry.colors.push(color);
  }

  /** 建立合批模型並加到 parent。outline 為描邊厚度（公尺），0 表示不描邊 */
  finish(parent: THREE.Object3D, outline = 0): void {
    const color = new THREE.Color();
    const grown = new THREE.Matrix4();
    const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
    for (const { geo, glow, matrices, colors } of this.entries.values()) {
      const material = glow ? new THREE.MeshBasicMaterial() : toon(0xffffff);
      const mesh = new THREE.InstancedMesh(geo, material, matrices.length);
      matrices.forEach((m, i) => {
        mesh.setMatrixAt(i, m);
        mesh.setColorAt(i, color.setHex(colors[i]));
      });
      mesh.castShadow = mesh.receiveShadow = !glow;
      parent.add(mesh);
      if (glow || outline <= 0) continue;
      const shell = new THREE.InstancedMesh(geo, outlineMat, matrices.length);
      matrices.forEach((m, i) => {
        m.decompose(p, q, s);
        s.addScalar(outline * 2);
        shell.setMatrixAt(i, grown.compose(p, q, s));
      });
      parent.add(shell);
    }
    this.entries.clear();
  }
}

/**
 * 測試用：列出模型低於 maxY 的世界座標（頂點與三角形中心），
 * 用來確認物件沒有伸進角色可走的範圍。
 */
export function lowPoints(root: THREE.Object3D, maxY = 2): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const pos = obj.geometry.getAttribute('position');
    const index = obj.geometry.getIndex();
    const world: THREE.Matrix4[] = [];
    if (obj instanceof THREE.InstancedMesh) {
      for (let i = 0; i < obj.count; i++) {
        const m = new THREE.Matrix4();
        obj.getMatrixAt(i, m);
        world.push(m.premultiply(obj.matrixWorld));
      }
    } else world.push(obj.matrixWorld);
    const corners = index ? index.count : pos.count;
    for (const m of world) {
      for (let i = 0; i + 2 < corners; i += 3) {
        const tri = [0, 1, 2].map((k) =>
          new THREE.Vector3().fromBufferAttribute(pos, index ? index.getX(i + k) : i + k).applyMatrix4(m));
        const mid = tri[0].clone().add(tri[1]).add(tri[2]).divideScalar(3);
        for (const v of [...tri, mid]) if (v.y < maxY) out.push(v);
      }
    }
  });
  return out;
}
