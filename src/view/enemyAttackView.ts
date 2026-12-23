import * as THREE from 'three';
import { laneTelegraph, radialTelegraph } from '../render/telegraph';
import { WindVortex } from '../render/vfx';
import { FAN_DEG, type EnemyAttack } from '../sim/enemyAttack';

const red = 0xff2346;
const gold = 0xffdc79;

/** 每隻練習木樁重用同一組預警和特效。時序、尺寸與位置都取自邏輯層。 */
export class EnemyAttackView {
  readonly group = new THREE.Group();
  private readonly circle = radialTelegraph();
  private readonly sector = radialTelegraph(FAN_DEG);
  private readonly lanes = Array.from({ length: 4 }, laneTelegraph);
  private readonly indicators = [this.circle, this.sector, ...this.lanes];
  private readonly wind = new WindVortex(1);
  private readonly meshes: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] = [];
  private readonly band = this.mesh(new THREE.RingGeometry(0.9, 1, 96).rotateX(-Math.PI / 2), red);
  private readonly rim = this.mesh(new THREE.RingGeometry(0.978, 1, 96).rotateX(-Math.PI / 2), gold);
  // 震波的亮邊向內加粗，外緣仍貼齊命中判定。
  private readonly waveRim = this.mesh(new THREE.RingGeometry(0.956, 1, 96).rotateX(-Math.PI / 2), gold);
  private readonly beams = [0, 1].map(() => this.mesh(new THREE.BoxGeometry(), red));
  private readonly cores = [0, 1].map(() => this.mesh(new THREE.BoxGeometry(), gold));
  private readonly orb = this.mesh(new THREE.IcosahedronGeometry(0.34, 1), 0xb5295e);
  private readonly orbit = this.mesh(new THREE.TorusGeometry(0.42, 0.055, 8, 24), gold);
  private readonly trail = Array.from({ length: 6 }, () => this.mesh(new THREE.SphereGeometry(0.23, 8, 6), red));
  private readonly bolt = [0.12, 0.055].map((radius, i) => {
    const points = [[0, 0, 0], [0.44, 1.7, 0], [-0.3, 1.6, 0], [0.22, 3.6, 0], [-0.48, 3.5, 0], [0.32, 6, 0], [0, 9, 0]];
    const path = new THREE.CurvePath<THREE.Vector3>();
    for (let j = 1; j < points.length; j++) {
      path.add(new THREE.LineCurve3(new THREE.Vector3(...points[j - 1]), new THREE.Vector3(...points[j])));
    }
    return this.mesh(new THREE.TubeGeometry(path, 100, radius, 6), i ? 0xfff6cb : 0x973ed4);
  });

  constructor() {
    this.group.add(this.wind.group, ...this.indicators.map((t) => t.group));
  }

  private mesh(geometry: THREE.BufferGeometry, color: number) {
    const m = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false }));
    m.renderOrder = 12;
    this.meshes.push(m);
    this.group.add(m);
    return m;
  }

  update(a: EnemyAttack, dt: number): void {
    for (const o of this.group.children) o.visible = false;
    const { origin, center, kind, facing, progress, range, halfWidth, active, warning } = a;
    const dx = center.x - origin.x, dz = center.z - origin.z;
    this.group.position.set(origin.x, 0, origin.z);
    if (warning) {
      if (kind === 'cross' || kind === 'dash') {
        this.lanes.forEach((lane, i) => {
          if (kind === 'dash' && i > 0) return;
          lane.group.visible = true;
          lane.group.rotation.y = kind === 'dash' ? facing : i * Math.PI / 2;
          lane.set(halfWidth * 2, range, progress);
        });
      } else {
        const mark = kind === 'fan' ? this.sector : this.circle;
        mark.group.visible = true;
        mark.group.position.set(dx, 0, dz);
        mark.group.rotation.y = kind === 'fan' ? facing : 0;
        mark.set(kind === 'wave' ? halfWidth * 1.5 : range, progress);
      }
      for (const t of this.indicators) if (t.group.visible) t.update(dt);
      if (kind === 'throw' && a.flight > 0) {
        const u = a.flight;
        this.orb.visible = this.orbit.visible = true;
        this.orb.position.set(dx * u, 1.6 * (1 - u) + 11 * u * (1 - u), dz * u);
        this.orbit.position.copy(this.orb.position);
        this.orbit.rotation.set(u * 8, u * 5, 0);
      }
      if (kind !== 'wave' && kind !== 'throw') return;
    }

    if (kind === 'dash' || (kind === 'throw' && warning)) {
      const dash = kind === 'dash';
      this.trail.forEach((m, i) => {
        const u = (dash ? active : a.flight) - (i + 1) * 0.034;
        if (u < 0 || active >= 1) return;
        m.visible = true;
        m.position.set(dx * u, dash ? 0.7 : 1.6 * (1 - u) + 11 * u * (1 - u), dz * u);
        m.scale.setScalar((1 - i / 7) * (dash ? 2.1 : 1));
        m.material.opacity = 0.85 - i * 0.12;
      });
    } else if (kind === 'cross') {
      for (let i = 0; i < 2; i++) {
        const beam = this.beams[i], core = this.cores[i];
        beam.visible = core.visible = true;
        beam.rotation.y = core.rotation.y = i * Math.PI / 2;
        beam.scale.set(halfWidth * 2, 0.5 * (1 - active), range * 2);
        core.scale.set(halfWidth * 0.35, 0.12, range * 2);
        beam.position.y = 0.26;
        core.position.y = 0.28 + beam.scale.y / 2;
        beam.material.opacity = 0.78 * (1 - active);
        core.material.opacity = 1 - active;
      }
    } else if (kind !== 'fan') {
      const radius = kind === 'wave' && !warning ? a.waveRadius : range;
      const fade = kind === 'spin' || kind === 'wave' ? 1 : 1 - active;
      const rim = kind === 'wave' ? this.waveRim : this.rim;
      this.band.visible = !warning;
      rim.visible = true;
      this.band.position.set(dx, 0.06, dz);
      rim.position.set(dx, 0.075, dz);
      this.band.scale.setScalar(radius);
      rim.scale.setScalar(radius);
      this.band.material.opacity = 0.86 * fade;
      rim.material.color.setHex(warning ? red : gold);
      rim.material.opacity = warning ? 0.6 : fade;
      if (kind === 'spin') {
        this.wind.group.visible = true;
        this.wind.setRadius(range);
        this.wind.group.scale.y *= 0.44;
        this.wind.group.position.y *= 0.44;
        this.wind.update(dt);
      } else if (kind === 'bolt') {
        this.bolt.forEach((m, i) => {
          m.visible = true;
          m.position.set(dx, 0, dz + i * 0.13);
          m.material.opacity = fade;
        });
      }
    }
  }

  dispose(): void {
    this.wind.dispose();
    for (const t of this.indicators) t.dispose();
    for (const m of this.meshes) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }
}
