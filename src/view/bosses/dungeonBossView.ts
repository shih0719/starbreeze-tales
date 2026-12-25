import * as THREE from 'three';
import { LAMPS, LEAP, type DungeonBossSim } from '../../sim/bosses/dungeonBoss';
import { BossFx } from '../../render/bossFx';
import type { Mark } from '../../sim/bosses/mapBoss';
import type { SimWorld } from '../../sim/world';
import type { Hud } from '../../ui/hud';
import { MapBossView } from './mapBossView';

// 沉星墓衛 諾克斯：石棺騎士。右手墓鎚、左手墓碑大盾，身後三盞墓燈。
// 胸前的棺門平常緊閉，墓燈全滅後打開，露出棺中的星核。

export const DUNGEON_JOINTS = [
  'pelvis', 'legL', 'shinL', 'footL', 'legR', 'shinR', 'footR', 'torso', 'doorL', 'doorR', 'core', 'cape', 'head', 'eyes', 'armL', 'shield', 'armR', 'foreR', 'hammer',
  'lamps', 'lamp1', 'lamp2', 'lamp3', 'flame1', 'flame2', 'flame3',
] as const;
type Joint = typeof DUNGEON_JOINTS[number];

/**
 * 姿勢的數值，全部為 0 時是模型的原始站姿。角度往前為負（手臂抬起）、軀幹前傾為正。
 * drop 是骨盆下沉；step、up 是腳掌往前與抬起的距離，腿的彎曲由此推算；shield 是盾面相對地面的傾斜
 */
export const REST = {
  drop: 0, lean: 0, twist: 0, spin: 0, head: 0,
  armRX: 0, armRZ: 0, fore: 0, hammer: 0,
  armLX: 0, armLY: 0, armLZ: 0, shield: 0,
  stepL: 0, stepR: 0, upL: 0, upR: 0,
  door: 0, lampOut: 0,
};
export type Pose = typeof REST;
const KEYS = Object.keys(REST) as (keyof Pose)[];
const pose = (p: Partial<Pose>): Partial<Pose> => p;

/** 各招的預備與出手。鎚柄相對地面的角度 = lean + armRX + fore + hammer */
export const POSES = {
  slamUp: pose({ drop: 0.12, lean: -0.18, twist: -0.3, armRX: -2.5, hammer: 1.9, armLX: 0.1, armLZ: 0.35, stepL: 0.3, stepR: -0.25, lampOut: 0.6 }),
  slamHit: pose({ drop: 0.3, lean: 0.4, twist: 0.25, armRX: -1.15, hammer: 2.75, armLX: 0.1, armLZ: 0.5, stepL: 0.5, stepR: -0.25 }),
  dragUp: pose({ drop: 0.22, lean: 0.12, twist: -0.85, armRX: 0.75, armRZ: -0.4, hammer: -1.9, stepL: 0.4, stepR: -0.25, lampOut: 0.4 }),
  dragHit: pose({ drop: 0.28, lean: 0.35, twist: 0.6, armRX: -1.05, armRZ: -0.15, hammer: 2.65, armLX: 0.1, armLZ: 0.4, stepL: 0.45, stepR: -0.25 }),
  callUp: pose({ lean: -0.12, head: -0.35, armRX: -2.7, armRZ: -0.2, hammer: 2.7, armLX: -0.15, armLZ: 0.2, lampOut: 0.5 }),
  callHit: pose({ drop: 0.06, lean: -0.02, head: -0.2, armRX: -2.3, armRZ: -0.2, hammer: 2.2, armLX: -0.15, armLZ: 0.2, lampOut: 0.9 }),
  ringUp: pose({ drop: 0.02, lean: -0.2, armRX: 0.3, armRZ: -0.4, armLX: -0.95, shield: -0.15, stepL: 0.15, stepR: -0.1, lampOut: 0.2 }),
  ringHit: pose({ drop: 0.38, lean: 0.25, armRX: -0.1, armRZ: -0.5, armLX: -0.15, stepL: 0.4, stepR: -0.25, lampOut: 0.6 }),
  crouch: pose({ drop: 0.45, lean: 0.4, armRX: 0.2, armRZ: -0.2, hammer: 0.6, armLX: -0.1, armLZ: 0.3, stepL: 0.2, stepR: -0.2 }),
  air: pose({ lean: 0.1, armRX: -2.6, hammer: 1.9, armLX: 0.2, armLZ: 0.6, stepL: 0.35, stepR: -0.25, upL: 0.4, upR: 0.25, shield: -0.3 }),
  phase: pose({ drop: 0.08, lean: -0.22, head: -0.4, armRX: -2.7, armRZ: -0.45, hammer: 2.9, armLX: -0.3, armLY: 0.5, armLZ: 0.6, stepL: 0.2, stepR: -0.2, lampOut: 0.8 }),
  open: pose({ drop: 0.35, lean: 0.12, head: 0.45, armRX: 0.05, armRZ: -0.3, hammer: 0.1, armLX: -0.05, armLY: 0.5, armLZ: 0.45, shield: 0.2, stepL: 0.35, stepR: -0.25, door: 1 }),
  broken: pose({ drop: 0.6, lean: 0.35, head: 0.6, armRX: -0.2, armRZ: -0.35, hammer: 0.9, armLX: 0.1, armLY: 0.3, armLZ: 0.6, shield: 0.25, stepL: 0.4, stepR: 0.02, door: 1 }),
  dead: pose({ drop: 0.6, lean: 0.6, head: 0.7, armRX: -0.75, armRZ: -0.4, hammer: 1.4, armLX: -0.3, armLY: 0.3, armLZ: 0.5, shield: 0.4, stepL: 0.4, stepR: 0.02, door: 1 }),
};

