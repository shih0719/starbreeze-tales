import * as THREE from 'three';
import { T } from '../tuning';
import { angleDiff, DEG } from '../combat/shapes';
import type { BossSim } from '../sim/boss';
import type { SimWorld } from '../sim/world';
import { toonMesh } from '../render/toon';
import type { Hud } from '../ui/hud';
import { EnemyView } from './enemyView';

// 齒輪守衛 卡隆：黃銅軀幹、背後的大齒輪與核心、兩隻鐵拳。模型面向 +Z。
// 血條由 HUD 上方的 Boss 條顯示，不用頭頂條。

const CORE_CLOSED = new THREE.Color(0x3f6f86);
const CORE_OPEN = new THREE.Color(0x8ffcff);

export class BossView extends EnemyView {
  private readonly torso = new THREE.Group();
  private readonly arms: THREE.Group[] = [];
  private readonly gears: THREE.Object3D[] = [];
  private readonly plates: THREE.Mesh[] = [];
  private readonly core: THREE.Mesh;
  private readonly coreMat: THREE.MeshBasicMaterial;
  private readonly halo: THREE.Mesh;
  private readonly haloMat: THREE.MeshBasicMaterial;
  private readonly eyeMat: THREE.MeshBasicMaterial;
  private readonly circle = this.makeCircleTelegraph();
  private readonly sector = new THREE.Group();
  private readonly sectorFill: THREE.Mesh;
  private readonly lane = new THREE.Group();
  private readonly laneFill: THREE.Mesh;
  private twist = 0;
  private lean = 0;
  private open = 0;
  private walkT = 0;

  constructor(
    scene: THREE.Scene,
    override readonly sim: BossSim,
    world: SimWorld,
    hud: Hud,
  ) {
    super(scene, sim, world, hud, false);
    const brass = this.mat(0xe0a94a);
    const dark = this.mat(0x6d5a7e);
    const stone = this.mat(0xe9e2f2);
    const roof = this.mat(0xff7b6b);
    this.root.add(this.torso);

    const part = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D, outline: number | false = 1.05) => {
      const m = toonMesh(this.track(geo), mat, { outline });
      m.position.set(x, y, z);
      parent.add(m);
      return m;
    };

    // 腿、塔身般的軀幹、風車塔頂造型的頭
    for (const s of [-1, 1]) part(new THREE.CylinderGeometry(0.34, 0.46, 0.8, 8), dark, s * 0.55, 0.4, 0, this.root);
    part(new THREE.CylinderGeometry(0.95, 1.15, 1.7, 10), stone, 0, 1.6, 0, this.torso);
    part(new THREE.TorusGeometry(1.08, 0.12, 8, 24).rotateX(Math.PI / 2), brass, 0, 1.0, 0, this.torso, false);
    part(new THREE.TorusGeometry(0.98, 0.12, 8, 24).rotateX(Math.PI / 2), brass, 0, 2.35, 0, this.torso, false);
    part(new THREE.CylinderGeometry(0.5, 0.58, 0.55, 10), dark, 0, 2.7, 0.1, this.torso);
    part(new THREE.ConeGeometry(0.8, 0.75, 10), roof, 0, 3.3, 0.1, this.torso);
    this.eyeMat = this.track(new THREE.MeshBasicMaterial({ color: 0xffd166 }));
    part(new THREE.SphereGeometry(0.17, 12, 10), this.eyeMat, 0, 2.72, 0.62, this.torso, false);

    // 胸前小齒輪、背後大齒輪
    const chest = this.makeGear(0.42, 0.16, 8, brass);
    chest.position.set(0, 1.65, 1.08);
    const back = this.makeGear(1.35, 0.2, 12, brass);
    back.position.set(0, 1.9, -1.0);
    this.gears.push(chest, back);
    this.torso.add(chest, back);

    // 核心：平常被兩片護板遮住，過熱時護板打開
    this.coreMat = this.track(new THREE.MeshBasicMaterial({ color: CORE_CLOSED.clone() }));
    this.core = part(new THREE.IcosahedronGeometry(0.42, 1), this.coreMat, 0, 1.9, -1.3, this.torso);
    for (const s of [-1, 1]) this.plates.push(part(new THREE.BoxGeometry(0.42, 0.95, 0.12), dark, s * 0.22, 1.9, -1.72, this.torso));
    this.haloMat = this.track(new THREE.MeshBasicMaterial({ color: CORE_OPEN, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.halo = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.85, 16, 12)), this.haloMat);
    this.halo.position.copy(this.core.position);
    this.torso.add(this.halo);

