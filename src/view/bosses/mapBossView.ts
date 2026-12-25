import * as THREE from 'three';
import { angleDiff } from '../../combat/shapes';
import { cloneBossModel, type BossRig } from '../../render/bossModel';
import { laneTelegraph, radialTelegraph, ringTelegraph, type LaneTelegraph, type RadialTelegraph, type RingTelegraph } from '../../render/telegraph';
import { OUTLINE_COLOR } from '../../render/toon';
import type { MapBossSim, Mark } from '../../sim/bosses/mapBoss';
import type { SimWorld } from '../../sim/world';
import type { Hud } from '../../ui/hud';
import { EnemyView } from '../enemyView';

// 地圖 Boss 畫面的共用部分：模型、出場與死亡、依標記顯示紅色預警、落下時通知子類別播特效。

type Shape = { kind: 'lane'; t: LaneTelegraph } | { kind: 'donut'; t: RingTelegraph } | { kind: 'radial'; t: RadialTelegraph };

export abstract class MapBossView<S extends MapBossSim = MapBossSim> extends EnemyView {
  protected readonly rig: BossRig;
  /** 身體材質：會跟著受擊閃白 */
  protected readonly body: THREE.MeshToonMaterial;
  /** 發光零件的材質，color 會乘上頂點色 */
  protected readonly glow: THREE.MeshBasicMaterial;
  private readonly pool = new Map<string, Shape[]>();
  private readonly used = new Map<string, number>();
  private seenAtk = -1;
  private seenT = 0;

  constructor(scene: THREE.Scene, override readonly sim: S, world: SimWorld, hud: Hud, starHeight = 4) {
    super(scene, sim, world, hud, false);
    this.body = this.mat(0xffffff);
    this.body.vertexColors = true;
    this.glow = this.track(new THREE.MeshBasicMaterial({ vertexColors: true }));
    const ink = this.track(new THREE.MeshBasicMaterial({ color: OUTLINE_COLOR, side: THREE.BackSide }));
    this.rig = cloneBossModel(sim.boss, this.body, this.glow, ink);
    this.root.add(this.rig.root, this.stars);
    this.stars.position.y = starHeight;
    this.stars.scale.setScalar(1.8);
  }

  /** 擺姿勢與更新特效。dt 在頓幀時為 0 */
  protected abstract animate(dt: number): void;
  /** 標記落下的瞬間（單機、房主、訪客都會呼叫），用來播特效 */
  protected onMark(_mark: Mark, _index: number): void {}

  update(alpha: number, dt: number): void {
    const { sim } = this;
    this.updateCommon(dt);
    this.root.position.lerpVectors(sim.prevPos, sim.pos, alpha);
    this.root.rotation.y = sim.prevFacing + angleDiff(sim.facing, sim.prevFacing) * alpha;
    let y = 0;
    let scale = 1;
    if (sim.state === 'intro') y = -5 * Math.pow(1 - Math.min(1, sim.t / (sim.cfg.introTime * 0.6)), 2);
    if (sim.state === 'dead') scale = Math.max(0.01, 1 - Math.pow(Math.max(0, sim.t - 1.4) / 1.1, 2));
    this.root.position.y = y;
    this.root.scale.setScalar(scale);
    this.animate(sim.hitstop > 0 ? 0 : dt);
    this.updateMarks();
  }

  private updateMarks(): void {
    const { sim } = this;
    for (const list of this.pool.values()) for (const s of list) s.t.group.visible = false;
    if (sim.state !== 'cast') return;
    if (sim.atkSeq !== this.seenAtk) {
      this.seenAtk = sim.atkSeq;
      this.seenT = 0;
    }
    this.used.clear();
    sim.marks.forEach((m, i) => {
      if (m.at > this.seenT && m.at <= sim.t) this.onMark(m, i);
      if (sim.t >= m.from && sim.t < m.at) this.show(m, (sim.t - m.from) / Math.max(0.01, m.at - m.from));
    });
    this.seenT = Math.max(this.seenT, sim.t);
  }

  private show(m: Mark, u: number): void {
    const key = m.width !== null ? 'lane' : m.inner > 0 ? 'donut' : `radial${m.arcDeg ?? ''}`;
    let list = this.pool.get(key);
    if (!list) this.pool.set(key, (list = []));
    const n = this.used.get(key) ?? 0;
    this.used.set(key, n + 1);
    const s = (list[n] ??= this.create(m));
    s.t.group.visible = true;
    s.t.group.position.set(m.x, 0, m.z);
    s.t.group.rotation.y = m.facing;
    if (s.kind === 'lane') s.t.set(m.width!, m.range, u);
    else if (s.kind === 'donut') s.t.set(m.inner, m.range, u);
    else s.t.set(m.range, u);
  }

  private create(m: Mark): Shape {
    if (m.width !== null) return { kind: 'lane', t: this.addTelegraph(laneTelegraph()) };
    if (m.inner > 0) return { kind: 'donut', t: this.addTelegraph(ringTelegraph()) };
    return { kind: 'radial', t: this.addTelegraph(radialTelegraph(m.arcDeg ?? undefined)) };
  }
}
