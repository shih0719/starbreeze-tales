import * as THREE from 'three';
import { glowTexture } from '../render/toon';
import { ISLANDS, PORT_ROOMS, TRAILS, WELLS, WINCH } from '../sim/harbor';
import type { Circle } from '../sim/trialMap';
import { rng } from './scenery';

const TAU = 2 * Math.PI;
const wood = 0x6b3b32, iron = 0x35374a, red = 0xd74230, cream = 0xffe6af, brass = 0xffb14c;
const block = new THREE.BoxGeometry(), pole = new THREE.CylinderGeometry(0.5, 0.5, 1, 10);
const rock = new THREE.DodecahedronGeometry(0.5), gem = new THREE.OctahedronGeometry(0.5);
const lit = new THREE.MeshLambertMaterial({ flatShading: true });
const plain = new THREE.MeshBasicMaterial();
const ground = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });

// 木板、繫纜樁、礁岩依區段合批。每段棧橋可隨通關進度獨立顯示。
function batch(root: THREE.Group) {
  const groups = new Map<THREE.BufferGeometry, { matrix: THREE.Matrix4; color: number }[]>();
  function put(geo: THREE.BufferGeometry, x: number, y: number, z: number, w: number, h: number, d: number, color: number, yaw = 0, tilt = 0) {
    const matrix = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0, yaw, tilt, 'YXZ'));
    matrix.scale(new THREE.Vector3(w, h, d)).setPosition(x, y, z);
    if (!groups.has(geo)) groups.set(geo, []);
    groups.get(geo)!.push({ matrix, color });
  }
  function finish() {
    for (const [geo, entries] of groups) {
      const mesh = new THREE.InstancedMesh(geo, geo === gem ? plain : lit, entries.length);
      const color = new THREE.Color();
      entries.forEach((p, i) => {
        mesh.setMatrixAt(i, p.matrix);
        mesh.setColorAt(i, color.setHex(p.color));
      });
      mesh.receiveShadow = true;
      root.add(mesh);
    }
  }
  return { put, finish };
}

function sea(root: THREE.Group) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1024;
  const c = canvas.getContext('2d')!, rand = rng(451);
  c.fillStyle = '#217e98'; c.fillRect(0, 0, 1024, 1024);
  for (let n = 0; n < 640; n++) {
    const x = rand() * 1024, y = rand() * 1024;
    const size = n < 140 ? 50 + 100 * rand() : 2 + 20 * rand();
    c.fillStyle = n < 140 ? (n % 2 ? '#073b691a' : '#55f9d820') : '#c9ffff75';
    for (const dx of [-1024, 0, 1024]) for (const dy of [-1024, 0, 1024]) {
      c.beginPath();
      c.ellipse(x + dx, y + dy, size, n < 140 ? size / 4 : 1.5, -0.13, 0, TAU);
      c.fill();
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.repeat.set(9, 9);
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(260, 260), new THREE.MeshBasicMaterial({ map }));
  sea.rotation.x = -Math.PI / 2;
  sea.position.y = -1.1;
  root.add(sea);
  return map;
}

