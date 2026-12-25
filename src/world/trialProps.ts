import * as THREE from 'three';
import { ISLE_E, ISLE_W, ROOM_A, ROOM_B, ROOM_BOSS, START, type Circle } from '../sim/trialMap';
import { PropBatch, SHAPES, type PartOptions } from './props';
import { rng } from './scenery';

// 試煉「風車殘響之間」的裝飾：停擺的風車遺跡。只有畫面，沒有碰撞。
// 物件都立在島外緣的岩架上；高的放北側與兩側，南側只放矮的，以免擋住角色。

const OUTLINE = 0.03;
/** 島面比可走範圍多出的寬度，與 trialView 相同 */
const EDGE = 0.5;
/** 岩架頂面，比島面低一階，看起來不能踩 */
const LEDGE_Y = -0.35;

const ROCK = 0xa17d60;
const ROCK_DARK = 0x8a6b55;
const BRASS = 0xc9a24f;
const BRASS_DARK = 0x9b7d45;
const IRON = 0x6d6a7c;
const WOOD = 0x9a7350;
const CLOTH = 0xf3ead2;
const MUSTARD = 0xe3b65a;
const SLATE = 0x6f86ad;
const MARBLE = 0xd6d1e6;
const MARBLE_DARK = 0xaaa3c4;
const RUNE = 0xa9b8ff;

type Vec3 = [number, number, number];

// ───────────────────────── 專用形狀 ─────────────────────────

/** 岩架：頂面平坦的七角石台，直徑 1、高 1 */
const SLAB = new THREE.CylinderGeometry(0.5, 0.36, 1, 7);

const at = (r: number, a: number) => new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r);

/** 立在 XY 平面的齒輪，直徑 1、厚 1；kept 少於 spokes 時缺一塊 */
function gearGeometry(teeth: number, spokes: number, kept = spokes): THREE.BufferGeometry {
  const step = (Math.PI * 2) / spokes;
  const span = kept * step;
  const pts: THREE.Vector2[] = [];
  const n = Math.round((teeth * kept) / spokes);
  for (let i = 0; i < n; i++) {
    const w = span / n;
    pts.push(at(0.42, i * w), at(0.42, (i + 0.25) * w), at(0.5, (i + 0.35) * w), at(0.5, (i + 0.75) * w), at(0.42, (i + 0.85) * w));
  }
  if (kept < spokes) {
    // 斷口沿著輪輻回到輪轂
    pts.push(at(0.42, span), at(0.3, span + 0.08), at(0.15, span + 0.1));
    for (let i = 1; i < 6; i++) pts.push(at(0.13, span + (i / 6) * (Math.PI * 2 - span)));
    pts.push(at(0.15, -0.1), at(0.27, -0.04));
  }
  const shape = new THREE.Shape(pts);
  for (let k = 0; k < kept; k++) {
    const hole: THREE.Vector2[] = [];
    const a = k * step, b = a + step;
    for (let i = 0; i <= 4; i++) hole.push(at(0.33, a + 0.14 + ((b - a - 0.28) * i) / 4));
    hole.push(at(0.17, b - 0.27), at(0.17, a + 0.27));
    shape.holes.push(new THREE.Path(hole));
  }
  return new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5);
}

const GEAR = gearGeometry(14, 5);
const GEAR_BROKEN = gearGeometry(18, 6, 4);

/** 頂端破損的石碑，寬 1、高 1、厚 1，底面在 y = 0 */
const STELE = new THREE.ExtrudeGeometry(
  new THREE.Shape([[-0.42, 0], [0.42, 0], [0.5, 0.8], [0.16, 1], [-0.12, 0.93], [-0.24, 0.96], [-0.5, 0.74]].map(([x, y]) => new THREE.Vector2(x, y))),
  { depth: 1, bevelEnabled: false },
).translate(0, 0, -0.5);

// ───────────────────────── 擺放工具 ─────────────────────────

const ONE = new THREE.Vector3(1, 1, 1);

