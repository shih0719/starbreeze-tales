import * as THREE from 'three';
import { DEG } from '../../combat/shapes';
import { ArcSwing, BossFx } from '../../render/bossFx';
import type { Mark } from '../../sim/bosses/mapBoss';
import { ORBIT, type OrbitBossSim } from '../../sim/bosses/orbitBoss';
import type { SimWorld } from '../../sim/world';
import type { Hud } from '../../ui/hud';
import { MapBossView } from './mapBossView';

// 觀星者 阿斯特拉：懸浮的長袍身軀、三道星環、星核與長杖。
// 已校準的星環會轉平發亮；露出弱點時身體降到地面、星環落地。姿勢只依同步過的狀態計算。

/** 畫面會用到的關節，測試用來檢查模型 */
export const ORBIT_JOINTS = [
  'float', 'body', 'robe', 'tail', 'capeL', 'capeR', 'core', 'head', 'halo', 'armL', 'foreL', 'orb', 'armR', 'foreR', 'staff', 'ring1', 'ring2', 'ring3',
] as const;
type Joint = typeof ORBIT_JOINTS[number];

const CYAN = 0x68e8ff;
const VIOLET = 0xc7a0ff;
const RING_Y = 1.75;
const FALL = 0.45;

/** 會淡出的地面特效 */
interface Flash {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  life: number;
  from: number;
  to: number;
}

interface Ring {
  joint: THREE.Object3D;
  mat: THREE.MeshBasicMaterial;
  spin: number;
}

export class OrbitBossView extends MapBossView<OrbitBossSim> {
  private readonly j = {} as Record<Joint, THREE.Object3D>;
  private readonly rings: Ring[] = [];
  private readonly coreMat = this.track(new THREE.MeshBasicMaterial({ vertexColors: true }));
  private readonly bursts: Flash[] = [];
  private readonly beams: Flash[] = [];
  private readonly arc: Flash;
  private readonly stones: THREE.Mesh[] = [];
  private readonly left = new THREE.Vector3();
  private lastT = 0;
  private drift = 0;
  private yaw = 0;
  private wide = 1;
  private squeeze = 0;
  // 光束一輪最多五道；流星每 0.2 秒一顆
  private readonly bossFx = this.track(new BossFx(this.ground, { star: 5, beam: 5 }));
  private readonly swing = this.track(new ArcSwing(this.ground, CYAN));
  private nextBurst = 0;
  private nextStar = 0;
  private nextBeam = 0;

  constructor(scene: THREE.Scene, sim: OrbitBossSim, world: SimWorld, hud: Hud) {
    super(scene, sim, world, hud, 4.2);
    for (const name of ORBIT_JOINTS) this.j[name] = this.rig.joint(name);
    this.glowOf('core', this.coreMat);
    for (const name of ['ring1', 'ring2', 'ring3'] as const) {
      const mat = this.track(new THREE.MeshBasicMaterial({ vertexColors: true }));
      this.glowOf(name, mat);
      // 先自轉再傾斜
      this.j[name].rotation.order = 'ZXY';
      this.rings.push({ joint: this.j[name], mat, spin: 0 });
    }

    const flat = this.track(new THREE.RingGeometry(0.86, 1, 64).rotateX(-Math.PI / 2));
    for (let i = 0; i < 10; i++) this.bursts.push(this.flash(flat, i % 2 ? VIOLET : CYAN));
    const beam = this.track(new THREE.BoxGeometry(1, 0.3, 1).translate(0, 0, 0.5));
    for (let i = 0; i < 5; i++) this.beams.push(this.flash(beam, i % 2 ? VIOLET : CYAN));
    const span = ORBIT.sweep.arcDeg * DEG;
    this.arc = this.flash(this.track(new THREE.RingGeometry(0.45, 1, 48, 1, -Math.PI / 2 - span / 2, span).rotateX(-Math.PI / 2)), CYAN);
    const stone = this.track(new THREE.OctahedronGeometry(0.42));
    for (const color of [CYAN, VIOLET]) {
      const mat = this.track(new THREE.MeshBasicMaterial({ color }));
      for (let i = 0; i < 4; i++) {
        const m = new THREE.Mesh(stone, mat);
        m.visible = false;
        this.stones.push(m);
        this.ground.add(m);
      }
    }
  }

  /** 換掉某個關節的發光材質，讓它能單獨明暗 */
  private glowOf(name: Joint, mat: THREE.Material): void {
    for (const o of this.j[name].children) if (o instanceof THREE.Mesh && o.material === this.glow) o.material = mat;
  }

