import * as THREE from 'three';
import type { Vec2 } from '../combat/shapes';
import { glowTexture } from '../render/toon';
import { HALL_HALF, type Dungeon } from '../sim/dungeon';
import { arrow, bricks, capstone, clockwork, compass, flagstones, portcullis, springPool, water } from './dungeonArt';

// 所有固定形狀和材質跨局共用。每局只重建地板輪廓、顏色與各批模型的矩陣。
const slab = new THREE.BoxGeometry();
const prism = new THREE.OctahedronGeometry(1);
const plane = new THREE.PlaneGeometry(1, 1);
const flat = plane.clone().rotateX(-Math.PI / 2);
const upright = plane.clone().rotateX(-0.64);
const base = new THREE.MeshLambertMaterial({ map: flagstones, vertexColors: true });
const stone = new THREE.MeshLambertMaterial();
const wall = new THREE.MeshLambertMaterial({ map: bricks });
const cap = new THREE.MeshLambertMaterial({ map: capstone });
const radiant = new THREE.MeshLambertMaterial({ emissive: 0x193039, flatShading: true });
const pool = new THREE.MeshBasicMaterial({ map: water });
const door = new THREE.MeshBasicMaterial({ map: portcullis, transparent: true, side: THREE.DoubleSide });
const glow = new THREE.MeshBasicMaterial({
  map: glowTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.54,
});
const mark = (map: THREE.Texture) => new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false });
const seal = mark(compass);
const hallSeal = seal.clone();
hallSeal.opacity = 0.58;
const gears = mark(clockwork);
const guide = mark(arrow);
const AQUA = 0x6eeaff, GOLD = 0xffcc6c, JADE = 0x68ffb6;
const key = (x: number, z: number) => x + 1024 * z;

/** 覆蓋在房間／走道交界的磚只鋪一次。四周一圈沒鋪磚的格子就是牆。 */
function footprint(map: Dungeon) {
  const tiles = new Map<number, Vec2>();
  const walls = new Map<number, Vec2>();
  for (const f of map.floors) {
    for (let x = f.x - f.hx + 1; x < f.x + f.hx; x += 2) {
      for (let z = f.z - f.hz + 1; z < f.z + f.hz; z += 2) tiles.set(key(x, z), { x, z });
    }
  }
  for (const p of tiles.values()) {
    for (let x = p.x - 2; x <= p.x + 2; x += 2) {
      for (let z = p.z - 2; z <= p.z + 2; z += 2) {
        if (!tiles.has(key(x, z))) walls.set(key(x, z), { x, z });
      }
    }
  }
  return { tiles, walls };
}