function pose(pos: Vec3, { yaw = 0, pitch = 0, roll = 0 }: PartOptions): THREE.Matrix4 {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ'));
  return new THREE.Matrix4().compose(new THREE.Vector3(...pos), q, ONE);
}

/** 局部座標系：整組零件一起擺斜、轉向，最後仍放進同一個 PropBatch */
class Rig {
  constructor(
    readonly batch: PropBatch,
    readonly matrix = new THREE.Matrix4(),
  ) {}

  child(pos: Vec3, opts: PartOptions = {}): Rig {
    return new Rig(this.batch, this.matrix.clone().multiply(pose(pos, opts)));
  }

  put(geo: THREE.BufferGeometry, color: number, pos: Vec3, size: Vec3, opts: PartOptions = {}): void {
    const m = this.matrix.clone().multiply(pose(pos, opts));
    const e = new THREE.Euler().setFromRotationMatrix(m, 'YXZ');
    const p = new THREE.Vector3().setFromMatrixPosition(m);
    this.batch.put(geo, color, [p.x, p.y, p.z], size, { yaw: e.y, pitch: e.x, roll: e.z, glow: opts.glow });
  }

  point(x: number, y: number, z: number): THREE.Vector3 {
    return new THREE.Vector3(x, y, z).applyMatrix4(this.matrix);
  }
}

interface Site {
  /** 原點在岩架頂面中央，朝南 */
  rig: Rig;
  /** 原點相同，+Z 朝島外、X 沿著島緣 */
  rim: Rig;
}

/** 在島緣外做一塊岩架。deg 為方位（0 = 北、90 = 東），d 為離島中心的距離，w 為寬度 */
function ledge(batch: PropBatch, rand: () => number, c: Circle, deg: number, d: number, w: number): Site {
  const a = (deg * Math.PI) / 180;
  const x = c.x + Math.sin(a) * d, z = c.z - Math.cos(a) * d;
  const rig = new Rig(batch, new THREE.Matrix4().makeTranslation(x, LEDGE_Y, z));
  const rim = rig.child([0, 0, 0], { yaw: Math.PI - a });
  const thick = 0.7 + w * 0.12;
  const yaw = rand() * 6;
  rim.put(SLAB, ROCK, [0, -thick / 2, 0], [w, thick, w], { yaw });
  rim.put(SHAPES.cone, ROCK_DARK, [0, -thick - w * 0.4 + 0.02, 0], [w * 0.76, w * 0.8, w * 0.76], { pitch: Math.PI, yaw });
  // 接回島側的石塊
  rim.put(SLAB, ROCK_DARK, [0, -0.12 - thick / 2, c.r + EDGE + 0.1 - d], [w * 0.85, thick, w * 0.85], { yaw: yaw + 1 });
  for (const s of [-1, 1]) {
    const k = 0.4 + rand() * 0.35;
    rim.put(SHAPES.rock, s > 0 ? ROCK : ROCK_DARK, [s * w * (0.3 + rand() * 0.08), 0, w * 0.24], [k * 1.3, k, k], { yaw: rand() * 6 });
  }
  return { rig, rim };
}

// ───────────────────────── 前段小島 ─────────────────────────

/** 斷裂的風車葉片，根部在原點、沿 +Y 伸出 */
function brokenSail(r: Rig, len: number): void {
  r.put(SHAPES.box, WOOD, [0, len / 2, 0], [0.18, len, 0.18]);
  // 斷口的木刺
  r.put(SHAPES.cone, WOOD, [0.05, len + 0.15, 0], [0.13, 0.5, 0.13], { roll: -0.15 });
  r.put(SHAPES.cone, WOOD, [-0.05, len + 0.05, 0.03], [0.1, 0.35, 0.1], { roll: 0.25 });
  const y0 = len * 0.22, top = len * 0.94, rows = 5;
  const gap = (top - y0) / rows;
  r.put(SHAPES.box, WOOD, [1.02, y0 + gap * 1.9, 0], [0.09, gap * 3.8, 0.09]);
  for (let i = 0; i <= rows; i++) {
    const w = i > 3 ? 0.55 : 1.1;
    r.put(SHAPES.box, WOOD, [w / 2 - 0.03, y0 + gap * i, 0], [w, 0.08, 0.08], { roll: i > 3 ? -0.2 : 0 });
  }
  // 殘存的帆布
  for (const [i, w, roll] of [[0, 0.92, 0], [1, 0.92, 0], [2, 0.5, 0.05], [4, 0.36, -0.12]]) {
    r.put(SHAPES.box, i === 1 ? MUSTARD : CLOTH, [0.09 + w / 2, y0 + gap * (i + 0.5), 0.02], [w, gap * 0.84, 0.05], { roll });
  }
}

