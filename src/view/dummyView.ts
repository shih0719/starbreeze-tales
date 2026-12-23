import * as THREE from 'three';
import { T } from '../tuning';
import { angleDiff, angleTo } from '../combat/shapes';
import type { DummySim } from '../sim/dummy';
import type { EventMap } from '../sim/events';
import type { SimWorld } from '../sim/world';
import { toonMesh } from '../render/toon';
import type { Hud } from '../ui/hud';
import { radialTelegraph } from '../render/telegraph';
import { EnemyView } from './enemyView';
import { EnemyAttackView } from './enemyAttackView';

// 木樁的畫面層：模型、被打晃動、攻擊預警圈。

export class DummyView extends EnemyView {
  private readonly tiltGroup = new THREE.Group();
  private readonly tele = this.addTelegraph(radialTelegraph());
  private readonly tilt = new THREE.Vector2();
  private readonly tiltVel = new THREE.Vector2();
  private yaw = 0;
  private attacks?: EnemyAttackView;

  constructor(
    scene: THREE.Scene,
    override readonly sim: DummySim,
    world: SimWorld,
    hud: Hud,
  ) {
    super(scene, sim, world, hud);
    const base = toonMesh(this.track(new THREE.CylinderGeometry(0.55, 0.7, 0.25, 16)), this.mat(0x9b7653));
    base.position.y = 0.12;
    this.root.add(base);

    const post = toonMesh(this.track(new THREE.CylinderGeometry(0.09, 0.11, 1.0, 8)), this.mat(0x8a5a35));
    post.position.y = 0.6;
    const body = toonMesh(this.track(new THREE.CylinderGeometry(0.42, 0.36, 0.9, 14)), this.mat(0xf0cf73));
    body.position.y = 1.2;
    const rope = toonMesh(this.track(new THREE.TorusGeometry(0.42, 0.04, 6, 20)), this.mat(0xb5523b), { outline: false });
    rope.rotation.x = Math.PI / 2;
    rope.position.y = 1.25;
    const arm = toonMesh(this.track(new THREE.BoxGeometry(1.6, 0.12, 0.12)), this.mat(0x8a5a35));
    arm.position.y = 1.35;
    const head = toonMesh(this.track(new THREE.SphereGeometry(0.3, 16, 12)), this.mat(0xf0cf73));
    head.position.y = 1.9;
    const target = toonMesh(this.track(new THREE.CircleGeometry(0.16, 20)), this.mat(0xff6b6b), { outline: false, shadow: false });
    target.position.set(0, 1.22, 0.43);
    this.stars.position.y = 2.35;
    this.tiltGroup.add(post, body, rope, arm, head, target, this.stars);
    this.tiltGroup.position.y = 0.2;
    this.root.add(this.tiltGroup);

    this.tele.group.position.set(sim.pos.x, 0, sim.pos.z);
    this.bar.anchor.set(sim.pos.x, 2.75, sim.pos.z);
  }

  protected override onHit(e: EventMap['hit']): void {
    const push = 2.5 + e.knockback * 5;
    // 晃動方向轉到木樁自己的座標系
    const c = Math.cos(-this.yaw);
    const s = Math.sin(-this.yaw);
    this.tiltVel.x += (e.dirX * c + e.dirZ * s) * push;
    this.tiltVel.y += (-e.dirX * s + e.dirZ * c) * push;
  }

  update(alpha: number, dt: number): void {
    const sim = this.sim;
    this.updateCommon(dt);
    const cast = sim.cast;
    if (cast && !this.attacks) {
      this.attacks = this.track(new EnemyAttackView());
      this.ground.add(this.attacks.group);
    }
    if (this.attacks) {
      this.attacks.group.visible = !!cast;
      if (cast) this.attacks.update(cast, dt);
    }
    this.root.position.lerpVectors(sim.prevPos, sim.pos, alpha);
    this.root.position.y = cast?.height ?? 0;
    this.bar.anchor.copy(this.root.position);
    this.bar.anchor.y += 2.75;

    // 轉向鎖定的玩家
    const tgt = this.world.players.find((p) => p.id === sim.targetId);
    if (cast) {
      this.yaw = cast.facing + (cast.kind === 'spin' ? cast.active * 8 * Math.PI : 0);
    } else if (tgt && sim.alive) {
      const want = angleTo(sim.pos, tgt.pos);
      this.yaw += angleDiff(want, this.yaw) * (1 - Math.exp(-4 * dt));
    }
    this.root.rotation.y = this.yaw;

    // 晃動彈簧（頓幀時凍結，讓打擊停頓更明顯）；星碎或擊破時往前癱倒
    if (sim.hitstop <= 0) {
      const biasZ = sim.broken || !sim.alive ? 0.5 : 0;
      this.tiltVel.x += (-70 * this.tilt.x - 7 * this.tiltVel.x) * dt;
      this.tiltVel.y += (-70 * (this.tilt.y - biasZ) - 7 * this.tiltVel.y) * dt;
      this.tilt.addScaledVector(this.tiltVel, dt);
      this.tilt.clampLength(0, 0.9);
    }
    this.tiltGroup.rotation.x = this.tilt.y;
    this.tiltGroup.rotation.z = -this.tilt.x;

    const tele = sim.atk === 'tele';
    const u = cast?.warning ? cast.progress : tele ? Math.min(1, sim.atkT / T.dummy.telegraph) : 0;
    const squash = 1 - 0.12 * u;
    this.tiltGroup.scale.set(1 / Math.sqrt(squash), squash, 1 / Math.sqrt(squash));
    this.tele.group.visible = tele;
    if (tele) this.tele.set(T.dummy.attackRadius, u);
  }
}
