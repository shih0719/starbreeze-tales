import * as THREE from 'three';
import { angleDiff, DEG } from '../../combat/shapes';
import { ArcSwing, BossFx, SURGE_CRESTS } from '../../render/bossFx';
import { HARBOR, type HarborBossSim } from '../../sim/bosses/harborBoss';
import type { Mark } from '../../sim/bosses/mapBoss';
import type { SimWorld } from '../../sim/world';
import type { Hud } from '../../ui/hud';
import { MapBossView } from './mapBossView';

// 赤帆船長 珊瑚錨：右手持錨、左手蟹螯。姿勢由招式與標記的落下時間決定，訪客也能算出相同畫面。
// 船錨平常握在手上，出招或卡住時改放在指定位置，中間用鎖鏈連著。

/** 模型必須具備的關節 */
export const HARBOR_JOINTS = [
  'hips', 'legL', 'shinL', 'legR', 'shinR', 'torso', 'head', 'beard', 'reef', 'cape', 'hem',
  'armR', 'foreR', 'anchor', 'chain', 'links', 'armL', 'foreL', 'pincer',
] as const;
type Joint = typeof HARBOR_JOINTS[number];

/** 各關節的目標角度。X 正值為前傾，手臂往前舉為負；out 為往外張 */
const REST = {
  lean: 0, twist: 0, roll: 0, nod: 0, look: 0,
  armR: 0, outR: 0, foreR: 0, grip: 0, armL: 0, outL: 0, foreL: 0, pinch: 0,
  legL: 0, shinL: 0, legR: 0, shinR: 0, cape: 0, hem: 0,
};
const KEYS = Object.keys(REST) as (keyof typeof REST)[];

const SEA = 0x55f9d8;
/** 砸起的水霧 */
const SPRAY = 0x9fe6dc;
/** 握把到錨爪、到錨環的長度 */
const SHANK = 1.42, RING = 1.22;
const LINKS = 36;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
/** 靴底最低點與髖關節的高度差；尺寸對應 models/bosses/harbor.json 與靴子的前後緣 */
function legReach(thigh: number, shin: number): number {
  const b = thigh + shin;
  return 0.52 * Math.cos(thigh) + 0.04 * Math.sin(thigh) + 0.68 * Math.cos(b) + Math.max(0.53 * Math.sin(b), -0.33 * Math.sin(b));
}

interface Splash {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  t: number;
  life: number;
  from: number;
  to: number;
}

export class HarborBossView extends MapBossView<HarborBossSim> {
  private readonly j = Object.fromEntries(HARBOR_JOINTS.map((n) => [n, this.rig.joint(n)])) as Record<Joint, THREE.Object3D>;
  private readonly pose = { ...REST };
  private readonly goal = { ...REST };
  /** 錨上的符文：越插越深就越亮 */
  private readonly runes = this.track(new THREE.MeshBasicMaterial({ vertexColors: true }));
  private readonly cable: THREE.InstancedMesh;
  private readonly handAt = this.j.anchor.position.clone();
  // 船錨離手時的位置（以 Boss 為原點）；away：0 = 在手上、1 = 在指定位置
  private readonly spot = new THREE.Vector3();
  private readonly spotTurn = new THREE.Euler(0, 0, 0, 'YXZ');
  private away = 0;
  private spin = 0;
  private walkT = 0;
  private charge = 0;
  private bloom = 0.75;
  private surgeT = 0;
  // 潮水每 0.25 秒一條、動畫 0.65 秒，最多三條重疊
  private readonly bossFx = this.track(new BossFx(this.ground, { surge: 3 * SURGE_CRESTS, dust: 3 }));
  private readonly swing = this.track(new ArcSwing(this.ground, SEA));
  private readonly rings: Splash[];
  private readonly waves: Splash[];
  private readonly m = new THREE.Matrix4();
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly q2 = new THREE.Quaternion();
  private readonly one = new THREE.Vector3(1, 1, 1);