/** 插在岩縫裡的斷葉；lean 為正時往西倒 */
function standingSail(s: Site, len: number, lean: number): void {
  // 帆布那一側朝外
  brokenSail(s.rig.child([0, -0.3, 0], { yaw: lean > 0 ? Math.PI - 0.25 : 0.25, pitch: lean > 0 ? 0.1 : -0.1, roll: -Math.abs(lean) }), len);
  s.rig.put(SHAPES.rock, ROCK_DARK, [0, 0.05, 0.3], [0.9, 0.6, 0.6], { yaw: 0.5 });
  s.rig.put(SHAPES.rock, ROCK, [0.35, 0, -0.2], [0.8, 0.7, 0.7], { yaw: 1.4 });
}

/** 平躺在岩架上的斷葉，給南側用 */
function fallenSail(s: Site, len: number): void {
  brokenSail(s.rim.child([-len / 2, 0.14, 0.3], { yaw: -Math.PI / 2, pitch: -Math.PI / 2 + 0.1 }), len);
}

/** 半埋的齒輪，top 為露出岩架的高度 */
function buriedGear(s: Site, dia: number, top: number, turn: number, geo = GEAR, color = BRASS): void {
  const g = s.rig.child([0, top - dia / 2, 0], { yaw: turn * 0.08, pitch: -0.12 });
  g.put(geo, color, [0, 0, 0], [dia, dia, dia * 0.12], { roll: turn });
  g.put(SHAPES.pole, BRASS_DARK, [0, 0, 0], [dia * 0.2, dia * 0.24, dia * 0.2], { pitch: Math.PI / 2 });
  s.rig.put(SHAPES.rock, ROCK, [dia * 0.3, 0, 0.3], [dia * 0.3, 0.45, 0.5], { yaw: turn });
  s.rig.put(SHAPES.rock, ROCK_DARK, [-dia * 0.27, 0, 0.28], [dia * 0.24, 0.35, 0.45], { yaw: turn + 2 });
}

/** 會轉的小風車，回傳轉動的部分 */
function miniMill(s: Site, yaw: number): THREE.Group {
  const r = s.rig.child([0, 0, 0], { yaw });
  r.put(SHAPES.taper, MARBLE_DARK, [0, 0.12, 0], [0.9, 0.35, 0.9]);
  r.put(SHAPES.taper, CLOTH, [0, 1.1, 0], [0.6, 1.8, 0.6]);
  r.put(SHAPES.cone, SLATE, [0, 2.3, 0], [0.85, 0.65, 0.85]);
  r.put(SHAPES.pole, WOOD, [0, 1.8, 0.27], [0.12, 0.45, 0.12], { pitch: Math.PI / 2 });

  const rotor = new THREE.Group();
  const batch = new PropBatch();
  batch.put(SHAPES.box, BRASS, [0, 0, 0.03], [0.22, 0.22, 0.16], { roll: Math.PI / 4 });
  for (let i = 0; i < 4; i++) {
    const arm = new Rig(batch).child([0, 0, 0], { roll: (i * Math.PI) / 2 });
    arm.put(SHAPES.box, WOOD, [0, 0.5, 0], [0.07, 0.95, 0.07]);
    arm.put(SHAPES.box, i % 2 ? MUSTARD : CLOTH, [0.16, 0.6, 0], [0.28, 0.66, 0.04]);
  }
  batch.finish(rotor, 0.02);
  rotor.position.copy(r.point(0, 1.8, 0.48));
  rotor.rotation.y = yaw;
  return rotor;
}

