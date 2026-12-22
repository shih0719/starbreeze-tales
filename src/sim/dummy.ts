import * as THREE from 'three';
import { T } from '../tuning';
import type { HitInfo, HitResult, Hittable } from '../core/types';
import { StaggerMeter } from '../combat/stagger';
import { resolveDamage } from '../combat/damage';
import { circleHit } from '../combat/shapes';
import { selectTarget } from './targeting';
import type { SimWorld } from './world';

// 訓練木樁的邏輯層：血條、破防條、定期放出地面範圍攻擊，會從所有玩家中選擇目標。

export type DummyAtk = 'wait' | 'tele';

export class DummySim implements Hittable {
  private static seq = 1;
  readonly id = DummySim.seq++;
  readonly pos: THREE.Vector3;
  readonly radius = 0.6;
  hp = T.dummy.maxHp;
  readonly stagger = new StaggerMeter(T.stagger);
  atk: DummyAtk = 'wait';
  atkT = 0;
  respawnT = 0;
  /** 自己的頓幀（被打中時短暫凍結） */
  hitstop = 0;
  /** 目前鎖定的玩家 id */
  targetId: string | null = null;

  constructor(
    private readonly world: SimWorld,
    x: number,
    z: number,
    public attacker = true,
  ) {
    this.pos = new THREE.Vector3(x, 0, z);
  }

  get alive(): boolean {
    return this.respawnT <= 0;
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

    if (broke) {
      this.cancelAttack();
      this.world.bus.emit('break', { target: this.id, x: this.pos.x, z: this.pos.z });
    }
    if (this.hp <= 0 && this.respawnT <= 0) {
      this.respawnT = 1.5;
      this.cancelAttack();
      this.world.bus.emit('kill', { target: this.id, x: this.pos.x, z: this.pos.z });
    }
    return { damage: r.damage, broke, wasBroken };
  }

  reset(): void {
    this.hp = T.dummy.maxHp;
    this.stagger.reset();
    this.respawnT = 0;
    this.hitstop = 0;
    this.cancelAttack();
  }

  private cancelAttack(): void {
    this.atk = 'wait';
    this.atkT = 0;
  }

  update(dt: number): void {
    let ldt = dt;
    if (this.hitstop > 0) {
      this.hitstop = Math.max(0, this.hitstop - dt);
      ldt = 0;
    }
    this.stagger.update(ldt);

    if (this.respawnT > 0) {
      this.respawnT -= ldt;
      if (this.respawnT <= 0) {
        this.hp = T.dummy.maxHp;
        this.stagger.reset();
      }
    }

    const tg = selectTarget(this.pos, this.world.players, T.dummy.aggroRange, T.lumi.shield.tauntRange);
    this.targetId = tg ? tg.id : null;

    this.updateAttack(ldt);
  }

  private updateAttack(dt: number): void {
    if (!this.attacker || !T.dummy.attackEnabled || this.stagger.broken || this.respawnT > 0) {
      this.cancelAttack();
      return;
    }
    this.atkT += dt;
    const R = T.dummy.attackRadius;

    if (this.atk === 'wait') {
      if (this.atkT >= T.dummy.attackInterval && this.targetId !== null) {
        this.atk = 'tele';
        this.atkT = 0;
        this.world.bus.emit('telegraph', { enemy: this.id, x: this.pos.x, z: this.pos.z, radius: R });
      }
      return;
    }

    if (this.atkT < T.dummy.telegraph) return;

    // 出手：範圍內所有玩家都會被判定
    this.cancelAttack();
    this.world.bus.emit('enemyStrike', { enemy: this.id, x: this.pos.x, z: this.pos.z, radius: R });
    for (const p of this.world.players) {
      if (p.alive && circleHit(this.pos, R, p.pos, p.radius)) p.receiveEnemyHit(T.dummy.attackDamage, this.pos);
    }
  }
}
