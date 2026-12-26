import * as THREE from 'three';
import { toon } from '../render/toon';
import { BELLS, BRIDGES, FROST_SITES, HALF_WIDTH, ISLANDS } from '../sim/frost';
import { rng } from './scenery';

const TAU = Math.PI * 2;

export function paintFrost(ctx: CanvasRenderingContext2D): void {
  ctx.strokeStyle = '#d6ae89';
  ctx.lineWidth = HALF_WIDTH * 2;
  for (const [a, b] of BRIDGES) {
    ctx.beginPath();
    ctx.moveTo(a.x, a.z);
    ctx.lineTo(b.x, b.z);
    ctx.stroke();
  }
  for (const { x, z, r } of ISLANDS) {
    ctx.beginPath();
    ctx.arc(x, z, r, 0, TAU);
    ctx.fillStyle = '#88bed2';
    ctx.fill();
  }
}

export function buildFrost(group: THREE.Group): void {
  const rand = rng(2026);
  const drum = new THREE.CylinderGeometry(1, 1, 1, 32);
  const cone = new THREE.ConeGeometry(1, 1, 8);
  const bell = new THREE.CylinderGeometry(0.52, 1, 1, 12);
  const block = new THREE.BoxGeometry();
  const crystal = new THREE.OctahedronGeometry();
  const batches = new Map<THREE.BufferGeometry, THREE.Object3D[]>();
  function part(geo: THREE.BufferGeometry, color: number, x: number, y: number, z: number, w: number, h: number, d: number, yaw = 0) {
    const obj = new THREE.Object3D();
    obj.position.set(x, y, z);
    obj.rotation.y = yaw;
    obj.scale.set(w, h, d);
    obj.userData.color = color;
    if (!batches.has(geo)) batches.set(geo, []);
    batches.get(geo)!.push(obj);
  }

  // 冰湖、浮冰與遠景雪松。可走的島面保持開闊。
  part(block, 0x47789c, 0, -2.2, 0, 130, 0.4, 130);
  for (let i = 0; i < 230; i++) {
    const x = rand() * 80 - 40, z = rand() * 80 - 40;
    part(block, 0x80c5d5, x, -1.99, z, rand() * 2 + 0.4, 0.03, 0.08);
    if (Math.hypot(x, z) < 30 || z > 19) continue;
    const s = 1 + rand() * 1.6;
    part(drum, 0xbce5ed, x, -1.7, z, s, 0.75, s);
    for (let j = 0; j < 3; j++) {
      const w = s * (0.87 - j * 0.18);
      part(cone, 0x296177, x, -1.34 + (j + 1) * s, z, w, 2 * s, w);
      part(cone, 0xe5f6ff, x, -1.34 + (j + 1.35) * s, z, w * 0.85, 1.68 * s, w * 0.85);
    }
  }
  for (const { x, z, r } of ISLANDS) {
    part(drum, 0x69b8d4, x, -1.2, z, r + 0.35, 2, r + 0.35);
    part(drum, 0xdaf0fc, x, -0.11, z, r + 0.45, 0.22, r + 0.45);
    for (let i = 0; i < 34; i++) {
      const a = TAU * i / 34, h = 0.36 + rand() * 0.7;
      part(crystal, 0x9adeee, x + Math.cos(a) * (r + 0.35), -1, z + Math.sin(a) * (r + 0.35), 0.46, h, 0.46);
    }
  }
  for (const [a, b] of BRIDGES) {
    const dx = b.x - a.x, dz = b.z - a.z;
    const yaw = Math.atan2(dx, dz);
    const length = Math.hypot(dx, dz);
    const span = length - a.r - b.r + 1;
    const count = Math.ceil(span / 0.75);
    for (let i = 0; i < count; i++) {
      const t = (a.r - 0.5 + (i + 0.5) * span / count) / length;
      const x = a.x + t * dx, z = a.z + t * dz;
      part(block, i % 2 ? 0xb58066 : 0xc99170, x, -0.11, z, HALF_WIDTH * 2 + 0.6, 0.25, span / count - 0.035, yaw);
      for (const side of [-1, 1]) {
        const offset = (HALF_WIDTH + 0.22) * side;
        const px = x + Math.cos(yaw) * offset, pz = z - Math.sin(yaw) * offset;
        part(block, 0x63465a, px, 0, pz, 0.2, 0.48, span / count, yaw);
        if (i % 4 === 1) {
          part(block, 0x63465a, px, 0, pz, 0.3, 1.6, 0.3, yaw);
          part(block, 0xffcf82, px, 0.9, pz, 0.32, 0.2, 0.32, yaw);
        }
      }
    }
  }
  // 三座浮鈴懸在觸發圈上方，流蘇分列兩側，中央保留探索標記。
  for (const [i, id] of BELLS.entries()) {
    const { x, z, r } = FROST_SITES[id];
    const color = [0xb788de, 0x529dcc, 0xe77669][i];
    part(crystal, color, x, 4.4, z, 0.35, 0.52, 0.35);
    part(block, 0x734662, x, 3.95, z, 3.7, 0.22, 0.32);
    part(block, 0xf2fbff, x, 4.1, z, 3.85, 0.14, 0.4);
    for (const side of [-1, 1]) {
      const px = x + side * 1.24;
      part(bell, 0xffc764, px, 3.3, z, 0.43, 0.94, 0.43);
      part(drum, 0xb86e47, px, 2.87, z, 0.48, 0.1, 0.48);
      part(block, color, px, 2.3, z, 0.28, 1.04, 0.07);
    }
    for (let j = 0; j < 12; j++) {
      const a = TAU * j / 12;
      part(block, color, x + r * Math.sin(a), 0.02, z + r * Math.cos(a), 0.84, 0.08, 0.22, a);
    }
  }
  const shrine = FROST_SITES.shrine;
  for (let i = 0; i < 12; i++) {
    const a = TAU * i / 12;
    part(block, i % 2 ? 0x6586b1 : 0xe2af58, shrine.x + 2.6 * Math.sin(a), 0.02, shrine.z + 2.6 * Math.cos(a), 1.2, 0.1, 0.54, a);
    part(block, 0xa3bed9, shrine.x, 0.005, shrine.z, 0.1, 0.01, 4.5, a / 2);
  }
  for (const [shape, parts] of batches) {
    const mesh = new THREE.InstancedMesh(shape, toon(0xffffff), parts.length);
    parts.forEach((obj, i) => {
      obj.updateMatrix();
      mesh.setMatrixAt(i, obj.matrix);
      mesh.setColorAt(i, new THREE.Color(obj.userData.color));
    });
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
}