/** 木架上的金屬管風鈴，回傳各串風鈴 */
function windChimes(s: Site, yaw: number): THREE.Group[] {
  const r = s.rig.child([0, 0, 0], { yaw });
  for (const x of [-0.95, 0.95]) {
    r.put(SHAPES.taper, WOOD, [x, 1.15, 0], [0.2, 2.5, 0.2], { roll: x * 0.05 });
    r.put(SHAPES.rock, ROCK_DARK, [x, 0.02, 0.05], [0.55, 0.4, 0.5], { yaw: x });
  }
  r.put(SHAPES.box, WOOD, [0, 2.3, 0], [2.3, 0.14, 0.18]);
  r.put(SHAPES.box, SLATE, [0, 2.42, 0], [2.6, 0.1, 0.42]);

  return [-0.6, -0.2, 0.2, 0.6].map((x, i) => {
    const string = new THREE.Group();
    const batch = new PropBatch();
    const drop = 0.25 + (i % 2) * 0.22;
    const len = 0.65 - (i % 3) * 0.12;
    batch.put(SHAPES.pole, IRON, [0, -(drop + len + 0.3) / 2, 0], [0.025, drop + len + 0.3, 0.025]);
    batch.put(SHAPES.pole, i % 2 ? SLATE : BRASS, [0, -drop - len / 2, 0], [0.15, len, 0.15]);
    batch.put(SHAPES.pole, CLOTH, [0, -drop - len - 0.35, 0], [0.17, 0.28, 0.03]);
    batch.finish(string, 0.015);
    string.position.copy(r.point(x, 2.23, 0));
    string.rotation.y = yaw;
    return string;
  });
}

// ───────────────────────── 星燈之間 ─────────────────────────

/** 斷柱與倒在旁邊的柱身；高度不超過 h */
function brokenPillar(s: Site, h: number): void {
  s.rig.put(SHAPES.box, MARBLE_DARK, [-0.5, 0.12, 0], [1.25, 0.3, 1.25], { yaw: 0.2 });
  const drums = Math.max(1, Math.round((h - 0.3) / 0.75));
  const dh = (h - 0.3) / drums;
  for (let i = 0; i < drums; i++) {
    s.rig.put(SHAPES.pole, i % 2 ? MARBLE_DARK : MARBLE, [-0.5 + (i % 2) * 0.07, 0.27 + dh * (i + 0.5), 0], [0.85 - i * 0.03, dh, 0.85 - i * 0.03], { yaw: i });
  }
  s.rig.put(SHAPES.rock, MARBLE, [-0.42, h - 0.1, 0], [0.62, 0.36, 0.6], { yaw: 0.7, roll: 0.3 });
  // 倒下的柱身，斷成兩截
  s.rim.put(SHAPES.pole, MARBLE, [0.75, 0.3, 0.75], [0.7, 1.3, 0.7], { yaw: 0.3, roll: Math.PI / 2 });
  s.rim.put(SHAPES.pole, MARBLE_DARK, [-0.8, 0.28, 0.95], [0.68, 0.8, 0.68], { yaw: -0.4, roll: Math.PI / 2 });
}

