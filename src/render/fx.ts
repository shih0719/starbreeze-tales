import * as THREE from 'three';
import type { SwingKind } from '../tuning';
import type { Vec2 } from '../combat/shapes';
import { DEG } from '../combat/shapes';
import { lightningArrow, BurstPool, ICE_BURST, WeaponTrail, WindVortex, thunderBurst } from './vfx';
import { laneTelegraph, radialTelegraph } from './telegraph';

// 短暫特效。全部以遊戲時間更新，所以頓幀時會一起凍結（增加打擊感）。

interface Effect {
  update(dt: number): boolean;
  dispose(): void;
}

/** 元素/意圖色票（設計文件中的顏色辨識規範） */
export const COLOR = {
  physical: 0xfff1c2,
  /** 刀光：淺色地面上要看得清楚，所以不用淡色 */
  trail: 0x4b8dff,
  trailHeavy: 0xffa726,
  physicalCore: 0xffffff,
  charge1: 0xffd166,
  charge2: 0xfff6d8,
  star: 0xff8be0,
  perfect: 0x9fe8ff,
  danger: 0xff4d5e,
};

/** 附魔的顏色 */
export const ELEMENT: Record<'fire' | 'ice' | 'thunder', number> = { fire: 0xff8a4c, ice: 0x7fe9ff, thunder: 0xffd91f };
/** 附魔特效用一般混色：疊加發光在淺色地面上會變白，分不出是哪一種 */
const SOLID = new Set(Object.values(ELEMENT));

const sparkGeo = new THREE.OctahedronGeometry(0.09);
const ghostGeo = new THREE.CapsuleGeometry(0.34, 0.5, 4, 10);

function additive(color: number, opacity = 1): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    side: THREE.DoubleSide,
    blending: SOLID.has(color) ? THREE.NormalBlending : THREE.AdditiveBlending,
    depthWrite: false,
  });
}

export class Fx {
  private list: Effect[] = [];
  private readonly thunders = new BurstPool(thunderBurst(ELEMENT.thunder));
  private readonly ices = new BurstPool(ICE_BURST);
  /** 正在播冰刺的敵人 */
  private readonly iced = new Set<number>();
  /** 預先編譯用的樣本，不放進場景 */
  private readonly warm = new THREE.Group();

  constructor(private readonly scene: THREE.Scene) {}

  arrowImpact(point: THREE.Vector3): void {
    const arrow = lightningArrow(this.scene, 1, 0);
    arrow.group.position.add(point);
    arrow.update(arrow.lifecycle.start ?? 1.2);
    arrow.hit(point);
    this.list.push({
      update(dt) {
        arrow.update(dt);
        return !arrow.finished;
      },
      dispose: () => arrow.dispose(),
    });
  }

