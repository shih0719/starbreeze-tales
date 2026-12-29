import * as THREE from 'three';
import { FOREST, FOXES, GROVES, PILLARS, POOLS, SITES } from '../sim/forest';
import { PropBatch, SHAPES, type PartOptions } from './props';
import { rng } from './scenery';

// 蕨光之森的特色物件：純裝飾，沒有碰撞。
// 會擋人的零件都放在障礙圓內或外圍；可走範圍內只有 0.35 公尺以下的小植物與 2.6 公尺以上的垂藤。

type Vec3 = [number, number, number];
type Put = (geo: THREE.BufferGeometry, color: number, pos: Vec3, size: Vec3, opts?: PartOptions) => void;

const TAU = Math.PI * 2;
const { box, pole, taper, cone, rock, gem, ball, dome, ring } = SHAPES;

const BARK = 0x694551;
const ROOT = 0x7a5648;
const WOOD = 0xb98a5c;
const STONE = 0x9aa79f;
const MOSS = 0x5f9a58;
const LEAF = 0x4b9e65;
const FROND = 0x81d99a;
const LAMP = 0xe6ffb0;
const MUSHROOMS = [0xd9a2ff, 0xffb3ea, 0xb4b6ff];
const SHARDS = [0xb9a6ff, 0x97a4ff, 0xf0b8ff];

/** 以某個位置與方向為原點擺放零件 */
function placer(batch: PropBatch, pos: Vec3, rot: PartOptions = {}, scale = 1): Put {
  const turn = (o: PartOptions) => new THREE.Quaternion().setFromEuler(new THREE.Euler(o.pitch ?? 0, o.yaw ?? 0, o.roll ?? 0, 'YXZ'));
  const base = turn(rot);
  return (geo, color, p, size, opts = {}) => {
    const v = new THREE.Vector3(...p).multiplyScalar(scale).applyQuaternion(base);
    const e = new THREE.Euler().setFromQuaternion(base.clone().multiply(turn(opts)), 'YXZ');
    batch.put(geo, color, [pos[0] + v.x, pos[1] + v.y, pos[2] + v.z], [size[0] * scale, size[1] * scale, size[2] * scale], {
      yaw: e.y, pitch: e.x, roll: e.z, glow: opts.glow,
    });
  };
}

/** 沿曲線由粗到細的管，用於樹根與燈柱 */
function tube(points: Vec3[], from: number, to: number, segments = 24): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const geo = new THREE.TubeGeometry(curve, segments, from, 6);
  const pos = geo.getAttribute('position');
  const c = new THREE.Vector3(), v = new THREE.Vector3();
  for (let i = 0; i <= segments; i++) {
    curve.getPointAt(i / segments, c);
    const k = 1 + (to / from - 1) * (i / segments);
    for (let j = 0; j <= 6; j++) {
      const n = i * 7 + j;
      v.fromBufferAttribute(pos, n).sub(c).multiplyScalar(k).add(c);
      pos.setXYZ(n, v.x, v.y, v.z);
    }
  }
  return geo;
}

// ---- 步道沿線 ----

const CURL = { x: 0.55, y: 3.12, r: 0.55 };

/** 捲曲嫩蕨的燈柱，捲向 +X */
function fiddlehead(): THREE.BufferGeometry {
  const points: Vec3[] = [[0, 0, 0], [-0.07, 0.9, 0], [-0.07, 1.9, 0], [-0.02, 2.65, 0]];
  for (let i = 0; i <= 18; i++) {
    const u = i / 18;
    const a = Math.PI - u * 2.6 * Math.PI;
    const r = CURL.r * (1 - 0.7 * u);
    points.push([CURL.x + Math.cos(a) * r, CURL.y + Math.sin(a) * r, 0]);
  }
  return tube(points, 0.11, 0.04, 56);
}