/** 刻著星座的石碑，星紋朝南發光 */
function starStele(s: Site, h: number, yaw: number, lean: number): void {
  const w = h * 0.52, d = 0.34;
  const r = s.rig.child([0, 0, 0], { yaw, roll: lean });
  r.put(SHAPES.box, MARBLE_DARK, [0, 0.1, 0], [w * 1.35, 0.4, d * 2.6]);
  r.put(STELE, MARBLE, [0, 0.25, 0], [w, h, d]);
  const face = r.child([0, 0.25, d / 2 + 0.035]);
  // 四芒星
  const cy = h * 0.66;
  face.put(SHAPES.gem, RUNE, [0, cy, 0], [w * 0.14, h * 0.26, 0.05], { glow: true });
  face.put(SHAPES.gem, RUNE, [0, cy, 0], [w * 0.46, h * 0.07, 0.05], { glow: true });
  // 下方的星座連線
  const stars: [number, number][] = [[-0.28, 0.42], [-0.08, 0.3], [0.14, 0.38], [0.29, 0.2], [-0.2, 0.13]];
  stars.forEach(([x, y]) => face.put(SHAPES.gem, 0xe4e9ff, [x * w, y * h, 0], [0.13, 0.13, 0.05], { glow: true }));
  for (const [i, j] of [[0, 1], [1, 2], [2, 3], [1, 4]]) {
    const ax = stars[i][0] * w, ay = stars[i][1] * h;
    const dx = stars[j][0] * w - ax, dy = stars[j][1] * h - ay;
    face.put(SHAPES.box, RUNE, [ax + dx / 2, ay + dy / 2, -0.01], [Math.hypot(dx, dy), 0.03, 0.02], { roll: Math.atan2(dy, dx), glow: true });
  }
}

// ───────────────────────── Boss 場外圍 ─────────────────────────

/** 沿著折線排鏈環，相鄰兩環互轉 90 度 */
function chain(batch: PropBatch, points: readonly THREE.Vector3[], size: number): void {
  const curve = new THREE.CatmullRomCurve3([...points]);
  const n = Math.max(2, Math.round(curve.getLength() / (size * 0.8)));
  const up = new THREE.Vector3(0, 1, 0);
  const twist = new THREE.Quaternion();
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n;
    const q = new THREE.Quaternion().setFromUnitVectors(up, curve.getTangentAt(u));
    q.multiply(twist.setFromAxisAngle(up, (i % 2) * (Math.PI / 2)));
    const link = new Rig(batch, new THREE.Matrix4().compose(curve.getPointAt(u), q, ONE));
    link.put(SHAPES.ring, IRON, [0, 0, 0], [size * 0.62, size, size * 0.9]);
  }
}

/** 兩根鐵樁之間扯斷的鏈子 */
function brokenChain(s: Site): void {
  const { rig } = s;
  const { batch } = rig;
  for (const [x, h, roll] of [[-1.9, 2.6, 0.1], [1.9, 2.1, -0.14]]) {
    rig.put(SHAPES.box, MARBLE_DARK, [x, 0.1, 0], [1, 0.4, 1], { yaw: x });
    rig.put(SHAPES.taper, IRON, [x, h / 2, 0], [0.55, h, 0.55], { roll });
    rig.put(SHAPES.ball, BRASS_DARK, [x - roll * h * 0.5, h + 0.05, 0], [0.6, 0.5, 0.6]);
  }
  chain(batch, [rig.point(-1.9, 2.2, 0.35), rig.point(-1.3, 1.1, 0.4), rig.point(-0.8, 0.2, 0.45), rig.point(0.2, 0.1, 0.6)], 0.55);
  chain(batch, [rig.point(1.95, 1.75, 0.35), rig.point(1.75, 1, 0.42), rig.point(1.7, 0.15, 0.5), rig.point(1.1, 0.1, 0.8)], 0.55);
}

/** 釘在島側、垂進雲海的斷鏈 */
function hangingChain(s: Site): void {
  const { rim } = s;
  rim.put(SHAPES.box, IRON, [0, 0.1, 0], [1.1, 0.4, 0.9]);
  rim.put(SHAPES.ring, BRASS_DARK, [0, 0.35, 0], [0.75, 0.75, 1.2]);
  chain(rim.batch, [rim.point(0, 0.3, 0.2), rim.point(0.05, 0, 1.2), rim.point(0.1, -1.6, 2), rim.point(0.3, -4.2, 2.3), rim.point(0.2, -7, 2.2)], 0.85);
}

