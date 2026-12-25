import * as THREE from 'three';
import { glowTexture } from '../render/toon';
import { CORE, HALF_WIDTH, LANDING, RADIUS, SPRINGS, STATIONS } from '../sim/orbit';
import type { Circle } from '../sim/trialMap';
import { rng } from './scenery';

const TAU = Math.PI * 2;
const gold = new THREE.MeshBasicMaterial({ color: 0xe7bb76 });
const brass = new THREE.MeshLambertMaterial({ color: 0xb1794d });
const slate = new THREE.MeshLambertMaterial({ color: 0x273259, flatShading: true });
const crystal = new THREE.OctahedronGeometry(1);
const band = new THREE.TorusGeometry(1, 0.036, 6, 64);
const flat = new THREE.PlaneGeometry().rotateX(-Math.PI / 2);

function texture(size: number, draw: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d')!;
  c.scale(size / 1024, size / 1024);
  c.translate(512, 512);
  draw(c);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

function star(c: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  c.fillStyle = color;
  c.beginPath();
  for (let i = 0; i < 8; i++) {
    const d = i % 2 ? r * 0.26 : r;
    c.lineTo(x + Math.sin(i * TAU / 8) * d, y + Math.cos(i * TAU / 8) * d);
  }
  c.fill();
}

// 星圖以同心黃銅刻度包圍不同星座。中間只用低對比線條，留給戰鬥預警。
const charts = [
  [[-220, -115], [-130, -155], [-40, -28], [115, 65], [206, 38], [115, 65], [128, 171]],
  [[-172, -180], [-39, -85], [160, -95], [197, 91], [0, 111], [-39, -85]],
  [[-240, 23], [-68, -12], [10, -179], [55, -80], [220, -8], [55, -80], [-68, -12], [-43, 170]],
];

function dial(index: number) {
  const tint = index < 0 ? '#f5cb80' : '#' + STATIONS[index].color.toString(16);
  return texture(1024, c => {
    const fill = c.createRadialGradient(0, 0, 0, 0, 0, 512);
    fill.addColorStop(0, '#50668a');
    fill.addColorStop(0.73, '#3a5077');
    fill.addColorStop(0.85, '#263759');
    fill.addColorStop(1, '#192646');
    c.fillStyle = fill;
    c.fillRect(-512, -512, 1024, 1024);
    function circle(r: number, width: number, color: string) {
      c.strokeStyle = color;
      c.lineWidth = width;
      c.beginPath(); c.arc(0, 0, r, 0, TAU); c.stroke();
    }
    for (const r of [90, 176, 264, 340, 390]) circle(r, 2, '#a7def533');
    for (let i = 0; i < 120; i++) {
      c.rotate(TAU / 120);
      c.fillStyle = '#e6f5ff22';
      if (i % 5 === 0) c.fillRect(-1, 90, 2, 305);
      c.fillStyle = i % 5 ? '#eddfa887' : tint;
      c.fillRect(-1.5, 451, 3, i % 5 ? 11 : 22);
      if (i % 10 === 0) star(c, 0, 418, 18, tint);
    }
    for (const r of [397, 439, 482, 506]) circle(r, r === 506 ? 10 : 3, '#e1b273');
    circle(491, 5, tint);
    const rand = rng(544);
    for (let i = 0; i < 150; i++) {
      const a = rand() * TAU, r = Math.sqrt(rand()) * 380;
      star(c, r * Math.sin(a), r * Math.cos(a), 1 + rand() * 5, '#d5f7ff60');
    }
    if (index < 0) {
      for (let i = 0; i < 8; i++) {
        c.rotate(TAU / 8);
        c.beginPath(); c.moveTo(-50, 90); c.lineTo(0, i % 2 ? 348 : 251); c.lineTo(50, 90);
        c.strokeStyle = '#f5d690aa'; c.lineWidth = 4; c.stroke();
      }
      star(c, 0, 0, 74, tint);
    } else {
      c.globalAlpha = 0.72;
      c.strokeStyle = tint; c.lineWidth = 5;
      c.beginPath();
      for (const [x, y] of charts[index]) c.lineTo(x, y);
      c.stroke();
      for (const [x, y] of charts[index]) star(c, x, y, 23, tint);
    }
  });
}

function mesh(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

function platform(root: THREE.Group, { x, z, r }: Circle, map: THREE.Texture) {
  const radius = r + 0.65;
  mesh(root, new THREE.CylinderGeometry(radius, radius * 0.86, 1.6, 64), slate, x, -0.84, z);
  mesh(root, new THREE.CylinderGeometry(radius * 0.88, radius * 0.88, 0.22, 64), brass, x, -1.54, z);
  mesh(root, new THREE.CylinderGeometry(radius * 0.84, 0.45, 5, 16), slate, x, -4.13, z);
  const disc = new THREE.CircleGeometry(radius, 96).rotateX(-Math.PI / 2);
  mesh(root, disc, new THREE.MeshLambertMaterial({ map }), x, -0.01, z).receiveShadow = true;
}

function sky(root: THREE.Group) {
  const rand = rng(959);
  const map = texture(2048, c => {
    c.fillStyle = '#0b102d'; c.fillRect(-512, -512, 1024, 1024);
    for (let i = 0; i < 80; i++) {
      const x = rand() * 1024 - 512, y = Math.sin(x / 125) * 129 + rand() * 350 - 260;
      const g = c.createRadialGradient(x, y, 0, x, y, 40 + rand() * 155);
      g.addColorStop(0, i % 3 ? '#8f61d840' : '#15cde847'); g.addColorStop(1, '#19234300');
      c.fillStyle = g; c.fillRect(x - 200, y - 200, 400, 400);
    }
    for (let i = 0; i < 4800; i++) star(c, rand() * 1024 - 512, rand() * 1024 - 512, 0.4 + rand() ** 9 * 3, '#e1f5ffb0');
  });
  mesh(root, flat, new THREE.MeshBasicMaterial({ map, fog: false }), 0, -13, -10).scale.setScalar(200);
  // 不同高度的星塵隨鏡頭移動產生視差。
  const vertices = [];
  for (let i = 0; i < 1400; i++) vertices.push(rand() * 160 - 80, -2 - rand() * 9, rand() * 145 - 95);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  const dust = new THREE.Points(geo, new THREE.PointsMaterial({
    color: 0xb9efff, map: glowTexture(), size: 0.34, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
  }));
  root.add(dust);
  return dust;
}

// 在橋下不同深度放置帶環行星，留出戰鬥範圍。從南側進場可看見第一顆。
function planets(root: THREE.Group) {
  const sphere = new THREE.IcosahedronGeometry(1, 2);
  const rings = new THREE.RingGeometry(1.35, 1.8, 80);
  const specs = [
    [-11, 17, 4.5, 0x9662c6, -0.36],
    [15, -25, 6.3, 0x4688b8, 0.52],
    [-30, -10, 3, 0xc57466, -0.68],
  ];
  return specs.map(([x, z, r, color, tilt]) => {
    const planet = new THREE.Group();
    planet.position.set(x, -r - 2, z);
    planet.rotation.z = tilt;
    planet.scale.setScalar(r);
    root.add(planet);
    mesh(planet, sphere, new THREE.MeshLambertMaterial({ color, flatShading: true }), 0, 0, 0);
    const halo = new THREE.MeshBasicMaterial({ color: 0xffdfae, transparent: true, opacity: 0.38, side: THREE.DoubleSide });
    mesh(planet, rings, halo, 0, 0, 0).rotation.x = -Math.PI / 2;
    for (const size of [1.28, 1.87]) {
      const rim = mesh(planet, band, gold, 0, 0, 0);
      rim.rotation.x = -Math.PI / 2;
      rim.scale.set(size, size, 0.3);
    }
    const orbit = new THREE.Group();
    planet.add(orbit);
    mesh(orbit, crystal, gold, 2.1, 0, 0).scale.setScalar(0.14);
    return orbit;
  });
}

function walkway(repeat: number) {
  const map = texture(256, c => {
    c.fillStyle = '#36466e'; c.fillRect(-512, -512, 1024, 1024);
    for (let i = -512; i < 512; i += 256) {
      c.fillStyle = '#233552'; c.fillRect(-512, i, 1024, 7);
      c.fillStyle = '#7087a8'; c.fillRect(-512, i + 7, 1024, 3);
    }
    for (const s of [-1, 1]) {
      c.fillStyle = '#182747'; c.fillRect(s * 373, -512, s * 140, 1024);
      c.fillStyle = '#e1af67'; c.fillRect(s * 475, -512, s * 24, 1024);
      c.fillStyle = '#74e6ec'; c.fillRect(s * 390, -512, s * 12, 1024);
      star(c, s * 435, 0, 38, '#ffe2a0');
    }
    star(c, 0, 0, 99, '#9ed3ed');
  });
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.y = repeat;
  return new THREE.MeshLambertMaterial({ map });
}

function arc(root: THREE.Group, i: number, mat: THREE.Material) {
  const width = HALF_WIDTH + 0.6;
  const geo = new THREE.RingGeometry(RADIUS - width, RADIUS + width, 64, 1, (1 - i) * Math.PI / 2, Math.PI / 2);
  // 展開圓弧的 UV，讓磚縫和金邊沿著星環彎曲。
  for (let j = 0; j < 130; j++) geo.attributes.uv.setXY(j, Math.floor(j / 65), (j % 65) / 64);
  const bridge = mesh(root, geo.rotateX(-Math.PI / 2), mat, 0, -0.06, 0);
  bridge.receiveShadow = true;
  return bridge;
}

function armillary(root: THREE.Group, x: number, z: number, color: number) {
  mesh(root, new THREE.CylinderGeometry(0.7, 1.4, 6, 8), slate, x, -1.5, z);
  mesh(root, new THREE.CylinderGeometry(1.05, 0.75, 0.4, 8), brass, x, 1.6, z);
  const head = new THREE.Group();
  head.position.set(x, 3.9, z);
  root.add(head);
  const jewel = new THREE.MeshBasicMaterial({ color });
  mesh(head, crystal, jewel, 0, 0, 0).scale.set(0.63, 1.22, 0.63);
  for (let j = 0; j < 3; j++) {
    const ring = mesh(head, band, j === 1 ? jewel : gold, 0, 0, 0);
    ring.scale.setScalar(1.42 + j * 0.22);
    ring.rotation.set(0.5 + j * 0.7, j * 0.76, 0);
  }
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    color, map: glowTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  glow.scale.setScalar(6);
  head.add(glow);
  const rim = mesh(root, band, jewel, x, 1.9, z);
  return { head, glow, rim };
}

export function buildOrbit() {
  const root = new THREE.Group();
  const dust = sky(root);
  const moons = planets(root);
  const main = dial(-1);
  platform(root, CORE, main);
  platform(root, LANDING, main);
  const path = walkway(4), curved = walkway(10);
  const stations = STATIONS.map((s, i) => {
    platform(root, s, dial(i));
    const instrument = armillary(root, s.x * 1.35, s.z * 1.35, s.color);
    const road = mesh(root, flat, path, s.x / 2, -0.04, s.z / 2);
    road.scale.set((HALF_WIDTH + 0.6) * 2, 1, RADIUS);
    road.rotation.y = i === 1 ? 0 : Math.PI / 2;
    road.receiveShadow = true;
    const signal = new THREE.MeshBasicMaterial({ color: s.color });
    for (const end of [CORE.r - 1.6, RADIUS - s.r + 1.6]) {
      const mark = mesh(root, crystal, signal, end * s.x / RADIUS, 0.012, end * s.z / RADIUS);
      mark.scale.set(0.65, 0.025, 0.65);
    }
    const guide = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture(), color: 0xffda77, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    guide.scale.setScalar(1.65);
    root.add(guide);
    return { ...instrument, signal, guide };
  });
  const entry = mesh(root, flat, path, 0, -0.04, LANDING.z / 2);
  entry.scale.set((HALF_WIDTH + 0.6) * 2, 1, LANDING.z);
  entry.receiveShadow = true;
  const jade = new THREE.MeshBasicMaterial({ color: 0x72ffc2 });
  const arcs = SPRINGS.map(({ x, z }, i) => {
    const spring = new THREE.Group();
    spring.position.set(x, 0, z);
    root.add(spring);
    const stone = mesh(spring, crystal, jade, 0, 1.3, 0);
    stone.scale.set(0.48, 0.86, 0.48);
    mesh(spring, band, jade, 0, 0.04, 0).rotation.x = Math.PI / 2;
    const light = new THREE.MeshBasicMaterial({ color: 0x33ffaf, map: glowTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    mesh(spring, flat, light, 0, 0.01, 0).scale.setScalar(6);
    return { bridge: arc(root, i, curved), spring, stone };
  });
  return { root, dust, moons, arcs, stations };
}