// 從沙地延伸到岩壁與淺灘，外緣沿角度有不規則起伏，保留完整戰鬥範圍。
function shore(root: THREE.Group, island: Circle, rand: () => number) {
  const vertices: number[] = [], colors: number[] = [], indices: number[] = [];
  const count = 56, phase = rand() * TAU;
  const layers = [
    [0, -0.012, 0xffdf9b], [island.r * 0.78, -0.012, 0xe7bd82], [island.r + 0.45, -0.012, 0xd8a568],
    [island.r + 0.9, -0.37, 0xbf7647], [island.r + 1.1, -0.95, 0x824d44],
    [island.r + 1.2, -1, 0xe6fff0], [island.r + 1.7, -1, 0x88fbe1], [island.r + 3.4, -1.08, 0x21979d],
  ];
  for (let i = 0; i < count; i++) {
    const a = i * TAU / count;
    const bulge = 0.65 + 0.42 * Math.cos(3 * a + phase) + 0.2 * Math.cos(7 * a) + 0.28 * rand();
    layers.forEach(([radius, y, tint], j) => {
      const d = radius + (j < 2 ? 0 : bulge);
      vertices.push(Math.cos(a) * d, y, Math.sin(a) * d);
      const color = new THREE.Color(tint).multiplyScalar(0.93 + 0.12 * rand());
      colors.push(color.r, color.g, color.b);
      if (!j) return;
      const k = i * layers.length + j, l = ((i + 1) % count) * layers.length + j;
      indices.push(k - 1, l, k, k - 1, l - 1, l);
    });
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const coast = new THREE.Mesh(geo, ground);
  coast.position.set(island.x, 0, island.z);
  coast.receiveShadow = true;
  root.add(coast);
}

function dock(root: THREE.Group, i: number) {
  const group = new THREE.Group();
  root.add(group);
  const { points, width } = TRAILS[i];
  const { put, finish } = batch(group);
  const rand = rng(438 + i);
  for (let j = 1; j < points.length; j++) {
    const a = points[j - 1], b = points[j];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const dx = (b.x - a.x) / length, dz = (b.z - a.z) / length;
    const yaw = Math.atan2(dx, dz);
    const n = Math.ceil(length / 0.72), step = length / n;
    const y = -0.22 - 0.008 * j - 0.002 * i;
    put(block, (a.x + b.x) / 2, y - 0.25, (a.z + b.z) / 2, width * 2 + 0.6, 0.38, length, wood, yaw);
    for (let k = 0; k < n; k++) {
      const x = a.x + dx * (k + 0.5) * step, z = a.z + dz * (k + 0.5) * step;
      put(block, x, y, z, width * 2 + 1.2 + rand() * 0.35, 0.31, step - 0.035,
        [0xb5734b, 0xc98859, 0xd79766, 0xc07c52][Math.floor(rand() * 4)], yaw);
      for (const side of [-1, 1]) {
        const d = (width + 0.26) * side;
        put(pole, x + dz * d, y + 0.16, z - dx * d, 0.09, 0.02, 0.09, iron);
        if (k % 6 || k < 4 || k > n - 5) continue;
        const px = x + dz * d, pz = z - dx * d;
        if (ISLANDS.some(p => Math.hypot(p.x - px, p.z - pz) < p.r + 1)) continue;
        put(pole, px, -0.42, pz, 0.5, 2.15, 0.5, wood);
        put(pole, px, 0.39, pz, 0.55, 0.23, 0.55, cream);
        if (side === 1) put(gem, px, 0.91, pz, 0.41, 0.62, 0.41, 0xffdb81);
      }
    }
    if (j < points.length - 1) put(pole, b.x, -0.27 - 0.005 * i, b.z, (width + 0.75) * 2, 0.48, (width + 0.75) * 2, 0x905438);
  }
  finish();
  return group;
}

// 每段折線一組箭紋。貨場先清空時反轉最後一段，絞盤啟動後再指回貨場。
function guides(root: THREE.Group) {
  const shape = new THREE.Shape();
  shape.moveTo(-0.85, -0.62);
  shape.lineTo(0, -0.13);
  shape.lineTo(0.85, -0.62);
  shape.lineTo(0.85, 0);
  shape.lineTo(0, 0.63);
  shape.lineTo(-0.85, 0);
  shape.closePath();
  const geo = new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2);
  const gold = new THREE.MeshBasicMaterial({ color: 0xffe4a2 });
  const mint = new THREE.MeshBasicMaterial({ color: 0x72ffb2 });
  return TRAILS.flatMap(({ points }, route) => points.slice(1).map((b, j) => {
    const a = points[j], dx = b.x - a.x, dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    const n = Math.ceil(length / 9);
    const arrows = new THREE.InstancedMesh(geo, route === 4 ? mint : gold, n);
    const angle = Math.atan2(-dx, -dz);
    const matrix = new THREE.Matrix4();
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n - 0.5;
      arrows.setMatrixAt(k, matrix.makeTranslation(0, 0, t * length));
    }
    arrows.position.set(a.x + dx / 2, 0.036, a.z + dz / 2);
    root.add(arrows);
    return { arrows, angle, route, toYard: route === 2 && j === points.length - 2 };
  }));
}

