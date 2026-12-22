import * as THREE from 'three';
import { toon, toonMesh } from '../render/toon';

// 訓練場：石砌圓形場地 + 外圍森林、遠方風車與浮空島（氛圍用，無碰撞）。

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export interface Arena {
  update(dt: number): void;
}

export function buildArena(scene: THREE.Scene): Arena {
  const rand = rng(7);
  const floaters: THREE.Mesh[] = [];

  const ground = new THREE.Mesh(new THREE.CircleGeometry(90, 64), toon(0x8fd36b));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  const floor = new THREE.Mesh(new THREE.CircleGeometry(14, 64), toon(0xeadfc4));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.01;
  floor.receiveShadow = true;
  scene.add(floor);

  const border = new THREE.Mesh(new THREE.RingGeometry(13.9, 14.6, 64), toon(0xbfae8c));
  border.rotation.x = -Math.PI / 2;
  border.position.y = 0.02;
  border.receiveShadow = true;
  scene.add(border);

  // 地面上的星紋，幫助判斷移動與距離
  const runeMat = new THREE.MeshBasicMaterial({ color: 0xd9c9a6 });
  for (const r of [4, 8.5]) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(r - 0.06, r + 0.06, 72), runeMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.015;
    scene.add(ring);
  }

  // 外圍的石柱與樹
  const stoneMat = toon(0xd8d2e6);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + 0.2;
    const h = 1.6 + rand() * 1.2;
    const p = toonMesh(new THREE.CylinderGeometry(0.45, 0.55, h, 8), stoneMat);
    p.position.set(Math.cos(a) * 15.6, h / 2, Math.sin(a) * 15.6);
    scene.add(p);
    const cap = toonMesh(new THREE.OctahedronGeometry(0.3), new THREE.MeshBasicMaterial({ color: 0xb8f0ff }), { outline: false });
    cap.position.set(p.position.x, h + 0.45, p.position.z);
    cap.userData.spin = 1 + rand();
    scene.add(cap);
    floaters.push(cap);
  }

  const leafCols = [0x5fc46a, 0x4fb38a, 0x7fd36a, 0x48a86b];
  const trunkMat = toon(0x8a5a35);
  for (let i = 0; i < 70; i++) {
    const a = rand() * Math.PI * 2;
    const r = 18 + rand() * 30;
    const s = 0.8 + rand() * 1.0;
    const tree = new THREE.Group();
    const trunk = toonMesh(new THREE.CylinderGeometry(0.18 * s, 0.25 * s, 1.2 * s, 6), trunkMat);
    trunk.position.y = 0.6 * s;
    const leafMat = toon(leafCols[Math.floor(rand() * leafCols.length)]);
    const l1 = toonMesh(new THREE.ConeGeometry(1.3 * s, 2.0 * s, 8), leafMat);
    l1.position.y = 1.9 * s;
    const l2 = toonMesh(new THREE.ConeGeometry(0.95 * s, 1.6 * s, 8), leafMat);
    l2.position.y = 2.9 * s;
    tree.add(trunk, l1, l2);
    tree.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
    tree.rotation.y = rand() * 6;
    scene.add(tree);
  }

  // 遠方風車
  const windmill = new THREE.Group();
  const tower = toonMesh(new THREE.CylinderGeometry(1.3, 2.1, 9, 10), toon(0xfff3de));
  tower.position.y = 4.5;
  const roof = toonMesh(new THREE.ConeGeometry(1.8, 2.4, 10), toon(0xff7b6b));
  roof.position.y = 10.2;
  const blades = new THREE.Group();
  blades.position.set(0, 8.4, 1.9);
  const sailMat = toon(0xfffaf0);
  for (let i = 0; i < 4; i++) {
    const arm = new THREE.Group();
    arm.rotation.z = (i / 4) * Math.PI * 2;
    const sail = toonMesh(new THREE.BoxGeometry(1.1, 5.2, 0.1), sailMat);
    sail.position.y = 3.0;
    arm.add(sail);
    blades.add(arm);
  }
  windmill.add(tower, roof, blades);
  windmill.position.set(-16, 0, -34);
  windmill.rotation.y = 0.35;
  scene.add(windmill);

  // 浮空島
  const islands: THREE.Group[] = [];
  const islandDefs = [
    [22, 15, -45, 4.5],
    [-34, 19, -52, 6],
    [6, 23, -70, 8],
    [40, 12, -30, 3],
  ];
  for (const [x, y, z, s] of islandDefs) {
    const g = new THREE.Group();
    const rock = toonMesh(new THREE.ConeGeometry(s, s * 1.4, 9), toon(0xb08a6a));
    rock.rotation.x = Math.PI;
    rock.position.y = -s * 0.7;
    const grass = toonMesh(new THREE.CylinderGeometry(s, s * 0.95, s * 0.25, 9), toon(0x8fd36b));
    g.add(rock, grass);
    for (let i = 0; i < 3; i++) {
      const tr = toonMesh(new THREE.ConeGeometry(s * 0.22, s * 0.6, 7), toon(0x4fb38a));
      tr.position.set((rand() - 0.5) * s, s * 0.4, (rand() - 0.5) * s);
      g.add(tr);
    }
    g.position.set(x, y, z);
    g.userData.baseY = y;
    g.userData.phase = rand() * 6;
    islands.push(g);
    scene.add(g);
  }

  // 雲
  const cloudMat = toon(0xffffff, { emissive: 0x404858 });
  for (let i = 0; i < 9; i++) {
    const c = new THREE.Group();
    for (let j = 0; j < 4; j++) {
      const b = new THREE.Mesh(new THREE.SphereGeometry(1.5 + rand() * 1.5, 12, 10), cloudMat);
      b.position.set(j * 2 - 3, rand(), rand() - 0.5);
      c.add(b);
    }
    c.position.set((rand() - 0.5) * 140, 20 + rand() * 12, -40 - rand() * 50);
    scene.add(c);
  }

  let t = 0;
  return {
    update(dt) {
      t += dt;
      blades.rotation.z -= dt * 0.6;
      for (const g of islands) g.position.y = g.userData.baseY + Math.sin(t * 0.6 + g.userData.phase) * 0.6;
      for (const f of floaters) {
        f.rotation.y += dt * f.userData.spin;
        f.position.y += Math.sin(t * 2 + f.userData.spin * 4) * 0.002;
      }
    },
  };
}

