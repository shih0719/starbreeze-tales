import * as THREE from 'three';
import type { EnemySim } from '../sim/enemy';
import type { EventMap } from '../sim/events';
import type { SimWorld } from '../sim/world';
import { toon } from '../render/toon';
import { COLOR } from '../render/fx';
import type { Hud, WorldBar } from '../ui/hud';

// 所有敵人畫面層的共用部分：受擊閃白、星碎星星、頭頂血條、資源釋放。

export abstract class EnemyView {
  /** 跟著敵人移動與轉向 */
  protected readonly root = new THREE.Group();
  /** 地面預警等不跟著身體晃動的東西 */
  protected readonly ground = new THREE.Group();
  protected readonly stars = new THREE.Group();
  protected time = 0;
  private readonly mats: THREE.MeshToonMaterial[] = [];
  private readonly disposables: { dispose(): void }[] = [];
  /** 頭頂血條；Boss 用 HUD 的大血條，沒有頭頂條 */
  protected readonly bar: WorldBar;
  private readonly unsub: () => void;
  private flashT = 0;

  constructor(
    private readonly scene: THREE.Scene,
    readonly sim: EnemySim,
    protected readonly world: SimWorld,
    hud: Hud,
    headBar = true,
  ) {
    const starGeo = this.track(new THREE.OctahedronGeometry(0.1));
    const starMat = this.track(new THREE.MeshBasicMaterial({ color: COLOR.star }));
    for (let i = 0; i < 5; i++) {
      const s = new THREE.Mesh(starGeo, starMat);
      const a = (i / 5) * Math.PI * 2;
      s.position.set(Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5);
      this.stars.add(s);
    }
    this.stars.visible = false;
    this.root.position.copy(sim.pos);
    scene.add(this.root, this.ground);

    this.bar = headBar ? hud.createBar() : { anchor: new THREE.Vector3(), set: () => {}, dispose: () => {} };
    this.unsub = world.bus.on('hit', (e) => {
      if (e.target !== sim.id) return;
      this.flashT = 0.12;
      this.onHit(e);
    });
  }

  /** 是否顯示頭上的星星 */
  protected get dazed(): boolean {
    return this.sim.broken;
  }

  protected onHit(_e: EventMap['hit']): void {}

  /** 登記要在 dispose 時釋放的資源 */
  protected track<D extends { dispose(): void }>(d: D): D {
    this.disposables.push(d);
    return d;
  }

  /** 會跟著受擊閃白的卡通材質 */
  protected mat(color: number): THREE.MeshToonMaterial {
    const m = this.track(toon(color));
    this.mats.push(m);
    return m;
  }

  /** 紅色地面預警用的半透明材質 */
  protected dangerMat(opacity: number): THREE.MeshBasicMaterial {
    return this.track(new THREE.MeshBasicMaterial({ color: COLOR.danger, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide }));
  }

  /** 圓形預警：外框 + 由內往外填滿 */
  protected makeCircleTelegraph(): { group: THREE.Group; set(radius: number, u: number): void } {
    const group = new THREE.Group();
    const fillMat = this.dangerMat(0.35);
    const ring = new THREE.Mesh(this.track(new THREE.RingGeometry(0.95, 1, 64)), this.dangerMat(0.9));
    const fill = new THREE.Mesh(this.track(new THREE.CircleGeometry(1, 64)), fillMat);
    for (const t of [ring, fill]) t.rotation.x = -Math.PI / 2;
    ring.position.y = 0.04;
    fill.position.y = 0.03;
    group.add(ring, fill);
    group.visible = false;
    this.ground.add(group);
    return {
      group,
      set: (radius, u) => {
        group.scale.set(radius, 1, radius);
        fill.scale.setScalar(Math.max(0.001, u));
        fillMat.opacity = 0.25 + u * 0.3;
      },
    };
  }

  protected updateCommon(dt: number): void {
    const { sim } = this;
    this.time += dt;
    this.stars.visible = this.dazed && sim.alive;
    this.stars.rotation.y = this.time * 4;
    if (this.flashT > 0) this.flashT -= dt;
    const f = Math.max(0, this.flashT) / 0.12;
    const tint = sim.broken ? 0.25 + Math.sin(this.time * 10) * 0.1 : 0;
    // 緩速中帶冰青色
    const ice = sim.chillT > 0 ? 0.32 * Math.min(1, sim.chillT / 0.4) : 0;
    for (const mat of this.mats) mat.emissive.setRGB(f + tint, f + tint * 0.45 + ice * 0.75, f + tint * 0.85 + ice);
    this.bar.set(sim.hp / sim.maxHp, sim.stagger.ratio, sim.broken);
  }

  abstract update(alpha: number, dt: number): void;

  dispose(): void {
    this.unsub();
    this.scene.remove(this.root, this.ground);
    this.bar.dispose();
    for (const d of this.disposables) d.dispose();
  }
}