  private flash(geo: THREE.BufferGeometry, color: number): Flash {
    const mat = this.track(new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.visible = false;
    this.ground.add(mesh);
    return { mesh, mat, age: 0, life: 1, from: 0, to: 1 };
  }

  private play(f: Flash, x: number, y: number, z: number, life: number, from: number, to: number): void {
    f.mesh.position.set(x, y, z);
    f.mesh.visible = true;
    f.age = 0;
    f.life = life;
    f.from = from;
    f.to = to;
  }

  private burst(x: number, z: number, from: number, to: number, life = 0.45): void {
    this.play(this.bursts[this.nextBurst++ % this.bursts.length], x, 0.08, z, life, from, to);
  }

  protected override onMark(m: Mark): void {
    if (m.width !== null) {
      const violet = this.nextBeam % 2 === 1;
      const f = this.beams[this.nextBeam++ % this.beams.length];
      f.mesh.rotation.y = m.facing;
      f.mesh.scale.z = m.range;
      this.play(f, m.x, 0.5, m.z, 0.35, m.width, 0.1);
      this.bossFx.beam(m.x, m.z, m.facing, m.width, m.range, violet ? VIOLET : CYAN);
    } else if (m.arcDeg !== null) {
      this.arc.mesh.rotation.y = m.facing;
      this.play(this.arc, m.x, 0.9, m.z, 0.3, m.range * 0.8, m.range);
      // 身體往右轉（yaw 由正到負），刀光同方向
      this.swing.play(m.x, 0.95, m.z, m.facing, m.range, m.arcDeg * DEG, -1);
    } else {
      this.burst(m.x, m.z, m.inner || 0.3, m.range);
      this.burst(m.x, m.z, m.inner || 0.1, m.range * 0.8 + m.inner * 0.2, 0.6);
      // 外圈攻擊時內圈是安全的，不在中央炸開
      if (!m.inner) this.bossFx.star(m.x, m.z, m.range, this.nextStar++ % 2 ? VIOLET : CYAN);
    }
  }

  private updateFlashes(dt: number): void {
    for (const list of [this.bursts, this.beams]) for (const f of list) this.fade(f, dt);
    this.fade(this.arc, dt);
  }

  private fade(f: Flash, dt: number): void {
    if (!f.mesh.visible) return;
    f.age += dt;
    const u = Math.min(1, f.age / f.life);
    f.mesh.visible = u < 1;
    f.mat.opacity = 0.9 * (1 - u);
    const s = f.from + (f.to - f.from) * (1 - (1 - u) ** 3);
    f.mesh.scale.x = s;
    // 光束只變細，長度不變
    if (!this.beams.includes(f)) f.mesh.scale.z = s;
  }

  /** 流星本體：預警最後一小段從天而降 */
  private updateStones(): void {
    const { sim } = this;
    const on = sim.state === 'cast' && sim.move === 'meteor';
    this.stones.forEach((s, i) => {
      const m = on ? sim.marks[i] : undefined;
      const left = m && !m.inner ? m.at - sim.t : -1;
      s.visible = left > 0 && left < FALL;
      if (!m || !s.visible) return;
      const big = m.range / ORBIT.meteor.radius;
      s.position.set(m.x, 0.4 + left / FALL * 14, m.z);
      s.scale.set(big, big * 2.4, big);
      s.rotation.y = this.time * 8;
    });
  }

  private turn(name: Joint, k: number, x: number, y = 0, z = 0): void {
    const r = this.j[name].rotation;
    r.x += (x - r.x) * k;
    r.y += (y - r.y) * k;
    r.z += (z - r.z) * k;
  }

  protected animate(dt: number): void {
    const { sim, j, time } = this;
    const { state, move, t } = sim;
    const cast = state === 'cast';
    const second = sim.phase === 2 || state === 'phase';
    const down = sim.coreOpen || state === 'dead';
    const slump = down && state !== 'open';

    // 這一招的進度：上一次落下、下一次落下
    let last = 0;
    let next = Infinity;
    let end = 0;
    let strikes = 0;
    if (cast) {
      for (const m of sim.marks) {
        if (m.at <= t) {
          if (m.at > last) strikes++;
          last = Math.max(last, m.at);
        } else next = Math.min(next, m.at);
        end = Math.max(end, m.at);
      }
    }
    const struck = strikes > 0 && t - last < 0.22;
    const wind = next < Infinity ? (t - last) / Math.max(0.01, next - last) : 0;
    const moving = state === 'stalk' && sim.pos.distanceToSquared(sim.prevPos) > 1e-5;
    const k = 1 - Math.exp(-(struck ? 26 : 9) * dt);
    const soft = 1 - Math.exp(-4 * dt);
    this.drift += dt * (second ? 1.7 : 1);

    // 姿勢：預設是漂浮待機，移動時前傾、下襬後飄
    const sway = Math.sin(time * 1.6);
    let y = sway * 0.12;
    let lean = moving ? 0.16 : 0.03 * sway;
    let head = moving ? -0.1 : 0.05 * sway;
    let trail = moving ? 0.3 : 0.06 * sway;
    let armLx = -0.05 * sway, armLz = 0.05, foreL = -0.15;
    let armRx = 0.05 * sway, armRz = -0.05, foreR = 0;
    let staff = 0;
    let yaw = 0;
    let ringY = RING_Y;
    let wide = 1;
    if (state === 'open') {
      // 身體後仰，把星核露出來
      y = -0.42 + Math.sin(time * 5) * 0.02;
      lean = -0.25;
      head = -0.3;
      trail = 0.35;
      armLx = 0.25;
      armLz = 0.65;
      armRz = -0.4;
      staff = 0.2;
    } else if (slump) {
      y = -0.85;
      lean = 0.45;
      head = 0.55;
      trail = 0.7;
      armLx = 0.25;
      foreL = 0.5;
      armRx = 0.2;
      staff = 1.2;
    } else if (state === 'phase' || state === 'intro') {
      const u = Math.min(1, t / sim.cfg.phaseTime);
      y = 0.1 + 0.35 * Math.sin(u * Math.PI);
      lean = -0.18;
      head = -0.25;
      armLx = armRx = -0.5;
      armLz = 1;
      armRz = -1;
      wide = state === 'phase' ? 1 + 0.4 * Math.sin(u * Math.PI) : 0.3 + 0.7 * u;
    } else if (cast && move === 'nova') {
      // 收攏蓄力，落下時雙臂與星環一起張開
      wide = struck ? 1.35 : 1 - 0.14 * wind;
      y = struck ? 0.35 : -0.12 * wind;
      lean = struck ? -0.2 : 0.18 * wind;
      armLz = struck ? 1.15 : -0.12;
      armRz = -armLz;
      foreL = struck ? 0.2 : -0.8 * wind;
    } else if (cast && move === 'beams') {
      // 長杖高舉，放出光束時往下一頓
      y = struck ? -0.1 : 0.25 * wind;
      armRx = struck ? 0.1 : -0.9 * wind;
      foreR = struck ? 0 : -0.3 * wind;
      staff = -armRx - foreR;
      armLz = 0.9;
      foreL = -0.5;
      wide = struck ? 1.2 : 1;
    } else if (cast && move === 'meteor') {
      // 雙手指向天空，星環升到頭上
      y = 0.15;
      lean = -0.12;
      head = -0.4;
      armLx = struck ? -1.4 : -2;
      armLz = 0.25;
      foreL = 0.4;
      armRx = -0.7;
      staff = 0.6;
      ringY = 3.35;
    } else if (cast && move === 'sweep') {
      // 長杖放平，轉動整個身體橫掃；第二擊接著同方向掃過背後
      const side = strikes % 2;
      yaw = strikes === 0 ? 1.2 * wind : -1.2;
      if (sim.marks.length > 1) {
        if (strikes === 1 && !struck) yaw = -1.2 - 0.74 * wind;
        if (strikes === 2) yaw = -4.34;
      }
      lean = 0.12;
      armRz = -0.45;
      armRx = -0.2;
      foreR = 0.1;
      staff = 1.45;
      armLz = side ? 0.9 : 0.5;
      trail = 0.35;
      ringY = 1.15;
    }

    // 身體轉過一圈後取等價角度，回正時走近路
    if (yaw === 0 && this.yaw < -Math.PI) this.yaw += Math.PI * 2;
    this.yaw += (yaw - this.yaw) * k;
    j.float.position.y += (y - j.float.position.y) * (down ? soft * 1.6 : soft);
    const br = j.body.rotation;
    br.x += (lean - br.x) * k;
    br.y = this.yaw;
    this.turn('robe', soft, trail * 0.7);
    this.turn('tail', soft, trail + 0.05 * Math.sin(time * 2.3), 0, 0.08 * Math.sin(time * 1.9));
    const flap = (moving ? 0.35 : 0.08) + (slump ? 0.2 : 0) + 0.06 * Math.sin(time * 2.1);
    const spread = state === 'phase' || (cast && struck) ? 0.45 : 0.08;
    this.turn('capeL', soft, flap, 0, spread);
    this.turn('capeR', soft, flap + 0.03 * sway, 0, -spread);
    this.turn('head', k, head, down ? 0 : 0.12 * Math.sin(time * 0.7));
    this.turn('armL', k, armLx, 0, armLz);
    this.turn('foreL', k, foreL);
    this.turn('armR', k, armRx, 0, armRz);
    this.turn('foreR', k, foreR);
    this.turn('staff', k, staff);
    j.halo.rotation.z += dt * (down ? 0 : (second ? 1.2 : 0.5) * (1 + wind * 4));
    j.orb.rotation.y += dt * (down ? 0.3 : 2);
    j.orb.position.y = 0.36 + (down ? -0.12 : 0.05 * Math.sin(time * 2.6));

    this.wide += (wide - this.wide) * k;
    this.updateRings(dt, k, soft, down, second, ringY, cast ? Math.min(1, t / Math.max(0.01, end)) : 0, wind);

    // 星核：平常黯淡，露出弱點時放大脈動
    const pulse = 0.5 + 0.5 * Math.sin(time * 9);
    const dead = state === 'dead';
    const coreSize = dead ? 0.6 : sim.coreOpen ? 1.7 + pulse * 0.25 : 1 + wind * 0.15;
    j.core.scale.setScalar(j.core.scale.x + (coreSize - j.core.scale.x) * k);
    const light = dead ? 0.2 : sim.coreOpen ? 1 + pulse * 0.4 : 0.55 + wind * 0.4;
    this.coreMat.color.setRGB(light * (second ? 1.5 : 1), light * (second ? 0.8 : 1), light);
    const eyes = down ? 0.3 : 1 + wind * 0.25;
    this.glow.color.setRGB(eyes * (second ? 1.3 : 1), eyes * (second ? 0.82 : 1), eyes);

    this.updateBlink(cast && move === 'sweep', t);
    j.float.scale.set(1 - 0.94 * this.squeeze, 1 + 0.45 * this.squeeze, 1 - 0.94 * this.squeeze);
    this.updateFlashes(dt);
    this.bossFx.update(dt);
    this.swing.update(dt);
    this.updateStones();
    this.lastT = t;
  }

  private updateRings(dt: number, k: number, soft: number, down: boolean, second: boolean, height: number, progress: number, wind: number): void {
    const { sim } = this;
    // 星環壓低時傾斜較小，才不會插進地面
    const wild = (second ? 0.42 : 0.3) * (height < RING_Y ? 0.5 : 1);
    for (let i = 0; i < this.rings.length; i++) {
      const { joint, mat } = this.rings[i];
      const r = joint.rotation;
      // 1 = 已校準；正在校準的那一道隨出招進度轉平
      const set = down ? 0 : i < sim.gauge ? 1 : i === sim.gauge ? progress * progress : 0;
      let tx = (1 - set) * wild * Math.sin(this.drift * 0.7 + i * 2.1) + set * 0.08;
      let tz = (1 - set) * wild * Math.cos(this.drift * 0.55 + i * 1.7);
      let y = height;
      if (down) {
        // 落地後靜止，外圈在最下面
        tx = 0.05 * (i - 1);
        tz = 0.04;
        y = 0.3 + 0.14 * (2 - i) - this.j.float.position.y;
      } else this.rings[i].spin += dt * (i % 2 ? -1 : 1) * (0.55 + 0.15 * i) * (second ? 1.7 : 1) * (sim.state === 'phase' ? 7 : 1 + wind * 4);
      const rate = down ? soft * 1.8 : soft;
      r.x += (tx - r.x) * rate;
      r.z += (tz - r.z) * rate;
      r.y = this.rings[i].spin;
      joint.position.y += (y - joint.position.y) * rate;
      joint.scale.setScalar(joint.scale.x + (this.wide - joint.scale.x) * k);
      const glow = down ? 0.25 : 0.4 + set * (0.85 + 0.15 * Math.sin(this.time * 6 + i));
      mat.color.setScalar(glow);
    }
  }

  /** 瞬移：縮成一道光再展開，兩端各留一圈光 */
  private updateBlink(active: boolean, t: number): void {
    const { blink } = ORBIT.sweep;
    this.squeeze = !active ? 0 : t < blink ? Math.max(0, 1 - (blink - t) / 0.15) : Math.max(0, 1 - (t - blink) / 0.2);
    if (!active) return;
    if (t < blink) this.left.copy(this.root.position);
    else if (this.lastT < blink) {
      this.burst(this.left.x, this.left.z, 0.4, 2);
      this.burst(this.sim.pos.x, this.sim.pos.z, 2, 0.4);
    }
  }
}
