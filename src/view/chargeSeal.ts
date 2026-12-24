import * as THREE from 'three';
import type { Finish } from './weaponFinish';

// 限制在原蓄力環的半徑之內。中央留空，讓敵人的紅色預警可穿過紋樣。
export class ChargeSeal extends THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  static readonly radius = 0.78;

  constructor() {
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: {
        dark: { value: new THREE.Color() }, bright: { value: new THREE.Color() },
        tier: { value: 0 }, clock: { value: 0 }, strength: { value: 0 },
      },
      vertexShader: `
        varying vec2 p;
        void main() {
          p = uv * 2.0 - 1.0;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }`,
      fragmentShader: `
        varying vec2 p;
        uniform float tier, clock, strength;
        uniform vec3 dark, bright;
        float stroke(float d, float w, float aa) {
          return 1.0 - smoothstep(w, w + aa, abs(d));
        }
        void main() {
          float r = length(p);
          float aa = max(fwidth(r), 0.003);
          if (r < 0.54 || r > 1.0) discard;
          float angle = atan(p.y, p.x) + clock * 0.65;
          float n = tier < 0.5 ? 4.0 : tier < 1.5 ? 6.0 : tier < 2.5 ? 8.0 : 12.0;
          float x = abs(fract(angle * n / 6.2831853 + 0.5) - 0.5);
          float glyph;
          if (tier < 0.5) {
            glyph = stroke(r - 0.93 + x * 0.24, 0.012, aa) * (1.0 - smoothstep(0.2, 0.46, x));
          } else if (tier < 1.5) {
            glyph = stroke(r - 0.98 + x * 0.77, 0.019, aa) * step(x, 0.24);
          } else if (tier < 2.5) {
            glyph = 1.0 - smoothstep(0.085, 0.085 + aa, x * 0.72 + abs(r - 0.885));
          } else {
            glyph = 1.0 - smoothstep(0.14, 0.14 + aa, x + max(0., r - 0.8) * 0.72 + max(0., 0.8 - r) * 2.);
          }
          float mainLine = stroke(r - 0.755, 0.017, aa);
          float inner = stroke(r - 0.64, 0.009, aa) * smoothstep(-0.1, 0.2, cos(angle * 3. - clock * 4.));
          float mask = max(max(mainLine, glyph), inner);
          gl_FragColor = vec4(mix(dark, bright, glyph * 0.75), mask * strength);
          #include <colorspace_fragment>
        }`,
    });
    super(new THREE.PlaneGeometry(2 * ChargeSeal.radius, 2 * ChargeSeal.radius), mat);
    this.rotation.x = -Math.PI / 2;
    this.position.y = 0.055;
    this.visible = false;
  }

  show(style: Finish, tier: number, t: number, level: number, scale: number, opacity = 1) {
    this.visible = true;
    this.scale.setScalar(scale);
    const u = this.material.uniforms;
    u.dark.value.setHex(style.trail);
    u.bright.value.setHex(style.glow);
    u.tier.value = tier;
    u.clock.value = t;
    u.strength.value = (0.56 + level * 0.16) * opacity;
  }
}