/** 大腿、小腿的長度，與髖到踝的站立高度 */
const THIGH = 0.53;
const SHIN = 0.56;
const LEG = THIGH + SHIN;
/** 盾的握把到盾底的高度 */
const SHIELD_DROP = 1.52;
const hand = new THREE.Vector3();
const slide = new THREE.Vector3();
const turn = new THREE.Quaternion();

/** 依腳掌位置推算髖、膝、踝的角度，腳底保持水平 */
function bendLeg(leg: THREE.Object3D, shin: THREE.Object3D, foot: THREE.Object3D, height: number, step: number): void {
  const d = Math.max(0.3, Math.min(LEG - 0.001, Math.hypot(height, step)));
  const hip = Math.acos((THIGH * THIGH + d * d - SHIN * SHIN) / (2 * THIGH * d));
  const knee = Math.acos((THIGH * THIGH + SHIN * SHIN - d * d) / (2 * THIGH * SHIN));
  leg.rotation.x = -Math.atan2(step, height) - hip;
  shin.rotation.x = Math.PI - knee;
  foot.rotation.x = -leg.rotation.x - shin.rotation.x;
}

/** 把姿勢套到關節上；lift 為騰空高度，root 為地面的參考 */
export function applyPose(j: Record<Joint, THREE.Object3D>, now: Pose, home: { pelvisY: number; shield: THREE.Vector3 }, lift: number, root: THREE.Object3D): void {
  j.pelvis.position.y = home.pelvisY - now.drop + lift;
  j.pelvis.rotation.y = now.spin;
  j.torso.rotation.set(now.lean, now.twist, 0);
  j.head.rotation.x = now.head;
  j.armR.rotation.set(now.armRX, 0, now.armRZ);
  j.foreR.rotation.x = now.fore;
  j.hammer.rotation.x = now.hammer;
  j.armL.rotation.set(now.armLX, now.armLY, now.armLZ, 'YXZ');
  bendLeg(j.legL, j.shinL, j.footL, LEG - now.drop - now.upL, now.stepL);
  bendLeg(j.legR, j.shinR, j.footR, LEG - now.drop - now.upR, now.stepR);
  j.doorL.rotation.y = now.door * 2;
  j.doorR.rotation.y = -now.door * 2;
  // 盾面維持直立；盾底碰到地面時整面往上滑，不會插進地板
  j.shield.position.copy(home.shield);
  j.shield.rotation.set(now.shield - now.lean - now.armLX, 0, -now.armLZ);
  j.shield.getWorldPosition(hand);
  root.worldToLocal(hand);
  const sink = SHIELD_DROP * Math.cos(now.shield) + 0.14 - hand.y;
  if (sink > 0) j.shield.position.add(slide.set(0, sink, 0).applyQuaternion(turn.setFromEuler(j.torso.rotation).invert()).applyQuaternion(turn.setFromEuler(j.armL.rotation).invert()));
}

