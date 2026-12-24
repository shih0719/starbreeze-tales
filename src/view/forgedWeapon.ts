import * as THREE from 'three';
import { toon } from '../render/toon';
import type { WeaponId } from '../tuning';
import { forgedGeometry, forgedLengths } from './forgedGeometry';
import { finishes, type Finish } from './weaponFinish';

const TAU = Math.PI * 2;

// 兩面金屬與光脈共用幾何座標。流光從握把移向尖端，頓幀時不會繼續前進。
function inlay(length: number) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide, vertexColors: true,
    uniforms: { phase: { value: 0 }, energy: { value: 0 }, lengthZ: { value: length } },
    vertexShader: `
      varying vec3 tint;
      varying float along;
      uniform float lengthZ;
      void main() {
        tint = color;
        along = position.z / lengthZ;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec3 tint;
      varying float along;
      uniform float phase, energy;
      void main() {
        float band = 1.0 - smoothstep(0.0, 0.19, abs(along - phase));
        vec3 base = tint * (0.84 + 0.16 * energy);
        gl_FragColor = vec4(mix(base, vec3(1.0), band * 0.86 + energy * 0.12), 1.);
        #include <colorspace_fragment>
      }`,
  });
}

/** 寶石柔光與沿刃走動的亮點，兩片朝向鏡頭的四邊形共用一個 draw call。 */
function glints(kind: WeaponId, tier: number) {
  const hammer = kind === 'hammer', dagger = kind === 'dagger';
  const g = new THREE.BufferGeometry();
  const p: number[] = [];
  for (const i of [0, 1]) p.push(-1, -1, i, 1, -1, i, 1, 1, i, -1, 1, i);
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: {
      tint: { value: new THREE.Color(finishes[tier].glow) },
      origin: { value: hammer ? 1.295 : dagger ? 0.15 : kind === 'greatsword' ? 0.265 : 0.227 },
      radius: { value: (hammer ? 0.39 : dagger ? 0.106 : 0.207) * (1 + 0.12 * tier) },
      tip: { value: forgedLengths[kind] }, clock: { value: 0 }, energy: { value: 0 },
      lift: { value: hammer ? 0.36 : dagger ? 0.074 : 0.116 },
    },
    vertexShader: `
      uniform float origin, radius, tip, clock, energy, lift;
      varying vec2 coord;
      varying float power;
      void main() {
        float v = fract(clock * 0.48);
        float moving = position.z;
        float z = mix(origin, tip, v * moving);
        vec4 center = modelViewMatrix * vec4(0., 0., z, 1.);
        center.z += lift * (1. - 0.50 * moving);
        center.xy += position.xy * radius * (1. + energy * 0.74) * (1. - 0.34 * moving);
        power = mix(0.58 + 0.17 * sin(clock * 3.), sin(v * 3.141593), moving) * (0.8 + energy * 0.6);
        coord = position.xy;
        gl_Position = projectionMatrix * center;
      }`,
    fragmentShader: `
      uniform vec3 tint;
      varying vec2 coord;
      varying float power;
      void main() {
        vec2 p = abs(coord);
        float r = length(p);
        float halo = 0.64 * exp(-5.0 * r * r);
        float rays = exp(-92.0 * min(p.x, p.y)) * (1.0 - smoothstep(0.0, 0.85, r));
        float core = exp(-23.0 * r);
        gl_FragColor = vec4(mix(tint, vec3(1.), core), min(1., power * (halo + rays + core)));
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  return mesh;
}

/** 金色日輪的斷續刻度，固定在離刃身很近的平面上。 */
function crownRing(style: Finish) {
  const geo = new THREE.BufferGeometry();
  const pos: number[] = [];
  for (let i = 0; i < 32; i++) {
    const a = i * TAU / 32;
    const r = i % 8 === 0 ? 1.32 : i % 2 === 0 ? 1.12 : 1.04;
    const half = i % 8 === 0 ? 0.076 : 0.035;
    const point = (angle: number, radius: number) => pos.push(Math.cos(angle) * radius, Math.sin(angle) * radius, 0);
    point(a - half, 0.96); point(a, r); point(a + half, 0.96);
    point(a - half, 0.96); point(a + half, 0.96); point(a, 0.91);
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const mat = new THREE.MeshBasicMaterial({ color: style.glow, side: THREE.DoubleSide, transparent: true, depthWrite: false });
  mat.forceSinglePass = true;
  return new THREE.Mesh(geo, mat);
}

/** 角色與工坊共用一把實體武器的造型。只為目前顯示的種類和稀有度建立資源。 */
export class ForgedWeapon extends THREE.Group {
  readonly style: Finish;
  readonly lengthZ: number;
  private readonly steel: THREE.Mesh<THREE.BufferGeometry, THREE.MeshToonMaterial>;
  private readonly veins: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly sparks: THREE.InstancedMesh<THREE.OctahedronGeometry, THREE.MeshBasicMaterial>;
  private readonly crown?: ReturnType<typeof crownRing>;
  private readonly glimmer: ReturnType<typeof glints>;
  private readonly point = new THREE.Object3D();
  private time = 0;

  constructor(readonly kind: WeaponId, readonly tier: number) {
    super();
    this.name = 'starforge-' + kind + '-' + tier;
    this.style = finishes[tier];
    this.lengthZ = forgedLengths[kind];
    const { steel, light } = forgedGeometry(kind, tier);
    this.steel = new THREE.Mesh(steel, toon(0xffffff, { vertexColors: true, side: THREE.DoubleSide }));
    this.steel.castShadow = true;
    this.veins = new THREE.Mesh(light, inlay(this.lengthZ));
    this.sparks = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1),
      new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }), 16);
    this.sparks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sparks.frustumCulled = false;
    const shade = new THREE.Color();
    for (let i = 0; i < 16; i++) this.sparks.setColorAt(i, shade.setHex(i % 3 ? this.style.glow : this.style.light));
    this.glimmer = glints(kind, tier);
    this.add(this.steel, this.veins, this.sparks, this.glimmer);
    if (tier === 3) {
      this.crown = crownRing(this.style);
      this.crown.rotation.x = Math.PI / 2;
      this.crown.position.z = kind === 'hammer' ? 1.295 : kind === 'dagger' ? 0.15 : kind === 'greatsword' ? 0.265 : 0.227;
      this.add(this.crown);
    }
    this.animate(0, 0);
  }

  /** energy 介於 0（待機）與 1（滿蓄或揮擊）。 */
  animate(dt: number, energy: number) {
    this.time += dt * (1 + energy * 1.6);
    const t = this.time;
    const { tier, kind, sparks, point } = this;
    const hammer = kind === 'hammer', dagger = kind === 'dagger';
    const size = dagger ? 0.58 : kind === 'longsword' ? 0.83 : 1;
    const u = this.veins.material.uniforms;
    u.phase.value = (t * (0.7 + tier * 0.12)) % 1.55 - 0.22;
    u.energy.value = energy;
    this.glimmer.material.uniforms.clock.value = t;
    this.glimmer.material.uniforms.energy.value = energy;
    if (this.crown) {
      this.crown.rotation.z = t * 0.64;
      this.crown.rotation.y = 0.14 * Math.sin(t * 1.3);
      this.crown.scale.setScalar((hammer ? 0.38 : 0.207 * size) * (1 + 0.18 * energy));
      this.crown.material.opacity = 0.76 + 0.18 * Math.sin(t * 3);
    }
    sparks.count = [2, 4, 7, 10][tier] + Math.round(6 * energy);
    sparks.material.opacity = 0.85 + 0.15 * energy;
    for (let i = 0; i < sparks.count; i++) {
      const v = (i * 0.618 + t * (0.36 + 0.026 * (i % 4))) % 1;
      const blink = Math.sin(Math.PI * v);
      const violet = tier === 2 && i < 3;
      const a = violet ? t * 1.65 + i * TAU / 3 : t * 1.3 + i * 2.4;
      const arm = hammer ? 0.39 + energy * 0.048 : (kind === 'greatsword' ? 0.228 : 0.148 * size) * (1 + energy * 0.37);
      const r = arm * (violet ? 1.06 : 0.8 + (1 - v) * 0.56);
      const along = violet ? 0.36 + Math.cos(t * 1.8 + i) * 0.09 : 0.2 + 0.8 * v;
      const z = hammer ? 1.06 + along * 0.46 : this.lengthZ * along;
      point.position.set(Math.cos(a) * r, Math.sin(a) * r, z);
      point.rotation.set(0.19 * Math.cos(a), 0.16 * Math.sin(a), t * 2 + i);
      const width = size * (violet ? 0.037 : (0.014 + 0.009 * energy) * blink);
      const ratio = violet ? 3.9 : tier === 0 ? 2.3 : tier === 1 ? 4 : 1.65;
      point.scale.set(width, width, width * (ratio + energy * 3));
      point.updateMatrix();
      sparks.setMatrixAt(i, point.matrix);
    }
    sparks.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.removeFromParent();
    this.sparks.dispose();
    for (const mesh of [this.steel, this.veins, this.sparks, this.crown, this.glimmer]) {
      mesh?.geometry.dispose();
      mesh?.material.dispose();
    }
  }
}
