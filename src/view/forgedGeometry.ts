import * as THREE from 'three';
import type { WeaponId } from '../tuning';
import { finishes, type Finish } from './weaponFinish';
import { DAGGER_TIP } from './weaponMotion';

// 共用握點，+Z 指向尖端。刃身剖面以 X 為寬、Y 為厚，所有細節合併成金屬和發光兩批。
export const forgedLengths: Record<WeaponId, number> = {
  greatsword: 1.8, longsword: 1.5, dagger: DAGGER_TIP, hammer: 1.63,
};
type V = [number, number, number];
const sides = [-1, 1] as const;
const tau = Math.PI * 2;

class Facets {
  private positions: number[] = [];
  private colors: number[] = [];
  private tint = new THREE.Color();

  tri(a: V, b: V, c: V, color: number) {
    this.positions.push(...a, ...b, ...c);
    const { r, g, b: blue } = this.tint.setHex(color);
    for (let i = 0; i < 3; i++) this.colors.push(r, g, blue);
  }

  quad(a: V, b: V, c: V, d: V, color: number) {
    this.tri(a, b, c, color);
    this.tri(a, c, d, color);
  }

  /** 在任意兩點間切出菱形稜面。 */
  leaf(x: number, z: number, ex: number, ez: number, w: number, h: number,
    light: number, shade: number, y = 0, along = 0.42) {
    const dx = ex - x, dz = ez - z;
    const k = w / Math.hypot(dx, dz);
    const mx = x + dx * along, mz = z + dz * along;
    for (const s of sides) {
      const edge: V = [mx + s * dz * k, y, mz - s * dx * k];
      for (const f of sides) {
        const ridge: V = [mx, y + f * h, mz];
        this.tri([x, y, z], edge, ridge, s > 0 ? light : shade);
        this.tri([ex, y, ez], ridge, edge, s > 0 ? shade : light);
      }
    }
  }

  /** 錘頭沿 X，刀柄沿 Z。支援不同半徑的兩端與切面倒角。 */
  drum(start: number, end: number, r0: number, r1: number, color: number, crossZ?: number, n = 10) {
    const point = (u: number, d: number, r: number): V => {
      const a = (u + 0.5) * tau / n;
      const p = r * Math.cos(a), q = r * Math.sin(a);
      return crossZ === undefined ? [p, q, d] : [d, p, crossZ + q];
    };
    for (let i = 0; i < n; i++) {
      const a = point(i, start, r0), b = point(i + 1, start, r0);
      const c = point(i + 1, end, r1), d = point(i, end, r1);
      this.quad(a, b, c, d, color);
      this.tri(a, point(0, start, 0), b, color);
      this.tri(c, point(0, end, 0), d, color);
    }
  }

