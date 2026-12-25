import * as THREE from 'three';
import { toon } from '../render/toon';
import { LUMI_FORMS, type LumiFormDef } from '../sim/lumi';
import { PropBatch, SHAPES, type PartOptions } from './props';
import { rng } from './scenery';

// 訓練場的練武營地：高的物件放北側與兩側，南側只有矮柵欄。純裝飾，沒有碰撞。

export interface ArenaProps {
  readonly group: THREE.Group;
  update(dt: number): void;
}

type Vec3 = readonly [number, number, number];
type Put = (geo: THREE.BufferGeometry, color: number, pos: Vec3, size: Vec3, opts?: PartOptions) => void;

const WOOD = 0x8a5a35;
const WOOD_LIGHT = 0xb98a5a;
const WOOD_DARK = 0x5e4336;
const IRON = 0x7d7a94;
const GOLD = 0xffd166;
const STRAW = 0xe2c77e;
const ROPE = 0xcdb48a;
const CANVAS = 0xfff3de;
const TEAL = 0x5fb3b3;
const INDIGO = 0x3d4480;

/** 石柱所在的半徑，柵欄排在同一圈 */
const FENCE_RADIUS = 15.6;

const RACK = { x: 3, z: -15.7 };
const TENT = { x: -6.4, z: -18.3 };
const FIRE = { x: -5.5, z: -15.2 };
const CRATES = { x: 10.8, z: -12.4 };
const DUMMIES = [
  { x: -16.4, z: 0.1, yaw: 0.5, lean: -0.08 },
  { x: -16.7, z: 2.4, yaw: 0.8, lean: 0.16 },
];
const TARGETS = [
  { x: 16.7, z: -2.6, yaw: -0.4 },
  { x: 16.5, z: -0.1, yaw: -0.6 },
];
/** 旗桿位置，旗面往 +X 展開；依序為露米的盾、癒、鋒三型 */
const FLAGS = [
  { x: -3.4, z: -17.6 },
  { x: 6.3, z: -16.8 },
  { x: -14.4, z: -8.4 },
];
const FLAG_W = 1.9;
const FLAG_H = 1.25;
const FLAG_Y = 3.6;
const FLAG_COLS = 16;

/** 樹要避開的圓形區域 */
const KEEP_CLEAR: readonly { x: number; z: number; r: number }[] = [
  { ...RACK, r: 2.6 },
  { ...TENT, r: 3 },
  { ...FIRE, r: 2.6 },
  { x: CRATES.x + 0.7, z: CRATES.z + 0.5, r: 2.2 },
  ...DUMMIES.map(({ x, z }) => ({ x, z, r: 1.1 })),
  ...TARGETS.map(({ x, z }) => ({ x, z, r: 1.1 })),
  ...FLAGS.map(({ x, z }) => ({ x: x + FLAG_W / 2, z, r: 1.2 })),
];

/** 樹沿原方向往外移，直到樹冠（半徑 reach）不碰到營地；回傳離場中心的距離 */
export function treeDistance(angle: number, r: number, reach: number): number {
  const c = Math.cos(angle), s = Math.sin(angle);
  let out = Math.max(r, FENCE_RADIUS + 0.4 + reach);
  while (KEEP_CLEAR.some((k) => Math.hypot(c * out - k.x, s * out - k.z) < k.r + reach)) out += 0.25;
  return out;
}

const triangle = (points: readonly (readonly [number, number])[]) =>
  new THREE.ExtrudeGeometry(new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y))), { depth: 1, bevelEnabled: false })
    .translate(0, 0, -0.5);

/** 帳篷的後牆與掀開的門簾，皆為 1×1×1 */
const GABLE = triangle([[-0.5, -0.5], [0.5, -0.5], [0, 0.5]]);
const FLAP = triangle([[-0.5, -0.5], [-0.05, -0.5], [0.5, 0.5]]);
/** 上寬下窄的桶身 */
const PAIL = new THREE.CylinderGeometry(0.5, 0.38, 1, 12);
const PAIL_HANDLE = new THREE.TorusGeometry(0.5, 0.04, 5, 12, Math.PI);