function lamp(batch: PropBatch, stem: THREE.BufferGeometry, x: number, z: number, yaw: number): void {
  const put = placer(batch, [x, 0, z], { yaw });
  put(stem, 0x3f8f68, [0, 0, 0], [1, 1, 1]);
  put(ball, LAMP, [CURL.x, CURL.y, 0], [0.32, 0.32, 0.32], { glow: true });
  for (let i = 0; i < 6; i++) {
    const a = Math.PI * (0.95 - i * 0.2);
    put(ball, 0xc4f59a, [CURL.x + Math.cos(a) * 0.63, CURL.y + Math.sin(a) * 0.61, 0], [0.11, 0.11, 0.11], { glow: true });
  }
  // 沿柱成對的小葉，與底部的蕨叢
  for (let i = 0; i < 5; i++) {
    for (const side of [-1, 1]) {
      put(gem, FROND, [-0.06 + side * 0.17, 1.15 + i * 0.32, 0], [0.13, 0.4 - i * 0.04, 0.05], { roll: -side * 0.95 });
    }
  }
  for (let i = 0; i < 6; i++) {
    const a = (i * TAU) / 6;
    put(gem, LEAF, [Math.sin(a) * 0.17, 0.33, Math.cos(a) * 0.17], [0.13, 0.7, 0.05], { yaw: a, pitch: 0.4 });
  }
}

/** 小發光菇，s = 1 時高約 0.3 公尺 */
function mushroom(put: Put, x: number, y: number, z: number, s: number, color: number): void {
  put(pole, 0xfff0d8, [x, y + 0.09 * s, z], [0.06 * s, 0.2 * s, 0.06 * s]);
  put(dome, color, [x, y + 0.17 * s, z], [0.25 * s, 0.25 * s, 0.25 * s], { glow: true });
}

/** 沿 X 軸倒下的樹幹；d 為直徑，落在 y = 0 */
function log(batch: PropBatch, x: number, y: number, z: number, length: number, d: number, yaw: number): void {
  const put = placer(batch, [x, y + d / 2, z], { yaw });
  const half = length / 2;
  put(pole, BARK, [0, 0, 0], [d, length, d], { roll: Math.PI / 2 });
  for (const side of [-1, 1]) {
    put(pole, 0xe0bd86, [side * half, 0, 0], [d * 0.84, 0.04, d * 0.84], { roll: Math.PI / 2 });
    put(pole, 0xb98a5c, [side * (half + 0.015), 0, 0], [d * 0.44, 0.04, d * 0.44], { roll: Math.PI / 2 });
  }
  // 樹皮的箍紋、斷枝、青苔
  for (const u of [-0.62, 0.08, 0.7]) put(pole, 0x573a48, [u * half, 0, 0], [d * 1.05, 0.09, d * 1.05], { roll: Math.PI / 2 });
  put(taper, BARK, [-half * 0.35, d * 0.24, d * 0.52], [d * 0.28, d * 0.62, d * 0.28], { pitch: 1.05 });
  for (const [u, w] of [[-0.75, 0.5], [-0.2, 0.75], [0.45, 0.6]]) {
    put(ball, u < 0 ? MOSS : LEAF, [u * half, d * 0.36, 0.03], [w * d * 1.5, d * 0.36, d * 0.8]);
  }
  for (let i = 0; i < 6; i++) {
    mushroom(put, (i / 5 - 0.42) * length * 0.75, d * (i % 2 ? 0.4 : 0.47), d * (i % 2 ? 0.24 : 0.08), d * (i % 3 ? 0.72 : 0.95), MUSHROOMS[i % 3]);
  }
}

/** 一端為箭頭的木板，長寬厚皆為 1，箭頭朝 +X */
function plank(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.5, -0.5);
  shape.lineTo(0.3, -0.5);
  shape.lineTo(0.5, 0);
  shape.lineTo(0.3, 0.5);
  shape.lineTo(-0.5, 0.5);
  return new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5);
}

type SignTarget = keyof typeof SITES;

/** 木牌上的地標圖案，畫在 z = 0 的平面上 */
const ICONS: Record<SignTarget, (put: Put) => void> = {
  mushroom(put) {
    put(box, 0xfff0d8, [0, -0.07, 0], [0.09, 0.16, 0.04]);
    put(dome, 0xa765d6, [0, 0, 0], [0.34, 0.32, 0.08]);
  },
  arch(put) {
    for (const side of [-1, 1]) put(box, 0xe4eadb, [side * 0.12, -0.03, 0], [0.07, 0.24, 0.05]);
    put(box, 0xe4eadb, [0, 0.12, 0], [0.38, 0.07, 0.05]);
  },
  crystal(put) {
    put(cone, 0x8193f0, [0, 0.01, 0], [0.15, 0.32, 0.06]);
    for (const side of [-1, 1]) put(cone, 0xc3b5ff, [side * 0.12, -0.04, 0], [0.11, 0.22, 0.06], { roll: -side * 0.45 });
  },
  shrine(put) {
    for (let i = -1; i <= 1; i++) put(gem, 0x2f8f5c, [i * 0.1, Math.abs(i) * -0.03, 0], [0.1, 0.3, 0.06], { roll: -i * 0.6 });
  },
};

