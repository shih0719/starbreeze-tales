import { T } from '../tuning';
import { circleHit } from '../combat/shapes';
import { selectTarget } from './targeting';
import { EnemySim } from './enemy';
import type { SimWorld } from './world';

// 訓練木樁的邏輯層：不會移動，定期放出地面範圍攻擊，被擊破後原地復原。

export type DummyAtk = 'wait' | 'tele';

export class DummySim extends EnemySim {
  atk: DummyAtk = 'wait';
  atkT = 0;
  respawnT = 0;

  constructor(
    world: SimWorld,
    x: number,
    z: number,
    public attacker = true,
  ) {
    super(world, 'dummy', 0.6, T.stagger, T.dummy.maxHp, x, z);
  }

  get maxHp(): number {
    return T.dummy.maxHp;
  }

  get alive(): boolean {
    return this.respawnT <= 0;
  }

  reset(): void {
    this.hp = this.maxHp;
    this.stagger.reset();
    this.respawnT = 0;
    this.hitstop = 0;
    this.cancelAttack();
  }

  protected die(): void {
    this.respawnT = 1.5;
  }

  protected cancelAttack(): void {
    this.atk = 'wait';
    this.atkT = 0;
  }

  update(dt: number): void {
    const ldt = this.localDt(dt);
    this.stagger.update(ldt);

    if (this.respawnT > 0) {
      this.respawnT -= ldt;
      if (this.respawnT <= 0) {
        this.hp = this.maxHp;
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