/** 以 (x, z) 為原點、轉向 yaw 的零件放置函式 */
function placeAt(batch: PropBatch, x: number, z: number, yaw = 0): Put {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return (geo, color, [px, py, pz], size, opts = {}) =>
    batch.put(geo, color, [x + px * c + pz * s, py, z - px * s + pz * c], size, { ...opts, yaw: yaw + (opts.yaw ?? 0) });
}

function buildRack(put: Put): void {
  for (const s of [-1, 1]) {
    put(SHAPES.box, WOOD, [s * 2.2, 1.25, -0.1], [0.2, 2.5, 0.2]);
    put(SHAPES.box, WOOD, [s * 2.2, 0.08, 0], [0.28, 0.16, 0.9]);
    put(SHAPES.gem, GOLD, [s * 2.2, 2.62, -0.1], [0.28, 0.32, 0.28]);
  }
  put(SHAPES.box, WOOD_DARK, [0, 1.25, -0.14], [4.3, 1.7, 0.08]);
  for (const y of [0.45, 2.1]) put(SHAPES.box, WOOD_LIGHT, [0, y, -0.06], [4.4, 0.16, 0.14]);

  // 配色與比例取自角色手上的四種武器，握把朝下
  // 轉風刃：寬刃、橘色中線
  put(SHAPES.pole, WOOD, [-1.5, 0.5, 0.12], [0.11, 0.5, 0.11]);
  put(SHAPES.box, GOLD, [-1.5, 0.76, 0.12], [0.62, 0.13, 0.16]);
  put(SHAPES.box, 0xf4ead2, [-1.5, 1.58, 0.12], [0.42, 1.52, 0.08]);
  put(SHAPES.gem, 0xf4ead2, [-1.5, 2.34, 0.12], [0.42, 0.5, 0.08]);
  put(SHAPES.box, 0xff9a76, [-1.5, 1.55, 0.17], [0.12, 1.3, 0.04]);
  // 磨坊巨錘：橫放的石磨錘頭
  put(SHAPES.pole, WOOD, [-0.35, 1.05, 0.2], [0.12, 1.7, 0.12]);
  put(SHAPES.pole, 0xc4bdd6, [-0.35, 1.95, 0.24], [0.68, 0.86, 0.68], { roll: Math.PI / 2 });
  put(SHAPES.pole, GOLD, [-0.35, 1.95, 0.24], [0.73, 0.2, 0.73], { roll: Math.PI / 2 });
  // 晴空長劍：細長、藍色護手
  put(SHAPES.pole, WOOD, [0.75, 0.46, 0.12], [0.09, 0.4, 0.09]);
  put(SHAPES.box, 0x6fb7ff, [0.75, 0.68, 0.12], [0.6, 0.1, 0.13]);
  put(SHAPES.box, 0xe3eeff, [0.75, 1.5, 0.12], [0.17, 1.58, 0.07]);
  put(SHAPES.gem, 0xe3eeff, [0.75, 2.29, 0.12], [0.17, 0.34, 0.07]);
  put(SHAPES.box, 0x6fb7ff, [0.75, 1.42, 0.16], [0.05, 1.25, 0.03]);
  // 燕尾短匕：掛在淺色木牌上，粉色護手
  put(SHAPES.box, WOOD_LIGHT, [1.6, 1.25, -0.04], [0.66, 1.05, 0.1]);
  put(SHAPES.pole, 0x3b3150, [1.6, 0.98, 0.1], [0.09, 0.26, 0.09]);
  put(SHAPES.box, 0xff8be0, [1.6, 1.13, 0.1], [0.38, 0.09, 0.11]);
  put(SHAPES.box, 0xbff4ff, [1.6, 1.32, 0.1], [0.16, 0.32, 0.06]);
  put(SHAPES.gem, 0xbff4ff, [1.6, 1.48, 0.1], [0.16, 0.32, 0.06]);
}

