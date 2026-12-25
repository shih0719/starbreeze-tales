import * as THREE from 'three';
import createCircle from '../vendor/vfx/effects/area/spell-indicator-circle';
import createSector from '../vendor/vfx/effects/area/spell-indicator-sector';
import createRectangle from '../vendor/vfx/effects/area/spell-indicator-rectangle';

// 敵方的紅色地面預警。原點在敵人腳下、面向 +Z；填滿的進度由邏輯層的倒數決定，不自己計時。

export interface Telegraph {
  /** 由使用者設定位置、朝向與 visible */
  readonly group: THREE.Group;
  /** 推進邊緣的流光 */
  update(dt: number): void;
  dispose(): void;
}
export interface RadialTelegraph extends Telegraph {
  /** u：0–1，倒數進度 */
  set(radius: number, u: number): void;
}
export interface RingTelegraph extends Telegraph {
  /** inner 為安全內圈的半徑 */
  set(inner: number, outer: number, u: number): void;
}
export interface LaneTelegraph extends Telegraph {
  set(width: number, length: number, u: number): void;
}

const COLOR = '#ff1f38';
const LIFT = 0.03;
/** 畫在燃燒地帶、旋風等玩家與環境特效之上，危險範圍永遠看得到 */
const ORDER = 20;
/** 素材的邊框偏細偏淡，疊在火焰上會看不清楚，所以再加一圈實心紅邊 */
const EDGE = 0.07;
const edgeMat = () => new THREE.MeshBasicMaterial({ color: COLOR, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
/** 進度到 1 會讓素材自行收尾並消失；收尾由 visible 控制，所以停在 1 之前 */
const progress = (u: number) => Math.min(0.999, Math.max(0, u));

/** 素材面向 +X，轉成面向 +Z */
function mount(inner: THREE.Group, edge: THREE.Mesh): THREE.Group {
  const group = new THREE.Group();
  edge.position.y = 0.012;
  inner.add(edge);
  inner.traverse((o) => (o.renderOrder = ORDER));
  edge.renderOrder = ORDER + 1;
  inner.rotation.y = -Math.PI / 2;
  inner.position.y = LIFT;
  group.add(inner);
  group.visible = false;
  return group;
}

/** 凸多邊形往內縮 w 的邊框，躺在地面上 */
function outline(points: [number, number][], w: number): THREE.BufferGeometry {
  const n = points.length;
  const pos: number[] = [];
  const index: number[] = [];
  points.forEach(([x, z], i) => {
    const [px, pz] = points[(i + n - 1) % n];
    const [nx, nz] = points[(i + 1) % n];
    // 兩側邊的向內法線（頂點為逆時針）
    const a = Math.hypot(x - px, z - pz);
    const b = Math.hypot(nx - x, nz - z);
    const n1 = [-(z - pz) / a, (x - px) / a];
    const n2 = [-(nz - z) / b, (nx - x) / b];
    const k = w / Math.max(0.2, 1 + n1[0] * n2[0] + n1[1] * n2[1]);
    pos.push(x, 0, z, x + (n1[0] + n2[0]) * k, 0, z + (n1[1] + n2[1]) * k);
    const c = i * 2;
    const d = ((i + 1) % n) * 2;
    index.push(c, d, c + 1, d, d + 1, c + 1);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  return g;
}

function radialEdge(radius: number, arcDeg?: number): THREE.BufferGeometry {
  const arc = ((arcDeg ?? 360) * Math.PI) / 180;
  const n = 64;
  const rim = Array.from({ length: arcDeg === undefined ? n : n + 1 }, (_, i): [number, number] => {
    const a = -arc / 2 + (arc * i) / n;
    return [Math.cos(a) * radius, Math.sin(a) * radius];
  });
  return outline(arcDeg === undefined ? rim : [[0, 0], ...rim], EDGE);
}

/** arcDeg 省略時為整圈；扇形最大 180 度 */
export function radialTelegraph(arcDeg?: number): RadialTelegraph {
  const base = { color: COLOR, detail: 2, progressMode: 'manual' } as const;
  const fx = arcDeg === undefined ? createCircle(base) : createSector({ ...base, angleDeg: arcDeg });
  const edge = new THREE.Mesh(new THREE.BufferGeometry(), edgeMat());
  let size = 0;
  return {
    group: mount(fx.group, edge),
    set(radius, u) {
      if (radius !== size) {
        fx.setOptions({ size: (size = radius) });
        edge.geometry.dispose();
        edge.geometry = radialEdge(radius, arcDeg);
      }
      fx.setProgress(progress(u));
    },
    update: (dt) => fx.update(dt),
    dispose: () => {
      fx.dispose();
      edge.geometry.dispose();
      edge.material.dispose();
    },
  };
}

export function laneTelegraph(): LaneTelegraph {
  const fx = createRectangle({ color: COLOR, detail: 2, progressMode: 'manual' });
  const edge = new THREE.Mesh(new THREE.BufferGeometry(), edgeMat());
  let w = 0;
  let l = 0;
  return {
    group: mount(fx.group, edge),
    set(width, length, u) {
      if (width !== w || length !== l) {
        fx.setOptions({ width: (w = width), length: (l = length) });
        fx.group.position.z = length / 2;
        edge.geometry.dispose();
        edge.geometry = outline([[-length / 2, -width / 2], [length / 2, -width / 2], [length / 2, width / 2], [-length / 2, width / 2]], EDGE);
      }
      fx.setProgress(progress(u));
    },
    update: (dt) => fx.update(dt),
    dispose: () => {
      fx.dispose();
      edge.geometry.dispose();
      edge.material.dispose();
    },
  };
}

/** 環形預警：內圈安全，從內圈往外填滿。範圍與進度都由 shader 計算，每幀只更新數值 */
export function ringTelegraph(): RingTelegraph {
  const uniforms = {
    uColor: { value: new THREE.Color(COLOR) },
    uInner: { value: 0 },
    uOuter: { value: 1 },
    uProgress: { value: 0 },
    uTime: { value: 0 },
  };
  const geometry = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    vertexShader: `uniform float uOuter; varying vec2 vPoint;
      void main() { vPoint = position.xz * uOuter; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform vec3 uColor; uniform float uInner, uOuter, uProgress, uTime; varying vec2 vPoint;
      void main() {
        float r = length(vPoint);
        float aa = max(fwidth(r), 0.0005);
        float border = min(r - uInner, uOuter - r);
        float inside = smoothstep(-aa, aa, border);
        if (inside < 0.001) discard;
        float front = mix(uInner, uOuter, uProgress);
        float filled = 1.0 - smoothstep(front - aa, front + aa, r);
        float line = 1.0 - smoothstep(0.03, 0.03 + aa, abs(r - front));
        float edge = 1.0 - smoothstep(${EDGE}, ${EDGE} + aa, border);
        float flow = pow(0.5 + 0.5 * sin(r * 8.0 - uTime * 2.6), 8.0) * 0.05;
        gl_FragColor = vec4(uColor, max(0.16 + 0.2 * filled + 0.25 * line + flow, 0.85 * edge) * inside);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.y = LIFT;
  mesh.renderOrder = ORDER;
  const group = new THREE.Group();
  group.add(mesh);
  group.visible = false;
  return {
    group,
    set(inner, outer, u) {
      mesh.scale.set(outer, 1, outer);
      uniforms.uInner.value = inner;
      uniforms.uOuter.value = outer;
      uniforms.uProgress.value = Math.min(1, Math.max(0, u));
    },
    update: (dt) => void (uniforms.uTime.value += dt),
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
}
