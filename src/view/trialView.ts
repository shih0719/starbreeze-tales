import * as THREE from 'three';
import { T } from '../tuning';
import { toon, toonMesh, glowTexture } from '../render/toon';
import { COLOR } from '../render/fx';
import type { TrialSim } from '../sim/trial';
import type { PickupSim } from '../sim/pickup';
import {
  BRIDGE_A, BRIDGE_BOSS, FLOWERS, HUB, ISLE_E, ISLE_W, LAMPS, PLATES, ROOM_A, ROOM_B, ROOM_BOSS, START,
  type Circle, type Rect,
} from '../sim/trialMap';
import { buildCloud, buildWindmill, rng } from '../world/scenery';

// 試煉的場景與機關畫面。位置全部來自 sim/trialMap，地板比可走範圍多一圈邊緣。

const EDGE = 0.5;
const WIND = 0x7fe3dc;
const OFF = 0xb9b3c9;

interface PlateView {
  mat: THREE.MeshToonMaterial;
  root: THREE.Group;
  vane: THREE.Group;
}

interface LampView {
  star: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  glow: THREE.Sprite;
  ring: THREE.Mesh;
  gauge: THREE.Mesh;
}

export class TrialView {
  readonly group = new THREE.Group();
  private readonly hub = new THREE.Group();
  private readonly plates: PlateView[] = [];
  private readonly lamps: LampView[] = [];
  private readonly flowers: THREE.Group[] = [];
  private readonly mills: THREE.Group[] = [];
  private readonly barrier: THREE.Mesh;
  private readonly barrierMat: THREE.MeshBasicMaterial;
  private readonly gate = new THREE.Group();
  private readonly pickups = new Map<PickupSim, THREE.Mesh>();
  private time = 0;

  constructor(
    scene: THREE.Scene,
    private readonly sim: TrialSim,
  ) {
    const stone = toon(0xeadfc4);
    this.island(START, 0x8fd36b, stone);
    this.island(ROOM_A, 0x8fd36b, stone);
    this.island(ISLE_E, 0x7fd36a, stone);
    this.island(ISLE_W, 0x7fd36a, stone);
    this.island(ROOM_B, 0x86c9a8, toon(0xdcd8ee));
    this.island(ROOM_BOSS, 0xb7a58a, toon(0xe2d3b4));
    this.bridge(BRIDGE_A);
    this.bridge(BRIDGE_BOSS);
    this.buildHub();
    PLATES.forEach((p) => this.buildPlate(p));
    LAMPS.forEach((p) => this.buildLamp(p.x, p.z));
    FLOWERS.forEach((p) => this.buildFlower(p.x, p.z));
    this.buildGate();
    this.buildBackdrop();

    this.barrierMat = new THREE.MeshBasicMaterial({
      color: WIND, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.barrier = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1.6, 72, 1, true), this.barrierMat);
    this.barrier.position.y = 0.8;
    this.group.add(this.barrier);
    this.group.visible = false;
    scene.add(this.group);
  }

  // ───────────────────────── 場景 ─────────────────────────

  private island(c: Circle, grass: number, floorMat: THREE.Material): void {
    const r = c.r + EDGE;
    const top = toonMesh(new THREE.CylinderGeometry(r, r * 0.97, 0.7, 56), toon(grass), { outline: 1.012, shadow: false });
    top.position.set(c.x, -0.36, c.z);
    const rock = toonMesh(new THREE.ConeGeometry(r * 0.95, r * 0.9 + 2, 11), toon(0xb08a6a), { outline: 1.012, shadow: false });
    rock.rotation.x = Math.PI;
    rock.position.set(c.x, -0.7 - (r * 0.9 + 2) / 2, c.z);
    const floor = this.flat(new THREE.CircleGeometry(c.r - 0.6, 56), floorMat, c.x, 0.005, c.z);
    floor.receiveShadow = true;
    const line = new THREE.MeshBasicMaterial({ color: 0xcbb994 });
    this.flat(new THREE.RingGeometry(c.r * 0.55 - 0.05, c.r * 0.55 + 0.05, 64), line, c.x, 0.012, c.z);
    this.group.add(top, rock);
  }