function signpost(batch: PropBatch, board: THREE.BufferGeometry, x: number, z: number, targets: SignTarget[]): void {
  const top = 1.95 + targets.length * 0.45;
  const put = placer(batch, [x, 0, z]);
  put(taper, BARK, [0, top / 2, 0], [0.24, top, 0.24]);
  put(cone, MOSS, [0, top + 0.08, 0], [0.42, 0.26, 0.42]);
  put(rock, STONE, [0.12, 0.1, 0.12], [0.5, 0.36, 0.44]);
  targets.forEach((id, i) => {
    const yaw = Math.atan2(-(SITES[id].z - z), SITES[id].x - x);
    // 木牌正面朝上斜，讓南側的高鏡頭看得到圖案；朝西的牌子改用另一面
    const face = Math.cos(yaw) >= 0 ? 1 : -1;
    const tilt: PartOptions = { yaw, pitch: -face * 0.7 };
    const y = top - 0.3 - i * 0.45;
    const on = placer(batch, [x + Math.cos(yaw) * 0.42, y, z - Math.sin(yaw) * 0.42], tilt);
    on(board, i % 2 ? 0xcfa06b : WOOD, [0, 0, 0], [1.35, 0.42, 0.09]);
    // 圖案的上緣一律朝北，不會上下顛倒
    ICONS[id]((geo, color, p, size, opts = {}) =>
      on(geo, color, [p[0] * face + 0.12, p[1], p[2] + face * 0.055], size, { ...opts, roll: (opts.roll ?? 0) * face }));
  });
}

function trail(batch: PropBatch): void {
  const stem = fiddlehead();
  const board = plank();
  // [密林編號, 相對圓心 x, z, 捲曲方向]；都在密林朝步道的南緣
  const lamps = [
    [0, -2.9, 3.1, 0.3], [1, 3.4, 1.6, 0], [1, -3.2, 1.9, Math.PI], [2, -0.9, 2.3, Math.PI - 0.3], [3, -1.6, 1.5, Math.PI],
    [4, 1.9, 1.3, 0], [5, 1.2, 1.9, 0], [6, 2.2, 0.9, 0], [7, -2.2, 0.9, Math.PI],
  ];
  for (const [i, dx, dz, yaw] of lamps) lamp(batch, stem, GROVES[i].x + dx, GROVES[i].z + dz, yaw);
  // 外圍北側與兩側
  for (const a of [-1.4, -.9, -.45, .45, .9, 1.4]) {
    const x = Math.sin(a) * (FOREST.r + .8), z = -Math.cos(a) * (FOREST.r + .8);
    lamp(batch, stem, x, z, x < 0 ? 0 : Math.PI);
  }

  log(batch, GROVES[0].x - 1.2, 0.45, GROVES[0].z + 1.95, 3.7, 1.05, 0.1);
  log(batch, GROVES[1].x + 0.2, 0.45, GROVES[1].z + 1.55, 3.4, 0.95, -0.13);
  log(batch, 4.8, 0, FOREST.r + 3, 2.9, 0.6, 0.16);

  const signs: [number, number, number, SignTarget[]][] = [
    [6, 0.7, 1.1, ['mushroom', 'shrine']],
    [7, -0.7, 1.1, ['crystal', 'arch']],
    [0, 2.2, 2.6, ['arch', 'crystal', 'mushroom']],
    [2, 1.2, 1.1, ['arch', 'mushroom']],
    [5, -0.9, 1, ['arch', 'crystal']],
  ];
  for (const [i, dx, dz, targets] of signs) signpost(batch, board, GROVES[i].x + dx, GROVES[i].z + dz, targets);
}

// ---- 月傘菇林 ----