function buildTent(put: Put): void {
  const half = 2, height = 2.6, depth = 3.6, strips = 5;
  const slope = Math.hypot(half, height);
  const lean = Math.atan2(half, height);
  for (const s of [-1, 1]) {
    for (let i = 0; i < strips; i++) {
      const z = ((i + 0.5) / strips - 0.5) * depth;
      put(SHAPES.box, i % 2 ? TEAL : CANVAS, [(s * half) / 2, height / 2, z], [0.08, slope, depth / strips], { roll: s * lean });
    }
    // 前端交叉的木桿，頂端突出帳篷
    put(SHAPES.pole, WOOD, [s * 0.9, height * 0.55, depth / 2 + 0.08], [0.11, slope * 1.1, 0.11], { roll: s * lean });
    put(FLAP, TEAL, [(s * half) / 2, height / 2, depth / 2 - 0.04], [half, height, 0.06], { yaw: s > 0 ? Math.PI : 0 });
  }
  put(SHAPES.pole, WOOD, [0, height, 0], [0.12, depth + 0.5, 0.12], { pitch: Math.PI / 2 });
  put(GABLE, 0x4a4468, [0, height / 2, -depth / 2 + 0.1], [half * 2 - 0.1, height, 0.06]);
  // 帳內的鋪蓋
  put(SHAPES.box, INDIGO, [0.3, 0.12, 0.3], [1.1, 0.22, 2.2]);
  put(SHAPES.box, CANVAS, [0.3, 0.28, -0.6], [0.8, 0.18, 0.4]);
}

function buildFirewood(put: Put): void {
  const rand = rng(23);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const s = 0.3 + rand() * 0.1;
    put(SHAPES.rock, 0xaaa5ba, [Math.cos(a) * 0.62, 0.1, Math.sin(a) * 0.62], [s, s * 0.85, s], { yaw: rand() * 6 });
  }
  for (let i = 0; i < 3; i++) {
    put(SHAPES.pole, WOOD_DARK, [0, 0.2, 0], [0.16, 0.95, 0.16], { yaw: (i / 3) * Math.PI, pitch: Math.PI / 2 - 0.22 });
  }
  // 兩側的圓木座
  for (const [x, z, yaw] of [[-1.9, 0.35, 0.35], [1.75, 0.15, -0.3]]) {
    put(SHAPES.pole, WOOD, [x, 0.22, z], [0.44, 1.2, 0.44], { yaw, roll: Math.PI / 2 });
    put(SHAPES.pole, WOOD_LIGHT, [x, 0.22, z], [0.34, 1.24, 0.34], { yaw, roll: Math.PI / 2 });
  }
}

function buildDummy(put: Put, lean: number): void {
  // 繞地面支點傾斜
  const c = Math.cos(lean), s = Math.sin(lean);
  const part: Put = (geo, color, [x, y, z], size, opts = {}) =>
    put(geo, color, [x * c - y * s, x * s + y * c, z], size, { ...opts, roll: lean + (opts.roll ?? 0) });
  part(SHAPES.pole, WOOD, [0, 0.6, 0], [0.18, 1.2, 0.18]);
  part(SHAPES.box, WOOD, [0, 1.3, 0], [1.4, 0.12, 0.12]);
  part(SHAPES.pole, STRAW, [0, 1.12, 0], [0.7, 0.8, 0.6]);
  for (const y of [0.88, 1.36]) part(SHAPES.pole, ROPE, [0, y, 0], [0.75, 0.07, 0.65]);
  part(SHAPES.ball, STRAW, [0, 1.78, 0], [0.54, 0.54, 0.54]);
  part(SHAPES.box, TEAL, [0.12, 1.12, 0.3], [0.24, 0.22, 0.05], { roll: 0.2 });
  for (const x of [-0.7, 0.7]) part(SHAPES.cone, STRAW, [x, 1.3, 0], [0.24, 0.3, 0.24], { roll: Math.sign(x) * Math.PI / 2 });
  put(SHAPES.dome, STRAW, [0, 0, 0], [0.8, 0.4, 0.7]);
}