  constructor(scene: THREE.Scene, sim: HarborBossSim, world: SimWorld, hud: Hud) {
    super(scene, sim, world, hud, 4.6);
    (this.j.anchor.getObjectByName('anchor_glow') as THREE.Mesh).material = this.runes;

    const link = this.track(new THREE.TorusGeometry(0.13, 0.045, 5, 8).scale(0.75, 1.25, 1));
    const iron = new THREE.Color(0x4a4d62);
    const tint = new Float32Array(link.getAttribute('position').count * 3);
    for (let i = 0; i < tint.length; i += 3) iron.toArray(tint, i);
    link.setAttribute('color', new THREE.BufferAttribute(tint, 3));
    this.cable = this.track(new THREE.InstancedMesh(link, this.body, LINKS));
    this.cable.frustumCulled = false;
    this.cable.castShadow = true;
    this.cable.visible = false;
    this.root.add(this.cable);

    const flat = this.track(new THREE.RingGeometry(0.86, 1, 48).rotateX(-Math.PI / 2));
    const crest = this.track(new THREE.CylinderGeometry(0.5, 0.5, 1, 12, 1, true).rotateX(Math.PI / 2));
    this.rings = Array.from({ length: 4 }, () => this.splash(flat));
    this.waves = Array.from({ length: 6 }, () => this.splash(crest));
  }

  private splash(geo: THREE.BufferGeometry): Splash {
    const mat = this.track(new THREE.MeshBasicMaterial({ color: SEA, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.visible = false;
    this.ground.add(mesh);
    return { mesh, mat, t: 0, life: 0, from: 0, to: 0 };
  }

  /** 取閒置或最舊的一個 */
  private static take(pool: Splash[], life: number): Splash {
    let s = pool[0];
    for (const o of pool) if (o.life - o.t < s.life - s.t) s = o;
    s.t = 0;
    s.life = life;
    s.mesh.visible = true;
    return s;
  }

  private ring(x: number, z: number, from: number, to: number): void {
    const s = HarborBossView.take(this.rings, 0.5);
    s.from = from;
    s.to = to;
    s.mesh.position.set(x, 0.06, z);
  }

  protected override onMark(m: Mark, index: number): void {
    if (m.width !== null) {
      if (this.sim.move === 'ram') return this.ring(m.x, m.z, 0.6, 2.2);
      const s = HarborBossView.take(this.waves, 0.55);
      s.mesh.position.set(m.x + Math.sin(m.facing) * m.range / 2, 0, m.z + Math.cos(m.facing) * m.range / 2);
      s.mesh.rotation.y = m.facing;
      s.mesh.scale.set(m.width * (this.sim.move === 'tide' ? 0.95 : 0.5), 1, m.range);
      s.to = this.sim.move === 'tide' ? 1.8 : 1;
      if (this.sim.move === 'tide') this.bossFx.surge(m.x, m.z, m.facing, m.width, m.range, SEA);
    } else if (m.arcDeg === null) {
      this.ring(m.x, m.z, m.inner || 0.6, m.range);
      // 外圈攻擊時內圈是安全的，不在中央濺起水霧
      if (!m.inner) this.bossFx.dust(m.x, m.z, m.range, SPRAY);
    } else {
      if (index > 0) this.ring(m.x, m.z, 1, 2.4);
      // 蟹螯由左往右掃（twist 由正到負）
      this.swing.play(m.x, 1.1, m.z, m.facing, m.range, m.arcDeg * DEG, -1);
    }
  }

  // ── 船錨位置 ──

  /** 把錨放到指定位置。k = 1 立即到位，否則逐漸移過去 */
  private put(x: number, y: number, z: number, pitch: number, yaw: number, k = 1): void {
    this.a.set(x, y, z);
    this.spot.lerp(this.a, k);
    this.spotTurn.x += (pitch - this.spotTurn.x) * k;
    this.spotTurn.y += (yaw - this.spotTurn.y) * k;
  }

  /** 插在身前的地面 */
  private plant(depth: number, k: number, tug = 0): void {
    const snap = this.away < 0.05 ? 1 : k;
    this.put(-0.75, SHANK - 0.1 - depth * 0.14 + tug * 0.05, 1.95, -0.25 + tug * 0.08, 0, snap);
    this.away += (1 - this.away) * k;
  }

  private placeAnchor(): void {
    const { anchor, foreR } = this.j;
    anchor.position.copy(this.handAt);
    anchor.rotation.set(this.pose.grip, 0, 0);
    this.cable.visible = false;
    if (this.away < 0.01) return;
    foreR.updateWorldMatrix(true, false);
    this.m.copy(foreR.matrixWorld).invert().multiply(this.root.matrixWorld);
    this.a.copy(this.spot).applyMatrix4(this.m);
    this.q2.setFromRotationMatrix(this.m).multiply(this.q.setFromEuler(this.spotTurn));
    anchor.position.lerp(this.a, this.away);
    anchor.quaternion.slerp(this.q2, this.away);
    this.stretch();
  }

  /** 從手拉到錨環的鎖鏈 */
  private stretch(): void {
    const { anchor, foreR } = this.j;
    this.m.copy(this.root.matrixWorld).invert().multiply(foreR.matrixWorld);
    const from = this.a.copy(this.handAt).applyMatrix4(this.m);
    const to = this.b.set(0, RING, 0).applyQuaternion(anchor.quaternion).add(anchor.position).applyMatrix4(this.m);
    const len = from.distanceTo(to);
    if (len < 1.6) return;
    const n = Math.min(LINKS, Math.ceil(len / 0.3));
    const dx = (to.x - from.x) / n, dy = (to.y - from.y) / n, dz = (to.z - from.z) / n;
    const sag = Math.min(0.5, len * 0.05);
    to.set(dx, dy, dz).normalize();
    this.q.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, to);
    this.q2.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, Math.PI / 2);
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n;
      to.set(from.x + dx * n * u, Math.max(0.08, from.y + dy * n * u - Math.sin(u * Math.PI) * sag), from.z + dz * n * u);
      this.cable.setMatrixAt(i, this.m.compose(to, this.q, this.one));
      this.q.multiply(this.q2);
    }
    this.cable.count = n;
    this.cable.instanceMatrix.needsUpdate = true;
    this.cable.visible = true;
  }

