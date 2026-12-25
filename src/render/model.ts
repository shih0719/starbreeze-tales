import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OUTLINE_COLOR, toon } from './toon';

// 保留 GLB 骨架與動畫，換成遊戲的卡通風格（3 階色帶 + 描邊）。

export interface ToonModel {
  root: THREE.Group;
  mats: THREE.MeshToonMaterial[];
  animations: THREE.AnimationClip[];
}

export async function loadToonModel(url: string, outline = 0.012): Promise<ToonModel> {
  const { scene: root, animations } = await new GLTFLoader().loadAsync(url);
  const mats: THREE.MeshToonMaterial[] = [];
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) meshes.push(o);
  });
  for (const mesh of meshes) {
    const src = mesh.material as THREE.MeshStandardMaterial;
    const mat = toon(0xffffff, {
      name: src.name,
      map: src.map,
      vertexColors: mesh.geometry.hasAttribute('color'),
      side: src.side,
      alphaTest: src.alphaTest,
      transparent: src.transparent,
      depthWrite: src.depthWrite,
    });
    mats.push(mat);
    mesh.material = mat;
    mesh.castShadow = !src.transparent;
    mesh.receiveShadow = true;
    // 眼睛高光及小型頂點色飾品不加外殼，避免黑邊蓋過細節。
    if (src.transparent || mat.vertexColors) continue;
    const geo = hullGeometry(mesh.geometry, outline);
    const ink = new THREE.MeshBasicMaterial({ color: OUTLINE_COLOR, side: THREE.BackSide });
    if (src.alphaTest && src.map) {
      geo.setAttribute('uv', mesh.geometry.getAttribute('uv'));
      ink.map = src.map;
      ink.alphaTest = src.alphaTest;
    }
    if (mesh instanceof THREE.SkinnedMesh) {
      geo.setAttribute('skinIndex', mesh.geometry.getAttribute('skinIndex'));
      geo.setAttribute('skinWeight', mesh.geometry.getAttribute('skinWeight'));
      const hull = new THREE.SkinnedMesh(geo, ink);
      hull.bind(mesh.skeleton, mesh.bindMatrix);
      mesh.add(hull);
    } else {
      mesh.add(new THREE.Mesh(geo, ink));
    }
  }
  if (mats.length === 0) throw new Error(`模型沒有網格：${url}`);
  return { root, mats, animations };
}

/** 沿法線外推的描邊外殼。同位置的頂點先平均法線，貼圖接縫處才不會裂開 */
export function hullGeometry(geo: THREE.BufferGeometry, width: number): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  const nor = geo.getAttribute('normal');
  const sums = new Map<string, THREE.Vector3>();
  const keys: string[] = [];
  for (let i = 0; i < pos.count; i++) {
    const key = [pos.getX(i), pos.getY(i), pos.getZ(i)].map((v) => Math.round(v * 1e4)).join();
    keys.push(key);
    let s = sums.get(key);
    if (!s) sums.set(key, (s = new THREE.Vector3()));
    s.x += nor.getX(i);
    s.y += nor.getY(i);
    s.z += nor.getZ(i);
  }
  for (const s of sums.values()) s.normalize();
  const out = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const n = sums.get(keys[i])!;
    out[i * 3] = pos.getX(i) + n.x * width;
    out[i * 3 + 1] = pos.getY(i) + n.y * width;
    out[i * 3 + 2] = pos.getZ(i) + n.z * width;
  }
  const hull = new THREE.BufferGeometry();
  hull.setAttribute('position', new THREE.BufferAttribute(out, 3));
  hull.setIndex(geo.getIndex());
  return hull;
}
