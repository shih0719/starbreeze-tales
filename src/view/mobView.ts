import { MajorBoss } from '../sim/wilderness/major';
import * as THREE from 'three';
import { angleDiff } from '../combat/shapes';
import type { MobSim } from '../sim/mob';
import type { MobKind } from '../sim/enemy';
import type { SimWorld } from '../sim/world';
import { toonMesh } from '../render/toon';
import type { Hud } from '../ui/hud';
import { laneTelegraph, radialTelegraph } from '../render/telegraph';
import { EnemyView } from './enemyView';
import { ForestMob } from '../sim/wilderness/forestMob';

// 雜兵的畫面層。模型都面向 +Z；預警形狀依種類不同：直線（衝撞、射擊）或圓形（砸地）。

const HEIGHT: Record<MobKind, number> = { charger: 1.5, shooter: 1.75, brute: 2.7 };

export class MobView extends EnemyView {
  /** 身體（晃動、壓扁、翻滾都套在這裡） */
  private readonly body = new THREE.Group();
  /** 依種類使用：衝撞翻滾的球體、砸地的手臂 */
  private readonly moving = new THREE.Group();
  private readonly circle = this.addTelegraph(radialTelegraph());
  private readonly lane = this.addTelegraph(laneTelegraph());
  private walkT = 0;
  private lean = 0;
  private height: number;
  private readonly plates: THREE.Mesh[] = [];
  private ghosts: {body:THREE.Group; lane:ReturnType<typeof laneTelegraph>}[] = [];
  private core?: THREE.Mesh;
  private ward?: THREE.Mesh;
  private legs: THREE.Mesh[] = [];

  constructor(
    scene: THREE.Scene,
    override readonly sim: MobSim,
    world: SimWorld,
    hud: Hud,
  ) {
    super(scene, sim, world, hud);
    this.root.add(this.body);
    this.body.add(this.moving);
    this.height = HEIGHT[sim.mob];
    if (sim instanceof ForestMob) this.buildForestMob(sim);
    else if (sim.mob === 'charger') this.buildCharger();
    else if (sim.mob === 'shooter') this.buildShooter();
    else this.buildBrute();
    if (sim instanceof MajorBoss && sim.home.major === 'fenris') {
      const material = this.track(new THREE.MeshBasicMaterial({color:0x9d8bff,transparent:true,opacity:.38,depthWrite:false}));
      for (let i=0;i<2;i++) {
        const body = this.body.clone();
        body.traverse(obj => {
          if (obj instanceof THREE.Mesh) {
            if (obj.material === this.ward?.material) obj.visible = false;
            obj.material = material;
            obj.castShadow = false;
          }
        });
        body.scale.setScalar(1.65);
        this.ground.add(body);
        this.ghosts.push({body,lane:this.addTelegraph(laneTelegraph())});
      }
    }
    this.stars.position.y = this.height * (sim instanceof MajorBoss ? 2 : 1);
    this.root.add(this.stars);
  }

