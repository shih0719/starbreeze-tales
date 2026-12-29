import * as THREE from 'three';
import { T, type AttackSpec, type WeaponId } from '../tuning';
import { angleDiff } from '../combat/shapes';
import type { PlayerSim } from '../sim/player';
import { LUMI_FORMS } from '../sim/lumi';
import type { EventBus } from '../sim/events';
import { toon, toonMesh } from '../render/toon';
import { loadToonModel } from '../render/model';
import { AvatarColors } from '../render/appearance';
import { COLOR, type Fx } from '../render/fx';
import { WeaponTrail } from '../render/vfx';
import { playerMotion } from './playerMotion';
import { combatClips, combatMotion } from './combatMotion';
import { DAGGER_TIP, weaponMoves, type Pose } from './weaponMotion';
import { WeaponAccent } from './weaponAccent';
import { ForgedWeapon } from './forgedWeapon';
import { ChargeSeal } from './chargeSeal';
import { finishFor } from './weaponFinish';
import { daggerStab } from './daggerStab';

// 緹婭的畫面層：讀取 PlayerSim 的狀態來擺姿勢，訂閱事件做閃光。不修改任何邏輯狀態。

// 武器支點旋轉（Euler YXZ）。武器沿支點的 +Z 延伸；x>0 往下壓、x<0 往上舉；y>0 往角色左側。
const REST: Pose = { x: 2.65, y: 0.5 };
const DAGGER_READY: Pose = { x: 0.23, y: 0.12 };
const RUN_POSE: Pose = { x: 2.91, y: 0.32 };
const CHARGE_POSE: Pose = { x: -2.3, y: 0.1 };
const SWING_POSES = {
  hR: { wind: { x: 0.25, y: -2.1 }, end: { x: 0.4, y: 2.0 } },
  hL: { wind: { x: 0.25, y: 2.1 }, end: { x: 0.4, y: -2.0 } },
  v: { wind: { x: -2.1, y: 0 }, end: { x: 1.2, y: 0 } },
};

/** 各武器光芒的中心、長度、寬度（沿支點 +Z） */
const AURA: Record<WeaponId, [number, number, number]> = {
  greatsword: [1.05, 1.6, 0.4],
  hammer: [1.3, 0.8, 0.8],
  longsword: [0.88, 1.35, 0.22],
  dagger: [0.34, 0.44, 0.14],
};

/** 武器支點（模型右手掌的位置） */
const GRIP = new THREE.Vector3(-0.25, 0.83, -0.1);
/** 橫掃的刀光外緣離地至少多高 */
const TRAIL_LIFT = 0.14;
/** 縱劈的刀光平面往側邊傾斜的程度；完全直立時，正對鏡頭只看得到一條線 */
const TRAIL_TILT = 0.38;

const MODELS = `${import.meta.env.BASE_URL}models/`;

const easeOut = (u: number) => 1 - Math.pow(1 - u, 3);
const easeInOut = (u: number) => (u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2);
const lerpPose = (a: Pose, b: Pose, u: number): Pose => ({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u });
// 從背劍姿勢舉起武器時走較短的弧線，避免繞過腳底。
const windPose = (from: Pose, to: Pose, u: number): Pose => ({
  x: to.x + angleDiff(from.x, to.x) * (1 - u),
  y: from.y + (to.y - from.y) * u,
});

export class PlayerView {
  readonly group = new THREE.Group();
  appearance?: AvatarColors;
  /** 插值後的畫面位置（鏡頭跟隨用） */
  readonly drawPos = new THREE.Vector3();