const CYAN = 0x7df0f2;
/** 墓磚揚起的灰塵 */
const DUST = 0x9db7c9;
/** 出手姿勢維持多久 */
const HOLD = 0.3;
const LEAP_HEIGHT = 3.2;
const FX_COUNT = 16;
const STAR_COUNT = 12;
const STAR_FALL = 0.5;

interface GroundFx {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  t: number;
  life: number;
  lane: boolean;
  /** 圓圈擴散的起點與終點半徑；直線為寬與長 */
  a: number;
  b: number;
}

/** 地面裂縫：沿 +Z 長度 1、寬 1 的鋸齒帶 */
function crackGeometry(): THREE.BufferGeometry {
  const n = 14;
  const pos: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= n; i++) {
    const x = i === 0 ? 0 : (i % 2 ? 0.2 : -0.2) * (1 + (i % 3) * 0.25);
    const w = i === n ? 0.02 : 0.1 + (i % 3) * 0.05;
    pos.push(x - w, 0, i / n, x + w, 0, i / n);
    if (i < n) index.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  return g;
}

export class DungeonBossView extends MapBossView<DungeonBossSim> {
  private readonly j = {} as Record<Joint, THREE.Object3D>;
  private readonly lamps: THREE.Object3D[];
  private readonly flames: THREE.Object3D[];
  private readonly lampHome: THREE.Vector3[];
  private readonly lampBase = this.rig.joint('lamps').position.y;
  private readonly lit = [0, 0, 0];
  private readonly home: { pelvisY: number; shield: THREE.Vector3 };
  private readonly now: Pose = { ...REST };
  private readonly goal: Pose = { ...REST };
  private readonly fx: GroundFx[] = [];
  private readonly falling: THREE.Mesh[] = [];
  private readonly ringGeo = this.track(new THREE.RingGeometry(0.86, 1, 48).rotateX(-Math.PI / 2));
  private readonly crackGeo = this.track(crackGeometry());
  // 裂痕最多同時五條、每條兩段；落星每 0.25 秒一顆
  private readonly bossFx = this.track(new BossFx(this.ground, { dust: 5, fissure: 10 }));
  private nextFx = 0;
  private walkT = 0;
  private eye = 1;