function signal(root: THREE.Group, x: number, y: number, z: number, color: number, size: number) {
  const lamp = new THREE.Sprite(new THREE.SpriteMaterial({
    color, map: glowTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  lamp.position.set(x, y, z);
  lamp.scale.setScalar(size);
  root.add(lamp);
  return lamp;
}

function sail(root: THREE.Group, x: number, z: number, scale: number) {
  const mast = new THREE.Group();
  mast.position.set(x, 0, z);
  mast.scale.setScalar(scale);
  root.add(mast);
  const { put, finish } = batch(mast);
  put(pole, 0, 4, 0, 0.44, 11, 0.44, wood);
  put(block, 0, 8.3, 0, 9, 0.23, 0.27, wood);
  put(pole, 0, 9.45, 0, 0.55, 0.5, 0.55, brass);
  finish();
  // 鼓起的帆面，帆底缺口與金色縫邊。
  const cloth = new THREE.PlaneGeometry(8, 5.8, 20, 18);
  const pos = cloth.attributes.position;
  const colors = [];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i);
    const t = (2.9 - y) / 5.8;
    pos.setXYZ(i, x * (1 - 0.13 * t), y + t ** 7 * (i % 7 === 0 ? 1 : 0.1), 0.12 + Math.sin(t * Math.PI) * 1.1 + 0.12 * Math.cos(x * 4));
    const c = new THREE.Color(Math.abs(x) > 3.7 || t > 0.96 || Math.abs(Math.abs(x) - Math.abs(y)) < 0.24 ? 0xffce73 : red);
    colors.push(c.r, c.g, c.b);
  }
  cloth.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  cloth.computeVertexNormals();
  const sheet = new THREE.Mesh(cloth, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  sheet.position.y = 5.3;
  mast.add(sheet);
  return sheet;
}

function symbol(root: THREE.Group, p: Circle, color: number) {
  const mark = new THREE.Group();
  root.add(mark);
  mark.position.set(p.x, 0, p.z);
  const mat = new THREE.MeshBasicMaterial({ color });
  const rim = new THREE.Mesh(new THREE.RingGeometry(p.r - 0.17, p.r, 36), mat);
  rim.rotation.x = -Math.PI / 2;
  rim.position.y = 0.04;
  const jewel = new THREE.Mesh(gem, mat);
  jewel.scale.set(1, 1.7, 1);
  mark.add(jewel, rim);
  signal(mark, 0, 1.2, 0, color, 3.5);
  return { mark, jewel, mat };
}

export function buildHarbor() {
  const root = new THREE.Group(), rand = rng(721);
  const water = sea(root);
  const arrows = guides(root);
  const { put, finish } = batch(root);
  const roads = TRAILS.map((_, i) => dock(root, i));
  const [beach, ship, yard, cape] = PORT_ROOMS;
  for (const island of ISLANDS) {
    if (island === ship) continue;
    shore(root, island, rand);
    for (let j = 0; j < island.r * 3; j++) {
      const a = rand() * TAU, d = island.r * Math.sqrt(rand());
      const x = island.x + Math.cos(a) * d, z = island.z + Math.sin(a) * d;
      put(rock, x, -0.014, z, 0.14 + rand() * 0.3, 0.05, 0.13, j % 3 ? 0xcf925b : cream, a);
    }
  }
  // 船艏朝東，船尾為平截面。主桅和貨物都留在戰鬥邊界外。
  for (let j = -21; j <= 25; j++) {
    const x = j * 0.64;
    const half = 11.7 * Math.sqrt(Math.max(0.05, 1 - (x / 16.5) ** 2));
    put(block, ship.x + x, -0.76, ship.z, 0.65, 1.3, half * 2 + 0.5, j % 3 ? wood : 0x874432);
    put(block, ship.x + x, -0.09, ship.z, 0.61, 0.16, half * 2, j % 4 ? 0xab6c43 : 0xb87c53);
    for (const s of [-1, 1]) {
      if (x < -10 || x > 9) continue;
      put(block, ship.x + x, 0.14, ship.z + half * s, 0.67, 0.49, 0.36, red);
      put(block, ship.x + x, 0.4, ship.z + half * s, 0.68, 0.08, 0.4, brass);
    }
  }
  const sails = [sail(root, 27, -2, 1), sail(root, 35, -0.9, 0.65), sail(root, -57, 27, 0.54)];
  // 燈塔分層收窄，在北側岬角上露出紅白塗裝。
  const lx = cape.x - 5, lz = cape.z - 14.7;
  for (let j = 0; j < 6; j++) {
    const w = 5 - j * 0.43;
    put(pole, lx, j * 1.6 - 0.4, lz, w, 1.62, w, j === 0 ? iron : j % 2 ? cream : red);
  }
  put(pole, lx, 8.55, lz, 4.3, 0.46, 4.3, iron);
  put(gem, lx, 10, lz, 2.7, 3.5, 2.7, 0xffee8e);
  put(pole, lx, 11.28, lz, 3.9, 0.42, 3.9, iron);
  put(gem, lx, 11.51, lz, 4.4, 3, 4.4, red);
  const lantern = signal(root, lx, 10, lz + 0.6, 0xffcc57, 10);
  for (const [x, z] of [[-34, 2], [-52, 36], [5, 11], [5, -25], [54, -18], [-48, -49], [-3, 38]]) {
    put(pole, x, 1.6, z, 0.51, 5.8, 0.51, wood, 0, 0.14);
    for (let i = 0; i < 8; i++) put(gem, x - 0.4, 4.35, z, 5.7, 0.99, 1.3, i % 2 ? 0x40835b : 0x7dad50, i * 0.8, 0.24);
  }
  for (const [x, z] of [[yard.x - 6, yard.z - 8], [18.5, -11], [beach.x + 3, 3], [25, -50], [-26, -53]]) {
    for (let i = 0; i < 3; i++) {
      const px = x + i % 2 * 1.53, y = i === 2 ? 2.02 : 0.58;
      if (i < 2) put(block, px, -0.71, z, 1.6, 1.25, 1.6, wood);
      put(block, px, y, z, 1.4, 1.42, 1.45, 0xa36138);
      for (const dx of [-0.48, 0.48]) put(block, px + dx, y, z, 0.12, 1.5, 1.52, iron);
      put(block, px, y, z + 0.75, 1.69, 0.17, 0.06, 0xdfac66, 0, 0.72);
    }
  }
  for (const [x, z] of [[-44, 7], [-12, 3], [11, 38], [40, 23], [40, -11], [59, -25], [13, -39], [-6, -36], [-37, -22], [-52, -38], [-18, -5]]) {
    for (let j = 0; j < 11; j++) {
      const size = 1 + rand() * 4;
      put(rock, x + rand() * 6 - 3, -1, z + rand() * 5 - 2, size, size * (0.6 + rand()), size, j % 2 ? 0x62536a : 0x49495c, rand() * TAU);
    }
  }
  // 黃銅絞盤在觸發圈北側，保留進出空間。
  put(pole, WINCH.x, 0.5, WINCH.z - 3, 1.6, 1.6, 1.6, wood);
  for (const y of [0.18, 1.24]) put(pole, WINCH.x, y, WINCH.z - 3, 2.1, 0.28, 2.1, brass);
  put(block, WINCH.x, 1.55, WINCH.z - 3, 3.7, 0.18, 0.24, iron, 0.37);
  finish();
  const wells = WELLS.map(p => symbol(root, p, 0x55ffac));
  const winch = symbol(root, WINCH, 0xffca47);
  const target = symbol(root, { x: 0, z: 0, r: 2.7 }, 0xffd156);
  return { root, water, roads, arrows, lantern, wells, winch, target, sails };
}
