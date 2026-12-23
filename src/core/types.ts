import type * as THREE from 'three';
import type { AttackSpec } from '../tuning';

export interface HitInfo {
  spec: AttackSpec;
  /** 攻擊方向（單位向量） */
  dirX: number;
  dirZ: number;
  heavy: boolean;
  /** 武器對星碎目標的額外傷害倍率 */
  breakBonus: number;
  /** 命中星碎目標時延長星碎的秒數 */
  breakExtend: number;
}

export interface HitResult {
  damage: number;
  /** 這一擊打破了破防條 */
  broke: boolean;
  /** 命中時目標已處於星碎狀態 */
  wasBroken: boolean;
}

export interface Hittable {
  readonly facing?: number;
  readonly id: number;
  readonly pos: THREE.Vector3;
  readonly radius: number;
  readonly alive: boolean;
  /** 是否處於星碎狀態 */
  readonly broken: boolean;
  /** 場景機關（星燈）：會被打中，但不算戰鬥，露米也不會追擊 */
  readonly prop?: boolean;
  receiveHit(h: HitInfo): HitResult;
  /** 暫停星碎倒數 */
  holdBreak(seconds: number): void;
  /** 冰附魔：緩速 */
  chill?(seconds: number): void;
}
