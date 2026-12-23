import { T } from '../tuning';
import { selectTarget } from './targeting';
import { EnemySim } from './enemy';
import { EnemyAttack, PATTERNS, type Pattern } from './enemyAttack';
import type { Vec2 } from '../combat/shapes';
import { blendT, type Blend, type DummySnap } from './snap';
import type { SimWorld } from './world';

// 一般木樁維持原本的圓形攻擊。單人訓練可以指定招式，移動招式結束後自動歸位。

export type DummyAtk = 'wait' | 'tele';
export type PracticeMode = Pattern | 'cycle' | 'off' | 'normal';

export class DummySim extends EnemySim {
  atk: DummyAtk = 'wait';
  atkT = 0;
  respawnT = 0;
  mode: PracticeMode = 'normal';
  cast: EnemyAttack | null = null;
  private next = 0;

  practice(mode: PracticeMode): void {
    if (!this.attacker || this.world.role !== 'solo') return;
    this.cancelAttack();
    this.mode = mode;
    this.next = 0;
    // 點選後立即預警，之後才按設定間隔重複。
    if (mode !== 'normal' && mode !== 'off') this.atkT = T.dummy.attackInterval;
  }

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
    this.chillT = 0;
    this.cancelAttack();
  }

  protected die(): void {
    this.respawnT = 1.5;
  }

  protected cancelAttack(): void {
    if (this.cast?.moving) {
      this.pos.set(this.cast.origin.x, 0, this.cast.origin.z);
      this.prevPos.copy(this.pos);
    }
    this.cast = null;
    this.atk = 'wait';
    this.atkT = 0;
  }

  update(dt: number): void {
    this.prevPos.copy(this.pos);
    const ldt = this.tick(dt);

    if (this.respawnT > 0) {
      this.respawnT -= ldt;
      if (this.respawnT <= 0) {
        this.hp = this.maxHp;
        this.stagger.reset();
      }
    }

    const tg = selectTarget(this.pos, this.world.players, T.dummy.aggroRange, T.lumi.shield.tauntRange);
    this.targetId = tg ? tg.id : null;

    this.updateAttack(ldt, tg?.pos);
  }

  private updateAttack(dt: number, target?: Vec2): void {
    if (!this.attacker || !T.dummy.attackEnabled || this.stagger.broken || this.respawnT > 0 || this.mode === 'off') {
      this.cancelAttack();
      return;
    }
    if (this.cast) {
      if (this.cast.step(dt, this, this.world)) this.cancelAttack();
      return;
    }
    this.atkT += dt;
    const R = T.dummy.attackRadius;

    if (this.atk === 'wait') {
      if (this.atkT >= T.dummy.attackInterval && target) {
        if (this.mode !== 'normal') {
          const kind = this.mode === 'cycle' ? PATTERNS[this.next++ % PATTERNS.length] : this.mode;
          this.cast = new EnemyAttack(kind, this, target, R, T.dummy.telegraph, T.dummy.attackDamage, this.world);
          this.atkT = 0;
          return;
        }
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
    this.world.attackArea({ x: this.pos.x, z: this.pos.z, facing: 0, range: R, arcDeg: null, damage: T.dummy.attackDamage, fromX: this.pos.x, fromZ: this.pos.z });
  }

  snap(): DummySnap {
    return { ...this.snapCommon(), kind: 'dummy', state: this.atk, t: this.atkT, respawn: this.respawnT };
  }

  load(b: Blend<DummySnap>, dt: number): void {
    this.loadCommon(b, dt);
    this.atk = b.now.state;
    this.atkT = blendT(b);
    this.respawnT = b.now.respawn;
  }
}