function ground(tiles: Map<number, Vec2>) {
  const vertices: number[] = [], colors: number[] = [], uv: number[] = [], indices: number[] = [];
  const open = new THREE.Color(0xd3e3ff), edge = new THREE.Color(0x64739c);
  const corners = [[-1, -1], [-1, 1], [1, 1], [1, -1]];
  for (const p of tiles.values()) {
    const n = vertices.length / 3;
    for (const [dx, dz] of corners) {
      const x = p.x + dx, z = p.z + dz;
      vertices.push(x, -0.012, z);
      const shade = corners.every(([i, j]) => tiles.has(key(x + i, z + j))) ? open : edge;
      colors.push(shade.r, shade.g, shade.b);
      uv.push(x / 8, -z / 8);
    }
    indices.push(n, n + 1, n + 2, n, n + 2, n + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, base);
  mesh.receiveShadow = true;
  return mesh;
}

export function buildDungeon(map: Dungeon) {
  const root = new THREE.Group();
  const { tiles, walls } = footprint(map);
  const floor = ground(tiles);
  root.add(floor);

  const batches: THREE.InstancedMesh[] = [];
  const parts: { geo: THREE.BufferGeometry; mat: THREE.Material; matrices: THREE.Matrix4[]; colors: number[] }[] = [];
  function batch(geo: THREE.BufferGeometry, mat: THREE.Material) {
    const cells = new Map<number, typeof parts[number]>();
    return (x: number, y: number, z: number, w: number, h: number, d: number, color: number, yaw = 0) => {
      // 牆體按區塊合批，Three.js 可依相機視錐剔除遠處牆段。稀疏的燈與標記各自只需一批。
      const id = geo === slab ? key(Math.floor(x / 32), Math.floor(z / 32)) : 0;
      let part = cells.get(id);
      if (!part) {
        part = { geo, mat, matrices: [], colors: [] };
        cells.set(id, part);
        parts.push(part);
      }
      part.matrices.push(new THREE.Matrix4().makeRotationY(yaw).scale(new THREE.Vector3(w, h, d)).setPosition(x, y, z));
      part.colors.push(color);
    };
  }
  const box = batch(slab, stone), blocks = batch(slab, wall), coping = batch(slab, cap), gem = batch(prism, radiant);
  const halo = batch(upright, glow), light = batch(flat, glow), crest = batch(flat, seal), pointer = batch(flat, guide);

  const boss = map.rooms.at(-1)!;
  const waterMesh = new THREE.Mesh(flat, pool);
  const depth = 200 - boss.z;
  waterMesh.scale.set(220, 1, depth);
  waterMesh.position.set(0, -3, boss.z / 2);
  water.repeat.set(11, depth / 20);
  root.add(waterMesh);

  const height = (x: number, z: number) => {
    // 朝向鏡頭的一側只留矮牆，不遮住城牆後方的角色和攻擊預警。
    if (tiles.has(key(x, z - 2))) return 0.5;
    if (tiles.has(key(x, z + 2))) return 3.2;
    return 1.65;
  };
  for (const { x, z } of walls.values()) {
    const h = height(x, z);
    blocks(x, -1.55, z, 2, 3.1, 2, 0x3c5576);
    blocks(x, h / 2, z, 2, h, 2, 0x8298c2);
    box(x, h, z, 2, 0.16, 2, 0x92714f);
    coping(x, h + 0.2, z, 1.99, 0.28, 1.99, 0xffffff);
    box(x, 0.1, z, 2.04, 0.25, 2.04, 0x242c47);
  }

  // 將燈光烘在地板與晶石附近的光暈上，走道再長也不增加即時光源。
  function beacon(x: number, z: number, color: number, tall = false) {
    const y = Math.max(height(x, z) + 0.34, tall ? 3.8 : 2.1);
    box(x, y / 2, z, 1.4, y, 1.4, 0x26334e);
    box(x, y + 0.06, z, 1.58, 0.2, 1.58, 0xb48550);
    box(x, y + 0.28, z, 1.25, 0.24, 1.25, 0x222941);
    gem(x, y + 1.03, z, 0.44, 0.74, 0.44, color, 0.24);
    halo(x, y + 1.08, z + 0.35, 4.4, 4.4, 4.4, color);
    light(x, 0.006, z, 13, 1, 13, color);
    light(x, -2.98, z, 11, 1, 11, color);
  }

  // 金色箭紋由走道的有向折線決定。匯流處只朝北，避免把玩家引進另一條回頭路。
  function guideAlong(a: Vec2, b: Vec2) {
    const dx = b.x - a.x, dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    const count = Math.ceil(length / 15);
    for (let i = 0; i < count; i++) {
      const k = (i + 0.5) / count;
      pointer(a.x + dx * k, 0.012, a.z + dz * k, 2.1, 1, 2.1, 0xffffff, Math.atan2(-dx, -dz));
    }
  }
  const gates: THREE.Mesh[] = [];
  const colors = [AQUA, 0xb399ff, 0xffb77b, 0xff8fc4, 0x9fe870];
  crest(map.start.x, 0, map.start.z, 9, 1, 9, GOLD);
  for (const s of [-1, 1]) beacon(s * 5, -7, AQUA);
  const arena = batch(flat, hallSeal);
  map.forks.forEach(({ paths, split, join, longSide }, i) => {
    const color = colors[i], room = map.rooms[i];
    const from = i === 0 ? map.start : map.rooms[i - 1];
    guideAlong({ x: from.x, z: from.z - (i ? map.rooms[i - 1].r : 5) }, split);
    crest(split.x, 0, split.z, 5, 1, 5, color);
    beacon(split.x, split.z - 5, color, true);
    for (const [index, path] of paths.entries()) {
      for (let j = 1; j < path.length; j++) {
        const a = path[j - 1], b = path[j];
        if (index === longSide && a.z === b.z && a.z === map.springs[i].z) continue;
        guideAlong(a, b);
      }
      const first = path[1], last = path[path.length - 2];
      const side = Math.sign(first.x - split.x);
      beacon(first.x + side * 5, first.z - 7, color);
      beacon(last.x + side * 5, last.z + 7, color);
    }
    guideAlong(join, { x: room.x, z: room.z + room.r });
    crest(join.x, 0, join.z, 4, 1, 4, GOLD);
    arena(room.x, 0, room.z, room.r * 2, 1, room.r * 2, color);
    for (const c of map.ambushes[i]) arena(c.x, 0, c.z, c.r * 2, 1, c.r * 2, color);
    const gateZ = room.z - room.r - 1;
    for (const s of [-1, 1]) {
      beacon(join.x + s * 5, join.z - 5, color);
      beacon(room.x + s * 5, gateZ - 1, GOLD, true);
    }
    const gate = new THREE.Mesh(plane, door);
    gate.position.set(room.x, 2, gateZ);
    gate.scale.set(HALL_HALF * 2, 4, 1);
    root.add(gate);
    gates.push(gate);
  });

  const last = map.rooms[map.rooms.length - 2];
  guideAlong({ x: last.x, z: last.z - last.r }, { x: boss.x, z: boss.z + boss.r });
  const clock = new THREE.Mesh(flat, gears);
  clock.position.set(boss.x, 0, boss.z);
  clock.scale.set(boss.r * 2, 1, boss.r * 2);
  root.add(clock);
  for (const s of [-1, 1]) {
    beacon(boss.x + s * 5, boss.z + boss.r + 2, GOLD, true);
    beacon(boss.x + s * 9, boss.z - boss.r - 2, GOLD, true);
    beacon(boss.x + s * (boss.r + 2), boss.z + 1, GOLD, true);
  }
  const tint = new THREE.Color();
  for (const { geo, mat, matrices, colors } of parts) {
    const mesh = new THREE.InstancedMesh(geo, mat, matrices.length);
    matrices.forEach((m, i) => {
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, tint.setHex(colors[i]));
    });
    root.add(mesh);
    batches.push(mesh);
  }

  const springs = map.springs.map(({ x, z }) => {
    const spring = new THREE.Group();
    spring.position.set(x, 0, z);
    const pad = new THREE.Mesh(flat, springSeal);
    pad.scale.set(5, 1, 5);
    const shine = new THREE.Mesh(flat, springGlow);
    shine.scale.set(8, 1, 8);
    const crystal = new THREE.Mesh(prism, springStone);
    crystal.scale.set(0.45, 0.78, 0.45);
    const aura = new THREE.Mesh(upright, springGlow);
    aura.scale.setScalar(3.6);
    aura.position.set(0, 1.4, 0.2);
    spring.add(pad, shine, crystal, aura);
    root.add(spring);
    return { spring, crystal, pad };
  });

  return {
    root, gates, springs,
    dispose() {
      root.removeFromParent();
      floor.geometry.dispose();
      batches.forEach(mesh => mesh.dispose());
    },
  };
}

const springSeal = mark(springPool);
const springGlow = glow.clone();
springGlow.color.setHex(JADE);
const springStone = new THREE.MeshLambertMaterial({ color: JADE, emissive: 0x168c60, flatShading: true });