  circle(z: number, y: number, radius: number, width: number, color: number, n = 32) {
    const p = (i: number, r: number): V => [Math.cos(tau * i / n) * r, y, z + Math.sin(tau * i / n) * r];
    for (let i = 0; i < n; i++)
      this.quad(p(i, radius), p(i + 1, radius), p(i + 1, radius - width), p(i, radius - width), color);
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

function grip(m: Facets, glow: Facets, style: Finish, guard: number, scale: number) {
  const start = -0.125 * scale;
  const r = 0.045 * scale;
  m.drum(start, guard, r, r, style.dark);
  const wraps = guard > 0.7 ? 10 : 5;
  const len = Math.min(guard - start - 0.045 * scale, 0.65);
  for (let i = 0; i < wraps; i++) {
    const z = start + 0.024 * scale + i * len / wraps;
    m.drum(z, z + 0.015 * scale, r * 1.1, r, i % 2 ? style.metal : style.trim);
  }
  m.drum(guard - 0.06 * scale, guard + 0.01 * scale, r, r * 1.85, style.trim);
  m.drum(start - r * 0.9, start, r * 1.1, r * 1.42, style.trim);
  glow.leaf(0, start - r * 2.6, 0, start - r * 0.3, r * 0.9, r * 0.9, style.light, style.glow);
}

// 切面用各稀有度的長度／半寬比例。短匕的刃背額外向外彎，尖端仍回到原判定軸。
const profiles = [
  [[0, 0.64], [0.12, 1], [0.70, 0.86], [0.86, 0.71], [1, 0]],
  [[0, 0.6], [0.16, 1.14], [0.25, 0.76], [0.73, 0.87], [1, 0]],
  [[0, 0.6], [0.2, 1.1], [0.23, 0.76], [0.54, 0.72], [0.72, 1.02], [1, 0]],
  [[0, 0.64], [0.14, 1.12], [0.34, 0.74], [0.66, 0.74], [0.78, 0.96], [1, 0]],
];

function blade(m: Facets, glow: Facets, id: WeaponId, tier: number) {
  const s = finishes[tier];
  const short = id === 'dagger';
  const great = id === 'greatsword';
  const z = short ? 0.128 : great ? 0.23 : 0.2;
  const w = short ? 0.063 : great ? 0.17 : 0.078;
  const h = short ? 0.026 : great ? 0.052 : 0.035;
  const span = forgedLengths[id] - z;
  const scale = short ? 0.59 : great ? 1.1 : 0.88;
  grip(m, glow, s, z, short ? 0.71 : 1);
  const profile = profiles[tier];
  for (const face of sides) for (const side of sides) {
    const section = ([u, radius]: number[]): V[] => {
      const x = short ? -0.65 * w * Math.sin(Math.PI * u) : 0;
      const r = side * w * radius;
      const y = face * h * Math.min(1, radius * 1.6);
      const l = z + span * u;
      return [[x, y, l], [x + r * 0.13, y * 0.98, l], [x + r * 0.31, y * 0.88, l],
        [x + r * 0.76, y * 0.62, l], [x + r, 0, l]];
    };
    for (let i = 1; i < profile.length; i++) {
      const a = section(profile[i - 1]), b = section(profile[i]);
      const strip = (g: Facets, j: number, col: number) => g.quad(a[j], b[j], b[j + 1], a[j + 1], col);
      strip(glow, 0, side > 0 ? s.light : s.glow);
      strip(m, 1, s.dark);
      strip(m, 2, side > 0 ? s.metal : tier >= 2 ? s.dark : s.trim);
      strip(m, 3, side > 0 ? s.rim : s.trim);
    }
  }

  // 展開護手。翠葉單片、霜晶雙尖、暮星反鉤、曜冠羽翼。
  const reach = (great ? 0.28 : short ? 0.14 : 0.24) * (1 + tier * 0.095);
  for (const sign of sides) {
    const x = sign * reach;
    const rise = [0.048, 0.14, -0.096, 0.135][tier] * scale;
    m.leaf(0, z, x, z + rise, 0.071 * scale, 0.068 * scale, s.trim, s.dark);
    for (const f of sides)
      glow.leaf(0.16 * x, z, x * 0.85, z + rise * 0.82, 0.017 * scale, 0.012 * scale, s.glow, s.light, f * 0.068 * scale);
    if (tier === 1) {
      m.leaf(0.15 * x, z, x * 0.82, z - scale * 0.083, 0.044 * scale, 0.041 * scale, s.rim, s.metal);
    } else if (tier === 2) {
      m.leaf(0.36 * x, z, x * 0.89, z + span * 0.23, 0.062 * scale, 0.045 * scale, s.trim, s.dark);
      glow.leaf(x * 0.79, z + span * 0.26, x * 0.6, z + span * 0.39, 0.026 * scale, 0.03 * scale, s.light, s.glow);
    } else if (tier === 3) {
      for (let i = 0; i < 3; i++) {
        m.leaf(0.28 * x, z + 0.015 * scale, x * (0.97 - i * 0.2), z + span * (0.19 + i * 0.078),
          0.044 * scale, 0.046 * scale, s.rim, i === 0 ? s.metal : s.trim);
      }
      m.leaf(0, z, x * 0.78, z - 0.088 * scale, 0.038 * scale, 0.045 * scale, s.trim, s.dark);
    }
    if (tier > 0) {
      const flank = sign * w;
      m.leaf(flank * 0.34, z, flank * 1.25, z + span * 0.32, w * 0.28, h * 1.15, s.rim, s.metal);
    }
  }

  // 寶石、鑲座及兩面均可見的刻印。
  m.leaf(0, z - 0.12 * scale, 0, z + 0.2 * scale, 0.12 * scale, 0.105 * scale, s.trim, s.dark);
  for (const f of sides) {
    const y = f * 0.099 * scale;
    glow.leaf(0, z - 0.066 * scale, 0, z + 0.132 * scale, 0.064 * scale, 0.032 * scale, s.light, s.glow, y);
    if (tier === 3) {
      m.circle(z + 0.03 * scale, f * 0.079 * scale, 0.147 * scale, 0.014 * scale, s.trim);
      glow.circle(z + 0.03 * scale, f * 0.08 * scale, 0.124 * scale, 0.006 * scale, s.light);
    }
    for (let j = 0; j <= tier; j++) {
      const u = 0.33 + 0.09 * j;
      const x = short ? -0.65 * w * Math.sin(Math.PI * u) : 0;
      const at = z + span * u;
      m.leaf(x, at - span * 0.052, x, at + span * 0.053, w * 0.46, 0.005, s.dark, s.dark, f * (h + 0.002));
      glow.leaf(x, at - span * 0.039, x, at + span * 0.041, w * 0.31, 0.009, s.light, s.glow, f * (h + 0.007));
    }
  }
}

function hammer(m: Facets, glow: Facets, tier: number) {
  const s = finishes[tier];
  const z = 1.295;
  grip(m, glow, s, 1.12, 1.14);
  m.drum(0.41, 1.08, 0.054, 0.081, s.metal);
  for (const at of [0.43, 0.49, 0.94, 0.99]) m.drum(at, at + 0.028, 0.082, 0.086, s.trim);
  for (const sign of sides) glow.leaf(0, 0.5, 0, 0.96, 0.022, 0.018, s.light, s.glow, sign * 0.065);

  const n = tier === 1 ? 6 : tier === 3 ? 12 : 8;
  m.drum(-0.248, 0.248, 0.235, 0.235, s.dark, z, n);
  m.drum(-0.105, 0.105, 0.27, 0.27, s.metal, z, n);
  for (const sign of sides) {
    const band = (g: Facets, x: number, w: number, a: number, b: number, color: number) =>
      g.drum(sign * x, sign * (x + w), a, b, color, z, n);
    band(m, 0.102, 0.036, 0.285, 0.26, s.trim);
    band(glow, 0.146, 0.035, 0.242, 0.242, s.glow);
    band(m, 0.196, 0.071, 0.247, 0.303, s.metal);
    band(m, 0.268, 0.08 + tier * 0.012, 0.315, 0.285, s.rim);
    band(m, 0.349 + tier * 0.012, 0.018, 0.24, 0.207, s.dark);
    band(glow, 0.368 + tier * 0.012, 0.011, 0.156, 0.143, s.glow);
    band(m, 0.38 + tier * 0.012, 0.018, 0.096, 0.067, s.trim);
    for (const y of sides) {
      m.leaf(0, z, sign * 0.325, z, 0.072, 0.034, s.rim, s.trim, y * 0.27);
      if (tier === 1 || tier === 3) {
        for (const dir of sides)
          m.leaf(sign * 0.218, z + dir * 0.127, sign * 0.405, z + dir * 0.32, 0.056, 0.072, s.trim, s.metal, y * 0.12);
      }
    }
    m.circle(z, sign * 0.307, 0.173, 0.042, s.dark, n);
    m.circle(z, sign * 0.31, 0.15, 0.021, s.trim, n);
    glow.leaf(0, z - 0.14, 0, z + 0.14, 0.098, 0.039, s.light, s.glow, sign * 0.317, 0.5);
    if (tier === 2) {
      m.leaf(sign * 0.1, 1.07, sign * 0.37, 0.84, 0.073, 0.065, s.trim, s.dark);
      glow.leaf(sign * 0.397, 0.825, sign * 0.475, 0.763, 0.03, 0.036, s.light, s.glow);
    }
    if (tier === 3) {
      glow.circle(z, sign * 0.314, 0.205, 0.009, s.glow);
      for (let i = 0; i < 8; i++) {
        const a = i * tau / 8;
        m.leaf(Math.sin(a) * 0.163, z + Math.cos(a) * 0.163, Math.sin(a) * 0.266, z + Math.cos(a) * 0.266,
          0.026, 0.021, s.rim, s.trim, sign * 0.316);
      }
    }
  }
  m.drum(1.51, 1.57, 0.091, 0.065, s.trim);
  glow.leaf(0, 1.55, 0, forgedLengths.hammer, 0.051, 0.05, s.light, s.glow);
}

export function forgedGeometry(id: WeaponId, tier: number) {
  const steel = new Facets(), light = new Facets();
  if (id === 'hammer') hammer(steel, light, tier);
  else blade(steel, light, id, tier);
  return { steel: steel.build(), light: light.build() };
}