  // ── 姿勢 ──

  protected animate(dt: number): void {
    const { sim, goal, pose, j } = this;
    const k = 1 - Math.exp(-12 * dt);
    Object.assign(goal, REST);
    let snap = k;
    let bright = sim.phase === 2 ? 0.95 : 0.7;
    let hold = false;
    let spinning = false;
    const breath = Math.sin(this.time * 1.8);

    switch (sim.state) {
      case 'intro':
        goal.lean = 0.35 * (1 - clamp01(sim.t - 0.6));
        goal.armL = -0.6;
        goal.outL = 0.4;
        this.surge(dt, sim.t < 1.1, 0.35);
        break;
      case 'stalk': {
        goal.lean = 0.08 + breath * 0.02;
        goal.outL = 0.12 + breath * 0.03;
        goal.armL = -0.15;
        goal.foreL = -0.15;
        goal.pinch = Math.max(0, Math.sin(this.time * 2.3)) * 0.25;
        if (sim.pos.distanceToSquared(sim.prevPos) > 1e-5) this.stride(dt, 5);
        break;
      }
      case 'cast':
        if (sim.marks.length) {
          snap = this.castPose(dt, k);
          hold = this.holding;
          spinning = this.spinning;
          bright = 1;
        }
        break;
      case 'recover':
        goal.lean = 0.25;
        if (sim.move !== 'claw' && sim.t < 0.55) {
          // 錨插進地面，深度看得出來還差幾次
          this.reach();
          this.plant(sim.gauge, k);
          hold = true;
        } else goal.twist = sim.move === 'claw' && sim.t < 0.3 ? -0.8 : 0;
        break;
      case 'open': {
        // 用力拔卻拔不出來
        const tug = Math.max(0, Math.sin(sim.t * 7));
        this.reach();
        goal.armL = -1.15;
        goal.outL = -0.35;
        goal.foreL = -0.3;
        goal.lean = 0.5 - tug * 0.35;
        goal.nod = 0.25;
        goal.legL = 0.25;
        goal.legR = -0.3;
        const free = clamp01((sim.t - sim.cfg.openTime + 0.35) / 0.35);
        this.plant(3 * (1 - free), k, tug);
        hold = free < 0.6;
        bright = 0.75 + 0.35 * Math.sin(this.time * 9);
        break;
      }
      case 'broken':
        this.slump();
        goal.lean = 0.62 + breath * 0.03;
        this.plant(3, k);
        hold = true;
        bright = 0.75 + 0.35 * Math.sin(this.time * 9);
        break;
      case 'phase':
        goal.lean = -0.25;
        goal.nod = -0.4;
        goal.armL = -0.5;
        goal.armR = -0.35;
        goal.outL = 1.6;
        goal.outR = 1.2;
        goal.pinch = 0.6;
        goal.cape = 0.5;
        goal.twist = Math.sin(this.time * 30) * 0.03;
        this.surge(dt, sim.t < 1.5, 0.35);
        bright = 1.1;
        break;
      case 'dead': {
        const u = clamp01(sim.t / 0.9);
        this.slump();
        goal.lean = 0.5 + u * 0.45;
        goal.roll = u * 0.3;
        goal.nod = 0.5;
        this.plant(3, k);
        hold = true;
        bright = 0.7 * (1 - u) + 0.1;
        break;
      }
    }
    if (!hold) this.away *= 1 - k;
    // 迴旋結束或被打斷時，順勢轉回正面
    if (!spinning) this.spin = angleDiff(this.spin, 0) * (1 - k);

    for (const key of KEYS) pose[key] += (goal[key] - pose[key]) * snap;
    const sway = Math.sin(this.time * 2.4) * 0.05;
    // 讓較低的那隻腳剛好踩在地上（髖軸比大腿軸高 0.05）
    j.hips.position.y = 0.05 + Math.max(legReach(pose.legL, pose.shinL), legReach(pose.legR, pose.shinR));
    j.hips.rotation.y = this.spin;
    j.legL.rotation.x = pose.legL;
    j.shinL.rotation.x = pose.shinL;
    j.legR.rotation.x = pose.legR;
    j.shinR.rotation.x = pose.shinR;
    j.torso.rotation.set(pose.lean, pose.twist, pose.roll);
    j.torso.scale.y = 1 + breath * 0.008;
    j.head.rotation.set(pose.nod - pose.lean * 0.5, pose.look - pose.twist * 0.6, 0);
    j.beard.rotation.set(-pose.lean * 0.4 + sway, 0, sway * 1.5);
    j.armR.rotation.set(pose.armR, 0, -pose.outR);
    j.foreR.rotation.x = pose.foreR;
    j.armL.rotation.set(pose.armL, 0, pose.outL);
    j.foreL.rotation.x = pose.foreL;
    j.pincer.rotation.y = pose.pinch;
    // 披風隨前傾與步伐擺動；鎖鏈保持下垂
    j.cape.rotation.set(Math.max(0, -pose.lean, pose.cape + sway * 0.6), 0, sway * 0.4);
    j.hem.rotation.x = Math.max(-0.1, pose.hem + pose.cape * 0.5 + Math.sin(this.time * 2.4 - 1) * 0.08);
    j.chain.rotation.x = -(pose.lean + pose.armR + pose.foreR) + sway;
    j.links.rotation.x = sway * 2;

    this.placeAnchor();

    this.bloom += ((sim.phase === 2 || sim.state === 'phase' ? 1.3 : 0.75) - this.bloom) * (1 - Math.exp(-3 * dt));
    j.reef.scale.setScalar(this.bloom + (sim.phase === 2 ? breath * 0.03 : 0));
    this.glow.color.setScalar(bright);
    this.charge += (sim.gauge / HARBOR.stuckAt - this.charge) * k;
    const lit = sim.state === 'dead' ? 0.1 : 0.25 + this.charge * 0.7 + (sim.coreOpen ? 0.25 * Math.sin(this.time * 9) : 0);
    this.runes.color.setScalar(lit);
    this.flow(dt);
    this.bossFx.update(dt);
    this.swing.update(dt);
  }

