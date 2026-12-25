import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { MapBossKind } from '../sim/bosses/info';
import { hullGeometry } from './model';

// 地圖 Boss 的模型。原稿是 models/bosses/*.pipe，由 build.mjs 轉成 GLB：
// 每個關節一個節點，顏色存在頂點；名稱結尾 _glow 的網格自發光。

interface Source {
  root: THREE.Group;
  hulls: Map<THREE.BufferGeometry, THREE.BufferGeometry>;
}
const cache = new Map<MapBossKind, Source>();

/** 進入地圖前先載入，Boss 出場時才能立刻顯示 */
export async function loadBossModel(kind: MapBossKind): Promise<void> {
  if (cache.has(kind)) return;
  const { scene: root } = await new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}models/bosses/${kind}.glb`);
  const hulls = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
  root.traverse((o) => {
    if (o instanceof THREE.Mesh && !o.name.endsWith('_glow')) hulls.set(o.geometry, hullGeometry(o.geometry, 0.03));
  });
  cache.set(kind, { root, hulls });
}

export interface BossRig {
  root: THREE.Group;
  /** 依名稱取得關節；名稱打錯時直接報錯 */
  joint(name: string): THREE.Object3D;
}

/** 複製一份模型。幾何由快取共用，材質由呼叫者負責釋放 */
export function cloneBossModel(kind: MapBossKind, body: THREE.Material, glow: THREE.Material, ink: THREE.Material): BossRig {
  const source = cache.get(kind);
  if (!source) throw new Error(`Boss 模型尚未載入：${kind}`);
  const root = source.root.clone(true);
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Mesh) meshes.push(o);
  });
  for (const mesh of meshes) {
    const hull = source.hulls.get(mesh.geometry);
    mesh.material = hull ? body : glow;
    mesh.castShadow = mesh.receiveShadow = !!hull;
    if (hull) mesh.add(new THREE.Mesh(hull, ink));
  }
  return {
    root,
    joint(name) {
      const o = root.getObjectByName(name);
      if (!o) throw new Error(`${kind} 模型沒有關節 ${name}`);
      return o;
    },
  };
}
