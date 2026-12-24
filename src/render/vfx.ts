import * as THREE from 'three';
import createArrow from '../vendor/vfx/effects/projectiles/electric-magic-arrow-strike';
import createSmear from '../vendor/vfx/effects/area/weapon-smear';
import createWind from '../vendor/vfx/effects/vortices/wind-vortex';

// 外部特效庫（src/vendor/vfx）的包裝：調整成遊戲需要的大小、顏色與播放時機。

const css = (color: number) => `#${color.toString(16).padStart(6, '0')}`;

// ───────────── 武器刀光 ─────────────

/** 兩個取樣點之間最多轉幾弧度；揮砍一幀可以轉超過一弧度，不補點會有稜角 */
const MAX_STEP = 0.12;

/** 某一刻的刀身：握把位置、水平角、俯角 */
export interface BladePose {
  pos: THREE.Vector3;
  yaw: number;
  pitch: number;
}

/** 跟著武器軌跡的刀光。頂點用世界座標，所以直接掛在場景上 */
export class WeaponTrail {
  private readonly fx = createSmear({ density: 0.4 });
  private readonly blade = new THREE.Object3D();
  private readonly last: BladePose = { pos: new THREE.Vector3(), yaw: 0, pitch: 0 };
  private on = false;

  constructor(parent: THREE.Object3D) {
    this.blade.rotation.order = 'YXZ';
    this.fx.stop();
    this.fx.update(1); // 還沒揮刀：直接進到結束狀態
    parent.add(this.fx.group);
  }

  /** cutting：刀刃正在劃過；reach：刀光外緣離握把的距離 */
  update(dt: number, now: BladePose, cutting: boolean, reach: number, color: number, width = 0.62, tier?: number): void {
    if (cutting && !this.on) {
      this.fx.setOptions({
        color: css(color),
        density: tier === undefined ? 0.4 : 0.25 * (tier + 1),
        detail: tier === undefined ? 1 : 0.85 + tier * 0.23,
      });
      this.fx.attachWeapon(this.blade, { base: [0, 0, reach * (1 - width)], tip: [0, 0, reach] });
    }
    // 結束的那一幀也要取樣，才會畫到收刀的位置
    if (cutting || this.on) this.sweep(dt, now);
    else if (!this.fx.finished) this.fx.update(dt);
    if (!cutting && this.on) this.fx.stop();
    this.on = cutting;
    this.last.pos.copy(now.pos);
    this.last.yaw = now.yaw;
    this.last.pitch = now.pitch;
  }

  /** 換裝要移除上一把武器尚未消散的殘光。 */
  clear(): void {
    this.on = false;
    this.fx.detachWeapon();
    this.fx.reset();
    this.fx.stop();
    this.fx.update(1);
  }

  private sweep(dt: number, now: BladePose): void {
    const { last, blade } = this;
    const turn = Math.max(Math.abs(now.yaw - last.yaw), Math.abs(now.pitch - last.pitch));
    const n = Math.min(40, Math.max(1, Math.ceil(turn / MAX_STEP)));
    for (let i = 1; i <= n; i++) {
      const u = i / n;
      blade.position.lerpVectors(last.pos, now.pos, u);
      blade.rotation.set(last.pitch + (now.pitch - last.pitch) * u, last.yaw + (now.yaw - last.yaw) * u, 0);
      this.fx.update(dt / n);
    }
  }

  dispose(): void {
    this.fx.dispose();
  }
}

// ───────────── 旋風 ─────────────

/** 素材開場是大範圍往內收，會讓人誤判傷害範圍，所以跳過 */
const WIND_INTRO = 2;
/** 氣流底部比素材的地面高一點，放低才會貼地 */
const WIND_GROUND = 0.95;

export class WindVortex {
  private readonly fx = createWind({ color: '#74cfbd' });
  readonly group = this.fx.group;

  /** phase：錯開多個旋風的動畫 */
  constructor(radius: number, phase = 0) {
    this.setRadius(radius);
    // 貼地的塵霧比傷害範圍大很多，會蓋住紅色危險圈
    for (const o of this.group.children) if (o.renderOrder <= 1) o.visible = false;
    this.fx.update(WIND_INTRO + phase);
  }

  /** 底部維持貼地 */
  setRadius(r: number): void {
    this.group.scale.setScalar(r);
    this.group.position.y = WIND_GROUND * r;
  }

  update(dt: number): void {
    this.fx.update(dt);
  }

  dispose(): void {
    this.fx.dispose();
  }
}

// Vendor model faces +X. Keep its tip at the simulated contact point.
const ARROW_SIZE = 0.65;
export function lightningArrow(parent: THREE.Object3D, dx: number, dz: number) {
  const fx = createArrow({ size: ARROW_SIZE });
  fx.setDirection(new THREE.Vector3(dx, 0, dz), 0);
  fx.group.position.set(-dx * 1.7 * ARROW_SIZE, 0, -dz * 1.7 * ARROW_SIZE);
  parent.add(fx.group);
  return fx;
}
