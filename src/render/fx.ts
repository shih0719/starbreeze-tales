import * as THREE from 'three';
import type { SwingKind } from '../tuning';
import type { Vec2 } from '../combat/shapes';
import { DEG } from '../combat/shapes';
import { BossFx } from './bossFx';
import { lightningArrow, WeaponTrail, WindVortex } from './vfx';
import { laneTelegraph, radialTelegraph, ringTelegraph } from './telegraph';
import { finishes } from '../view/weaponFinish';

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

export const ELEMENT = { fire: 0xff8a4c, ice: 0x7fe9ff, thunder: 0xffd91f };
// 聯攜元素色與星鍛光效用一般混色，避免在淺色地面上變白。
const SOLID = new Set([...Object.values(ELEMENT), ...finishes.flatMap(f => [f.trail, f.glow])]);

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

  /** 以命中點為中心的一批碎片。葉片、冰晶、旋星與放射星芒分別採不同軌跡。 */
  forgedImpact(pos: THREE.Vector3, tier: number, heavy: boolean, broken: boolean, scale = 1): void {
    const style = finishes[tier];
    const count = [6, 8, 10, 12][tier];
    const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
    const batch = new THREE.InstancedMesh(sparkGeo, mat, count);
    batch.scale.setScalar(scale);
    batch.position.copy(pos);
    batch.frustumCulled = false;
    const part = new THREE.Object3D();
    const color = new THREE.Color();
    const phase = Math.random() * Math.PI;
    const size = heavy ? 1.28 : 0.9;
    for (let i = 0; i < count; i++) {
      batch.setColorAt(i, color.setHex(broken && i % 2 ? COLOR.star : i % 3 === 0 ? style.light : style.trail));
    }
    this.timed(batch, heavy ? 0.36 : 0.27, u => {
      const fade = 1 - u * u;
      const sweep = 1 - (1 - u) ** 3;
      for (let i = 0; i < count; i++) {
        const a = i * Math.PI * 2 / count + (tier === 3 ? 0 : phase) + (tier === 2 ? sweep * 1.12 : 0);
        const major = tier === 3 && i % 3 === 0;
        const r = (0.1 + sweep * (major ? 0.64 : 0.42 + 0.21 * (i % 2))) * size;
        const dx = Math.sin(a), dy = Math.cos(a);
        const y = tier === 0 ? u * (0.8 - u * 1.05) : tier === 1 ? -u * u * 0.44 : 0;
        part.position.set(dx * r, dy * r * 0.8 + y, -dy * r * 0.61 + 0.08 * (i % 2));
        part.rotation.set(-0.65, 0, -a + (tier === 0 ? u * 4 : tier === 2 ? 0.62 : 0));
        const w = (tier === 0 ? 0.72 : 0.46) * fade * size;
        part.scale.set(w, (major ? 3.6 : tier === 1 ? 2.65 : 1.65) * fade * size, w);
        part.updateMatrix();
        batch.setMatrixAt(i, part.matrix);
      }
      batch.instanceMatrix.needsUpdate = true;
      mat.opacity = fade;
    }, [batch, mat]);
  }

  shockwave(pos: Vec2, radius: number, color: number, life = 0.32, style: 'burst' | 'skill' = 'burst'): void {
    // 技能只描範圍外緣。大範圍招式限制線寬，連擊時也不疊加亮度。
    const skill = style === 'skill';
    const width = skill ? Math.min(0.08, 0.14 / radius) : 0.15;
    const opacity = skill ? 0.62 : 0.9;
    const start = skill ? 0.72 : 0.25;
    const geo = new THREE.RingGeometry(1 - width, 1, 64);
    const mat = additive(color, opacity);
    if (skill) mat.blending = THREE.NormalBlending;
    const m = new THREE.Mesh(geo, mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(pos.x, 0.06, pos.z);
    this.timed(m, life, (u) => {
      const e = 1 - Math.pow(1 - u, 3);
      m.scale.setScalar(Math.max(0.01, radius * (start + (1 - start) * e)));
      mat.opacity = opacity * (1 - u);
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

  /** 載入時先編譯外部特效的 shader，否則第一次播放會卡住。樣本要一直留著，釋放後就得重新編譯 */
  async prewarm(renderer: THREE.WebGLRenderer, camera: THREE.Camera): Promise<void> {
    const telegraphs = [radialTelegraph(), radialTelegraph(90), laneTelegraph(), ringTelegraph()];
    for (const t of telegraphs) t.group.visible = true;
    new WeaponTrail(this.warm);
    const boss = new THREE.Group();
    new BossFx(boss, { dust: 1, fissure: 1, surge: 1, star: 1, beam: 1 });
    for (const g of boss.children) g.visible = true;
    this.warm.add(boss);
    this.warm.add(new WindVortex(1).group, ...telegraphs.map((t) => t.group));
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