  update(dt: number): void {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const e = this.list[i];
      if (!e.update(dt)) {
        e.dispose();
        this.list.splice(i, 1);
      }
    }
  }

  clear(): void {
    for (const e of this.list) e.dispose();
    this.list.length = 0;
  }

  private timed(
    obj: THREE.Object3D,
    life: number,
    tick: (u: number, dt: number) => void,
    disposables: { dispose(): void }[],
  ): void {
    this.scene.add(obj);
    let t = 0;
    tick(0, 0);
    this.list.push({
      update: (dt) => {
        t += dt;
        tick(Math.min(1, t / life), dt);
        return t < life;
      },
      dispose: () => {
        this.scene.remove(obj);
        for (const d of disposables) d.dispose();
      },
    });
  }

  /** 刀光：水平揮砍為地面上的弧，縱劈為直立的弧 */
  slash(pos: Vec2, facing: number, swing: SwingKind, radius: number, color: number = COLOR.physical, life = 0.2): void {
    const g = new THREE.Group();
    g.position.set(pos.x, 0.95, pos.z);
    g.rotation.y = facing;
    const vertical = swing === 'v';
    const geo = vertical
      ? new THREE.RingGeometry(radius * 0.35, radius, 36, 1, -0.55, 2.3)
      : new THREE.RingGeometry(radius * 0.4, radius, 36, 1, -Math.PI / 2 - 1.25, 2.5);
    const mat = additive(color, 0.95);
    const core = additive(COLOR.physicalCore, 0.9);
    const coreGeo = vertical
      ? new THREE.RingGeometry(radius * 0.86, radius, 36, 1, -0.55, 2.3)
      : new THREE.RingGeometry(radius * 0.86, radius, 36, 1, -Math.PI / 2 - 1.25, 2.5);
    const mesh = new THREE.Mesh(geo, mat);
    const edge = new THREE.Mesh(coreGeo, core);
    for (const m of [mesh, edge]) {
      if (vertical) m.rotation.y = -Math.PI / 2;
      else m.rotation.x = -Math.PI / 2;
      g.add(m);
    }
    this.timed(g, life, (u) => {
      mat.opacity = 0.85 * Math.pow(1 - u, 1.6);
      core.opacity = 0.9 * Math.pow(1 - u, 2.5);
      g.scale.setScalar(1 + 0.18 * u);
    }, [geo, coreGeo, mat, core]);
  }

  spark(pos: THREE.Vector3, color: number, count = 8, speed = 7): void {
    const g = new THREE.Group();
    g.position.copy(pos);
    const mat = additive(color);
    const vels: THREE.Vector3[] = [];
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(sparkGeo, mat);
      const a = Math.random() * Math.PI * 2;
      const up = Math.random() * 0.8 + 0.2;
      const s = speed * (0.5 + Math.random() * 0.7);
      vels.push(new THREE.Vector3(Math.cos(a) * s, up * s * 0.8, Math.sin(a) * s));
      g.add(m);
    }
    this.timed(g, 0.3, (u, dt) => {
      g.children.forEach((c, i) => {
        const v = vels[i];
        v.y -= 18 * dt;
        c.position.addScaledVector(v, dt);
        c.scale.setScalar(Math.max(0.01, 1 - u) * 1.3);
      });
      mat.opacity = 1 - u * u;
    }, [mat]);
  }

  shockwave(pos: Vec2, radius: number, color: number, life = 0.32): void {
    const geo = new THREE.RingGeometry(0.85, 1, 64);
    const mat = additive(color, 0.9);
    const m = new THREE.Mesh(geo, mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(pos.x, 0.06, pos.z);
    this.timed(m, life, (u) => {
      const e = 1 - Math.pow(1 - u, 3);
      m.scale.setScalar(Math.max(0.01, radius * (0.25 + 0.75 * e)));
      mat.opacity = 0.9 * (1 - u);
    }, [geo, mat]);
  }

  afterimage(pos: THREE.Vector3, facing: number, color: number = COLOR.perfect, rolling = false): void {
    const opacity = rolling ? 0.18 : 0.45;
    const mat = additive(color, opacity);
    const m = new THREE.Mesh(ghostGeo, mat);
    m.position.set(pos.x, rolling ? 0.35 : 0.75, pos.z);
    if (rolling) m.scale.set(1, 0.5, 1.35);
    m.rotation.y = facing;
    this.timed(m, 0.22, (u) => {
      mat.opacity = opacity * (1 - u);
    }, [mat]);
  }

  /** 落雷 */
  thunder(pos: Vec2): void {
    this.list.push(this.thunders.play(this.scene, pos.x, pos.z, 0.85));
  }

  /** 冰刺從敵人腳下竄出。連續命中同一個敵人時，播完才會再播 */
  ice(target: number, pos: Vec2, enemyRadius: number): void {
    if (this.iced.has(target)) return;
    this.iced.add(target);
    const e = this.ices.play(this.scene, pos.x, pos.z, 0.15 + enemyRadius * 0.95);
    this.list.push({
      update: e.update,
      dispose: () => {
        e.dispose();
        this.iced.delete(target);
      },
    });
  }

  /** 載入時先編譯外部特效的 shader，否則第一次播放會卡住。樣本要一直留著，釋放後就得重新編譯 */
  async prewarm(renderer: THREE.WebGLRenderer, camera: THREE.Camera): Promise<void> {
    const telegraphs = [radialTelegraph(), radialTelegraph(90), laneTelegraph()];
    for (const t of telegraphs) t.group.visible = true;
    new WeaponTrail(this.warm);
    this.warm.add(new WindVortex(1).group, ...telegraphs.map((t) => t.group), ...this.thunders.fill(3), ...this.ices.fill(4));
    await renderer.compileAsync(this.warm, camera, this.scene);
  }

  /** 除錯：顯示攻擊判定範圍 */
  debugSector(pos: Vec2, facing: number, range: number, arcDeg: number, life: number): void {
    const arc = Math.min(360, arcDeg) * DEG;
    const geo = new THREE.CircleGeometry(range, 40, -Math.PI / 2 - arc / 2, arc);
    const mat = new THREE.MeshBasicMaterial({ color: 0x00ff88, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide });
    const m = new THREE.Mesh(geo, mat);
    const g = new THREE.Group();
    m.rotation.x = -Math.PI / 2;
    g.add(m);
    g.position.set(pos.x, 0.08, pos.z);
    g.rotation.y = facing;
    this.timed(g, Math.max(0.05, life), () => {}, [geo, mat]);
  }

  debugCircle(pos: Vec2, radius: number, life: number): void {
    this.debugSector(pos, 0, radius, 360, life);
  }
}
