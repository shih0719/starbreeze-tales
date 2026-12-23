import * as THREE from 'three';
import { T, type AttackSpec, type WeaponId } from '../tuning';
import { angleDiff } from '../combat/shapes';
import type { PlayerSim } from '../sim/player';
import { LUMI_FORMS } from '../sim/lumi';
import type { EventBus } from '../sim/events';
import { toon, toonMesh } from '../render/toon';
import { loadToonModel } from '../render/model';
import { COLOR, ELEMENT, type Fx } from '../render/fx';
import { WeaponTrail } from '../render/vfx';
import { playerMotion } from './playerMotion';
import { combatClips, combatMotion } from './combatMotion';

// 緹婭的畫面層：讀取 PlayerSim 的狀態來擺姿勢，訂閱事件做閃光。不修改任何邏輯狀態。

interface Pose {
  x: number;
  y: number;
}

// 武器支點旋轉（Euler YXZ）。武器沿支點的 +Z 延伸；x>0 往下壓、x<0 往上舉；y>0 往角色左側。
const REST: Pose = { x: 2.65, y: 0.5 };
const RUN_POSE: Pose = { x: 2.91, y: 0.32 };
const CHARGE_POSE: Pose = { x: -2.3, y: 0.1 };
const SWING_POSES: Record<AttackSpec['swing'], { wind: Pose; end: Pose }> = {
  hR: { wind: { x: 0.25, y: -2.1 }, end: { x: 0.4, y: 2.0 } },
  hL: { wind: { x: 0.25, y: 2.1 }, end: { x: 0.4, y: -2.0 } },
  v: { wind: { x: -2.1, y: 0 }, end: { x: 1.2, y: 0 } },
};

/** 各武器光芒的中心、長度、寬度（沿支點 +Z） */
const AURA: Record<WeaponId, [number, number, number]> = {
  greatsword: [1.05, 1.6, 0.4],
  hammer: [1.3, 0.8, 0.8],
  longsword: [0.88, 1.35, 0.22],
  dagger: [0.5, 0.75, 0.2],
};

/** 武器支點（模型右手掌的位置） */
const GRIP = new THREE.Vector3(-0.25, 0.83, -0.1);
/** 橫掃的刀光外緣離地至少多高 */
const TRAIL_LIFT = 0.14;
/** 縱劈的刀光平面往側邊傾斜的程度；完全直立時，正對鏡頭只看得到一條線 */
const TRAIL_TILT = 0.38;

const MODEL_URL = `${import.meta.env.BASE_URL}models/tia.glb`;

const easeOut = (u: number) => 1 - Math.pow(1 - u, 3);
const easeInOut = (u: number) => (u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2);
const lerpPose = (a: Pose, b: Pose, u: number): Pose => ({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u });

export class PlayerView {
  readonly group = new THREE.Group();
  /** 插值後的畫面位置（鏡頭跟隨用） */
  readonly drawPos = new THREE.Vector3();