    // 手臂：以肩膀為軸
    for (const s of [-1, 1]) {
      const arm = new THREE.Group();
      arm.position.set(s * 1.15, 2.2, 0);
      part(new THREE.SphereGeometry(0.38, 12, 10), brass, 0, 0, 0, arm);
      part(new THREE.CylinderGeometry(0.2, 0.24, 1.0, 8), dark, s * 0.15, -0.6, 0, arm);
      part(new THREE.DodecahedronGeometry(0.52), stone, s * 0.2, -1.3, 0, arm);
      const cuff = this.makeGear(0.42, 0.14, 8, brass);
      cuff.rotation.x = Math.PI / 2;
      cuff.position.set(s * 0.18, -0.92, 0);
      arm.add(cuff);
      this.arms.push(arm);
      this.torso.add(arm);
    }
    this.stars.position.y = 4;
    this.stars.scale.setScalar(1.8);
    this.root.add(this.stars);

    // 扇形預警（半徑 1，面向 +Z）與直線預警（長度 1）
    const arc = T.boss.sweep.arcDeg * DEG;
    const fan = this.track(new THREE.CircleGeometry(1, 48, -Math.PI / 2 - arc / 2, arc));
    fan.rotateX(-Math.PI / 2);
    this.sectorFill = new THREE.Mesh(fan, this.dangerMat(0.45));
    this.addTelegraph(this.sector, new THREE.Mesh(fan, this.dangerMat(0.28)), this.sectorFill);
    const strip = this.track(new THREE.PlaneGeometry(1, 1));
    strip.rotateX(-Math.PI / 2);
    strip.translate(0, 0, 0.5);
    this.laneFill = new THREE.Mesh(strip, this.dangerMat(0.45));
    this.addTelegraph(this.lane, new THREE.Mesh(strip, this.dangerMat(0.28)), this.laneFill);
  }

  private addTelegraph(group: THREE.Group, back: THREE.Mesh, fill: THREE.Mesh): void {
    back.position.y = 0.03;
    fill.position.y = 0.04;
    group.add(back, fill);
    group.visible = false;
    this.ground.add(group);
  }

  /** 齒輪：圓盤加一圈齒，盤面朝 Z */
  private makeGear(r: number, thick: number, teeth: number, mat: THREE.Material): THREE.Group {
    const g = new THREE.Group();
    const disc = toonMesh(this.track(new THREE.CylinderGeometry(r * 0.82, r * 0.82, thick, 20).rotateX(Math.PI / 2)), mat, { outline: 1.05 });
    g.add(disc);
    const tooth = this.track(new THREE.BoxGeometry(r * 0.28, r * 0.3, thick));
    for (let i = 0; i < teeth; i++) {
      const a = (i / teeth) * Math.PI * 2;
      const t = toonMesh(tooth, mat, { outline: 1.12 });
      t.position.set(Math.cos(a) * r * 0.9, Math.sin(a) * r * 0.9, 0);
      t.rotation.z = a - Math.PI / 2;
      g.add(t);
    }
    return g;
  }

  protected override get dazed(): boolean {
    return this.sim.broken || this.sim.state === 'dizzy';
  }

  update(alpha: number, dt: number): void {
    const { sim } = this;
    const B = T.boss;
    this.updateCommon(dt);
    const frozen = sim.hitstop > 0;
    const k = frozen ? 0 : 1 - Math.exp(-14 * dt);

    this.root.position.lerpVectors(sim.prevPos, sim.pos, alpha);
    this.root.rotation.y = sim.prevFacing + angleDiff(sim.facing, sim.prevFacing) * alpha;

    const tele = sim.state === 'tele' ? Math.min(1, sim.t / sim.telegraph) : 0;
    const walking = sim.state === 'stalk' && sim.pos.distanceToSquared(sim.prevPos) > 1e-5;
    if (walking) this.walkT += dt;

    // 出場從地面升起；死亡時傾倒縮小
    let y = 0;
    let scale = 1;
    if (sim.state === 'intro') y = -4 * Math.pow(1 - Math.min(1, sim.t / (B.introTime * 0.6)), 2);
    if (sim.state === 'dead') {
      y = (Math.random() - 0.5) * 0.08;
      scale = Math.max(0.01, 1 - Math.pow(Math.max(0, sim.t - 1.4) / 1.1, 2));
    }
    this.root.position.y = y;
    this.root.scale.setScalar(scale);

    // 姿勢：軀幹扭轉（掃擊）、前傾、手臂
    let twist = 0;
    let lean = 0;
    let armX = walking ? Math.sin(this.walkT * 6) * 0.35 : 0;
    let armOut = 0.12;
    let snap = k;
    const striking = sim.state === 'recover' && sim.t < 0.25;
    if (sim.state === 'tele') {
      if (sim.move === 'sweep') {
        twist = -1.15 * sim.side;
        armOut = 1.25;
      } else if (sim.move === 'quake') armX = -2.8;
      else if (sim.move === 'charge') {
        lean = -0.2;
        armX = 0.7;
      } else armOut = 2.2;
    } else if (sim.state === 'charge') {
      lean = 0.4;
      armX = -1.4;
      snap = 1;
    } else if (striking && sim.move === 'sweep') {
      twist = -1.3 * sim.side;
      armOut = 1.25;
      snap = Math.min(1, k * 2);
    } else if (striking && sim.move === 'quake') {
      armX = -0.5;
      lean = 0.25;
      snap = 1;
    } else if (sim.state === 'phase') {
      armOut = 1.9;
      lean = -0.25;
    } else if (sim.coreOpen || sim.state === 'dead') {
      lean = 0.42;
      armX = -0.35;
    }
    this.twist += (twist - this.twist) * snap;
    this.lean += (lean - this.lean) * snap;
    this.torso.rotation.set(this.lean, this.twist, walking ? Math.sin(this.walkT * 6) * 0.04 : 0);
    this.arms.forEach((arm, i) => {
      const s = i === 0 ? -1 : 1;
      const swing = walking ? armX * s : armX;
      arm.rotation.x += (swing - arm.rotation.x) * snap;
      arm.rotation.z += (armOut * s - arm.rotation.z) * snap;
    });

    // 齒輪轉速：蓄力時變快，過熱與破防時停住
    const spin = sim.coreOpen || sim.state === 'dead' ? 0 : (1 + tele * 8) * (sim.phase === 2 ? 2 : 1);
    if (!frozen) this.gears.forEach((g, i) => (g.rotation.z += spin * dt * (i % 2 ? -0.8 : 1.6)));

    // 核心與護板
    this.open += ((sim.coreOpen ? 1 : 0) - this.open) * (1 - Math.exp(-10 * dt));
    this.plates.forEach((p, i) => {
      const s = i === 0 ? -1 : 1;
      p.position.x = s * (0.22 + this.open * 0.6);
      p.rotation.y = s * this.open * 0.9;
    });
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 9);
    this.coreMat.color.lerpColors(CORE_CLOSED, CORE_OPEN, this.open);
    this.core.scale.setScalar(1 + this.open * (0.25 + pulse * 0.15));
    this.haloMat.opacity = this.open * (0.35 + pulse * 0.3);
    this.halo.scale.setScalar(1 + pulse * 0.25);
    this.eyeMat.color.setHex(sim.coreOpen || sim.state === 'dead' ? 0x5a4d6e : sim.phase === 2 || sim.state === 'phase' ? 0xff4d5e : 0xffd166);

    // 地面預警
    const warn = sim.state === 'tele';
    const { x, z } = this.root.position;
    this.circle.group.visible = warn && (sim.move === 'quake' || sim.move === 'gale');
    this.sector.visible = warn && sim.move === 'sweep';
    this.lane.visible = warn && sim.move === 'charge';
    if (this.circle.group.visible) {
      this.circle.group.position.set(x, 0, z);
      // 召喚旋風本身沒有傷害，只用小圈提示
      this.circle.set(sim.move === 'quake' ? B.quake.radius : B.radius + 0.4, tele);
    }
    if (this.sector.visible) {
      this.sector.position.set(x, 0, z);
      this.sector.rotation.y = this.root.rotation.y;
      this.sector.scale.set(B.sweep.range, 1, B.sweep.range);
      this.sectorFill.scale.set(Math.max(0.001, tele), 1, Math.max(0.001, tele));
    }
    if (this.lane.visible) {
      this.lane.position.set(x, 0, z);
      this.lane.rotation.y = this.root.rotation.y;
      this.lane.scale.set(B.charge.radius * 2, 1, B.charge.dist + B.charge.radius);
      this.laneFill.scale.z = Math.max(0.001, tele);
    }
  }
}