function buildTarget(put: Put): void {
  const tilt = 0.25;
  const c = Math.cos(tilt), s = Math.sin(tilt);
  // 靶面座標：u 往右、v 往上、d 往外
  const face = (u: number, v: number, d: number): Vec3 => [u, 1.15 + v * c + d * s, d * c - v * s];
  const pitch = Math.PI / 2 - tilt;
  for (const x of [-1, 1]) put(SHAPES.pole, WOOD, [x * 0.42, 0.7, -0.12], [0.1, 1.45, 0.1], { roll: x * 0.14, pitch: -tilt });
  put(SHAPES.pole, WOOD, [0, 0.62, -0.5], [0.1, 1.4, 0.1], { pitch: 0.45 });
  const layers: [number, number][] = [[1.4, STRAW], [1.14, CANVAS], [0.86, 0x6fa8dc], [0.56, CANVAS], [0.28, GOLD]];
  layers.forEach(([size, color], i) => put(SHAPES.pole, color, face(0, 0, i * 0.05), [size, 0.16, size], { pitch }));
  for (const [u, v] of [[0.06, 0.05], [-0.3, 0.2]]) {
    put(SHAPES.pole, WOOD_LIGHT, face(u, v, 0.5), [0.04, 0.7, 0.04], { pitch });
    put(SHAPES.box, TEAL, face(u, v, 0.8), [0.15, 0.2, 0.03], { pitch });
  }
}

function buildCrate(put: Put, x: number, y: number, z: number, size: number, yaw: number): void {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const part: Put = (geo, color, [px, py, pz], scale) =>
    put(geo, color, [x + px * c + pz * s, y + py, z - px * s + pz * c], scale, { yaw });
  const h = size / 2, t = size * 0.13;
  part(SHAPES.box, WOOD_LIGHT, [0, h, 0], [size * 0.94, size * 0.94, size * 0.94]);
  for (const a of [-1, 1]) {
    for (const b of [-1, 1]) {
      part(SHAPES.box, WOOD, [a * (h - t / 2), h, b * (h - t / 2)], [t, size, t]);
      part(SHAPES.box, WOOD, [0, h + a * (h - t / 2), b * (h - t / 2)], [size, t, t]);
      part(SHAPES.box, WOOD, [b * (h - t / 2), h + a * (h - t / 2), 0], [t, t, size]);
    }
  }
}

function buildPail(put: Put, x: number, z: number): void {
  put(PAIL, WOOD_LIGHT, [x, 0.3, z], [0.66, 0.6, 0.66]);
  put(SHAPES.pole, IRON, [x, 0.16, z], [0.59, 0.07, 0.59]);
  put(SHAPES.pole, IRON, [x, 0.46, z], [0.67, 0.07, 0.67]);
  put(SHAPES.pole, 0x8fd8ff, [x, 0.6, z], [0.54, 0.04, 0.54], { glow: true });
  put(PAIL_HANDLE, IRON, [x, 0.58, z], [0.64, 0.6, 0.64], { yaw: 0.4 });
}

function buildFence(batch: PropBatch): void {
  // 石柱每 36 度一根，柵欄排在兩柱之間。正南方中央留出入口。
  const gaps: [number, number[]][] = [[0, [-0.08, 0.08]], [1, [-0.08, 0.08]], [2, [-0.2, 0.2]], [3, [-0.08, 0.08]]];
  for (const [i, offsets] of gaps) {
    for (const offset of offsets) {
      const a = 0.2 + (i + 0.5) * (Math.PI / 5) + offset;
      const put = placeAt(batch, Math.cos(a) * FENCE_RADIUS, Math.sin(a) * FENCE_RADIUS, -a - Math.PI / 2);
      for (const y of [0.3, 0.58]) put(SHAPES.box, WOOD_LIGHT, [0, y, 0], [2.3, 0.12, 0.08]);
      for (const x of [-1, 0, 1]) {
        put(SHAPES.box, WOOD, [x, 0.36, 0], [0.16, 0.72, 0.16]);
        put(SHAPES.cone, WOOD, [x, 0.79, 0], [0.2, 0.16, 0.2]);
      }
    }
  }
}

