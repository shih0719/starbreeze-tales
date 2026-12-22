import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OUTLINE_COLOR, toon } from './toon';

// 載入 GLB 靜態模型並轉成遊戲的卡通風格（3 階色帶 + 描邊）。

export interface ToonModel {
  root: THREE.Group;
  mats: THREE.MeshToonMaterial[];
}

export async function loadToonModel(url: string, outline = 0.012): Promise<ToonModel> {
  const gltf = await new GLTFLoader().loadAsync(url);
  const root = new THREE.Group();
  const mats: THREE.MeshToonMaterial[] = [];
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const src = o.material as THREE.MeshStandardMaterial;
    const mat = toon(0xffffff, { map: src.map });
    mats.push(mat);
    const geo = (o.geometry as THREE.BufferGeometry).applyMatrix4(o.matrixWorld);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh, new THREE.Mesh(hullGeometry(geo, outline), new THREE.MeshBasicMaterial({ color: OUTLINE_COLOR, side: THREE.BackSide })));
  });
  if (mats.length === 0) throw new Error(`模型沒有網格：${url}`);
  return { root, mats };
}

/** 沿法線外推的描邊外殼。同位置的頂點先平均法線，貼圖接縫處才不會裂開 */
function hullGeometry(geo: THREE.BufferGeometry, width: number): THREE.BufferGeometry {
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
