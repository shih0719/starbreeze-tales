import * as THREE from 'three';
import { angleDiff } from '../combat/shapes';
import type { MobSim } from '../sim/mob';
import type { MobKind } from '../sim/enemy';
import type { SimWorld } from '../sim/world';
import { toonMesh } from '../render/toon';
import type { Hud } from '../ui/hud';
import { EnemyView } from './enemyView';

// 雜兵的畫面層。模型都面向 +Z；預警形狀依種類不同：直線（衝撞、射擊）或圓形（砸地）。

const HEIGHT: Record<MobKind, number> = { charger: 1.5, shooter: 1.75, brute: 2.7 };

export class MobView extends EnemyView {
  /** 身體（晃動、壓扁、翻滾都套在這裡） */
  private readonly body = new THREE.Group();
  /** 依種類使用：衝撞翻滾的球體、砸地的手臂 */
  private readonly moving = new THREE.Group();
  private readonly circle = this.makeCircleTelegraph();
  private readonly lane = new THREE.Group();
  private readonly laneFill: THREE.Mesh;
  private walkT = 0;
  private lean = 0;

  constructor(
    scene: THREE.Scene,
    override readonly sim: MobSim,
    world: SimWorld,
    hud: Hud,
  ) {
    super(scene, sim, world, hud);
    this.root.add(this.body);
    this.body.add(this.moving);
    if (sim.mob === 'charger') this.buildCharger();
    else if (sim.mob === 'shooter') this.buildShooter();
    else this.buildBrute();
    this.stars.position.y = HEIGHT[sim.mob];
    this.root.add(this.stars);

    // 直線預警：長度 1、從原點往 +Z 延伸，使用時再縮放
    const strip = this.track(new THREE.PlaneGeometry(1, 1));
    strip.rotateX(-Math.PI / 2);
    strip.translate(0, 0, 0.5);
    const back = new THREE.Mesh(strip, this.dangerMat(0.25));
    this.laneFill = new THREE.Mesh(strip, this.dangerMat(0.45));
    back.position.y = 0.03;
    this.laneFill.position.y = 0.04;
    this.lane.add(back, this.laneFill);
    this.lane.visible = false;
    this.ground.add(this.lane);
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
    this.root.rotation.y = sim.prevFacing + angleDiff(sim.facing, sim.prevFacing) * alpha;
    this.bar.anchor.set(this.root.position.x, HEIGHT[sim.mob] + 0.4, this.root.position.z);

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
        // 走路是蹦跳，衝撞時往前滾
        this.body.position.y = walking ? Math.abs(Math.sin(this.walkT * 9)) * 0.22 : 0;
        if (sim.state === 'attack') this.moving.rotation.x += 24 * dt;
        else this.moving.rotation.x = angleDiff(this.moving.rotation.x, 0) * (1 - k);
        squash -= tele * 0.28;
        break;
      case 'shooter':
        this.body.rotation.z = walking ? Math.sin(this.walkT * 8) * 0.12 : 0;
        // 蓄力時傘帽鼓起，射出瞬間回彈
        this.moving.scale.setScalar(1 + tele * 0.3 + (sim.state === 'recover' && sim.t < 0.15 ? -0.2 : 0));
        break;
      case 'brute': {
        this.body.rotation.z = walking ? Math.sin(this.walkT * 5) * 0.07 : 0;
        const arm = tele > 0 ? -2.7 * Math.min(1, tele * 1.6) : sim.state === 'recover' ? -0.9 * Math.max(0, 1 - sim.t / d.recovery) : 0;
        this.moving.rotation.x += (arm - this.moving.rotation.x) * (sim.state === 'recover' && sim.t < 0.15 ? 1 : k);
        break;
      }
    }
    const xz = scale / Math.sqrt(squash);
    this.body.scale.set(xz, scale * squash, xz);

    // 地面預警
    const warn = sim.state === 'tele';
    this.circle.group.visible = warn && sim.mob === 'brute';
    this.lane.visible = warn && sim.mob !== 'brute';
    if (this.circle.group.visible) {
      const c = sim.slamCenter;
      this.circle.group.position.set(c.x, 0, c.z);
      this.circle.set(d.attackRadius, tele);
    } else if (this.lane.visible) {
      const len = sim.mob === 'charger' ? d.dashDist + d.attackRadius : d.attackRange;
      this.lane.position.set(this.root.position.x, 0, this.root.position.z);
      this.lane.rotation.y = this.root.rotation.y;
      this.lane.scale.set(sim.mob === 'charger' ? d.attackRadius * 2 : d.attackRadius, 1, len);
      this.laneFill.scale.z = Math.max(0.001, tele);
    }
  }
}
