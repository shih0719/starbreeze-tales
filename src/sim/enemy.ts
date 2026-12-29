import * as THREE from 'three';
import { T } from '../tuning';
import type { HitInfo, HitResult, Hittable } from '../core/types';
import { StaggerMeter, type StaggerConfig } from '../combat/stagger';
import { resolveDamage } from '../combat/damage';
import { angleDiff, type Vec2 } from '../combat/shapes';
import { blendPos, type Blend, type EnemyCommon, type EnemySnap } from './snap';
import type { SimWorld } from './world';

// 所有敵人（木樁、雜兵、之後的 Boss）共用的部分：血量、破防、頓幀、受擊與死亡流程。

export type MobKind = 'charger' | 'shooter' | 'brute';
export type EnemyKind = 'dummy' | 'boss' | MobKind;

export abstract class EnemySim implements Hittable {
  /** 訪客端會改成房主的編號 */
  id: number;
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
  /** 緩速剩餘時間（冰附魔） */
  chillT = 0;
  /** 第幾次出手；訪客回報「我擋下了」時用來對照是哪一次 */
  atkSeq = 0;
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
    this.hp = startHp * this.hpMul;
  }

  abstract get maxHp(): number;
  /** 依人數調整的血量倍率；木樁不受影響 */
  protected get hpMul(): number {
    return this.kind === 'dummy' ? 1 : this.world.enemyHp;
  }

  /** 倍率改變時，剩餘血量的比例不變 */
  rescale(ratio: number): void {
    if (this.kind !== 'dummy') this.hp *= ratio;
  }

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

  /** 緩速時的動作速度倍率 */
  protected get chillSlow(): number {
    return T.enchants.ice.slow;
  }

  chill(seconds: number): void {
    if (this.world.role === 'guest') this.world.outbox.push({ k: 'chill', target: this.id, secs: seconds });
    if (this.alive) this.chillT = Math.max(this.chillT, seconds);
  }

  /** 被迴風旋往玩家身邊拉；預設拉不動 */
  pullToward(_to: Vec2, _amount: number): void {}
  /** 被挑起來，一段時間不能行動；只有小怪會 */
  launch(_seconds: number): void {}

  holdBreak(seconds: number): void {
    if (this.world.role === 'guest') this.world.outbox.push({ k: 'hold', target: this.id, secs: seconds });
    else this.stagger.hold(seconds);
  }

  /** 衝撞這類持續移動的攻擊：判定有沒有碰到這台電腦負責的玩家 */
  judgeContact(): void {}

  /** 衝撞被玩家擋下。atk：是第幾次出手 */
  contactBlocked(_atk: number): void {}

  /**
   * 訪客端打中敵人：請房主結算，並立刻回傳預測結果，讓頓幀與傷害數字不必等網路。
   * 預測可能與房主不同，所以星碎與擊破的演出仍以房主的事件為準。
   */
  protected requestHit(h: HitInfo, staggerMul = 1): HitResult {
    const { damage, stagger, hitstop, knockback } = h.spec;
    this.world.outbox.push({
      k: 'hit', target: this.id, damage, stagger, hitstop, knockback, dirX: h.dirX, dirZ: h.dirZ, heavy: h.heavy, breakBonus: h.breakBonus, breakExtend: h.breakExtend,
    });
    const wasBroken = this.stagger.broken;
    const r = resolveDamage(h.spec, wasBroken, T.stagger.breakDamageMul, h.breakBonus);
    const broke = this.stagger.wouldBreak(r.stagger * staggerMul);
    this.hitstop = Math.max(this.hitstop, hitstop * (broke ? 2.2 : 1) * T.hitstopScale);
    return { damage: r.damage, broke, wasBroken };
  }

  receiveHit(h: HitInfo): HitResult {
    if (this.world.role === 'guest') return this.requestHit(h);
    const wasBroken = this.stagger.broken;
    const r = resolveDamage(h.spec, wasBroken, T.stagger.breakDamageMul, h.breakBonus);
    if (wasBroken) this.stagger.extend(h.breakExtend, T.stagger.maxExtend);
    this.hp = Math.max(0, this.hp - r.damage);
    const broke = this.stagger.add(r.stagger * this.world.forest.staggerMultiplier);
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
      if (this.kind === 'boss' && this.world.mode === 'training') this.world.bus.emit('trainingLoot', { enemy: this.id });
    } else {
      this.onHit(h, broke);
    }
    return { damage: r.damage, broke, wasBroken };
  }

  abstract snap(): EnemySnap;

  protected snapCommon(): Omit<EnemyCommon, 't'> {
    return {
      id: this.id, x: this.pos.x, z: this.pos.z, facing: this.facing, hp: this.hp, bar: this.stagger.value, broken: this.stagger.broken,
      hitstop: this.hitstop, chill: this.chillT, target: this.targetId, atk: this.atkSeq,
    };
  }

  /** 訪客端：套用房主的狀態。每個邏輯步呼叫一次 */
  protected loadCommon(b: Blend<EnemyCommon>, dt: number): void {
    const { now, next, u } = b;
    this.prevPos.copy(this.pos);
    this.prevFacing = this.facing;
    blendPos(b, this.pos);
    this.facing = now.facing + (next ? angleDiff(next.facing, now.facing) * u : 0);
    this.hp = now.hp;
    this.stagger.load(now.bar, now.broken);
    // 自己剛打中時已經先預測了頓幀，不要被還沒更新的快照蓋掉
    this.hitstop = Math.max(now.hitstop, this.hitstop - dt, 0);
    this.chillT = now.chill;
    this.targetId = now.target;
    this.atkSeq = now.atk;
  }

  /**
   * 推進頓幀、緩速與破防條，回傳這一步動作可用的時間。
   * 緩速只放慢動作，星碎倒數照常走；緩速期間破防值不會自然下降。
   */
  protected tick(dt: number): number {
    if (this.hitstop > 0) {
      this.hitstop = Math.max(0, this.hitstop - dt);
      this.stagger.update(0);
      return 0;
    }
    const chilled = this.chillT > 0;
    this.chillT = Math.max(0, this.chillT - dt);
    if (!chilled || this.stagger.broken) this.stagger.update(dt);
    return chilled ? dt * this.chillSlow : dt;
  }
}