  private holding = false;
  private spinning = false;

  /** 出招姿勢；回傳這一幀的跟隨速度 */
  private castPose(dt: number, k: number): number {
    const { sim, goal } = this;
    const { marks, t } = sim;
    const at = marks[0].at;
    const last = marks[marks.length - 1].at;
    const fast = Math.min(1, k * 2.4);
    this.holding = this.spinning = false;
    switch (sim.move) {
      case 'smash': {
        const launch = clamp01((t - at + 0.14) / 0.24);
        if (launch <= 0) {
          goal.armR = -2.75;
          goal.foreR = -0.25;
          goal.lean = -0.22;
          goal.twist = 0.25;
          goal.armL = -0.7;
          goal.outL = 0.4;
          goal.legL = -0.25;
          goal.legR = 0.2;
          return k;
        }
        this.reach();
        goal.lean = 0.45;
        goal.cape = 0.45;
        // 沿直線飛出，被鎖鏈一扯彈高，再砸在落點
        const land = marks[Math.min(1, marks.length - 1)];
        const c = Math.cos(this.root.rotation.y), s = Math.sin(this.root.rotation.y);
        const dx = land.x - this.root.position.x, dz = land.z - this.root.position.z;
        const hop = clamp01((t - at - 0.1) / Math.max(0.01, land.at - at - 0.1));
        const up = Math.sin(hop * Math.PI) * 2.4;
        const depth = hop >= 1 ? 0.45 : 0.1;
        this.put(dx * c - dz * s, SHANK * 0.9 - depth + up, dx * s + dz * c, -1.2 + 0.75 * hop, 0);
        this.away = launch;
        this.holding = true;
        return fast;
      }
      case 'chain': {
        const u = clamp01((t - at + 0.55) / 0.75);
        goal.outR = 1.35;
        goal.outL = 0.7;
        goal.cape = 0.7;
        if (u <= 0) {
          goal.twist = -0.8;
          goal.armR = 0.3;
          return k;
        }
        if (u < 1) {
          const angle = u * u * (3 - 2 * u) * Math.PI * 2;
          const r = 1.7 + Math.sin(u * Math.PI) * 4.2;
          const yaw = angle - Math.PI / 2;
          this.spin = angle;
          this.spinning = this.holding = true;
          this.put(Math.sin(yaw) * r, 1, Math.cos(yaw) * r, -1.5, yaw);
          this.away = Math.min(1, u * 6, (1 - u) * 6);
          return fast;
        }
        this.spin = 0;
        if (marks.length < 2) return k;
        // 收鏈後砸在腳邊
        if (t < last - 0.14) {
          goal.outR = 0;
          goal.armR = -2.7;
          goal.lean = -0.2;
          return k;
        }
        this.reach();
        goal.outR = 0;
        goal.lean = 0.5;
        this.plant(2, fast);
        this.holding = true;
        return fast;
      }
      case 'ram': {
        let run = false;
        for (const m of marks) run ||= t >= m.at - HARBOR.ram.before && t <= m.at + HARBOR.ram.after;
        // 錨爪朝前，像攻城槌
        goal.armR = -0.75;
        goal.foreR = -0.35;
        goal.grip = -0.6;
        goal.armL = 0.5;
        goal.outL = 0.35;
        if (!run) {
          goal.lean = -0.18;
          goal.legL = -0.35;
          goal.legR = 0.3;
          return k;
        }
        goal.lean = 0.5;
        goal.cape = 0.95;
        goal.hem = 0.3;
        this.stride(dt, 16);
        return fast;
      }
      case 'tide':
        goal.armL = -2.7;
        goal.outL = 0.35 + Math.sin(t * 5) * 0.25;
        goal.pinch = 0.6;
        goal.nod = -0.2;
        goal.cape = 0.35;
        if (t < at - 0.2) {
          goal.armR = -1.5;
          goal.lean = -0.2;
          return k;
        }
        this.reach();
        goal.lean = 0.12;
        this.plant(sim.gauge + 1, fast);
        this.holding = true;
        return k;
      case 'claw': {
        goal.armL = -1.0;
        goal.outL = 1.1;
        goal.foreL = -0.2;
        if (t < at - 0.08) {
          goal.twist = 1.05;
          goal.pinch = 0.7;
          return k;
        }
        goal.twist = -1.1;
        if (marks.length > 1 && t > at + 0.2) {
          goal.twist = -0.6;
          goal.pinch = 0.6;
          // 順勢再轉一圈掃過背後
          const u = clamp01((t - last + 0.25) / 0.45);
          if (u > 0 && u < 1) {
            this.spin = -u * u * (3 - 2 * u) * Math.PI * 2;
            this.spinning = true;
          } else this.spin = 0;
        }
        return fast;
      }
    }
  }