/** 從島側伸出的破管線，回傳蒸汽噴口 */
function steamPipe(s: Site, h: number): THREE.Vector3 {
  const { rim } = s;
  // 主管：由島側水平伸出後往上折
  rim.put(SHAPES.pole, BRASS_DARK, [0, -0.1, -0.7], [0.6, 1.6, 0.6], { pitch: Math.PI / 2 });
  rim.put(SHAPES.ball, BRASS, [0, -0.05, 0.1], [0.72, 0.72, 0.72]);
  rim.put(SHAPES.pole, BRASS, [0, h / 2, 0.1], [0.56, h, 0.56]);
  for (const y of [0.45, h * 0.62, h]) rim.put(SHAPES.pole, BRASS_DARK, [0, y, 0.1], [0.78, 0.15, 0.78]);
  rim.put(SHAPES.pole, 0x453d50, [0, h + 0.075, 0.1], [0.44, 0.03, 0.44], { glow: true });
  // 旁邊的細管與閥輪
  rim.put(SHAPES.pole, IRON, [0.75, h * 0.32, 0.3], [0.28, h * 0.72, 0.28], { roll: -0.08 });
  rim.put(SHAPES.pole, IRON, [0.36, h * 0.42, 0.2], [0.24, 0.8, 0.24], { roll: Math.PI / 2 });
  s.rig.put(SHAPES.ring, MUSTARD, [0, h * 0.42, 0.42], [0.62, 0.62, 0.9]);
  s.rig.put(SHAPES.box, MUSTARD, [0, h * 0.42, 0.42], [0.6, 0.07, 0.07], { roll: 0.5 });
  return rim.point(0, h + 0.1, 0.1);
}

const PUFFS = 7;
const PUFF_LIFE = 2.6;

/** 蒸汽：每個噴口循環噴出數團白霧，往島外飄散 */
class Steam {
  readonly mesh: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();

  constructor(
    private readonly vents: readonly THREE.Vector3[],
    private readonly center: Circle,
  ) {
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.42, depthWrite: false });
    this.mesh = new THREE.InstancedMesh(SHAPES.ball, mat, vents.length * PUFFS);
    // 位置每幀變動，不用第一次算出的包圍球剔除
    this.mesh.frustumCulled = false;
    this.update(0);
  }

  update(t: number): void {
    const { dummy, mesh, center } = this;
    this.vents.forEach((v, k) => {
      const side = Math.sign(v.x - center.x);
      for (let i = 0; i < PUFFS; i++) {
        const u = (t / PUFF_LIFE + i / PUFFS + k * 0.37) % 1;
        dummy.position.set(
          v.x + side * u * u * 1.1 + Math.sin(u * 7 + i * 2) * 0.1 * u,
          v.y + u * 2.4,
          v.z + Math.cos(u * 5 + i) * 0.12 * u,
        );
        dummy.scale.setScalar(0.02 + (0.3 + u) * Math.min(1, u * 8) * Math.min(1, (1 - u) * 2.5));
        dummy.rotation.y = i;
        dummy.updateMatrix();
        mesh.setMatrixAt(k * PUFFS + i, dummy.matrix);
      }
    });
    mesh.instanceMatrix.needsUpdate = true;
  }
}

// ───────────────────────── 組合 ─────────────────────────

export class TrialProps {
  readonly group = new THREE.Group();
  /** 小風車的葉片 */
  readonly rotors: THREE.Group[] = [];
  /** 風鈴的每一串 */
  readonly chimes: THREE.Group[] = [];
  readonly steam: Steam;
  private time = 0;