  private flat(geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = this.group): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  }

  /** 木板橋，沿 Z 方向 */
  private bridge(r: Rect): void {
    const wood = toon(0xc99a66);
    const n = Math.round((r.hz * 2) / 0.7);
    for (let i = 0; i < n; i++) {
      const p = toonMesh(new THREE.BoxGeometry(r.hx * 2 + 0.7, 0.16, 0.6), wood, { outline: 1.03 });
      p.position.set(r.x, -0.055, r.z - r.hz + (i + 0.5) * ((r.hz * 2) / n));
      this.group.add(p);
    }
  }

  private buildHub(): void {
    const deck = toon(0xbfe6e0);
    const trim = new THREE.MeshBasicMaterial({ color: 0x4fb8b2 });
    const disc = toonMesh(new THREE.CylinderGeometry(HUB.r + 0.4, HUB.r + 0.1, 0.5, 40), deck, { outline: 1.02 });
    disc.position.y = -0.27;
    this.hub.add(disc);
    for (const a of [0, Math.PI / 2]) {
      const arm = new THREE.Group();
      arm.rotation.y = a;
      const len = HUB.arm;
      const beam = toonMesh(new THREE.BoxGeometry(HUB.half * 2 + 0.7, 0.36, len), deck, { outline: 1.015 });
      beam.position.set(0, -0.21, len / 2);
      arm.add(beam);
      for (const s of [-1, 1]) this.flat(new THREE.PlaneGeometry(0.12, len - 2.6), trim, s * HUB.half, -0.02, len / 2 + 1.2, arm);
      // 指向橋頭的箭頭
      for (const z of [4.6, 6.6, 8.6]) this.flat(new THREE.CircleGeometry(0.42, 3, -Math.PI / 2), trim, 0, -0.02, z, arm);
      this.hub.add(arm);
    }
    this.flat(new THREE.RingGeometry(1.5, 1.66, 48), trim, 0, 0.01, 0, this.hub);
    this.hub.position.set(HUB.x, 0, HUB.z);
    this.group.add(this.hub);
  }

  private buildPlate(p: Circle): void {
    const mat = toon(OFF);
    const root = new THREE.Group();
    const base = toonMesh(new THREE.CylinderGeometry(p.r + 0.15, p.r + 0.25, 0.14, 32), mat, { outline: 1.05, shadow: false });
    base.position.y = 0.07;
    const vane = new THREE.Group();
    vane.position.y = 0.17;
    const sail = toon(0xfffaf0);
    for (let i = 0; i < 4; i++) {
      const arm = new THREE.Group();
      arm.rotation.y = (i * Math.PI) / 2;
      const b = toonMesh(new THREE.BoxGeometry(0.28, 0.05, 0.62), sail, { outline: 1.12, shadow: false });
      b.position.set(0.12, 0, 0.45);
      arm.add(b);
      vane.add(arm);
    }
    root.add(base, vane);
    root.position.set(p.x, 0, p.z);
    this.group.add(root);
    this.plates.push({ mat, root, vane });
  }

  private buildLamp(x: number, z: number): void {
    const g = new THREE.Group();
    const stone = toon(0xc4bdd6);
    const base = toonMesh(new THREE.CylinderGeometry(0.42, 0.52, 0.4, 8), stone);
    base.position.y = 0.2;
    const post = toonMesh(new THREE.CylinderGeometry(0.13, 0.18, 1.2, 8), stone);
    post.position.y = 0.95;
    const mat = new THREE.MeshBasicMaterial({ color: OFF });
    const star = toonMesh(new THREE.OctahedronGeometry(0.36), mat, { outline: 1.14 });
    star.position.y = 1.95;
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glowTexture(), color: COLOR.charge1, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    glow.scale.setScalar(3);
    glow.position.y = 1.95;
    // 地面圓圈：剩餘時間
    const gauge = this.flat(new THREE.CircleGeometry(1.1, 48), new THREE.MeshBasicMaterial({ color: COLOR.charge1, transparent: true, opacity: 0.45, depthWrite: false }), 0, 0.03, 0, g);
    const ring = this.flat(new THREE.RingGeometry(1.1, 1.2, 48), new THREE.MeshBasicMaterial({ color: 0x9a90b5 }), 0, 0.035, 0, g);
    g.add(base, post, star, glow);
    g.position.set(x, 0, z);
    this.group.add(g);
    this.lamps.push({ star, mat, glow, ring, gauge });
  }

  /** 風鈴花：碰到就回復 */
  private buildFlower(x: number, z: number): void {
    const g = new THREE.Group();
    const stem = toonMesh(new THREE.CylinderGeometry(0.04, 0.06, 0.8, 6), toon(0x4fb38a), { outline: 1.2 });
    stem.position.y = 0.4;
    const bell = toonMesh(new THREE.ConeGeometry(0.3, 0.45, 8, 1, true), toon(0x9dffc0, { side: THREE.DoubleSide, emissive: 0x1f6b3c }), { outline: 1.1 });
    bell.position.y = 0.95;
    g.add(stem, bell);
    this.flat(new THREE.RingGeometry(0.65, 0.75, 40), new THREE.MeshBasicMaterial({ color: 0x6fe39a }), 0, 0.03, 0, g);
    g.position.set(x, 0, z);
    this.group.add(g);
    this.flowers.push(g);
  }

  private buildGate(): void {
    const z = BRIDGE_BOSS.z + BRIDGE_BOSS.hz - 1;
    const stone = toon(0xcfc6dd);
    for (const s of [-1, 1]) {
      const p = toonMesh(new THREE.BoxGeometry(0.7, 3.2, 0.7), stone, { outline: 1.04 });
      p.position.set(s * 2.35, 1.4, z);
      const cap = toonMesh(new THREE.OctahedronGeometry(0.34), new THREE.MeshBasicMaterial({ color: COLOR.charge1 }));
      cap.position.set(s * 2.35, 3.5, z);
      this.group.add(p, cap);
    }
    const door = toonMesh(new THREE.BoxGeometry(4, 2.5, 0.3), toon(0x8d7fb0), { outline: 1.03 });
    door.position.y = 1.25;
    this.gate.add(door);
    LAMPS.forEach((_, i) => {
      const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.26), new THREE.MeshBasicMaterial({ color: OFF }));
      star.position.set((i - 1) * 1.05, 1.4, 0.24);
      this.gate.add(star);
    });
    this.gate.position.z = z;
    this.group.add(this.gate);
  }

  private buildBackdrop(): void {
    const rand = rng(23);
    const cloudMat = toon(0xffffff, { emissive: 0x5a6478 });
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshBasicMaterial({ color: 0xd3edff }));
    sea.rotation.x = -Math.PI / 2;
    sea.position.set(0, -26, -50);
    this.group.add(sea);
    for (let i = 0; i < 46; i++) {
      const c = buildCloud(rand, cloudMat);
      c.scale.setScalar(1 + rand() * 1.6);
      c.position.set((rand() - 0.5) * 110, -16 - rand() * 8, 20 - rand() * 150);
      this.group.add(c);
    }
    // 兩旁停擺或殘缺的大風車
    const defs: [number, number, number, number, number][] = [
      [-19, -15, 1, 3, 0.5], [20, -20, 1.2, 4, -0.4], [-24, -62, 1.4, 4, 0.5], [22, -66, 1.1, 2, -0.5], [-20, -112, 1.5, 3, 0.3], [19, -114, 1.3, 4, -0.3],
    ];
    for (const [x, z, s, sails, yaw] of defs) {
      const { group, blades } = buildWindmill(sails);
      group.position.set(x, -6, z);
      group.scale.setScalar(s);
      group.rotation.y = yaw;
      const rock = toonMesh(new THREE.ConeGeometry(4, 7, 9), toon(0xb08a6a), { outline: 1.02, shadow: false });
      rock.rotation.x = Math.PI;
      rock.position.y = -3.4;
      group.add(rock);
      this.group.add(group);
      this.mills.push(blades);
    }
    // Boss 場地的齒輪紋
    const gear = new THREE.MeshBasicMaterial({ color: 0xc7b48c });
    this.flat(new THREE.RingGeometry(10.6, 11, 72), gear, ROOM_BOSS.x, 0.015, ROOM_BOSS.z);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const t = this.flat(new THREE.PlaneGeometry(1.3, 0.9), gear, ROOM_BOSS.x + Math.cos(a) * 11.4, 0.015, ROOM_BOSS.z + Math.sin(a) * 11.4);
      t.rotation.z = -a + Math.PI / 2;
    }
  }

  // ───────────────────────── 更新 ─────────────────────────

  update(alpha: number, dt: number): void {
    const { sim } = this;
    this.group.visible = sim.active;
    if (!sim.active) {
      this.syncPickups(alpha);
      return;
    }
    this.time += dt;
    const t = this.time;

    this.hub.rotation.y = sim.prevHubAngle + (sim.hubAngle - sim.prevHubAngle) * alpha;
    this.plates.forEach((p, i) => {
      const on = sim.platesActive;
      p.mat.color.setHex(on ? WIND : OFF);
      p.vane.rotation.y += dt * (sim.turning ? 14 : on ? 1.6 : 0);
      p.root.position.y += ((sim.plateDown[i] ? -0.09 : 0) - p.root.position.y) * (1 - Math.exp(-20 * dt));
    });

    this.lamps.forEach((v, i) => {
      const l = sim.lamps[i];
      const u = l.fixed ? 1 : l.burn / T.trial.lampBurn;
      // 快熄滅時閃爍提醒
      const blink = !l.fixed && l.lit && u < 0.3 && Math.sin(t * 18) > 0 ? 0.4 : 1;
      v.mat.color.setHex(l.lit ? COLOR.charge1 : OFF).multiplyScalar(blink);
      v.glow.material.opacity = l.lit ? (0.65 + Math.sin(t * 5 + i) * 0.1) * blink : 0;
      v.star.rotation.y += dt * (l.lit ? 3 : 0.4);
      v.star.position.y = 1.95 + Math.sin(t * 2 + i) * 0.06;
      v.gauge.scale.setScalar(Math.max(0.001, u));
      v.ring.visible = v.gauge.visible = !l.fixed;
      const mark = this.gate.children[i + 1] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
      mark.material.color.setHex(l.lit ? COLOR.charge1 : OFF);
    });

    const sink = sim.gateOpen ? -3.2 : 0;
    this.gate.position.y += (sink - this.gate.position.y) * (1 - Math.exp(-3 * dt));
    this.gate.visible = this.gate.position.y > -2.9;

    this.flowers.forEach((f, i) => {
      f.visible = sim.flowerReady(i);
      f.children[1].rotation.z = Math.sin(t * 2.5 + i) * 0.2;
    });
    this.mills.forEach((m, i) => (m.rotation.z -= dt * (i % 2 ? 0.12 : 0.35)));

    if (sim.lock) {
      this.barrier.position.x = sim.lock.x;
      this.barrier.position.z = sim.lock.z;
      this.barrier.scale.set(sim.lock.r + EDGE, 1, sim.lock.r + EDGE);
    }
    const want = sim.lock ? 0.16 + Math.sin(t * 3) * 0.03 : 0;
    this.barrierMat.opacity += (want - this.barrierMat.opacity) * (1 - Math.exp(-6 * dt));
    this.barrier.visible = this.barrierMat.opacity > 0.01;

    this.syncPickups(alpha);
  }

  private syncPickups(alpha: number): void {
    for (const [p, m] of this.pickups) {
      if (this.sim.pickups.includes(p)) continue;
      m.removeFromParent();
      this.pickups.delete(p);
    }
    for (const p of this.sim.pickups) {
      let m = this.pickups.get(p);
      if (!m) {
        m = p.kind === 'gear' ? new THREE.Mesh(gearGeo, gearMat) : new THREE.Mesh(dustGeo, dustMat);
        this.pickups.set(p, m);
        this.group.add(m);
      }
      m.position.lerpVectors(p.prevPos, p.pos, alpha);
      const u = Math.min(1, p.t / T.trial.pickupHold);
      m.position.y = 0.7 + Math.sin(u * Math.PI) * 1.3;
      m.rotation.set(p.t * 3, p.t * 5, 0);
    }
  }
}

const dustGeo = new THREE.OctahedronGeometry(0.17);
const dustMat = new THREE.MeshBasicMaterial({ color: COLOR.charge1 });
const gearGeo = new THREE.TorusGeometry(0.28, 0.12, 6, 8);
const gearMat = new THREE.MeshBasicMaterial({ color: COLOR.perfect });