/** 旗上的露米：圓身、尖耳，加上各型態的配件 */
function emblemGeometry(form: LumiFormDef): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const tint = new THREE.Color();
  const tri = (color: number, z: number, ...xy: number[]) => {
    tint.setHex(color);
    for (let i = 0; i < 6; i += 2) {
      positions.push(xy[i], xy[i + 1], z);
      colors.push(tint.r, tint.g, tint.b);
    }
  };
  const quad = (color: number, z: number, x0: number, y0: number, x1: number, y1: number) => {
    tri(color, z, x0, y0, x1, y0, x1, y1);
    tri(color, z, x0, y0, x1, y1, x0, y1);
  };
  const ellipse = (color: number, z: number, cx: number, cy: number, rx: number, ry: number, turn = 0, inner = 0) => {
    const n = 24, c = Math.cos(turn), s = Math.sin(turn);
    const at = (i: number, k: number) => {
      const a = (i / n) * Math.PI * 2;
      const x = Math.cos(a) * rx * k, y = Math.sin(a) * ry * k;
      return [cx + x * c - y * s, cy + x * s + y * c];
    };
    for (let i = 0; i < n; i++) {
      tri(color, z, ...at(i, 1), ...at(i + 1, 1), ...at(i, inner));
      if (inner) tri(color, z, ...at(i + 1, 1), ...at(i + 1, inner), ...at(i, inner));
    }
  };

  // 上下滾邊分段，才能跟著旗面起伏
  for (let i = 0; i < FLAG_COLS; i++) {
    const x0 = (i / FLAG_COLS) * FLAG_W, x1 = ((i + 1) / FLAG_COLS) * FLAG_W;
    for (const s of [-1, 1]) quad(form.color, 0.02, x0, s * FLAG_H / 2, x1, s * (FLAG_H / 2 - 0.1));
  }
  const cx = FLAG_W / 2, cy = -0.04;
  ellipse(form.core, 0.035, cx, cy, 0.25, 0.25);
  for (const s of [-1, 1]) {
    tri(form.color, 0.03, cx + s * 0.03, cy + 0.2, cx + s * 0.22, cy + 0.1, cx + s * 0.24, cy + 0.42);
    if (form.id === 'blade') tri(form.color, 0.025, cx + s * 0.2, cy + 0.08, cx + s * 0.2, cy - 0.12, cx + s * 0.72, cy + 0.12);
    if (form.id === 'heal') ellipse(form.color, 0.025, cx + s * 0.42, cy - 0.08, 0.17, 0.08, s * 0.5);
  }
  if (form.id === 'heal') ellipse(form.color, 0.025, cx, cy - 0.35, 0.17, 0.07);
  if (form.id === 'shield') ellipse(form.color, 0.025, cx, cy, 0.46, 0.46, 0, 0.86);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geo;
}

interface Wave {
  geo: THREE.BufferGeometry;
  /** 未擺動時的 z */
  rest: Float32Array;
  phase: number;
}

/** 旗面隨風起伏，靠旗桿的一側固定 */
function ripple({ geo, rest, phase }: Wave, t: number): void {
  const pos = geo.getAttribute('position');
  const normal = geo.getAttribute('normal');
  const amp = 0.16 / FLAG_W, k = 4.2;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const u = k * x - 4 * t + phase;
    pos.setZ(i, rest[i] + amp * x * Math.sin(u));
    if (!normal) continue;
    const slope = amp * (Math.sin(u) + k * x * Math.cos(u));
    const len = Math.hypot(slope, 1);
    normal.setXYZ(i, -slope / len, 0, 1 / len);
  }
  pos.needsUpdate = true;
  if (normal) normal.needsUpdate = true;
}

function buildFlags(batch: PropBatch, parent: THREE.Object3D): Wave[] {
  const group = new THREE.Group();
  group.name = 'flags';
  parent.add(group);
  const clothMat = toon(INDIGO, { side: THREE.DoubleSide });
  const emblemMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const waves: Wave[] = [];
  FLAGS.forEach(({ x, z }, i) => {
    const form = LUMI_FORMS[i];
    const put = placeAt(batch, x, z);
    put(SHAPES.pole, WOOD, [0, 2.2, 0], [0.13, 4.4, 0.13]);
    put(SHAPES.taper, 0xaaa5ba, [0, 0.14, 0], [0.6, 0.28, 0.6]);
    put(SHAPES.gem, form.color, [0, 4.56, 0], [0.26, 0.36, 0.26], { glow: true });

    const cloth = new THREE.Mesh(new THREE.PlaneGeometry(FLAG_W, FLAG_H, FLAG_COLS, 1).translate(FLAG_W / 2, 0, 0), clothMat);
    cloth.castShadow = true;
    const emblem = new THREE.Mesh(emblemGeometry(form), emblemMat);
    for (const mesh of [cloth, emblem]) {
      mesh.position.set(x + 0.06, FLAG_Y, z);
      group.add(mesh);
      const pos = mesh.geometry.getAttribute('position');
      waves.push({ geo: mesh.geometry, rest: Float32Array.from({ length: pos.count }, (_, j) => pos.getZ(j)), phase: i * 2.1 });
    }
  });
  return waves;
}

