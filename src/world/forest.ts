import * as THREE from 'three';
import {
  CAMP, CAVE, CAVE_GATES, CAVE_HALF_WIDTH, CAVE_WALL_RADIUS, FOREST, GROVES, MINE,
  PILLARS, POOLS, ROADS, SITES, TREE_COURT, WOLVES,
} from '../sim/forest';
import { toon } from '../render/toon';
import { rng } from './scenery';

const TAU = Math.PI * 2;
const { arch, shrine } = SITES;

// 步道與水岸也用於右下角的地圖。畫布上方是北方（-Z）。
export function paintForest(ctx: CanvasRenderingContext2D, detail: boolean, unlocked = false): void {
  const rand = rng(52);
  function disk(x: number, z: number, r: number, color: string) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, z, r, 0, TAU);
    ctx.fill();
  }
  disk(0, 0, FOREST.r + 0.6, detail ? '#65ab73' : '#518869');
  if (detail) {
    for (let i = 0; i < 1800; i++) {
      const a = rand() * TAU,
        d = Math.sqrt(rand()) * FOREST.r;
      disk(Math.cos(a) * d, Math.sin(a) * d, 0.3 + rand() * 2.3, rand() < 0.48 ? '#246b6118' : '#f7ff881a');
    }
  }
  for (const [area, color] of [[WOLVES, '#9fb974'], [CAMP, '#b2ae83'], [MINE, '#839bac'], [TREE_COURT, '#625578']] as const) {
    disk(area.x, area.z, area.r, color);
  }
  ctx.beginPath();
  for (const [from, control, to] of ROADS) {
    if (to === CAVE) continue;
    ctx.moveTo(from.x, from.z);
    ctx.quadraticCurveTo(control.x, control.z, to.x, to.z);
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (detail) {
    ctx.strokeStyle = '#afcc76';
    ctx.lineWidth = 3.7;
    ctx.stroke();
  }
  ctx.strokeStyle = detail ? '#cfb67d' : '#dbcf92';
  ctx.lineWidth = detail ? 2.7 : 1.5;
  ctx.stroke();
  for (const c of GROVES) disk(c.x, c.z, c.r, detail ? '#33725e' : '#285851');
  if (detail) {
    for (let i = 0; i < 11000; i++) {
      const x = (rand() * 2 - 1) * FOREST.r,
        z = (rand() * 2 - 1) * FOREST.r;
      disk(x, z, rand() ** 3 * 0.16 + 0.02, rand() < 0.5 ? '#fffbd446' : '#18584324');
    }
  }
  disk(CAVE.x, CAVE.z, CAVE_WALL_RADIUS, '#464463');
  disk(CAVE.x, CAVE.z, CAVE.r, '#353554');
  for (const gate of CAVE_GATES) disk(gate.x, gate.z, CAVE_HALF_WIDTH, unlocked ? '#71fcdc' : '#b397dd');
  if (detail) {
    const { x, z, r } = TREE_COURT;
    for (let i = 0; i < 13; i++) {
      ctx.beginPath();
      ctx.arc(x, z, r - .4 - i * .65, i * 1.3, i * 1.3 + TAU - .48);
      ctx.strokeStyle = i % 3 ? '#927994' : '#b7a0c1';
      ctx.lineWidth = i % 3 ? .09 : .19;
      ctx.stroke();
    }
  }
  for (const c of POOLS) {
    disk(c.x, c.z, c.r, '#adf4d0');
    disk(c.x, c.z, c.r - 0.18, '#55d4c3');
    disk(c.x, c.z, c.r - 0.7, '#349eb5');
    if (detail) {
      disk(c.x, c.z, c.r - 1.45, '#3586a2');
      ctx.fillStyle = '#e1ffffa8';
      for (let i = 0; i < 50; i++) {
        const a = rand() * TAU,
          d = rand() * (c.r - 0.5);
        ctx.fillRect(c.x + Math.cos(a) * d, c.z + Math.sin(a) * d, rand() * 0.5, 0.045);
      }
    }
  }
}

function ground(): THREE.Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 2048;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#23554e';
  ctx.fillRect(0, 0, 2048, 2048);
  ctx.translate(1024, 1024);
  const span = FOREST.r * 2 + 44;
  ctx.scale(2048 / span, 2048 / span);
  paintForest(ctx, true);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(span, span), toon(0xffffff, { map }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  return floor;
}

