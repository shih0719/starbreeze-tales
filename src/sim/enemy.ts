import * as THREE from 'three';
import { T } from '../tuning';
import type { HitInfo, HitResult, Hittable } from '../core/types';
import { StaggerMeter, type StaggerConfig } from '../combat/stagger';
import { resolveDamage } from '../combat/damage';
import type { SimWorld } from './world';

// 所有敵人（木樁、雜兵、之後的 Boss）共用的部分：血量、破防、頓幀、受擊與死亡流程。

export type MobKind = 'charger' | 'shooter' | 'brute';
export type EnemyKind = 'dummy' | 'boss' | MobKind;

export abstract class EnemySim implements Hittable {
  readonly id: number;
  readonly pos: THREE.Vector3;
  /** 上一個邏輯步的位置／朝向（畫面插值用） */
  readonly prevPos: THREE.Vector3;
  facing = 0;
  prevFacing = 0;
  hp: number;
  readonly stagger: StaggerMeter;
  /** 自己的頓幀（被打中時短暫凍結） */
  hitstop = 0;
  /** 目前鎖定的玩家 id */
  targetId: string | null = null;
  /** true 時由世界在這個邏輯步結束後移除 */
  removed = false;

  constructor(
    protected readonly world: SimWorld,
    readonly kind: EnemyKind,
    readonly radius: number,
    staggerCfg: StaggerConfig,
    startHp: number,
    x: number,
    z: number,
  ) {
    this.id = world.nextEnemyId();
    this.pos = new THREE.Vector3(x, 0, z);
    this.prevPos = this.pos.clone();
    this.stagger = new StaggerMeter(staggerCfg);
    this.hp = startHp;
  }

  abstract get maxHp(): number;
  abstract get alive(): boolean;
  abstract update(dt: number): void;
  protected abstract cancelAttack(): void;
  protected abstract die(): void;
  /** 存活且受擊後的反應（擊退、硬直） */
  protected onHit(_h: HitInfo, _broke: boolean): void {}

  /** 是否會被其他敵人推開 */
  get pushable(): boolean {
    return false;
  }

  get broken(): boolean {
    return this.stagger.broken;
  }

  holdBreak(seconds: number): void {
    this.stagger.hold(seconds);
  }

  receiveHit(h: HitInfo): HitResult {
    const wasBroken = this.stagger.broken;
    const r = resolveDamage(h.spec, wasBroken, T.stagger.breakDamageMul, h.breakBonus);
    if (wasBroken) this.stagger.extend(h.breakExtend, T.stagger.maxExtend);
    this.hp = Math.max(0, this.hp - r.damage);
    const broke = this.stagger.add(r.stagger);
    this.hitstop = Math.max(this.hitstop, h.spec.hitstop * (broke ? 2.2 : 1) * T.hitstopScale);

    const at = { target: this.id, kind: this.kind, x: this.pos.x, z: this.pos.z };
    if (broke) {
      this.cancelAttack();
      this.world.bus.emit('break', at);
    }
    if (this.hp <= 0 && this.alive) {
      this.cancelAttack();
      this.die();
      this.world.bus.emit('kill', at);
    } else {
      this.onHit(h, broke);
    }
    return { damage: r.damage, broke, wasBroken };
  }

  /** 消耗頓幀，回傳這一步實際可用的時間 */
  protected localDt(dt: number): number {
    if (this.hitstop <= 0) return dt;
    this.hitstop = Math.max(0, this.hitstop - dt);
    return 0;
  }
}