function fairyRings(batch: PropBatch): void {
  const rand = rng(61);
  const put = placer(batch, [0, 0, 0]);
  function arc(x: number, z: number, r: number, n: number, from = 0, to = TAU) {
    for (let i = 0; i < n; i++) {
      const a = from + ((to - from) * (i + rand() * 0.4)) / n;
      const d = r + (rand() - 0.5) * 0.16;
      mushroom(put, x + Math.cos(a) * d, 0, z + Math.sin(a) * d, 0.65 + rand() * 0.42, MUSHROOMS[Math.floor(rand() * 3)]);
    }
  }
  // 地標西半圈，留出三條步道的出入口
  const { x, z } = SITES.mushroom;
  arc(x, z, 2.65, 16, 2.51, 4.03);
  for (const dx of [-5, 5]) {
    for (const dz of [-6, 6]) arc(x + dx, z + dz, .96, 13);
  }
  // 入口南側的外圍
  arc(-4.6, FOREST.r + 3, 0.7, 10);
}

// ---- 古樹石門 ----

/** 坐姿狐狸石像，正面朝 +Z */
function fox(batch: PropBatch, x: number, z: number, yaw: number): void {
  const put = placer(batch, [x, 0, z], { yaw });
  put(box, 0x84928c, [0, 0.2, 0], [1.5, 0.4, 1.5]);
  put(box, STONE, [0, 0.85, 0], [1.2, 0.95, 1.2]);
  put(box, 0xb7c1b2, [0, 1.4, 0], [1.4, 0.18, 1.4]);
  const up = placer(batch, [x, 1.49, z], { yaw }, 1.15);
  up(ball, STONE, [0, 0.38, -0.16], [0.86, 0.8, 0.86]);
  up(taper, STONE, [0, 0.66, 0.02], [0.72, 1.05, 0.62], { pitch: -0.12 });
  up(ball, 0xc3ccbd, [0, 0.74, 0.21], [0.44, 0.66, 0.34]);
  for (const side of [-1, 1]) {
    up(taper, STONE, [side * 0.17, 0.3, 0.32], [0.2, 0.62, 0.2]);
    up(ball, 0xc3ccbd, [side * 0.17, 0.06, 0.4], [0.22, 0.14, 0.28]);
    up(cone, STONE, [side * 0.22, 1.74, 0.05], [0.28, 0.5, 0.18], { roll: -side * 0.2 });
    up(cone, 0x6f7f7b, [side * 0.215, 1.69, 0.12], [0.15, 0.32, 0.08], { roll: -side * 0.2 });
    // 瞇起的雙眼
    up(box, 0x43545a, [side * 0.16, 1.4, 0.36], [0.15, 0.035, 0.05], { roll: side * 0.35 });
  }
  up(ball, STONE, [0, 1.35, 0.1], [0.7, 0.56, 0.6]);
  up(cone, 0xc3ccbd, [0, 1.27, 0.46], [0.3, 0.44, 0.24], { pitch: Math.PI / 2 });
  up(ball, 0x43545a, [0, 1.28, 0.67], [0.09, 0.08, 0.07]);
  // 大尾巴自身側翹起
  up(ball, STONE, [0.46, 0.42, -0.2], [0.42, 0.8, 0.44], { roll: -0.35 });
  up(cone, 0xc3ccbd, [0.6, 0.92, -0.2], [0.35, 0.55, 0.35], { roll: -0.1 });
  // 青苔
  up(ball, MOSS, [-0.12, 1.6, 0.02], [0.44, 0.16, 0.42]);
  up(ball, MOSS, [-0.3, 0.92, -0.06], [0.3, 0.42, 0.44], { roll: -0.3 });
  up(ball, LEAF, [0.42, 0.72, -0.16], [0.36, 0.2, 0.38]);
  put(ball, MOSS, [-0.42, 1.48, 0.5], [0.66, 0.18, 0.42]);
  put(ball, LEAF, [0.5, 1.22, 0.62], [0.42, 0.62, 0.16]);
  put(ball, MOSS, [-0.3, 0.42, 0.66], [0.7, 0.24, 0.2]);
}

const LINTEL = { y: 4.05, z: SITES.arch.z - 0.72 };

function vine(put: Put, x: number, y: number, z: number, length: number, flower: number): void {
  put(pole, 0x3b7a52, [x, y - length / 2, z], [0.05, length, 0.05]);
  const n = Math.ceil(length / 0.2);
  for (let i = 1; i < n; i++) {
    const side = i % 2 ? 1 : -1;
    put(gem, i % 3 ? LEAF : 0x79bb62, [x + side * 0.1, y - i * 0.2, z + 0.02], [0.2, 0.12, 0.06], { roll: side * 0.5 });
  }
  put(ball, flower, [x, y - length, z], [0.13, 0.16, 0.13], { glow: true });
}