  private readonly body = new THREE.Group();
  private readonly mixer = new THREE.AnimationMixer(this.body);
  private readonly motions = new Map<string, THREE.AnimationAction>();
  private readonly grip = new THREE.Object3D();
  /** 模型載入前（或載入失敗時）的幾何替身 */
  private readonly placeholder = new THREE.Group();
  private disposed = false;
  private readonly pivot = new THREE.Group();
  private readonly tail: THREE.Mesh;
  /** 武器上的附魔光芒；雷附魔蓄電時特別亮 */
  private readonly aura = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }),
  );
  private readonly chargeRing: THREE.Mesh;
  private readonly chargeMat: THREE.MeshBasicMaterial;
  private readonly mats: THREE.MeshToonMaterial[] = [];
  private readonly weaponMeshes = new Map<WeaponId, THREE.Group>();
  private readonly unsubs: (() => void)[] = [];
  private readonly trail: WeaponTrail;
  /** 累計的朝向：跨過 ±180° 時不會跳一整圈，刀光才不會多掃一圈 */
  private turn = 0;
  private readonly blade = { pos: new THREE.Vector3(), yaw: 0, pitch: 0 };

  private shownWeapon = -1;
  private pose: Pose = { ...REST };
  private poseFrom: Pose = { ...REST };
  private lastSpec: AttackSpec | null = null;
  private lastState = '';
  private flashT = 0;
  private readonly flashColor = new THREE.Color();
  private bobT = 0;
  private afterT = 0;
  private time = 0;

  constructor(
    scene: THREE.Scene,
    readonly sim: PlayerSim,
    bus: EventBus,
    private readonly fx: Fx,
  ) {
    const m = (c: number, extra: THREE.MeshToonMaterialParameters = {}) => {
      const mat = toon(c, extra);
      this.mats.push(mat);
      return mat;
    };
    const hairCol = 0xd5d9ec;

    const torso = toonMesh(new THREE.CapsuleGeometry(0.32, 0.45, 4, 14), m(0x6fb7ff));
    torso.position.y = 0.72;
    const scarf = toonMesh(new THREE.TorusGeometry(0.27, 0.07, 8, 20), m(0xff9a76), { outline: 1.12 });
    scarf.rotation.x = Math.PI / 2;
    scarf.position.y = 1.08;
    const head = toonMesh(new THREE.SphereGeometry(0.3, 22, 16), m(0xffe4cc));
    head.position.y = 1.4;
    const hair = toonMesh(
      new THREE.SphereGeometry(0.325, 22, 16, 0, Math.PI * 2, 0, Math.PI * 0.55),
      m(hairCol, { side: THREE.DoubleSide }),
      { outline: false },
    );
    hair.position.y = 1.43;
    hair.rotation.x = -0.25;
    this.placeholder.add(torso, scarf, head, hair);
    this.body.add(this.placeholder);

    for (const s of [-1, 1]) {
      const ear = toonMesh(new THREE.ConeGeometry(0.11, 0.32, 4), m(hairCol), { outline: 1.1 });
      ear.position.set(s * 0.17, 1.75, -0.04);
      ear.rotation.z = -s * 0.28;
      const inner = toonMesh(new THREE.ConeGeometry(0.06, 0.2, 4), m(0xffb3c7), { outline: false, shadow: false });
      inner.position.set(0, -0.03, 0.04);
      ear.add(inner);
      this.placeholder.add(ear);

      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.1, 0.02), new THREE.MeshBasicMaterial({ color: 0x2a2440 }));
      eye.position.set(s * 0.1, 1.4, 0.29);
      this.placeholder.add(eye);
    }

    this.tail = toonMesh(new THREE.ConeGeometry(0.15, 0.62, 10), m(hairCol), { outline: 1.08 });
    this.tail.position.set(0, 0.72, -0.56);
    this.tail.rotation.x = -1.16;
    this.placeholder.add(this.tail);
    void this.loadModel();

    this.pivot.rotation.order = 'YXZ';
    this.pivot.position.copy(GRIP);
    this.buildWeapons(m);
    this.pivot.add(this.aura);
    this.body.add(this.pivot);

    this.chargeMat = new THREE.MeshBasicMaterial({
      color: COLOR.charge1,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.chargeRing = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.78, 48), this.chargeMat);
    this.chargeRing.rotation.x = -Math.PI / 2;
    this.chargeRing.position.y = 0.05;
    this.chargeRing.visible = false;

    this.group.add(this.body, this.chargeRing);
    scene.add(this.group);
    this.trail = new WeaponTrail(scene);

    this.unsubs.push(
      bus.on('chargeLevel', (e) => {
        if (e.actor !== sim.id) return;
        this.chargeMat.color.setHex(e.level === 2 ? COLOR.charge2 : COLOR.charge1);
        this.flash(e.level === 2 ? 0xfff2b0 : 0xffd166, 0.12);
      }),
      bus.on('hurt', (e) => {
        if (e.actor === sim.id) this.flash(0xff5a6a, 0.2);
      }),
    );
  }

  /** 移動循環播放，戰鬥動作由邏輯時間逐幀取樣。 */
  private async loadModel(): Promise<void> {
    try {
      const { root, mats, animations } = await loadToonModel(MODEL_URL);
      if (this.disposed) return;
      const motions = await Promise.all(animations
        .filter(clip => ['Idle', 'Walk', 'Run'].includes(clip.name))
        .map(clip => playerMotion(root, clip)));
      if (this.disposed) return;
      // 入場前模型仍在原點，將握點從綁定姿勢轉到右手骨骼的局部座標。
      const hand = root.getObjectByName('RightHand');
      if (hand) {
        this.grip.position.copy(GRIP);
        hand.attach(this.grip);
      }
      this.body.add(root);
      for (const clip of animations) {
        if (!combatClips.has(clip.name)) continue;
        const action = this.mixer.clipAction(clip);
        action.paused = true;
        action.setLoop(THREE.LoopOnce, 1).setEffectiveWeight(0).play();
        this.motions.set(clip.name, action);
      }
      for (const { clip, speed } of motions) {
        const action = this.mixer.clipAction(clip);
        action.timeScale = speed;
        action.setEffectiveWeight(clip.name === 'Idle' ? 1 : 0).play();
        this.motions.set(clip.name, action);
      }
      this.mats.push(...mats);
      this.placeholder.removeFromParent();
    } catch (err) {
      console.warn('緹婭模型載入失敗，沿用幾何替身', err);
    }
  }

  private buildWeapons(m: (c: number) => THREE.MeshToonMaterial): void {
    const grp = (id: WeaponId, ...parts: THREE.Object3D[]) => {
      const g = new THREE.Group();
      g.add(...parts);
      g.visible = false;
      this.pivot.add(g);
      this.weaponMeshes.set(id, g);
    };
    const at = <O extends THREE.Object3D>(o: O, z: number, rx = 0, rz = 0): O => {
      o.position.z = z;
      o.rotation.x = rx;
      o.rotation.z = rz;
      return o;
    };
    const handle = (len: number, col = 0x7a4e2d) =>
      at(toonMesh(new THREE.CylinderGeometry(0.04, 0.04, len, 8), m(col), { outline: 1.15 }), len / 2 - 0.12, Math.PI / 2);

    // 轉風刃：風車葉片改造的大劍（標準）
    grp('greatsword',
      handle(0.38),
      at(toonMesh(new THREE.BoxGeometry(0.36, 0.07, 0.09), m(0xffd166), { outline: 1.12 }), 0.24),
      at(toonMesh(new THREE.BoxGeometry(0.3, 0.05, 1.5), m(0xf4ead2), { outline: 1.05 }), 1.03),
      at(toonMesh(new THREE.BoxGeometry(0.09, 0.056, 1.2), m(0xff9a76), { outline: false, shadow: false }), 1.08),
    );

    // 磨坊巨錘：長柄 + 磨石錘頭（慢）
    const head = at(toonMesh(new THREE.CylinderGeometry(0.3, 0.3, 0.5, 14), m(0xc4bdd6), { outline: 1.06 }), 1.3, 0, Math.PI / 2);
    const band = at(toonMesh(new THREE.CylinderGeometry(0.315, 0.315, 0.12, 14), m(0xffd166), { outline: false }), 1.3, 0, Math.PI / 2);
    grp('hammer', handle(1.35, 0x8a5a35), head, band);

    // 晴空長劍：細長劍身（快）
    grp('longsword',
      handle(0.32),
      at(toonMesh(new THREE.BoxGeometry(0.42, 0.06, 0.07), m(0x6fb7ff), { outline: 1.12 }), 0.2),
      at(toonMesh(new THREE.BoxGeometry(0.12, 0.04, 1.25), m(0xe3eeff), { outline: 1.06 }), 0.86),
      at(toonMesh(new THREE.BoxGeometry(0.035, 0.045, 1.0), m(0x9fd4ff), { outline: false, shadow: false }), 0.8),
    );

    // 燕尾短匕：短刃（極快）
    const tip = at(toonMesh(new THREE.ConeGeometry(0.05, 0.16, 4), m(0xbff4ff), { outline: 1.1 }), 0.78, Math.PI / 2);
    grp('dagger',
      handle(0.24, 0x3b3150),
      at(toonMesh(new THREE.BoxGeometry(0.24, 0.05, 0.06), m(0xff8be0), { outline: 1.12 }), 0.13),
      at(toonMesh(new THREE.BoxGeometry(0.1, 0.035, 0.52), m(0xbff4ff), { outline: 1.08 }), 0.44),
      tip,
    );
  }

  private flash(color: number, dur: number): void {
    this.flashColor.setHex(color);
    this.flashT = dur;
  }

  /** alpha：邏輯步之間的插值比例；dt：畫面時間（已含子彈時間倍率） */
  update(alpha: number, dt: number): void {
    const sim = this.sim;
    this.time += dt;

    if (sim.weaponIndex !== this.shownWeapon) {
      this.shownWeapon = sim.weaponIndex;
      for (const [id, g] of this.weaponMeshes) g.visible = id === sim.weapon.id;
    }

    // 新的一招或開始蓄力時，記下目前姿勢作為起點
    if (sim.spec !== this.lastSpec || (sim.state === 'charge' && this.lastState !== 'charge')) {
      this.poseFrom = { ...this.pose };
      this.lastSpec = sim.spec;
    }
    if (sim.state === 'charge' && this.lastState !== 'charge') this.chargeMat.color.setHex(COLOR.charge1);
    this.lastState = sim.state;

    const approach = (target: Pose, rate: number) => {
      const k = 1 - Math.exp(-rate * dt);
      this.pose.x += (target.x - this.pose.x) * k;
      this.pose.y += (target.y - this.pose.y) * k;
    };

    let lean = 0;
    let squash = 1;
    const sample = combatMotion(sim);
    const combat = sample && this.motions.get(sample.name);
    // 前滾翻時暫時收起武器，避免長劍穿過身體和地面。
    const rolling = !!combat && sample.name === 'Roll';
    this.pivot.visible = !rolling;
    /** 這一幀刀刃正在劃過的攻擊範圍；0 = 沒有刀光 */
    let cut = 0;
    switch (sim.state) {
      case 'attack':
      case 'heavy': {
        const s = sim.spec!;
        const P = SWING_POSES[s.swing];
        const a = s.startup;
        const b = a + s.active;
        const t = sim.t;
        if (t < a) this.pose = lerpPose(this.poseFrom, P.wind, easeOut(t / a));
        else if (t < b) {
          const u = (t - a) / s.active;
          this.pose = lerpPose(P.wind, P.end, combat ? u : easeOut(u));
        } else {
          const u = Math.min(1, (t - b) / s.recovery);
          this.pose = u < 0.5 ? { ...P.end } : lerpPose(P.end, REST, easeInOut((u - 0.5) / 0.5));
        }
        if (t >= a && t < b) cut = s.shape === 'circle' ? 2.4 : s.range;
        if (!combat) {
          lean = t < b ? 0.25 : 0.12;
          if (sim.state === 'heavy' && t >= a && t < b + 0.1) squash = 0.9;
        }
        break;
      }
      case 'charge': {
        approach(CHARGE_POSE, 12);
        if (sim.chargeLv === 2) this.pose.x += (Math.random() - 0.5) * 0.06;
        lean = -0.1;
        squash = 0.94 - sim.chargeLv * 0.02;
        const pulse = 1 + Math.sin(sim.chargeT * 18) * 0.06;
        this.chargeRing.scale.setScalar((1 + sim.chargeLv * 0.35) * pulse);
        this.chargeMat.opacity = 0.5 + sim.chargeLv * 0.2;
        break;
      }
      case 'dodge':
        approach(combat ? REST : { x: 2.7, y: 0.9 }, 20);
        if (!combat) {
          lean = 0.45;
          squash = 0.9;
        }
        break;
      case 'hurt':
        approach(REST, 10);
        lean = -0.35;
        break;
      case 'rescue':
        // 彎下身扶人
        approach({ x: 1.3, y: 1.1 }, 10);
        lean = 0.5;
        squash = 0.82;
        break;
      case 'down':
        approach({ x: 1.6, y: 1.2 }, 8);
        lean = -1.45;
        break;
      case 'link': {
        const def = sim.link!;
        const t = sim.t;
        if (def.motion === 'dash') {
          // 持盾前衝：武器平舉向前，最後一擊下劈
          const last = def.hits[def.hits.length - 1].at;
          if (t < last - 0.12) approach({ x: 0.5, y: 0.2 }, 20);
          else this.pose = lerpPose(SWING_POSES.v.wind, SWING_POSES.v.end, easeOut(Math.min(1, (t - last + 0.12) / 0.15)));
          if (t >= last - 0.1 && t < last + 0.03) cut = 2.4;
          lean = 0.35;
        } else if (def.motion === 'spin') {
          // 迴旋斬：武器水平伸出，身體由邏輯層的朝向旋轉
          approach({ x: 0.3, y: 1.6 }, 25);
          if (t > 0.1 && t <= def.hits[def.hits.length - 1].at) cut = def.hits[0].radius;
          lean = 0.15;
        } else {
          // 星狐天墜：升空時舉劍，落地瞬間下劈
          if (t < 0.7) approach(CHARGE_POSE, 14);
          else this.pose = lerpPose(SWING_POSES.v.wind, SWING_POSES.v.end, easeOut(Math.min(1, (t - 0.7) / 0.15)));
          if (t >= 0.72 && t < 0.85) cut = 2.4;
          lean = t < 0.7 ? -0.2 : 0.4;
          squash = t >= 0.8 && t < 1.0 ? 0.85 : 1;
        }
        this.chargeMat.color.setHex(LUMI_FORMS[sim.linkForm].color);
        this.chargeRing.scale.setScalar(1.6 + Math.sin(this.time * 20) * 0.1);
        this.chargeMat.opacity = 0.85;
        break;
      }
      case 'skill': {
        const def = sim.crest.def;
        if (!def) break;
        const t = sim.t;
        /** 舉起後在 at 秒劈到底 */
        const chop = (at: number) => {
          if (t < at - 0.1) approach(CHARGE_POSE, 16);
          else this.pose = lerpPose(SWING_POSES.v.wind, SWING_POSES.v.end, easeOut(Math.min(1, (t - at + 0.1) / 0.13)));
          if (t >= at - 0.08 && t < at + 0.03) cut = 2.4;
          lean = t < at - 0.1 ? -0.18 : 0.38;
        };
        if (def.spin > 0) {
          approach({ x: 0.3, y: 1.6 }, 25);
          if (t > 0.08 && t <= def.hits[def.hits.length - 1].at) cut = def.hits[0].radius;
          lean = 0.12;
        } else if (def.id === 'dash') {
          this.pose = lerpPose(SWING_POSES.hR.wind, SWING_POSES.hR.end, easeOut(Math.min(1, t / def.moveTime)));
          if (t < def.moveTime) cut = 2;
          lean = t < def.moveTime ? 0.5 : 0.2;
        } else if (def.id === 'guard' && !sim.crest.countered) {
          // 武器橫在身前
          approach({ x: -0.15, y: 1.25 }, 30);
          squash = 0.93;
          this.chargeMat.color.setHex(LUMI_FORMS[0].color);
          this.chargeRing.scale.setScalar(1.3);
          this.chargeMat.opacity = t < T.crest.guardWindow ? 0.9 : 0.15;
        } else if (def.id === 'guard') {
          this.pose = lerpPose(SWING_POSES.hL.wind, SWING_POSES.hL.end, easeOut(Math.min(1, t / 0.18)));
          if (t < 0.18) cut = def.hits[0].radius;
          lean = 0.25;
        } else {
          chop(def.hits[0].at);
          if (def.id === 'smash' && t < def.hits[0].at) {
            this.chargeMat.color.setHex(COLOR.charge1);
            this.chargeRing.scale.setScalar(1 + t * 1.6);
            this.chargeMat.opacity = 0.7;
          }
          if (t >= def.hits[0].at && t < def.hits[0].at + 0.15) squash = 0.86;
        }
        break;
      }
      case 'move':
        approach(RUN_POSE, 14);
        break;
      default:
        approach(REST, 14);
    }
    const crest = sim.crest.def;
    const ring = crest && !sim.crest.countered && (crest.id === 'guard' || (crest.id === 'smash' && sim.t < crest.hits[0].at));
    this.chargeRing.visible = sim.state === 'charge' || sim.state === 'link' || !!ring;
    this.updateAura();
    this.pivot.rotation.x = this.pose.x;
    this.pivot.rotation.y = this.pose.y;

    const moving = sim.state === 'move';
    if (this.motions.size) {
      const walking = sim.state === 'charge' && !sim.pos.equals(sim.prevPos);
      const motion = moving ? 'Run' : walking ? 'Walk' : 'Idle';
      const step = 1 - Math.exp(-20 * dt);
      // 取消後搖接下一招時，從前一個姿勢淡入，避免中間跳回待機一幀。
      const previous = combat ? 1 - combat.weight : 0;
      if (combat) combat.time = sample.phase * combat.getClip().duration;
      for (const [name, action] of this.motions) {
        if (combat) {
          if (action === combat) action.weight = sample.weight;
          else if (sample.phase < 0.5 && previous > 1e-5) action.weight *= (1 - sample.weight) / previous;
          else action.weight = name === 'Idle' ? 1 - sample.weight : 0;
        } else {
          action.weight += ((name === motion ? 1 : 0) - action.weight) * step;
        }
      }
      this.mixer.update(dt);
      this.body.position.y = 0;
    } else {
      if (moving) this.bobT += dt;
      this.body.position.y = moving ? Math.abs(Math.sin(this.bobT * 11)) * 0.07 : 0;
    }
    this.body.rotation.x += (lean - this.body.rotation.x) * (1 - Math.exp(-18 * dt));
    const sy = this.body.scale.y + (squash - this.body.scale.y) * (1 - Math.exp(-20 * dt));
    this.body.scale.set(1 / Math.sqrt(sy), sy, 1 / Math.sqrt(sy));
    this.tail.rotation.z = Math.sin(this.time * 6) * (moving ? 0.35 : 0.15);

    // 位置與朝向在前後兩個邏輯步之間插值
    this.drawPos.lerpVectors(sim.prevPos, sim.pos, alpha);
    const facing = sim.prevFacing + angleDiff(sim.facing, sim.prevFacing) * alpha;
    this.group.position.copy(this.drawPos);
    this.body.position.y += sim.elev;
    this.group.rotation.y = facing;
    // 只跟隨右手的位置，武器角度仍由攻擊姿勢決定。
    if (this.grip.parent) this.body.worldToLocal(this.grip.getWorldPosition(this.pivot.position));
    if (combat && !rolling) this.keepBladeAboveGround();
    this.updateTrail(dt, facing, cut);

    // 閃避、疾踏與星裂衝的殘影
    const rushing = sim.crest.passing || (crest?.id === 'starRush' && sim.t < crest.moveTime);
    if (rushing || (sim.state === 'dodge' && sim.t < T.dodge.duration * 0.8)) {
      this.afterT -= dt;
      if (this.afterT <= 0) {
        this.afterT = 0.035;
        const color = rushing ? (crest!.id === 'dash' ? COLOR.charge1 : COLOR.star) : sim.perfectThisDodge ? COLOR.perfect : 0xbfe0ff;
        this.fx.afterimage(this.drawPos, facing, color, rolling);
      }
    } else {
      this.afterT = 0;
    }

    // 受傷後的無敵時間以閃爍表示
    this.body.visible = sim.hurtInvulnT <= 0 || sim.state === 'hurt' || sim.state === 'down' || Math.floor(this.time * 16) % 2 === 0;

    if (this.flashT > 0) this.flashT -= dt;
    const k = Math.min(1, Math.max(0, this.flashT) / 0.15);
    for (const mat of this.mats) mat.emissive.copy(this.flashColor).multiplyScalar(k);
  }

  /** 下劈到地面後改沿側面收刀，避免刀尖從地下繞回身後。 */
  private keepBladeAboveGround(): void {
    const [z, length] = AURA[this.sim.weapon.id];
    const limit = Math.asin(THREE.MathUtils.clamp((this.pivot.position.y - TRAIL_LIFT) / (z + length / 2), 0, 1));
    const { x, y } = this.pose;
    if (x <= limit || x >= Math.PI - limit) return;
    const u = THREE.MathUtils.smoothstep(x, Math.max(limit, SWING_POSES.v.end.x), Math.PI - limit);
    const spec = this.sim.spec!;
    const side = this.sim.t < spec.startup ? SWING_POSES[spec.swing].wind.y : SWING_POSES[spec.swing].end.y;
    this.pivot.rotation.x = limit;
    this.pivot.rotation.y = y + (side > 0 ? 1 : -1) * u * Math.PI;
  }

  /** 刀光畫到攻擊判定的邊緣，所以比武器本身長 */
  private updateTrail(dt: number, facing: number, range: number): void {
    const { sim, blade } = this;
    const [z, len] = AURA[sim.weapon.id];
    const reach = Math.max(range, z + len / 2);
    this.pivot.getWorldPosition(blade.pos);
    this.turn += angleDiff(facing, this.turn);
    // 橫掃時武器略往下壓，加長後的刀光會插進地面，所以限制俯角
    const flat = Math.abs(this.pose.y) > 0.05;
    const height = blade.pos.y - this.drawPos.y - sim.elev;
    blade.pitch = flat ? Math.min(this.pose.x, Math.asin(THREE.MathUtils.clamp((height - TRAIL_LIFT) / reach, -1, 1))) : this.pose.x;
    // 劈到底時與武器重合，越往上越偏
    blade.yaw = this.turn + this.pose.y + (flat ? 0 : (SWING_POSES.v.end.x - this.pose.x) * TRAIL_TILT);
    const en = sim.loadout.enchant;
    const color = sim.state === 'attack' ? COLOR.trail : en ? ELEMENT[en] : sim.state === 'link' ? LUMI_FORMS[sim.linkForm].color : COLOR.trailHeavy;
    this.trail.update(sim.hitstop > 0 ? 0 : dt, blade, range > 0, reach, color);
  }

  private updateAura(): void {
    const { sim } = this;
    const en = sim.loadout.enchant;
    this.aura.visible = en !== null;
    if (!en) return;
    const [z, len, w] = AURA[sim.weapon.id];
    const charged = sim.thunderT > 0;
    const flick = charged ? Math.random() * 0.25 : Math.sin(this.time * 5) * 0.06;
    this.aura.position.z = z;
    this.aura.scale.set(w * (charged ? 1.6 : 1.25), 0.2, len);
    const mat = this.aura.material as THREE.MeshBasicMaterial;
    mat.color.setHex(ELEMENT[en]);
    mat.opacity = (charged ? 0.7 : 0.4) + flick;
  }

  dispose(): void {
    this.disposed = true;
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.body);
    const skeletons = new Set<THREE.Skeleton>();
    for (const mat of this.mats) mat.map?.dispose();
    for (const u of this.unsubs) u();
    this.group.removeFromParent();
    this.trail.dispose();
    this.group.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      if (o instanceof THREE.SkinnedMesh) skeletons.add(o.skeleton);
      o.geometry.dispose();
      for (const m of [o.material].flat() as THREE.Material[]) m.dispose();
    });
    for (const skeleton of skeletons) skeleton.dispose();
  }
}