interface Ember {
  mesh: THREE.Mesh;
  phase: number;
  x: number;
}

function buildFlames(parent: THREE.Object3D) {
  const group = new THREE.Group();
  group.name = 'fire';
  group.position.set(FIRE.x, 0.18, FIRE.z);
  parent.add(group);
  // 底面在 y = 0，縮放時由下往上竄
  const flameGeo = new THREE.ConeGeometry(0.5, 1, 7).translate(0, 0.5, 0);
  const flame = (color: number, x: number, z: number, w: number, h: number) => {
    const mesh = new THREE.Mesh(flameGeo, new THREE.MeshBasicMaterial({ color }));
    mesh.position.set(x, 0, z);
    group.add(mesh);
    return { mesh, w, h };
  };
  // 亮色在前，從鏡頭方向看得到內焰
  const flames = [
    flame(0xff8a3c, 0, -0.06, 0.62, 1.15),
    flame(0xff9f45, -0.2, -0.02, 0.4, 0.78),
    flame(0xff9f45, 0.2, 0, 0.38, 0.7),
    flame(0xffd75e, 0, 0.16, 0.4, 0.72),
    flame(0xfff6cf, 0, 0.28, 0.22, 0.4),
  ];
  const rand = rng(31);
  const emberMat = new THREE.MeshBasicMaterial({ color: 0xffc46b });
  const embers: Ember[] = [];
  for (let i = 0; i < 6; i++) {
    const mesh = new THREE.Mesh(SHAPES.gem, emberMat);
    group.add(mesh);
    embers.push({ mesh, phase: i / 6, x: (rand() - 0.5) * 0.5 });
  }
  return (t: number) => {
    flames.forEach(({ mesh, w, h }, i) => {
      const lick = Math.sin(t * 9 + i * 1.9) * 0.13 + Math.sin(t * 14.3 + i * 4.1) * 0.07;
      mesh.scale.set(w * (1 - lick * 0.5), h * (1 + lick), w * (1 - lick * 0.5));
      mesh.rotation.z = Math.sin(t * 5 + i * 2.3) * 0.12;
    });
    for (const { mesh, phase, x } of embers) {
      const u = (t * 0.55 + phase) % 1;
      mesh.position.set(x + Math.sin(u * 7 + phase * 9) * 0.14, 0.5 + u * 1.7, 0);
      mesh.scale.setScalar(0.1 * (1 - u));
    }
  };
}

export function buildArenaProps(parent: THREE.Object3D): ArenaProps {
  const group = new THREE.Group();
  group.name = 'arenaProps';
  parent.add(group);
  const batch = new PropBatch();

  buildRack(placeAt(batch, RACK.x, RACK.z));
  buildTent(placeAt(batch, TENT.x, TENT.z));
  buildFirewood(placeAt(batch, FIRE.x, FIRE.z));
  for (const d of DUMMIES) buildDummy(placeAt(batch, d.x, d.z, d.yaw), d.lean);
  for (const t of TARGETS) buildTarget(placeAt(batch, t.x, t.z, t.yaw));

  const supplies = placeAt(batch, CRATES.x, CRATES.z);
  buildCrate(supplies, 0, 0, 0, 1.15, 0.2);
  buildCrate(supplies, 1.25, 0, 0.1, 0.9, -0.25);
  buildCrate(supplies, 0.1, 1.15, -0.05, 0.75, -0.3);
  buildPail(supplies, 1.5, 1.2);
  buildPail(placeAt(batch, -16.1, -1.4), 0, 0);

  buildFence(batch);
  const waves = buildFlags(batch, group);
  batch.finish(group, 0.03);
  const burn = buildFlames(group);

  let t = 0;
  const animate = () => {
    for (const w of waves) ripple(w, t);
    burn(t);
  };
  animate();
  return {
    group,
    update(dt) {
      t += dt;
      animate();
    },
  };
}