  private buildForestMob(sim: ForestMob) {
    if (sim instanceof MajorBoss) {
      const wolf = sim.home.major === 'fenris';
      this.core = this.part(new THREE.OctahedronGeometry(.25),this.mat(0xffed75),0,wolf ? .74 : 1.3,wolf ? .61 : .65,this.body);
      for (const side of [-1,1]) {
        const crystal = this.mat(wolf ? 0xb989ff : 0x69efff);
        for (let i=0;i<3;i++) {
          const shard = this.part(new THREE.OctahedronGeometry(wolf ? .14 : .29),crystal,
            side*(wolf ? .31 : .67),wolf ? 1 : 1.7,wolf ? .25-i*.31 : .32-i*.32,this.body);
          shard.scale.y = 2.5-i*.34;
          shard.rotation.z = -side*.47;
          if (!wolf) this.plates.push(shard);
        }
      }
    }
    switch (sim.species) {
      case 'slime': {
        this.height = 1.2;
        this.part(new THREE.SphereGeometry(.53, 16, 10), this.mat(0x70df91), 0, .4, 0, this.body).scale.y = .8;
        this.eyes(.42, .48, .16, .052, this.body);
        this.part(new THREE.SphereGeometry(.08, 8, 6), this.mat(0xeaffb0), -.25, .65, .29, this.body, false);
        break;
      }
      case 'cap':
        this.buildShooter();
        if (sim.home.mini === 'parasol') {
          const pearl = this.mat(0xffeb92);
          for (let i = 0; i < 8; i++) {
            const a = i * Math.PI / 4;
            this.part(new THREE.OctahedronGeometry(.11), pearl, Math.cos(a)*.52,.06,Math.sin(a)*.52,this.moving);
          }
        }
        break;
      case 'wolf': {
        const fur = this.mat(0x56648b), light = this.mat(0xdadfff), dark = this.mat(0x28233d);
        this.part(new THREE.DodecahedronGeometry(.47), fur, 0, .64, 0, this.body).scale.set(.79,.92,1.55);
        this.part(new THREE.DodecahedronGeometry(.39), fur, 0,.95,.49, this.body);
        this.part(new THREE.DodecahedronGeometry(.22), light, 0,.84,.78, this.body).scale.z = 1.25;
        this.part(new THREE.IcosahedronGeometry(.085), dark, 0,.91,1, this.body);
        const tail = this.part(new THREE.ConeGeometry(.18,.88,6), fur, 0,.84,-.86,this.body);
        tail.rotation.x = -1.05;
        for (const s of [-1,1]) {
          this.part(new THREE.ConeGeometry(.16,.42,5), fur, s*.21,1.28,.44,this.body).rotation.z = -s*.24;
          this.part(new THREE.SphereGeometry(.054,8,6), this.mat(0xffd875), s*.155,1,.81,this.body,false);
          for (const z of [-.4,.4]) this.legs.push(this.part(new THREE.CylinderGeometry(.1,.085,.55,6),dark,s*.2,.29,z,this.body));
        }
        break;
      }
      case 'sprite': {
        const light = this.mat(0x75f5fa);
        this.part(new THREE.OctahedronGeometry(.48),this.mat(0x6385e5),0,.85,0,this.moving).scale.y = 1.45;
        this.eyes(.86,.42,.1,.046,this.moving);
        for (const s of [-1,1]) {
          this.part(new THREE.OctahedronGeometry(.22),light,s*.47,1,0,this.moving).scale.y = 1.7;
          this.part(new THREE.OctahedronGeometry(.105),light,s*.33,.46,0,this.moving);
        }
        break;
      }
      case 'tree': {
        if (sim.home.mini === 'golem') {
          const stone = this.mat(0x455b94), gem = this.mat(0x67e3ff);
          this.part(new THREE.DodecahedronGeometry(.86),stone,0,1.2,0,this.body).scale.y = 1.25;
          this.part(new THREE.OctahedronGeometry(.36),gem,0,1.34,.68,this.body);
          this.moving.position.y = 1.55;
          for (const side of [-1,1]) {
            this.part(new THREE.BoxGeometry(.52,.65,.68),stone,side*.38,.33,0,this.body);
            this.part(new THREE.DodecahedronGeometry(.4),stone,side*.98,-.63,0,this.moving);
            const plate = this.part(new THREE.OctahedronGeometry(.52),gem,side*.93,0,0,this.moving);
            plate.scale.y = 1.55;
            this.plates.push(plate);
          }
          break;
        }
        const bark = this.mat(0x69465a), leaf = this.mat(0x814486);
        this.part(new THREE.CylinderGeometry(.49,.72,1.9,7),bark,0,1,0,this.body);
        this.moving.position.y = 1.54;
        for (const s of [-1,1]) {
          this.part(new THREE.CylinderGeometry(.19,.28,1.27,6),bark,s*.81,-.5,0,this.moving).rotation.z = s*.21;
          this.part(new THREE.DodecahedronGeometry(.35),leaf,s*.94,-1,0,this.moving);
          this.part(new THREE.ConeGeometry(.18,1,6),bark,s*.49,2,0,this.body).rotation.z = -s*.55;
          this.part(new THREE.OctahedronGeometry(.12),this.mat(0xffbd56),s*.2,1.35,.48,this.body).scale.y = .6;
        }
        this.part(new THREE.DodecahedronGeometry(.62),leaf,0,1.94,0,this.body).scale.y = .52;
      }
    }
    const ward = this.track(new THREE.MeshBasicMaterial({ color: 0x7beeff, transparent: true, opacity: .34, depthWrite: false }));
    this.ward = this.part(new THREE.IcosahedronGeometry(1, 1), ward, 0, this.height*.45, 0, this.body, false);
    this.ward.scale.set(sim.radius*1.65, this.height*.6, sim.radius*2.2);
  }