function gate(batch: PropBatch, root: THREE.Group): THREE.Group[] {
  const put = placer(batch, [0, 0, 0]);
  for (const { x, z } of PILLARS) {
    const side = Math.sign(x - SITES.arch.x);
    // 盤上石柱的樹根
    for (const phase of [0, Math.PI]) {
      const coil: Vec3[] = [];
      for (let i = 0; i <= 16; i++) {
        const a = phase + side * i * 0.5;
        coil.push([x + Math.sin(a) * 0.83, 0.05 + i * (phase ? 0.16 : 0.22), z + Math.cos(a) * 0.83]);
      }
      put(tube(coil, 0.11, 0.05, 48), phase ? BARK : ROOT, [0, 0, 0], [1, 1, 1]);
    }
    // 往外側與後方蔓延的貼地根
    for (const [dx, dz, bend] of [[1.9, 0.45, 0.3], [1.7, -0.9, -0.3], [0.6, -1.9, 0.3]]) {
      put(tube([
        [x + side * dx * 0.35, 0.12, z + dz * 0.35],
        [x + side * (dx * 0.6 + bend * 0.4), 0.13, z + dz * 0.6 + bend * 0.5],
        [x + side * dx * 0.82, 0.08, z + dz * 0.85],
        [x + side * dx, 0, z + dz],
      ], 0.14, 0.05, 16), ROOT, [0, 0, 0], [1, 1, 1]);
    }
    vine(put, x - side * 0.3, 3.7, z + 0.76, 1.9, MUSHROOMS[0]);
    vine(put, x + side * 0.25, 3.7, z + 0.76, 2.5, MUSHROOMS[1]);
  }
  for (const { x, z } of FOXES) fox(batch, x, z, -Math.sign(x) * .3);

  // 門楣垂藤分前後兩簾，以門楣為軸輕輕擺動；末端都高於 2.6 公尺
  return [0, 1].map((layer) => {
    const curtain = new THREE.Group();
    curtain.position.set(SITES.arch.x, LINTEL.y, LINTEL.z - layer * 0.35);
    const vines = new PropBatch();
    const hang = placer(vines, [0, 0, 0]);
    for (let i = 0; i < 6; i++) {
      const x = -1.7 + i * 0.6 + layer * 0.3;
      vine(hang, x, 0.12, 0, 0.55 + 0.75 * Math.abs(Math.sin(i * 2.1 + layer * 1.3)), MUSHROOMS[(i + layer) % 3]);
    }
    vines.finish(curtain);
    root.add(curtain);
    return curtain;
  });
}

// ---- 晶簇泉 ----

/** 上長下短的六角碎晶，每面深淺不同，與地標的菱形光芒區分 */
function shardGeometry(): THREE.BufferGeometry {
  const geo = new THREE.LatheGeometry([[0, -0.5], [0.3, -0.2], [0.36, 0.12], [0, 0.5]].map(([x, y]) => new THREE.Vector2(x, y)), 6).toNonIndexed();
  const colors: number[] = [];
  for (let i = 0; i < geo.getAttribute('position').count; i += 3) {
    const v = [1, 0.72, 0.86, 0.6, 0.94][(i / 3) % 5];
    for (let j = 0; j < 9; j++) colors.push(v);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geo;
}

function instances(parent: THREE.Object3D, geo: THREE.BufferGeometry, material: THREE.Material, colors: number[]): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, material, colors.length);
  colors.forEach((c, i) => mesh.setColorAt(i, new THREE.Color(c)));
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  // 零件每幀移動，不用初始範圍做視錐剔除
  mesh.frustumCulled = false;
  parent.add(mesh);
  return mesh;
}

const FALL = { top: 1.78, height: 1.7, z: 0.72 };

