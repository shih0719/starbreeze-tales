import * as THREE from 'three';
import { T } from '../tuning';
import { angleDiff, angleTo } from '../combat/shapes';
import type { DummySim } from '../sim/dummy';
import type { SimWorld } from '../sim/world';
import { toon, toonMesh } from '../render/toon';
import { COLOR } from '../render/fx';
import type { Hud, WorldBar } from '../ui/hud';

// 木樁的畫面層：模型、被打晃動、星碎星星、攻擊預警圈、頭頂血條。

export class DummyView {
  private readonly root = new THREE.Group();
  private readonly tiltGroup = new THREE.Group();
  private readonly stars = new THREE.Group();
  private readonly mats: THREE.MeshToonMaterial[] = [];
  private readonly teleGroup = new THREE.Group();
  private readonly teleFill: THREE.Mesh;
  private readonly teleFillMat: THREE.MeshBasicMaterial;
  private readonly bar: WorldBar;
  private readonly disposables: { dispose(): void }[] = [];
  private readonly unsub: () => void;

  private readonly tilt = new THREE.Vector2();
  private readonly tiltVel = new THREE.Vector2();
  private flashT = 0;
  private time = 0;
  private yaw = 0;

  constructor(
    private readonly scene: THREE.Scene,
    readonly sim: DummySim,
    private readonly world: SimWorld,
    hud: Hud,
  ) {
    const m = (c: number) => {
      const mat = toon(c);
      this.mats.push(mat);
      this.disposables.push(mat);
      return mat;
    };
    const geo = <G extends THREE.BufferGeometry>(g: G) => {
      this.disposables.push(g);
      return g;
    };

    const base = toonMesh(geo(new THREE.CylinderGeometry(0.55, 0.7, 0.25, 16)), m(0x9b7653));
    base.position.y = 0.12;
    this.root.add(base);

    const post = toonMesh(geo(new THREE.CylinderGeometry(0.09, 0.11, 1.0, 8)), m(0x8a5a35));
    post.position.y = 0.6;
    const body = toonMesh(geo(new THREE.CylinderGeometry(0.42, 0.36, 0.9, 14)), m(0xf0cf73));
    body.position.y = 1.2;
    const rope = toonMesh(geo(new THREE.TorusGeometry(0.42, 0.04, 6, 20)), m(0xb5523b), { outline: false });
    rope.rotation.x = Math.PI / 2;
    rope.position.y = 1.25;
    const arm = toonMesh(geo(new THREE.BoxGeometry(1.6, 0.12, 0.12)), m(0x8a5a35));
    arm.position.y = 1.35;
    const head = toonMesh(geo(new THREE.SphereGeometry(0.3, 16, 12)), m(0xf0cf73));
    head.position.y = 1.9;
    const target = toonMesh(geo(new THREE.CircleGeometry(0.16, 20)), m(0xff6b6b), { outline: false, shadow: false });
    target.position.set(0, 1.22, 0.43);
    this.tiltGroup.add(post, body, rope, arm, head, target);
    this.tiltGroup.position.y = 0.2;
    this.root.add(this.tiltGroup);

    const starGeo = geo(new THREE.OctahedronGeometry(0.1));
    const starMat = new THREE.MeshBasicMaterial({ color: COLOR.star });
    this.disposables.push(starMat);
    for (let i = 0; i < 5; i++) {
      const s = new THREE.Mesh(starGeo, starMat);
      const a = (i / 5) * Math.PI * 2;
      s.position.set(Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5);
      this.stars.add(s);
    }
    this.stars.position.y = 2.35;
    this.stars.visible = false;
    this.tiltGroup.add(this.stars);

    const ringMat = new THREE.MeshBasicMaterial({ color: COLOR.danger, transparent: true, opacity: 0.9, depthWrite: false });
    this.teleFillMat = new THREE.MeshBasicMaterial({ color: COLOR.danger, transparent: true, opacity: 0.35, depthWrite: false });
    this.disposables.push(ringMat, this.teleFillMat);
    const ring = new THREE.Mesh(geo(new THREE.RingGeometry(0.95, 1, 64)), ringMat);
    this.teleFill = new THREE.Mesh(geo(new THREE.CircleGeometry(1, 64)), this.teleFillMat);
    for (const t of [ring, this.teleFill]) t.rotation.x = -Math.PI / 2;
    ring.position.y = 0.04;
    this.teleFill.position.y = 0.03;
    this.teleGroup.add(ring, this.teleFill);
    this.teleGroup.visible = false;

    this.root.position.copy(sim.pos);
    this.teleGroup.position.set(sim.pos.x, 0, sim.pos.z);
    scene.add(this.root, this.teleGroup);

    this.bar = hud.createBar();
    this.bar.anchor.set(sim.pos.x, 2.75, sim.pos.z);

    this.unsub = world.bus.on('hit', (e) => {
      if (e.target !== sim.id) return;
      this.flashT = 0.12;
      const push = 2.5 + e.knockback * 5;
      // 晃動方向轉到木樁自己的座標系
      const c = Math.cos(-this.yaw);
      const s = Math.sin(-this.yaw);
      this.tiltVel.x += (e.dirX * c + e.dirZ * s) * push;
      this.tiltVel.y += (-e.dirX * s + e.dirZ * c) * push;
    });
  }