  private part(geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D, outline: number | false = 1.07): THREE.Mesh {
    const m = toonMesh(this.track(geo), mat, { outline });
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  }

  private eyes(y: number, z: number, gap: number, size: number, parent: THREE.Object3D): void {
    const mat = this.track(new THREE.MeshBasicMaterial({ color: 0x3b3150 }));
    for (const s of [-1, 1]) {
      const e = this.part(new THREE.SphereGeometry(size, 10, 8), mat, s * gap, y, z, parent, false);
      e.scale.y = 1.5;
    }
  }

  /** 滾滾蒲：毛茸茸的種子球，頭上兩片葉子、前方一對小角 */
  private buildCharger(): void {
    this.moving.position.y = 0.55;
    const fluff = this.mat(0xffd9a0);
    this.part(new THREE.IcosahedronGeometry(0.52, 1), fluff, 0, 0, 0, this.moving);
    const tuft = this.mat(0xfff3da);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      this.part(new THREE.SphereGeometry(0.14, 8, 6), tuft, Math.cos(a) * 0.5, Math.sin(a) * 0.5, -0.12, this.moving, false);
    }
    const leaf = this.mat(0x5fc46a);
    for (const s of [-1, 1]) {
      const l = this.part(new THREE.ConeGeometry(0.13, 0.42, 6), leaf, s * 0.14, 0.62, 0, this.moving);
      l.rotation.z = -s * 0.5;
    }
    const horn = this.mat(0xffffff);
    for (const s of [-1, 1]) {
      const h = this.part(new THREE.ConeGeometry(0.08, 0.28, 6), horn, s * 0.2, -0.08, 0.55, this.moving);
      h.rotation.x = Math.PI / 2;
    }
    this.eyes(0.12, 0.47, 0.18, 0.06, this.moving);
  }

  /** 燈籠蕈：細柄大傘帽，帽下掛著發光孢子 */
  private buildShooter(): void {
    const stem = this.mat(0xf6ead6);
    this.part(new THREE.CylinderGeometry(0.2, 0.3, 0.75, 10), stem, 0, 0.4, 0, this.body);
    this.eyes(0.52, 0.22, 0.1, 0.045, this.body);
    this.moving.position.y = 0.8;
    const cap = this.mat(0x7a6be0);
    this.part(new THREE.SphereGeometry(0.58, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), cap, 0, 0, 0, this.moving);
    this.part(new THREE.CircleGeometry(0.57, 20).rotateX(Math.PI / 2), this.mat(0xd9d0ff), 0, 0, 0, this.moving, false);
    const glow = this.track(new THREE.MeshBasicMaterial({ color: 0xaef7ff }));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.3;
      this.part(new THREE.SphereGeometry(0.075, 8, 6), glow, Math.cos(a) * 0.38, 0.4, Math.sin(a) * 0.38, this.moving, false);
    }
  }

  /** 苔岩像：疊起來的岩塊，肩上長苔，兩隻大拳頭 */
  private buildBrute(): void {
    const rock = this.mat(0x9a94ad);
    const dark = this.mat(0x7c7692);
    const moss = this.mat(0x6fbf5f);
    for (const s of [-1, 1]) this.part(new THREE.CylinderGeometry(0.25, 0.3, 0.5, 7), dark, s * 0.36, 0.25, 0, this.body);
    this.part(new THREE.DodecahedronGeometry(0.78), rock, 0, 1.15, 0, this.body).scale.set(1.1, 0.95, 0.85);
    this.part(new THREE.DodecahedronGeometry(0.36), dark, 0, 1.95, 0.2, this.body);
    this.part(new THREE.SphereGeometry(0.42, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), moss, 0, 2.05, 0.1, this.body).scale.y = 0.7;
    const eye = this.track(new THREE.MeshBasicMaterial({ color: 0xffd166 }));
    for (const s of [-1, 1]) this.part(new THREE.SphereGeometry(0.06, 8, 6), eye, s * 0.13, 1.95, 0.53, this.body, false);
    // 手臂以肩膀為軸，往前舉起再砸下
    this.moving.position.y = 1.5;
    for (const s of [-1, 1]) {
      this.part(new THREE.CylinderGeometry(0.17, 0.2, 0.8, 7), dark, s * 0.92, -0.35, 0, this.moving);
      this.part(new THREE.DodecahedronGeometry(0.36), rock, s * 0.95, -0.9, 0, this.moving);
      this.part(new THREE.SphereGeometry(0.28, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2), moss, s * 0.85, 0.12, 0, this.moving, false);
    }
  }

  protected override get dazed(): boolean {
    return this.sim.broken || this.sim.dizzy;
  }

  update(alpha: number, dt: number): void {
    const { sim } = this;
    const d = sim.def;
    this.updateCommon(dt);

    this.root.position.lerpVectors(sim.prevPos, sim.pos, alpha);
    // 被挑空的前半段在空中
    this.root.position.y = sim.airborne ? Math.sin(Math.PI * Math.min(1, sim.t / 0.8)) * 1.6 : 0;
    this.root.rotation.y = sim.prevFacing + angleDiff(sim.facing, sim.prevFacing) * alpha;
    const forest = sim instanceof ForestMob ? sim : null;
    if (this.core && sim instanceof MajorBoss) this.core.visible = sim.exposed;
    this.plates.forEach((plate,i) => plate.visible = sim instanceof MajorBoss ? sim.armor > 0 : i < (forest?.arms ?? 0));
    if (this.ward) this.ward.visible = !!forest?.shield && sim.alive;
    if (forest?.jumping) this.root.position.y = 1.5 * Math.sin(Math.PI * sim.t / .4);
    this.bar.anchor.set(this.root.position.x, this.height * (forest?.size ?? 1) + .4 + this.root.position.y, this.root.position.z);

    const speed = dt > 0 ? sim.pos.distanceTo(sim.prevPos) * 60 : 0;
    const walking = sim.state === 'chase' && speed > 0.3;
    if (walking) this.walkT += dt;
    const tele = sim.state === 'tele' ? Math.min(1, sim.t / d.telegraph) : 0;

    // 出生彈出、死亡縮小
    let scale = 1;
    if (sim.state === 'spawn') {
      const u = Math.min(1, sim.t / 0.35);
      scale = u * (1 + 0.35 * Math.sin(u * Math.PI));
    } else if (sim.state === 'dead') scale = Math.max(0.01, 1 - sim.t / 0.4);

    const slumped = sim.state === 'broken' || sim.state === 'dead';
    const wantLean = slumped ? 0.35 : sim.state === 'stun' ? -0.4 : 0;
    if (sim.hitstop <= 0) this.lean += (wantLean - this.lean) * (1 - Math.exp(-16 * dt));
    this.body.rotation.x = this.lean;

    let squash = slumped ? 0.85 : 1;
    const k = 1 - Math.exp(-18 * dt);
    switch (sim.mob) {
      case 'charger':
        if (forest) {
          this.legs.forEach((leg, i) => leg.rotation.x = walking ? (i === 0 || i === 3 ? 1 : -1) * .6 * Math.sin(this.walkT * 14) : 0);
          this.body.position.y = sim.state === 'attack' ? .18 : 0;
          squash -= tele * .2;
          break;
        }
        // 走路是蹦跳，衝撞時往前滾
        this.body.position.y = walking ? Math.abs(Math.sin(this.walkT * 9)) * 0.22 : 0;
        if (sim.state === 'attack') this.moving.rotation.x += 24 * dt;
        else this.moving.rotation.x = angleDiff(this.moving.rotation.x, 0) * (1 - k);
        squash -= tele * 0.28;
        break;
      case 'shooter':
        if (forest?.species === 'sprite') this.body.position.y = .1 * Math.sin(this.time * 4);
        this.body.rotation.z = walking ? Math.sin(this.walkT * 8) * 0.12 : 0;
        // 蓄力時傘帽鼓起，射出瞬間回彈
        this.moving.scale.setScalar(1 + tele * 0.3 + (sim.state === 'recover' && sim.t < 0.15 ? -0.2 : 0));
        break;
      case 'brute': {
        if (forest?.species === 'slime') {
          squash -= tele * .42;
          this.body.position.y = walking ? Math.abs(Math.sin(this.walkT * 8)) * .16 : 0;
          break;
        }
        this.body.rotation.z = walking ? Math.sin(this.walkT * 5) * 0.07 : 0;
        const arm = tele > 0 ? -2.7 * Math.min(1, tele * 1.6) : sim.state === 'recover' ? -0.9 * Math.max(0, 1 - sim.t / d.recovery) : 0;
        this.moving.rotation.x += (arm - this.moving.rotation.x) * (sim.state === 'recover' && sim.t < 0.15 ? 1 : k);
        break;
      }
    }
    scale *= forest?.size ?? 1;
    const xz = scale / Math.sqrt(squash);
    this.body.scale.set(xz, scale * squash, xz);

    // 地面預警
    this.ghosts.forEach(({body,lane},i) => {
      const ghost = sim instanceof MajorBoss && sim.shadows[i];
      body.visible = !!ghost;
      lane.group.visible = !!ghost && ghost.time < 0;
      if (!ghost) return;
      const dx = ghost.end.x-ghost.start.x, dz = ghost.end.z-ghost.start.z;
      body.position.set(ghost.pos.x,.12,ghost.pos.z);
      body.rotation.y = lane.group.rotation.y = Math.atan2(dx,dz);
      lane.group.position.set(ghost.start.x,0,ghost.start.z);
      lane.set(2,Math.hypot(dx,dz),tele);
    });
    const warn = sim.state === 'tele' && !(sim instanceof MajorBoss && sim.move === '星影分身');
    const aimed = sim instanceof MajorBoss ? !sim.rushing : forest && (forest.species === 'cap' || forest.species === 'slime' || forest.castingVines);
    this.circle.group.visible = (warn && (sim.mob === 'brute' || !!aimed)) || !!forest?.jumping;
    this.lane.group.visible = warn && !this.circle.group.visible;
    if (this.circle.group.visible) {
      const c = aimed && forest ? forest.aim : sim.slamCenter;
      this.circle.group.position.set(c.x, 0, c.z);
      this.circle.set(d.attackRadius, forest?.jumping ? 1 : tele);
    } else if (this.lane.group.visible) {
      const len = sim.mob === 'charger' ? d.dashDist + d.attackRadius : d.attackRange;
      this.lane.group.position.set(this.root.position.x, 0, this.root.position.z);
      this.lane.group.rotation.y = this.root.rotation.y;
      this.lane.set(sim.mob === 'charger' ? d.attackRadius * 2 : d.attackRadius, len, tele);
    }
  }
}