function spring(batch: PropBatch, root: THREE.Group): (t: number) => void {
  const pool = POOLS[1];
  const rand = rng(97);

  // 瀑布石靠水池東北緣，水往南落進池裡
  const fall = new THREE.Group();
  fall.position.set(pool.x + 0.8, 0, pool.z - 1.9);
  const put = placer(batch, [fall.position.x, 0, fall.position.z]);
  put(rock, 0x788d89, [-0.72, 0.6, 0], [1.1, 1.7, 1.1], { yaw: 0.4 });
  put(rock, 0x6d807f, [0.76, 0.7, -0.05], [1.05, 2, 1.1], { yaw: 1.1 });
  put(rock, 0x8b9d95, [0, 0.8, -0.1], [1.3, 1.9, 1.1], { yaw: 0.2 });
  put(box, 0x9aaea5, [0, FALL.top - 0.05, 0.2], [0.95, 0.16, 0.95], { pitch: 0.06 });
  put(ball, MOSS, [-0.74, 1.38, 0.02], [0.8, 0.28, 0.7]);
  put(ball, LEAF, [0.78, 1.62, -0.05], [0.72, 0.28, 0.7]);
  put(box, 0x9bd3ee, [0, FALL.top / 2 + 0.06, FALL.z - 0.03], [0.74, FALL.top, 0.05], { glow: true });
  put(box, 0x9bd3ee, [0, FALL.top + 0.05, 0.24], [0.74, 0.04, 0.96], { glow: true });
  for (const side of [-1, 1]) mushroom(put, side * 0.66, side < 0 ? 1.45 : 1.72, 0.12, 0.9, MUSHROOMS[1 + (side + 1) / 2]);
  root.add(fall);
  const water = new THREE.MeshBasicMaterial();
  const streaks = instances(fall, box, water, Array.from({ length: 14 }, (_, i) => (i % 3 ? 0xffffff : 0xd3efff)));
  const ripples = instances(fall, ring, water, [0xe8fbff, 0xe8fbff, 0xe8fbff]);

  const floats = Array.from({ length: 11 }, (_, i) => {
    const a = 0.5 + i * 2.4;
    const d = 0.6 + 1.9 * Math.sqrt((i + 0.5) / 11);
    return { x: pool.x + Math.cos(a) * d, z: pool.z + 0.45 + Math.sin(a) * d * 0.82, y: 0.7 + rand() * 0.95, s: 0.26 + rand() * 0.34, phase: rand() * TAU };
  }).filter((f) => Math.abs(f.x - fall.position.x) > 1.4 || f.z > pool.z - 0.2);
  const shards = instances(root, shardGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true }), floats.map((_, i) => SHARDS[i % 3]));

  const part = new THREE.Object3D();
  function set(mesh: THREE.InstancedMesh, i: number) {
    part.updateMatrix();
    mesh.setMatrixAt(i, part.matrix);
  }
  return (t) => {
    for (let i = 0; i < floats.length; i++) {
      const f = floats[i];
      part.position.set(f.x, f.y + 0.16 * Math.sin(t * 0.9 + f.phase), f.z);
      part.rotation.set(0.28 * Math.sin(f.phase), f.phase + t * (i % 2 ? 0.4 : -0.3), 0.32 * Math.cos(f.phase));
      part.scale.set(f.s, f.s * 1.75, f.s);
      set(shards, i);
    }
    shards.instanceMatrix.needsUpdate = true;

    part.rotation.set(0, 0, 0);
    for (let i = 0; i < streaks.count; i++) {
      const u = (t * (0.75 + (i % 4) * 0.09) + i * 0.381) % 1;
      const length = 0.42 * Math.sin(Math.PI * u) + 0.02;
      part.position.set(-0.32 + ((i * 5) % 14) * 0.049, FALL.top - u * FALL.height, FALL.z);
      part.scale.set(0.045, length, 0.05);
      set(streaks, i);
    }
    streaks.instanceMatrix.needsUpdate = true;

    part.rotation.set(Math.PI / 2, 0, 0);
    for (let i = 0; i < ripples.count; i++) {
      const u = (t * 0.55 + i / 3) % 1;
      const w = 0.25 + u * 1.15;
      part.position.set(0, 0.06, FALL.z + 0.12);
      // 擴散到最外圈時壓扁沒入水面
      part.scale.set(w, w * 0.7, 0.7 * (1 - u));
      set(ripples, i);
    }
    ripples.instanceMatrix.needsUpdate = true;
  };
}

/** 建立全部裝飾；update 傳入累計秒數 */
export function buildForestProps(): { group: THREE.Group; update: (t: number) => void } {
  const group = new THREE.Group();
  const batch = new PropBatch();
  trail(batch);
  fairyRings(batch);
  const curtains = gate(batch, group);
  const flow = spring(batch, group);
  batch.finish(group);

  function update(t: number): void {
    curtains.forEach((c, i) => {
      c.rotation.x = 0.06 * Math.sin(t * 0.8 + i * 1.7);
    });
    flow(t);
  }
  update(0);
  return { group, update };
}