  constructor(scene: THREE.Scene, sim: DungeonBossSim, world: SimWorld, hud: Hud) {
    super(scene, sim, world, hud, 4.7);
    for (const name of DUNGEON_JOINTS) this.j[name] = this.rig.joint(name);
    const { j } = this;
    this.lamps = [j.lamp1, j.lamp2, j.lamp3];
    this.flames = [j.flame1, j.flame2, j.flame3];
    this.lampHome = this.lamps.map((l) => l.position.clone());
    this.home = { pelvisY: j.pelvis.position.y, shield: j.shield.position.clone() };

    for (let i = 0; i < FX_COUNT; i++) {
      const mat = this.track(new THREE.MeshBasicMaterial({ color: CYAN, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
      const mesh = new THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>(this.ringGeo, mat);
      mesh.visible = false;
      this.ground.add(mesh);
      this.fx.push({ mesh, t: 0, life: 1, lane: false, a: 0, b: 1 });
    }
    const starGeo = this.track(new THREE.OctahedronGeometry(0.42).scale(1, 2.2, 1));
    const starMat = this.track(new THREE.MeshBasicMaterial({ color: CYAN }));
    for (let i = 0; i < STAR_COUNT; i++) {
      const star = new THREE.Mesh(starGeo, starMat);
      star.visible = false;
      this.ground.add(star);
      this.falling.push(star);
    }
  }

  protected animate(dt: number): void {
    const { sim } = this;
    const walking = sim.state === 'stalk' && sim.pos.distanceToSquared(sim.prevPos) > 1e-5;
    if (walking) this.walkT += dt;
    Object.assign(this.goal, REST);
    const speed = this.aim(walking);
    const k = 1 - Math.exp(-speed * dt);
    for (const key of KEYS) this.now[key] += (this.goal[key] - this.now[key]) * k;
    this.applyRig();
    this.updateLamps(dt);
    this.updateStars();
    this.updateFx(dt);
    this.bossFx.update(dt);
  }

  /** 依狀態決定目標姿勢，回傳靠過去的速度 */
  private aim(walking: boolean): number {
    const { sim, goal } = this;
    switch (sim.state) {
      case 'cast':
        return this.aimCast();
      case 'recover':
        // 剛出完手，先停在最後的姿勢再收招
        if (sim.t < 0.3) {
          Object.assign(goal, this.hitPose());
          if (sim.move === 'slam' && sim.phase === 2) goal.spin = Math.PI;
          return 14;
        }
        return 5;
      case 'phase':
        Object.assign(goal, POSES.phase);
        goal.twist = Math.sin(this.time * 34) * 0.03;
        return 8;
      case 'open':
        Object.assign(goal, POSES.open);
        goal.lean += Math.sin(this.time * 3) * 0.05;
        return 7;
      case 'broken':
        Object.assign(goal, POSES.broken);
        goal.lean += Math.sin(this.time * 4) * 0.03;
        return 11;
      case 'dead':
        Object.assign(goal, POSES.dead);
        return 5;
    }
    if (walking) {
      const s = Math.sin(this.walkT * 5);
      const c = Math.cos(this.walkT * 5);
      goal.stepL = s * 0.38;
      goal.stepR = -s * 0.38;
      goal.upL = Math.max(0, c) * 0.2;
      goal.upR = Math.max(0, -c) * 0.2;
      goal.drop = 0.05 + Math.abs(s) * 0.04;
      goal.twist = s * 0.07;
      goal.lean = 0.08;
      goal.armRX = s * 0.14;
      goal.armLX = -s * 0.05;
    } else {
      const s = Math.sin(this.time * 1.8);
      goal.drop = 0.02 + s * 0.02;
      goal.lean = s * 0.02;
      goal.head = -s * 0.03;
      goal.armLX = s * 0.025;
    }
    return 10;
  }

  private hitPose(): Partial<Pose> {
    switch (this.sim.move) {
      case 'fissure': return POSES.dragHit;
      case 'stars': return POSES.callHit;
      case 'ring': return POSES.ringHit;
      default: return POSES.slamHit;
    }
  }

  private aimCast(): number {
    const { sim, goal } = this;
    const { t, marks, move } = sim;
    // 上一次與下一次落下的時間；標記已依時間排序
    let prev = -1;
    let next = -1;
    for (const m of marks) {
      if (m.at <= t) prev = m.at;
      else {
        next = m.at;
        break;
      }
    }
    const hold = move === 'stars' ? 0.12 : HOLD;
    const hitting = prev >= 0 && (next < 0 || t - prev < hold);
    // 二階段重砸：第二下轉身砸背後
    if (move === 'slam' && prev >= 0 && !(next >= 0 && t - prev < HOLD) && marks[marks.length - 1].at > marks[0].at) goal.spin = Math.PI;
    if (hitting) {
      Object.assign(goal, this.hitPose());
      return 26;
    }
    if (move === 'slam') Object.assign(goal, POSES.slamUp);
    else if (move === 'fissure') Object.assign(goal, POSES.dragUp);
    else if (move === 'stars') Object.assign(goal, POSES.callUp);
    else if (move === 'ring') Object.assign(goal, POSES.ringUp);
    else if (prev < 0) Object.assign(goal, t < LEAP.start ? POSES.crouch : t < LEAP.land - 0.12 ? POSES.air : POSES.slamHit);
    else Object.assign(goal, POSES.slamHit);
    return prev >= 0 || move === 'leap' ? 16 : 9;
  }

  private applyRig(): void {
    const { j, now, sim } = this;
    const air = sim.state === 'cast' && sim.move === 'leap' ? Math.max(0, Math.min(1, (sim.t - LEAP.start) / (LEAP.land - LEAP.start))) : 0;
    const lift = Math.sin(air * Math.PI) * LEAP_HEIGHT;
    applyPose(j, now, this.home, lift, this.root);
    j.lamps.rotation.y = now.spin + Math.sin(this.time * 0.7) * 0.12;
    j.lamps.position.y = this.lampBase + lift;
    j.cape.rotation.x = 0.06 + Math.sin(this.time * 2.1) * 0.03 + Math.max(0, now.lean) * 0.3 + lift * 0.12;
    // 星核與眼睛
    j.core.rotation.y = this.time * 1.5;
    j.core.scale.setScalar(1 + now.door * (0.45 + Math.sin(this.time * 9) * 0.15));
  }

  private updateLamps(dt: number): void {
    const { sim, j } = this;
    const k = 1 - Math.exp(-9 * dt);
    const fury = sim.phase === 2 || sim.state === 'phase' ? 1.35 : 1;
    for (let i = 0; i < LAMPS; i++) {
      // 從最後一盞開始熄滅
      this.lit[i] += ((i < sim.gauge ? 1 : 0) - this.lit[i]) * k;
      const on = this.lit[i];
      const flicker = 1 + Math.sin(this.time * 11 + i * 2.1) * 0.1;
      this.flames[i].scale.set(Math.max(0.01, on * fury), Math.max(0.01, on * fury * flicker), Math.max(0.01, on * fury));
      const home = this.lampHome[i];
      const lamp = this.lamps[i];
      const out = 1 + this.now.lampOut * 0.4;
      const fall = sim.state === 'dead' ? Math.min(home.y + this.lampBase - 0.45, sim.t * sim.t * 5) : 0;
      lamp.position.set(home.x * out, home.y + Math.sin(this.time * 1.6 + i * 2) * 0.09 - (1 - on) * 0.35 - fall, home.z * out);
      lamp.rotation.z = (1 - on) * (i - 1 || 0.6) * 0.35 + Math.sin(this.time * 1.3 + i) * 0.05;
    }
    const eye = sim.state === 'dead' || sim.state === 'broken' ? 0.05 : sim.state === 'open' ? 0.35 : fury;
    this.eye += (eye - this.eye) * k;
    j.eyes.scale.set(1, this.eye, 1);
  }

  /** 沉星：落下前從高空墜到標記中央 */
  private updateStars(): void {
    const { sim } = this;
    const on = sim.state === 'cast' && sim.move === 'stars';
    for (let i = 0; i < STAR_COUNT; i++) {
      const star = this.falling[i];
      const m = on ? sim.marks[i] : undefined;
      const left = m ? m.at - sim.t : -1;
      star.visible = left > 0 && left < STAR_FALL;
      if (!star.visible) continue;
      star.position.set(m!.x + left * 5, 0.6 + left * 24, m!.z);
      star.rotation.y = this.time * 8;
    }
  }

  protected override onMark(m: Mark): void {
    if (m.width !== null) {
      this.play(m.x, m.z, m.facing, true, m.width, m.range, 0.75);
      this.bossFx.fissure(m.x, m.z, m.facing, m.width, m.range, CYAN);
      return;
    }
    if (m.arcDeg !== null) {
      // 鎚頭落點
      const x = m.x + Math.sin(m.facing) * 2.6;
      const z = m.z + Math.cos(m.facing) * 2.6;
      this.play(x, z, 0, false, 0.4, 2.2, 0.45);
      this.bossFx.dust(x, z, 2.6, DUST);
      return;
    }
    this.play(m.x, m.z, 0, false, m.inner || 0.3, m.range, 0.45);
    // 外圈攻擊時內圈是安全的，不在中央揚塵
    if (!m.inner) this.bossFx.dust(m.x, m.z, m.range, DUST);
  }

  private play(x: number, z: number, facing: number, lane: boolean, a: number, b: number, life: number): void {
    const f = this.fx[this.nextFx];
    this.nextFx = (this.nextFx + 1) % FX_COUNT;
    f.mesh.geometry = lane ? this.crackGeo : this.ringGeo;
    f.mesh.position.set(x, 0.05, z);
    f.mesh.rotation.y = facing;
    f.mesh.visible = true;
    Object.assign(f, { t: 0, life, lane, a, b });
  }

  private updateFx(dt: number): void {
    for (const f of this.fx) {
      if (!f.mesh.visible) continue;
      f.t += dt;
      const u = f.t / f.life;
      if (u >= 1) {
        f.mesh.visible = false;
        continue;
      }
      if (f.lane) f.mesh.scale.set(f.a, 1, f.b * Math.min(1, u * 5));
      else {
        const r = f.a + (f.b - f.a) * (1 - (1 - u) ** 2);
        f.mesh.scale.set(r, 1, r);
      }
      f.mesh.material.opacity = (1 - u) * 0.9;
    }
  }
}