  private readonly armor:{slot:number;mesh:THREE.Mesh<THREE.CylinderGeometry,THREE.MeshStandardMaterial>}[]=[];
  private mountArmor(root:THREE.Object3D){
    const plate=(slot:number,parent:string,child:string,t:number,r:number,h:number)=>{
      const anchor=root.getObjectByName(parent);
      const axis=root.getObjectByName(child)?.position.clone();
      if(!anchor||!axis) return;
      const mesh=new THREE.Mesh(new THREE.CylinderGeometry(r,r*.88,h,10),
        new THREE.MeshStandardMaterial({metalness:.42,roughness:.38}));
      mesh.position.copy(axis).multiplyScalar(t);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),axis.normalize());
      mesh.visible=false;
      anchor.add(mesh);
      this.armor.push({slot,mesh});
    };
    plate(0,'Head','Head',2.7,.18,.048);
    plate(1,'Spine','Chest',.65,.155,.105);
    for(const side of ['Left','Right']){
      plate(2,side+'LowerArm',side+'Hand',.69,.068,.105);
      plate(3,side+'LowerLeg',side+'Foot',.66,.087,.155);
    }
  }
  private readonly body = new THREE.Group();
  private readonly mixer = new THREE.AnimationMixer(this.body);
  private readonly motions = new Map<string, THREE.AnimationAction>();
  private grip = new THREE.Object3D();
  /** 模型載入前（或載入失敗時）的幾何替身 */
  private readonly placeholder = new THREE.Group();
  private disposed = false;
  private readonly pivot = new THREE.Group();
  private readonly tail: THREE.Mesh;
  /** 武器蓄力光芒 */
  private readonly aura = new THREE.Mesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }),
  );
  private readonly chargeRing: THREE.Mesh;
  private readonly chargeMat: THREE.MeshBasicMaterial;
  private readonly chargeLines = new THREE.Group();
  private readonly seal = new ChargeSeal();
  private readonly threadMaterial = new THREE.MeshBasicMaterial({ color: 0xffedab, depthWrite: false });
  private forged?: ForgedWeapon;
  private readonly mats: THREE.MeshToonMaterial[] = [];
  private readonly weaponMeshes = new Map<WeaponId, THREE.Group>();
  private readonly unsubs: (() => void)[] = [];
  private readonly trail: WeaponTrail;
  private readonly accent = new WeaponAccent();
  /** 累計的朝向：跨過 ±180° 時不會跳一整圈，刀光才不會多掃一圈 */
  private turn = 0;
  private readonly blade = { pos: new THREE.Vector3(), yaw: 0, pitch: 0 };

  private shownWeapon?: WeaponId;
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
    avatar: 'tia' | 'vroid' = 'tia',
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
    this.pivot.rotation.order = 'YXZ';
    this.pivot.position.copy(GRIP);
    this.buildWeapons(m);
    void this.loadModel(avatar);
    this.pivot.add(this.aura);
    // 蓄力光絲沿武器往尖端聚攏，升階時逐對增加。
    const lineGeo = new THREE.OctahedronGeometry(1);
    for (let i = 0; i < 6; i++) this.chargeLines.add(new THREE.Mesh(lineGeo, this.threadMaterial));
    this.pivot.add(this.chargeLines);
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

    this.group.add(this.body, this.chargeRing, this.accent, this.seal);
    scene.add(this.group);
    this.trail = new WeaponTrail(scene);

    this.unsubs.push(
      bus.on('chargeLevel', (e) => {
        if (e.actor !== sim.id) return;
        this.chargeMat.color.setHex(e.level === 2 ? COLOR.charge2 : COLOR.charge1);
        const finish = finishFor(sim.forged?.tier);
        this.flash(finish ? (e.level === 2 ? finish.light : finish.glow) : e.level === 2 ? 0xfff2b0 : 0xffd166, 0.12);
      }),
      bus.on('hurt', (e) => {
        if (e.actor === sim.id) this.flash(0xff5a6a, 0.2);
      }),
    );
  }

  /** 移動循環播放，戰鬥動作由邏輯時間逐幀取樣。 */
  private async loadModel(avatar: 'tia' | 'vroid'): Promise<void> {
    try {
      const { root, mats, animations } = await loadToonModel(
        MODELS + avatar + '.glb', avatar === 'vroid' ? 0.005 : 0.012,
      );
      if (this.disposed) return;
      // 兩個角色含獸耳的高度約 1.59 與 1.90。只調整模型，不改攻擊距離與判定。
      if (avatar === 'vroid') root.scale.setScalar(1.19);
      const motions = await Promise.all(animations
        .filter(clip => ['Idle', 'Walk', 'Run'].includes(clip.name))
        .map(clip => playerMotion(root, clip)));
      if (this.disposed) return;
      // VRoid 自帶手掌局部握點。緹婭則從原本的綁定姿勢求出握點。
      const hand = root.getObjectByName('RightHand');
      const anchor = hand?.getObjectByName('WeaponGrip');
      if (anchor) {
        this.grip = anchor;
        const sword = anchor.getObjectByName('StarfallSword');
        if (sword) {
          // 星落長劍沿用普通長劍的支點，換裝、鍛造和翻滾仍由同一套顯示邏輯處理。
          const longsword = this.weaponMeshes.get('longsword')!;
          for (const part of longsword.children) part.visible = false;
          longsword.add(sword);
        }
      } else if (hand) {
        this.grip.position.copy(GRIP);
        hand.attach(this.grip);
      }
      const down = animations.find(clip => clip.name === 'SlashDown');
      if (down && hand && root.getObjectByName('RightUpperArm') && root.getObjectByName('RightLowerArm')) {
        animations.push(daggerStab(root, down));
      }
      this.mountArmor(root);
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
      const idle = animations.find(clip => clip.name === 'Idle');
      if (avatar === 'vroid' && idle) this.appearance = new AvatarColors(root, idle, mats);
      this.placeholder.removeFromParent();
    } catch (err) {
      if (avatar === 'vroid' && !this.disposed) {
        console.warn('VRoid 模型載入失敗，改用緹婭', err);
        return this.loadModel('tia');
      }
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
    const steel = m(0xbff4ff);
    const tip = at(toonMesh(new THREE.ConeGeometry(0.05, 0.14, 4), steel, { outline: 1.1 }), DAGGER_TIP - 0.07, Math.PI / 2);
    grp('dagger',
      handle(0.24, 0x3b3150),
      at(toonMesh(new THREE.BoxGeometry(0.24, 0.05, 0.06), m(0xff8be0), { outline: 1.12 }), 0.13),
      at(toonMesh(new THREE.BoxGeometry(0.1, 0.035, 0.28), steel, { outline: 1.08 }), 0.28),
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

    // 只需底型和品質，不逐幀重建星鍛武器的名稱與傷害資料。
    const kind = T.weapons[sim.weaponIndex].id;
    const tier = sim.forged?.tier;
    if (kind !== this.shownWeapon || tier !== this.forged?.tier) {
      const changedType = kind !== this.shownWeapon;
      this.shownWeapon = kind;
      this.forged?.dispose();
      this.forged = tier === undefined ? undefined : new ForgedWeapon(kind, tier);
      if (this.forged) this.pivot.add(this.forged);
      this.trail.clear();
      for (const [id, g] of this.weaponMeshes) g.visible = !this.forged && id === kind;
      if (changedType) this.pose = { ...(kind === 'dagger' ? DAGGER_READY : REST) };
      this.threadMaterial.color.setHex(this.forged?.style.light ?? 0xffedab);
    }

    // 新的一招或開始蓄力時，記下目前姿勢作為起點
    if (sim.spec !== this.lastSpec || (sim.state === 'charge' && this.lastState !== 'charge')) {
      this.poseFrom = { ...this.pose };
      this.lastSpec = sim.spec;
    }
    const moves = weaponMoves[kind];
    const rest = kind === 'dagger' ? DAGGER_READY : REST;
    if (sim.state === 'charge' && this.lastState !== 'charge') {
      this.chargeMat.color.setHex(moves.heavy.color);
    }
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
    this.accent.visible = false;
    switch (sim.state) {
      case 'attack':
      case 'heavy': {
        const s = sim.spec!;
        const heavy = sim.state === 'heavy';
        const P = heavy ? moves.heavy : moves[s.swing];
        const a = s.startup;
        const b = a + s.active;
        const t = sim.t;
        const { prep = 0, stroke = -1 } = sample!;
        if (prep < 1) this.pose = windPose(this.poseFrom, P.wind, easeOut(prep));
        else if (t < b) {
          this.pose = stroke < 0 ? lerpPose(P.wind, P.contact, 1 + stroke) : lerpPose(P.contact, P.end, stroke);
          cut = s.shape === 'circle' ? 2.4 : s.range;
        } else {
          const u = s.recovery > 0 ? Math.min(1, (t - b) / s.recovery) : 1;
          this.pose = u < 0.5 ? { ...P.end } : lerpPose(P.end, rest, easeInOut((u - 0.5) / 0.5));
        }
        if (P.accent === 'thrust') lean = 0.32 * (1 - Math.abs(stroke));
        else if (P.accent === 'stab') {
          const depth = heavy ? 0.34 : s.swing === 'v' ? 0.26 : 0.14;
          lean = depth * (1 - Math.abs(stroke));
        }
        else if (!combat) lean = t < b ? 0.25 : 0.12;
        if (P.accent === 'ground' && t >= a && t < b + 0.08) squash = heavy ? 0.9 : 0.95;
        break;
      }
      case 'charge': {
        const wind = moves.heavy.wind;
        const lift = THREE.MathUtils.smoothstep(sim.chargeT, 0, 0.24);
        this.pose = windPose(this.poseFrom, wind, lift);
        if (sim.chargeLv === 2) this.pose.x += Math.sin(sim.chargeT * 44) * 0.024;
        lean = kind === 'hammer' ? -0.15 : kind === 'dagger' ? 0.2 : 0;
        squash = 0.97 - sim.chargeLv * 0.02;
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
        this.chargeRing.scale.setScalar(1.35);
        this.chargeMat.opacity = 0.45;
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
        } else if (def.id === 'wave' || def.id === 'swallow') {
          const start = def.hits[0].at;
          this.pose = lerpPose(SWING_POSES.hR.wind, SWING_POSES.hR.end, easeOut(Math.min(1, Math.max(0, t - start) / 0.18)));
          if (t >= start && t < start + Math.max(def.moveTime, 0.18)) cut = 2.4;
          lean = def.id === 'swallow' && t < def.moveTime ? 0.45 : 0.22;
        } else if (def.id === 'uppercut') {
          const at = def.hits[0].at;
          this.pose = lerpPose(SWING_POSES.v.end, SWING_POSES.v.wind, easeOut(Math.min(1, Math.max(0, t - at + 0.1) / 0.16)));
          if (t >= at - 0.08 && t < at + 0.08) cut = 2.4;
          lean = t < at ? 0.3 : -0.2;
        } else if (def.id === 'starfall') {
          approach(CHARGE_POSE, 16);
          lean = -0.16;
        } else {
          chop(def.hits[0].at);
          if (def.id === 'smash' && t < def.hits[0].at) {
            this.chargeMat.color.setHex(COLOR.charge1);
            this.chargeRing.scale.setScalar(1 + t * 1.6);
            this.chargeMat.opacity = 0.48;
          }
          if (t >= def.hits[0].at && t < def.hits[0].at + 0.15) squash = 0.86;
        }
        break;
      }
      case 'move':
        approach(kind === 'dagger' ? DAGGER_READY : RUN_POSE, 14);
        break;
      default:
        approach(rest, 14);
    }
    const crest = sim.crest.def;
    const ring = crest && !sim.crest.countered && (crest.id === 'guard' || (crest.id === 'smash' && sim.t < crest.hits[0].at));
    this.chargeRing.visible = sim.state === 'charge' || sim.state === 'link' || !!ring;
    this.pivot.rotation.x = this.pose.x;
    this.pivot.rotation.y = this.pose.y;

    const moving = sim.state === 'move';
    if (this.motions.size) {
      const walking = sim.state === 'charge' && !sim.pos.equals(sim.prevPos);
      const motion = moving ? 'Run' : walking ? 'Walk' : 'Idle';
      const step = 1 - Math.exp(-20 * dt);
      // 取消後搖接下一招時，從前一個姿勢淡入，避免中間跳回待機一幀。
      // 短匕連刺共用同一段動作。下一刺起手時沿用屈肘姿勢，避免待機姿勢閃過一幀。
      const chainingStabs = combat && sample.name === 'DaggerStab' && sim.state === 'attack' && sim.t < sim.spec!.startup;
      const previous = combat ? 1 - combat.weight : 0;
      const weight = chainingStabs ? Math.max(combat.weight, sample.weight) : sample?.weight ?? 0;
      if (combat) combat.time = sample.phase * combat.getClip().duration;
      for (const [name, action] of this.motions) {
        if (combat && sim.state === 'charge') {
          // 按住重擊時保留步伐，移動中降低舉劍姿勢的權重。
          const hold = sample.weight * (walking ? 0.7 : 1);
          action.weight = action === combat ? hold : name === motion ? 1 - hold : 0;
        } else if (combat) {
          if (action === combat) action.weight = weight;
          else if (sample.phase < 0.5 && previous > 1e-5) action.weight *= (1 - weight) / previous;
          else action.weight = name === 'Idle' ? 1 - weight : 0;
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
    for(const {slot,mesh} of this.armor){
      const piece=sim.loadout.equipment?.[slot];
      mesh.visible=!!piece?.level;
      if(mesh.visible) mesh.material.color.setHex(piece?.set==='ember'?0xe7a453:0x51ccac);
    }
    this.group.position.copy(this.drawPos);
    this.body.position.y += sim.elev;
    this.group.rotation.y = facing;
    // 只跟隨右手的位置，武器角度仍由攻擊姿勢決定。
    if (this.grip.parent) this.body.worldToLocal(this.grip.getWorldPosition(this.pivot.position));
    if (combat && (sim.state === 'attack' || sim.state === 'heavy')) this.keepBladeAboveGround(kind);
    this.updateTrail(dt, facing, cut, kind);
    this.forged?.animate(sim.hitstop > 0 ? 0 : dt, cut > 0 ? 1 : sim.state === 'charge' ? 0.32 + sim.chargeLv * 0.34 : 0);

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
    this.updateCharge(kind);
  }

  /** 下劈到地面後改沿側面收刀，避免刀尖從地下繞回身後。 */
  private keepBladeAboveGround(kind: WeaponId): void {
    const [z, length] = AURA[kind];
    const limit = Math.asin(THREE.MathUtils.clamp((this.pivot.position.y - TRAIL_LIFT) / (z + length / 2), 0, 1));
    const { x, y } = this.pose;
    if (x <= limit || x >= Math.PI - limit) return;
    const u = THREE.MathUtils.smoothstep(x, Math.max(limit, SWING_POSES.v.end.x), Math.PI - limit);
    const spec = this.sim.spec!;
    const moves = weaponMoves[kind];
    const poses = this.sim.state === 'heavy' ? moves.heavy : moves[spec.swing];
    const side = this.sim.t < spec.startup ? poses.wind.y : poses.end.y;
    this.pivot.rotation.x = limit;
    this.pivot.rotation.y = y + (side > 0 ? 1 : -1) * u * Math.PI;
  }

  /** 刀光畫到攻擊判定的邊緣，所以比武器本身長 */
  private updateTrail(dt: number, facing: number, range: number, kind: WeaponId): void {
    const { sim, blade } = this;
    const [z, len] = AURA[kind];
    const reach = Math.max(range, z + len / 2);
    this.pivot.getWorldPosition(blade.pos);
    this.turn += angleDiff(facing, this.turn);
    // 橫掃時武器略往下壓，加長後的刀光會插進地面，所以限制俯角
    const swinging = sim.state === 'attack' || sim.state === 'heavy';
    const flat = swinging || Math.abs(this.pose.y) > 0.05;
    const height = blade.pos.y - this.drawPos.y - sim.elev;
    blade.pitch = flat ? Math.min(this.pose.x, Math.asin(THREE.MathUtils.clamp((height - TRAIL_LIFT) / reach, -1, 1))) : this.pose.x;
    // 劈到底時與武器重合，越往上越偏
    blade.yaw = this.turn + this.pose.y + (flat ? 0 : (SWING_POSES.v.end.x - this.pose.x) * TRAIL_TILT);
    const moves = weaponMoves[kind];
    const move = swinging ? (sim.state === 'heavy' ? moves.heavy : moves[sim.spec!.swing]) : null;
    const finish = move ? this.forged?.style : undefined;
    const color = finish?.trail ?? move?.color ?? (sim.state === 'link' ? LUMI_FORMS[sim.linkForm].color : COLOR.trailHeavy);
    const width = (move?.width ?? 0.32) + (sim.state === 'heavy' ? sim.chargeLv * 0.08 : 0);
    if (move && sim.spec) {
      const anchor = move.accent === 'stab' ? this.pivot : this.group;
      if (this.accent.parent !== anchor) anchor.add(this.accent);
      this.accent.show(move, sim.spec, sim.t - sim.spec.startup, color, sim.state === 'heavy', finish?.light);
    }
    this.trail.update(sim.hitstop > 0 ? 0 : dt, blade, range > 0 && move?.accent !== 'stab', reach, color, width, move ? this.forged?.tier : undefined);
  }

  private updateCharge(kind: WeaponId): void {
    const { sim } = this;
    this.chargeLines.visible = sim.state === 'charge';
    this.seal.visible = false;
    this.aura.visible = this.chargeLines.visible && !this.forged;
    if (!this.chargeLines.visible) return;
    if (this.forged) {
      this.chargeRing.visible = false;
      this.seal.show(this.forged.style, this.forged.tier, sim.chargeT, sim.chargeLv, this.chargeRing.scale.x);
    }
    const [z, len, w] = AURA[kind];
    this.chargeLines.children.forEach((line, i) => {
      line.visible = i < (sim.chargeLv + 1) * 2;
      const u = (sim.chargeT * 1.9 + Math.floor(i / 2) / 3) % 1;
      const angle = i * Math.PI + u * Math.PI * 1.4;
      const radius = w * 0.5 + (1 - u) * 0.35;
      line.position.set(radius * Math.cos(angle), radius * Math.sin(angle), z + len * (u - 0.5));
      const k = Math.sin(Math.PI * u);
      line.scale.set(0.035 * k, 0.035 * k, len * 0.15 * k);
    });
    if (this.forged) return;
    this.aura.position.z = z;
    this.aura.scale.set(w * 1.25, 0.2, len);
    const mat = this.aura.material as THREE.MeshBasicMaterial;
    mat.color.setHex(weaponMoves[kind].heavy.color);
    mat.opacity = 0.25 + sim.chargeLv * 0.18 + Math.sin(this.time * 5) * 0.06;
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
    this.forged?.dispose();
    this.group.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      if (o instanceof THREE.SkinnedMesh) skeletons.add(o.skeleton);
      o.geometry.dispose();
      for (const m of [o.material].flat() as THREE.Material[]) m.dispose();
    });
    for (const skeleton of skeletons) skeleton.dispose();
  }
}