/** 蕨葉沿中脈成對展開，越靠近頂端越短。 */
function frondGeometry(): THREE.BufferGeometry {
  const vertices: number[] = [];
  for (const side of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const y = 0.17 + i * 0.12;
      const w = side * (0.24 - i * 0.027);
      vertices.push(0, y, 0, w, y + 0.18, 0.05, 0, y + 0.13, 0);
    }
  }
  vertices.push(-0.025, 0, 0, 0.025, 0, 0, 0, 1, 0);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.computeVertexNormals();
  return geo;
}

/** 同樣的幾何形狀合成一次繪製，避免每片葉子各佔一次 draw call。 */
export function buildForest(group: THREE.Group): void {
  group.add(ground());
  const rand = rng(38);
  const ball = new THREE.DodecahedronGeometry(1);
  const gem = new THREE.OctahedronGeometry(1);
  const frond = frondGeometry();
  const post = new THREE.CylinderGeometry(0.76, 1, 1, 8);
  const block = new THREE.BoxGeometry();
  const batches = new Map<THREE.BufferGeometry, THREE.Object3D[]>();
  function part(shape: THREE.BufferGeometry, color: number, x: number, y: number, z: number, w: number, h: number, d: number) {
    const obj = new THREE.Object3D();
    obj.position.set(x, y, z);
    obj.scale.set(w, h, d);
    obj.userData.color = color;
    if (!batches.has(shape)) batches.set(shape, []);
    batches.get(shape)!.push(obj);
    return obj;
  }

  function tree(x: number, z: number, s: number) {
    part(post, 0x694551, x, 1.55 * s, z, 0.52 * s, 3.1 * s, 0.52 * s);
    const leaf = [0x286558, 0x235669, 0x287c62, 0x317c78][Math.floor(rand() * 4)];
    part(ball, leaf, x, 3 * s, z, 2 * s, 1.74 * s, 2 * s);
    part(ball, 0x4b9e65, x - 0.5 * s, 4.2 * s, z, 1.54 * s, 1.2 * s, 1.54 * s);
    part(ball, 0x79bb62, x + 0.7 * s, 4.2 * s, z + 0.47 * s, s, 0.87 * s, s);
  }

  function fern(x: number, z: number, s: number) {
    for (let i = 0; i < 7; i++) {
      const a = i * 2.4;
      const l = (0.6 + rand() * 0.5) * s;
      const blade =
        s > 0.85
          ? part(frond, i % 2 ? 0x81ffce : 0x3ee1aa, x, 0.25 * s, z, l, l, l)
          : part(gem, i % 2 ? 0x54d7a1 : 0x238c69, x + Math.sin(a) * l * 0.36, l * 0.32, z + Math.cos(a) * l * 0.36, l * 0.13, l * 0.61, l * 0.057);
      blade.rotation.set(0.6 + rand() * 0.56, a, 0, 'YXZ');
    }
  }

  function thicket(x: number, z: number, s: number) {
    part(ball, rand() < 0.5 ? 0x458950 : 0x266456, x, 0.2 * s, z, s, 0.86 * s, s);
    fern(x, z, s * 1.6);
  }

  // 鏡頭從南側看過來，南緣以低矮灌叢收邊。林內的樹種在密林北半部。
  for (let i = 0; i < 410; i++) {
    const a = (i * TAU) / 410;
    const x = Math.cos(a),
      z = Math.sin(a);
    const d = FOREST.r + 1 + rand();
    thicket(x * d, z * d, 0.8 + rand() * 0.85);
    if (z < 0.45) {
      const r = d + 2 + rand() * 7;
      tree(x * r, z * r, 0.86 + rand() * 0.95);
    }
  }
  for (const c of GROVES) {
    tree(c.x, c.z - c.r * 0.32, c.r * 0.23);
    for (let i = 0; i < 18; i++) {
      const a = (i * TAU) / 18,
        d = c.r - 0.74;
      thicket(c.x + Math.cos(a) * d, c.z + Math.sin(a) * d, 0.8 + rand() * 0.56);
    }
  }

  for (const c of POOLS) {
    for (let i = 0; i < 20; i++) {
      const a = rand() * TAU,
        d = c.r - rand() * 1.3;
      const x = c.x + Math.cos(a) * d,
        z = c.z + Math.sin(a) * d;
      if (d > c.r - 0.4) {
        part(ball, 0x788d89, x, 0.09, z, 0.45, 0.36, 0.41);
        fern(x, z, 0.92);
      } else {
        part(post, 0x76ce7d, x, 0.03, z, 0.34, 0.05, 0.34);
        if (i % 3 === 0) part(gem, 0xffb9e9, x, 0.19, z, 0.2, 0.21, 0.2);
      }
    }
  }
  for (let i = 0; i < 1450; i++) {
    const a = rand() * TAU,
      d = Math.sqrt(rand()) * FOREST.r;
    const x = Math.cos(a) * d,
      z = Math.sin(a) * d;
    if (POOLS.some((c) => Math.hypot(x - c.x, z - c.z) < c.r) ||
        Math.hypot(x - CAVE.x, z - CAVE.z) < CAVE_WALL_RADIUS ||
        Math.hypot(x - TREE_COURT.x, z - TREE_COURT.z) < TREE_COURT.r || d < shrine.r + 0.4) continue;
    fern(x, z, 0.24 + rand() * 0.42);
    if (i % 4 === 0) {
      for (let j = 0; j < 3; j++) {
        part(ball, i % 8 ? 0xffefaa : 0xf9bafb, x + rand() * 0.45, 0.28, z + rand() * 0.45, 0.1, 0.1, 0.1);
      }
    }
  }

  const wall = (CAVE_WALL_RADIUS + CAVE.r) / 2;
  for (let i = 0; i < 60; i++) {
    const a = i * TAU / 60;
    const x = CAVE.x + Math.cos(a) * wall, z = CAVE.z + Math.sin(a) * wall;
    if (CAVE_GATES.some(g => Math.hypot(x - g.x, z - g.z) < CAVE_HALF_WIDTH + 1.45)) continue;
    const h = 1.8 + rand() * 1.6;
    part(post, i % 2 ? 0x645878 : 0x534f6b, x, h / 2, z, 1.38, h, 1.38);
    part(ball, 0x736884, x, h, z, 1, .75, 1);
  }
  const barrier = new THREE.MeshBasicMaterial({
    color: 0xb698ff, side: THREE.DoubleSide, transparent: true, opacity: .55, depthWrite: false,
  });
  const plane = new THREE.PlaneGeometry(CAVE_HALF_WIDTH * 2, 3.9);
  for (const { x, z, yaw } of CAVE_GATES) {
    const veil = new THREE.Mesh(plane, barrier);
    veil.name = 'caveSeal';
    veil.rotation.y = yaw;
    veil.position.set(x, 1.95, z);
    group.add(veil);
  }
  // 樹庭後緣的古木生長於可行範圍之外。
  for (let i = -3; i <= 3; i++) {
    const a = i * .085, d = FOREST.r + 2;
    const x = Math.sin(a) * d, z = -Math.cos(a) * d;
    const h = 8 - Math.abs(i);
    part(post, 0x503950, x, h / 2, z, 1.85, h, 1.85);
    part(ball, i % 2 ? 0x614970 : 0x3e365b, x, h, z, 3.7, 2.9, 3.7);
    part(gem, 0xcf92ff, x, h * .56, z + 1.52, .47, 1.7, .46);
  }
  const minePool = POOLS[3];
  for (let i = 0; i < 9; i++) {
    const a = i * TAU / 9, h = 1 + rand() * 2;
    part(gem, i % 2 ? 0x839fff : 0x74e8fc, minePool.x + Math.cos(a) * 2.8,
      h * .5, minePool.z + Math.sin(a) * 2.8, .68, h, .65);
  }
  for (let i = 0; i < 12; i++) part(ball, 0x478961, arch.x - 3.3 + i * 0.6, 4.7, PILLARS[0].z, 0.76, 0.5 + rand() * 0.6, 0.88);

  for (const site of Object.values(SITES)) {
    const n = site === shrine ? 16 : 10;
    for (let i = 0; i < n; i++) {
      const a = (i * TAU) / n;
      part(block, i % 2 ? 0xc7b892 : 0xffe2ac, site.x + Math.sin(a) * site.r, 0.02, site.z + Math.cos(a) * site.r, 0.86, 0.13, 0.48).rotation.y = a;
    }
  }
  for (const [shape, parts] of batches) {
    const material = shape === frond ? new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }) : toon(0xffffff);
    const mesh = new THREE.InstancedMesh(shape, material, parts.length);
    parts.forEach((obj, i) => {
      obj.updateMatrix();
      mesh.setMatrixAt(i, obj.matrix);
      mesh.setColorAt(i, new THREE.Color(obj.userData.color));
    });
    mesh.castShadow = mesh.receiveShadow = shape !== frond;
    group.add(mesh);
  }
}