  /** 右手往前按住插在地上的錨 */
  private reach(): void {
    this.goal.armR = -1.2;
    this.goal.foreR = 0.15;
    this.goal.outR = -0.15;
  }

  /** 雙腿一軟，身體往下沉 */
  private slump(): void {
    const { goal } = this;
    goal.legL = -1.05;
    goal.shinL = 1.05;
    goal.legR = -0.9;
    goal.shinR = 0.9;
    goal.nod = 0.45;
    goal.armL = -0.55;
    goal.armR = -0.95;
    goal.pinch = 0.15;
  }

  /** 步伐；船錨拖在身後 */
  private stride(dt: number, speed: number): void {
    const { goal } = this;
    this.walkT += dt * speed;
    const s = Math.sin(this.walkT), c = Math.cos(this.walkT);
    goal.legL = s * 0.5;
    goal.legR = -s * 0.5;
    goal.shinL = Math.max(0, c) * 0.6;
    goal.shinR = Math.max(0, -c) * 0.6;
    goal.roll = s * 0.05;
    if (this.sim.state !== 'stalk') return;
    goal.armL = s * 0.25;
    goal.armR = 0.15;
    goal.grip = 0.42;
    goal.cape = 0.12;
  }

  // ── 海水特效 ──

  /** 每隔一段時間從腳下湧出一圈海水 */
  private surge(dt: number, on: boolean, gap: number): void {
    this.surgeT -= dt;
    if (!on || this.surgeT > 0) return;
    this.surgeT = gap;
    this.ring(this.root.position.x, this.root.position.z, 1, 5);
  }

  private flow(dt: number): void {
    for (const s of this.rings) {
      if (!this.advance(s, dt)) continue;
      const u = s.t / s.life;
      s.mesh.scale.setScalar(s.from + (s.to - s.from) * (1 - (1 - u) * (1 - u)));
      s.mat.opacity = 0.7 * (1 - u);
    }
    for (const s of this.waves) {
      if (!this.advance(s, dt)) continue;
      const u = s.t / s.life;
      s.mesh.scale.y = Math.max(0.01, Math.sin(Math.sqrt(u) * Math.PI) * s.to);
      s.mat.opacity = 0.5 * (1 - u);
    }
  }

  private advance(s: Splash, dt: number): boolean {
    if (!s.mesh.visible) return false;
    s.t += dt;
    s.mesh.visible = s.t < s.life;
    return s.mesh.visible;
  }
}
