import * as THREE from 'three';
import createStar from '../vendor/vfx/effects/explosions/astral-convergence';
import createFissure from '../vendor/vfx/effects/explosions/magma-fissure';
import createDust from '../vendor/vfx/effects/explosions/shockwave';
import createSurge from '../vendor/vfx/effects/explosions/tidal-surge';
import createBeam from '../vendor/vfx/effects/beams/radiant-beam';
import { WeaponTrail, type BladePose } from './vfx';

// 地圖 Boss 招式落下時的特效，素材來自 src/vendor/vfx。
// 素材原本是慢速的展示動畫：這裡跳過開場、加快播放，讓畫面跟判定同時發生，
// 並趕在下一波紅色預警需要看清楚之前散掉。每種特效預先建好固定數量，重複播放不再配置。

const css = (color: number) => `#${color.toString(16).padStart(6, '0')}`;

/** 播放素材的哪一段（素材時間，秒）與速度倍率 */
interface Clip {
  from: number;
  to: number;
  rate: number;
}

export const CLIPS = {
  dust: { from: 0.06, to: 1.8, rate: 2.4 },
  // 裂痕由近到遠跑完要 0.6 秒，判定是整條同時發生，所以從跑到一半開始
  fissure: { from: 0.35, to: 1.75, rate: 1.9 },
  surge: { from: 0.4, to: 2.1, rate: 2.6 },
  // 前段是星軌往內聚，出招預備已經演過，直接從炸開播起
  star: { from: 1.02, to: 2.5, rate: 2 },
  // 播放後立刻收尾，收尾長 0.6 秒
  beam: { from: 0.45, to: 1.05, rate: 1.4 },
} satisfies Record<string, Clip>;
export type BossFxKind = keyof typeof CLIPS;

const make = {
  dust: () => createDust({ density: 0.2 }),
  fissure: () => createFissure({ density: 0.125 }),
  surge: () => createSurge({ density: 0.125 }),
  star: () => createStar({ density: 0.2, quantity: 14 }),
  beam: () => createBeam({ density: 0.125, size: 2 }),
};

type Vendor = ReturnType<(typeof make)[BossFxKind]>;

interface Slot {
  fx: Vendor;
  /** 剩餘的素材時間，0 = 閒置 */
  left: number;
  /** 每秒的位移（只有浪頭會移動） */
  vx: number;
  vz: number;
}

/** 素材的地面在 y = -1.35（海浪為 -1.3） */
const GROUND = 1.35;
/** 塵浪、星芒在倍率 1 時的半徑 */
const DUST_RADIUS = 2.3;
const STAR_RADIUS = 2.9;
/** 塵浪太大會蓋住下一波預警 */
const DUST_MAX = 1.5;
/** 地裂素材的長度與寬度 */
const CRACK_LENGTH = 4.5;
const CRACK_WIDTH = 1.4;
/** 海浪素材播放中的寬度 */
const SURGE_WIDTH = 4.4;
/** 一條潮水有幾道浪頭 */
export const SURGE_CRESTS = 5;
/** 光束兩端光環在 size 1 時的半徑 */
const HALO = 0.42;

export class BossFx {
  private readonly pools = new Map<BossFxKind, Slot[]>();
  private readonly start = new THREE.Vector3();
  private readonly end = new THREE.Vector3();

  /** counts：各特效同時最多幾個；用不到的不要列，才不會白建 */
  constructor(parent: THREE.Object3D, counts: Partial<Record<BossFxKind, number>>) {
    for (const [kind, n] of Object.entries(counts) as [BossFxKind, number][]) {
      this.pools.set(kind, Array.from({ length: n }, () => {
        const fx = make[kind]();
        fx.group.visible = false;
        parent.add(fx.group);
        return { fx, left: 0, vx: 0, vz: 0 };
      }));
    }
  }

  /** 取閒置或最快播完的一個，從頭播放 */
  private play(kind: BossFxKind, color: number): Slot {
    const pool = this.pools.get(kind);
    if (!pool) throw new Error(`沒有預先建立特效：${kind}`);
    let s = pool[0];
    for (const o of pool) if (o.left < s.left) s = o;
    const { from, to } = CLIPS[kind];
    s.fx.reset();
    s.fx.setOptions({ color: css(color) });
    s.fx.update(from);
    s.left = to - from;
    s.vx = s.vz = 0;
    return s;
  }

  /** 重砸、落地的塵浪 */
  dust(x: number, z: number, radius: number, color: number): void {
    const { group } = this.play('dust', color).fx;
    const k = Math.min(DUST_MAX, radius / DUST_RADIUS);
    group.scale.setScalar(k);
    group.position.set(x, GROUND * k, z);
  }

