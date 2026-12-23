import * as THREE from 'three';
import createArrow from '../vendor/vfx/effects/projectiles/electric-magic-arrow-strike';
import createSmear from '../vendor/vfx/effects/area/weapon-smear';
import createIce from '../vendor/vfx/effects/explosions/ice-shatter';
import createThunder from '../vendor/vfx/effects/explosions/thunder-strike';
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
  update(dt: number, now: BladePose, cutting: boolean, reach: number, color: number): void {
    if (cutting && !this.on) {
      this.fx.setOptions({ color: css(color) });
      this.fx.attachWeapon(this.blade, { base: [0, 0, reach * 0.38], tip: [0, 0, reach] });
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

// ───────────── 播一次就消失的特效 ─────────────

interface Playable {
  readonly group: THREE.Group;
  readonly elapsed: number;
  update(dt: number): void;
  reset(): void;
}

export interface BurstSpec {
  create(): Playable;
  /** 素材的地面在 y = -ground */
  ground: number;
  /** 只播素材的這一段（秒），以 rate 倍速 */
  from: number;
  to: number;
  rate: number;
}

/** 落雷。從雷剛打到地面開始播，才不會比傷害慢；之後素材還會再閃一次餘電，不需要 */
export const thunderBurst = (color: number): BurstSpec => ({
  create: () => createThunder({ color: css(color) }), ground: 1.35, from: 0.24, to: 0.92, rate: 1.8,
});

/** 冰刺從地面竄出後碎開 */
export const ICE_BURST: BurstSpec = {
  create: () => createIce({ color: '#9be8ff' }), ground: 1.35, from: 0.12, to: 1.6, rate: 2,
};

/** 建立一次要十幾毫秒，所以重複使用 */
export class BurstPool {
  private readonly free: Playable[] = [];

  constructor(private readonly spec: BurstSpec) {}

  /** 先建立幾個備用，回傳可拿去預先編譯的物件 */
  fill(count: number): THREE.Object3D[] {
    while (this.free.length < count) this.free.push(this.spec.create());
    return this.free.map((f) => f.group);
  }

  /** 播放一次；update 回傳 false 代表播完 */
  play(parent: THREE.Object3D, x: number, z: number, scale: number): { update(dt: number): boolean; dispose(): void } {
    const { spec } = this;
    const fx = this.free.pop() ?? spec.create();
    fx.group.scale.setScalar(scale);
    fx.group.position.set(x, spec.ground * scale, z);
    fx.reset();
    fx.update(spec.from);
    fx.group.rotation.y = Math.random() * Math.PI * 2;
    parent.add(fx.group);
    return {
      update: (dt) => {
        fx.update(dt * spec.rate);
        return fx.elapsed < spec.to;
      },
      dispose: () => {
        fx.group.removeFromParent();
        this.free.push(fx);
      },
    };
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