  update(dt: number): void {
    const sim = this.sim;
    this.time += dt;

    // 轉向鎖定的玩家
    const tgt = this.world.players.find((p) => p.id === sim.targetId);
    if (tgt && sim.alive) {
      const want = angleTo(sim.pos, tgt.pos);
      this.yaw += angleDiff(want, this.yaw) * (1 - Math.exp(-4 * dt));
    }
    this.root.rotation.y = this.yaw;

    // 晃動彈簧（頓幀時凍結，讓打擊停頓更明顯）；星碎或擊破時往前癱倒
    if (sim.hitstop <= 0) {
      const broken = sim.stagger.broken || !sim.alive;
      const biasZ = broken ? 0.5 : 0;
      this.tiltVel.x += (-70 * this.tilt.x - 7 * this.tiltVel.x) * dt;
      this.tiltVel.y += (-70 * (this.tilt.y - biasZ) - 7 * this.tiltVel.y) * dt;
      this.tilt.addScaledVector(this.tiltVel, dt);
      this.tilt.clampLength(0, 0.9);
    }
    this.tiltGroup.rotation.x = this.tilt.y;
    this.tiltGroup.rotation.z = -this.tilt.x;

    const tele = sim.atk === 'tele';
    const u = tele ? Math.min(1, sim.atkT / T.dummy.telegraph) : 0;
    const squash = 1 - 0.12 * u;
    this.tiltGroup.scale.set(1 / Math.sqrt(squash), squash, 1 / Math.sqrt(squash));
    this.teleGroup.visible = tele;
    if (tele) {
      this.teleGroup.scale.setScalar(T.dummy.attackRadius);
      this.teleFill.scale.setScalar(Math.max(0.001, u));
      this.teleFillMat.opacity = 0.25 + u * 0.3;
    }

    this.stars.visible = sim.stagger.broken;
    this.stars.rotation.y = this.time * 4;

    if (this.flashT > 0) this.flashT -= dt;
    const f = Math.max(0, this.flashT) / 0.12;
    const tint = sim.stagger.broken ? 0.25 + Math.sin(this.time * 10) * 0.1 : 0;
    for (const mat of this.mats) mat.emissive.setRGB(f + tint, f + tint * 0.45, f + tint * 0.85);

    this.bar.set(sim.hp / T.dummy.maxHp, sim.stagger.ratio, sim.stagger.broken);
  }

  dispose(): void {
    this.unsub();
    this.scene.remove(this.root, this.teleGroup);
    this.bar.dispose();
    for (const d of this.disposables) d.dispose();
  }
}
