import * as THREE from 'three';

// 賽璐璐：3 階色帶 + 反向外殼描邊（inverted hull）。

let gradient: THREE.DataTexture | null = null;

export function toonGradient(): THREE.DataTexture {
  if (!gradient) {
    const data = new Uint8Array([110, 190, 255]);
    gradient = new THREE.DataTexture(data, data.length, 1, THREE.RedFormat);
    gradient.minFilter = THREE.NearestFilter;
    gradient.magFilter = THREE.NearestFilter;
    gradient.generateMipmaps = false;
    gradient.needsUpdate = true;
  }
  return gradient;
}

export function toon(color: number, extra: THREE.MeshToonMaterialParameters = {}): THREE.MeshToonMaterial {
  return new THREE.MeshToonMaterial({ color, gradientMap: toonGradient(), ...extra });
}

export const OUTLINE_COLOR = 0x3b3150;
const outlineMat = new THREE.MeshBasicMaterial({ color: OUTLINE_COLOR, side: THREE.BackSide });

/** 為 mesh 加上描邊子物件，scale 為外殼放大倍率 */
export function withOutline<T extends THREE.Mesh>(mesh: T, scale = 1.07): T {
  const o = new THREE.Mesh(mesh.geometry, outlineMat);
  o.scale.setScalar(scale);
  o.castShadow = false;
  o.receiveShadow = false;
  mesh.add(o);
  return mesh;
}

/** 建立一個有陰影、有描邊的 toon mesh */
export function toonMesh(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  opts: { outline?: number | false; shadow?: boolean } = {},
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = opts.shadow ?? true;
  m.receiveShadow = true;
  if (opts.outline !== false) withOutline(m, opts.outline ?? 1.07);
  return m;
}

let glowTex: THREE.CanvasTexture | null = null;

/** 柔和光暈貼圖（給 Sprite 用） */
export function glowTexture(): THREE.CanvasTexture {
  if (!glowTex) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const gr = g.createRadialGradient(32, 32, 1, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.3, 'rgba(255,255,255,0.45)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
    glowTex = new THREE.CanvasTexture(c);
  }
  return glowTex;
}