  constructor() {
    const batch = new PropBatch();
    const rand = rng(71);
    const spot = (c: Circle, deg: number, d: number, w: number) => ledge(batch, rand, c, deg, d, w);

    // 起點
    this.rotors.push(miniMill(spot(START, -50, 7, 2.8), 0.15));
    buriedGear(spot(START, 52, 7.1, 3.4), 2.6, 1.7, 0.4);
    this.chimes.push(...windChimes(spot(START, -98, 7.2, 3.2), 0.2));
    fallenSail(spot(START, 142, 7, 3.6), 3);

    // 第一戰
    standingSail(spot(ROOM_A, -58, 10.6, 3.2), 4.2, 0.3);
    buriedGear(spot(ROOM_A, 54, 10.9, 4.4), 3.6, 2.3, 1.5, GEAR_BROKEN);
    this.rotors.push(miniMill(spot(ROOM_A, 92, 10.3, 2.8), -0.15));
    this.chimes.push(...windChimes(spot(ROOM_A, -96, 10.6, 3.2), 0.2));
    buriedGear(spot(ROOM_A, 138, 10.2, 3), 2.4, 1, 0.7, GEAR, BRASS_DARK);
    fallenSail(spot(ROOM_A, -140, 10.5, 3.6), 3);

    // 東側小島
    standingSail(spot(ISLE_E, 8, 6.9, 3), 3.8, -0.28);
    this.rotors.push(miniMill(spot(ISLE_E, 62, 6.9, 2.8), -0.2));
    this.chimes.push(...windChimes(spot(ISLE_E, 104, 7.2, 3.2), -0.2));
    buriedGear(spot(ISLE_E, 152, 6.6, 2.8), 2.2, 1, 0.2, GEAR, BRASS_DARK);

    // 西側小島
    buriedGear(spot(ISLE_W, -8, 5.9, 3.2), 2.5, 1.7, 1.7, GEAR_BROKEN);
    this.chimes.push(...windChimes(spot(ISLE_W, -56, 6.3, 3.2), 0.2));
    this.rotors.push(miniMill(spot(ISLE_W, -94, 6, 2.8), 0.2));
    fallenSail(spot(ISLE_W, -160, 6, 3.4), 2.6);

    // 星燈之間
    starStele(spot(ROOM_B, 36, 12, 3), 3, -0.12, -0.05);
    starStele(spot(ROOM_B, -30, 12, 2.8), 2.6, 0.1, 0.07);
    starStele(spot(ROOM_B, -88, 11.9, 2.8), 2.4, 0.25, 0.04);
    starStele(spot(ROOM_B, 94, 11.9, 2.8), 2.5, -0.25, -0.06);
    brokenPillar(spot(ROOM_B, -59, 12.2, 3.8), 3);
    brokenPillar(spot(ROOM_B, 65, 12.2, 3.8), 2.4);
    brokenPillar(spot(ROOM_B, 126, 12.2, 3.6), 0.95);
    brokenPillar(spot(ROOM_B, -124, 12.2, 3.6), 0.8);

    // Boss 場
    buriedGear(spot(ROOM_BOSS, -30, 17, 8.4), 8, 5.2, 1.4, GEAR_BROKEN);
    buriedGear(spot(ROOM_BOSS, 38, 17, 6.6), 6, 3.8, 1.3, GEAR, BRASS_DARK);
    brokenChain(spot(ROOM_BOSS, 5, 16.4, 5.6));
    hangingChain(spot(ROOM_BOSS, 114, 15.5, 2.6));
    hangingChain(spot(ROOM_BOSS, -114, 15.5, 2.6));
    const vents = ([[-66, 2.4], [-90, 1.8], [68, 2.2], [91, 2.6]] as const).map(([deg, h]) =>
      steamPipe(spot(ROOM_BOSS, deg, 15.6, 3), h));
    buriedGear(spot(ROOM_BOSS, 140, 15.6, 4), 3.4, 1.1, 1.2, GEAR_BROKEN);
    buriedGear(spot(ROOM_BOSS, -140, 15.6, 4), 3.2, 1, 1.2, GEAR, BRASS_DARK);

    batch.finish(this.group, OUTLINE);
    this.steam = new Steam(vents, ROOM_BOSS);
    this.group.add(...this.rotors, ...this.chimes, this.steam.mesh);
    this.update(0);
  }

  update(dt: number): void {
    this.time += dt;
    const t = this.time;
    this.rotors.forEach((r, i) => (r.rotation.z -= dt * (0.9 + i * 0.25)));
    this.chimes.forEach((c, i) => {
      c.rotation.z = Math.sin(t * 1.9 + i * 0.7) * 0.13 + Math.sin(t * 3.1 + i) * 0.04;
      c.rotation.x = Math.sin(t * 1.4 + i * 1.3) * 0.08;
    });
    this.steam.update(t);
  }
}