  /** 沿直線裂開的地面。太長時分成幾段，岩塊才不會被拉得太扁 */
  fissure(x: number, z: number, facing: number, width: number, length: number, color: number, pieces = 2): void {
    const step = length / pieces;
    for (let i = 0; i < pieces; i++) {
      const { group } = this.play('fissure', color).fx;
      const d = step * (i + 0.5);
      // 素材沿 +X 前進
      group.rotation.y = facing - Math.PI / 2;
      group.scale.set(step / CRACK_LENGTH, 1, width / CRACK_WIDTH);
      group.position.set(x + Math.sin(facing) * d, 0.02, z + Math.cos(facing) * d);
    }
  }

  /** 整條直線同時掀起的浪。傷害是整條同時發生，所以分成幾道浪頭，各自只往前推一段 */
  surge(x: number, z: number, facing: number, width: number, length: number, color: number, crests = SURGE_CRESTS): void {
    const k = width / SURGE_WIDTH;
    const step = length / crests;
    const dx = Math.sin(facing);
    const dz = Math.cos(facing);
    for (let i = 0; i < crests; i++) {
      const s = this.play('surge', color);
      const { group } = s.fx;
      group.rotation.y = facing;
      group.scale.set(k, 1.3, k);
      group.position.set(x + dx * step * i, 1.3 * 1.3, z + dz * step * i);
      const speed = step * CLIPS.surge.rate / s.left;
      s.vx = dx * speed;
      s.vz = dz * speed;
    }
  }

  /** 往四面八方射出的星芒，半徑等於攻擊範圍 */
  star(x: number, z: number, radius: number, color: number): void {
    const { group } = this.play('star', color).fx;
    const k = radius / STAR_RADIUS;
    group.scale.set(k, Math.min(1, k), k);
    group.position.set(x, 1, z);
  }

  /** 貫穿直線的光柱，兩端光環與攻擊範圍同寬 */
  beam(x: number, z: number, facing: number, width: number, length: number, color: number): void {
    const { fx } = this.play('beam', color) as Slot & { fx: ReturnType<typeof make.beam> };
    fx.setOptions({ size: width / 2 / HALO });
    const y = width / 2;
    fx.setEndpoints(this.start.set(x, y, z), this.end.set(x + Math.sin(facing) * length, y, z + Math.cos(facing) * length));
    // 立刻進入收尾，淡出而不是突然消失
    fx.stop();
  }

  /** dt 在頓幀時為 0 */
  update(dt: number): void {
    if (dt <= 0) return;
    for (const [kind, pool] of this.pools) {
      const step = dt * CLIPS[kind].rate;
      for (const s of pool) {
        if (s.left <= 0) continue;
        s.left -= step;
        if (s.left <= 0) {
          s.left = 0;
          s.fx.group.visible = false;
          continue;
        }
        s.fx.update(step);
        s.fx.group.position.x += s.vx * dt;
        s.fx.group.position.z += s.vz * dt;
      }
    }
  }

  dispose(): void {
    for (const pool of this.pools.values()) for (const s of pool) s.fx.dispose();
  }
}

/** 揮過一個扇形要多久 */
const SWING_TIME = 0.14;

/** 扇形攻擊的刀光：角度與半徑跟判定範圍一致 */
export class ArcSwing {
  private readonly trail: WeaponTrail;
  private readonly blade: BladePose = { pos: new THREE.Vector3(), yaw: 0, pitch: 0 };
  private from = 0;
  private turn = 0;
  private reach = 1;
  private t = SWING_TIME;

  constructor(parent: THREE.Object3D, private readonly color: number) {
    this.trail = new WeaponTrail(parent);
  }

  /** arc 為弧度；side = 1 往左掃、-1 往右掃（以攻擊方向為準） */
  play(x: number, y: number, z: number, facing: number, reach: number, arc: number, side: 1 | -1): void {
    this.trail.clear();
    this.blade.pos.set(x, y, z);
    this.from = facing - side * arc / 2;
    this.turn = side * arc;
    this.reach = reach;
    this.t = 0;
    // 先放下一格起點再開始劃，刀光才會從扇形邊緣開始
    this.sample(0, false);
    this.sample(0, true);
  }

  update(dt: number): void {
    if (dt <= 0) return;
    const cutting = this.t < SWING_TIME;
    this.t = Math.min(SWING_TIME, this.t + dt);
    this.sample(dt, cutting);
  }

  private sample(dt: number, cutting: boolean): void {
    this.blade.yaw = this.from + this.turn * (this.t / SWING_TIME);
    this.trail.update(dt, this.blade, cutting, this.reach, this.color, 0.5, 2);
  }

  dispose(): void {
    this.trail.dispose();
  }
}
