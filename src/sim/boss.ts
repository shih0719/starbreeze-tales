import { T } from '../tuning';
import type { HitInfo, HitResult } from '../core/types';
import { angleDiff, angleTo, circleHit, DEG, dist, facingVec } from '../combat/shapes';
import { selectTarget } from './targeting';
import { EnemySim } from './enemy';
import type { PlayerSim } from './player';
import { clampCircle } from './trialMap';
import { blendT, type Blend, type BossSnap } from './snap';
import { WhirlwindSim } from './whirlwind';
import type { SimWorld } from './world';

// Boss「齒輪守衛 卡隆」。
//   破防值只能從背後的核心累積。平常核心半閉，出手數次後會過熱，核心完全外露一段時間。
//   P1：揮臂掃擊、衝撞、震地（有人賴在背後時）
//   P2：掃擊變成來回兩下，並會召喚追人的旋風；旋風可以被露米的盾擋掉

export type BossState = 'intro' | 'stalk' | 'tele' | 'charge' | 'recover' | 'vent' | 'dizzy' | 'broken' | 'phase' | 'dead';
export type BossMove = 'sweep' | 'charge' | 'quake' | 'gale' | 'arrow';

const DEAD_TIME = 2.6;

export class BossSim extends EnemySim {
  readonly boss = 'wind';
  state: BossState = 'intro';
  /** 目前狀態已經過的時間 */
  t = 0;
  move: BossMove = 'sweep';
  /** 揮臂方向：1 = 右往左、-1 = 左往右 */
  side: 1 | -1 = 1;
  phase: 1 | 2 = 1;
  private cd = 0;
  private arrowCd = 0;
  private galeCd = 0;
  /** 距離上次核心外露已經出手幾次 */
  private attacks = 0;
  /** P2 來回掃擊的第二下 */
  private followUp = false;
  private hitSet = new Set<string>();

  constructor(world: SimWorld, x: number, z: number) {
    super(world, 'boss', T.boss.radius, T.boss.stagger, T.boss.maxHp, x, z);
  }

  get maxHp(): number {
    return T.boss.maxHp * this.hpMul;
  }

  get alive(): boolean {
    return this.state !== 'dead';
  }

  protected override get chillSlow(): number {
    return T.enchants.ice.bossSlow;
  }

  /** 核心完全外露：從背後打，破防值全額累積 */
  get coreOpen(): boolean {
    return this.state === 'vent' || this.state === 'dizzy' || this.state === 'broken';
  }

  /** 目前這一招的預警時間 */
  get telegraph(): number {
    return this.move === 'sweep' && this.followUp ? T.boss.sweep.followTelegraph : T.boss[this.move].telegraph;
  }

  private enter(s: BossState): void {
    this.state = s;
    this.t = 0;
  }

  protected cancelAttack(): void {
    this.followUp = false;
  }

  protected die(): void {
    this.enter('dead');
    this.world.hazards.length = 0;
    for (const shot of this.world.projectiles) if (shot.arrow) shot.removed = true;
  }

  /** 攻擊是否來自背後（攻擊方向與卡隆面向大致相同） */
  private fromBehind(h: HitInfo): boolean {
    const f = facingVec(this.facing);
    return h.dirX * f.x + h.dirZ * f.z >= Math.cos((T.boss.coreArcDeg / 2) * DEG);
  }

  override receiveHit(h: HitInfo): HitResult {
    const core = this.fromBehind(h);
    const mul = core ? (this.coreOpen ? 1 : T.boss.closedCoreMul) : 0;
    if (this.world.role === 'guest') return this.requestHit(h, mul);
    if (core && this.state !== 'broken') this.world.bus.emit('coreHit', { enemy: this.id, ...this.corePos, open: this.coreOpen });
    return super.receiveHit({ ...h, spec: { ...h.spec, stagger: h.spec.stagger * mul } });
  }

  protected override onHit(_h: HitInfo, broke: boolean): void {
    if (broke) this.enter('broken');
  }

  get corePos(): { x: number; z: number } {
    const f = facingVec(this.facing);
    return { x: this.pos.x - f.x * this.radius, z: this.pos.z - f.z * this.radius };
  }

  update(dt: number): void {
    this.prevPos.copy(this.pos);
    this.prevFacing = this.facing;
    const ldt = this.tick(dt);
    this.t += ldt;
    this.cd -= ldt;
    this.arrowCd -= ldt;
    this.galeCd -= ldt;

    const tg = selectTarget(this.pos, this.world.players, 60, T.lumi.shield.tauntRange);
    this.targetId = tg ? tg.id : null;

    switch (this.state) {
      case 'intro':
        if (tg) this.turnToward(tg, ldt);
        if (this.t >= T.boss.introTime) this.enter('stalk');
        break;
      case 'stalk':
        if (tg && ldt > 0) this.updateStalk(ldt, tg);
        break;
      case 'tele':
        if (tg && this.t < this.telegraph - T.boss.aimLock) this.turnToward(tg, ldt);
        if (this.t >= this.telegraph) this.strike();
        break;
      case 'charge':
        this.updateCharge(ldt);
        break;
      case 'recover':
        if (this.t >= T.boss.recovery) this.enter('stalk');
        break;
      case 'vent':
        if (this.t >= T.boss.ventTime) this.enter('stalk');
        break;
      case 'dizzy':
        if (this.t >= T.boss.dizzyTime) this.enter('stalk');
        break;
      case 'broken':
        if (!this.stagger.broken) {
          this.attacks = 0;
          this.enter('stalk');
        }
        break;
      case 'phase':
        if (this.t >= T.boss.phaseTime) {
          this.phase = 2;
          this.galeCd = 0;
          this.cd = 0;
          this.attacks = 0;
          this.enter('stalk');
        }
        break;
      case 'dead':
        if (this.t >= DEAD_TIME) this.removed = true;
        break;
    }

    clampCircle(this.pos, this.world.area, this.radius);
  }

  private turnToward(tg: PlayerSim, dt: number): void {
    const d = angleDiff(angleTo(this.pos, tg.pos), this.facing);
    const max = T.boss.turnSpeed * dt;
    this.facing += Math.max(-max, Math.min(max, d));
  }

  private updateStalk(dt: number, tg: PlayerSim): void {
    if (this.phase === 1 && this.hp <= this.maxHp * T.boss.phase2At) {
      this.enter('phase');
      this.world.bus.emit('bossPhase', { enemy: this.id, x: this.pos.x, z: this.pos.z });
      return;
    }
    if (this.attacks >= T.boss.ventEvery) {
      this.attacks = 0;
      this.enter('vent');
      this.world.bus.emit('coreOpen', { enemy: this.id, ...this.corePos });
      return;
    }

    this.turnToward(tg, dt);
    const gap = dist(this.pos, tg.pos);
    const off = Math.abs(angleDiff(angleTo(this.pos, tg.pos), this.facing));

    if (this.cd <= 0) {
      const move = this.chooseMove(gap, off);
      if (move) {
        this.startMove(move);
        return;
      }
    }
    if (gap > T.boss.keepDist) {
      const f = facingVec(this.facing);
      this.pos.x += f.x * T.boss.moveSpeed * dt;
      this.pos.z += f.z * T.boss.moveSpeed * dt;
    }
  }

  private chooseMove(gap: number, off: number): BossMove | null {
    if (this.phase === 2 && this.galeCd <= 0) return 'gale';
    // 有人賴在側後方：震地逼退
    if (gap <= T.boss.quake.radius && off > 100 * DEG) return 'quake';
    if (off > 35 * DEG) return null;
    if (gap <= T.boss.sweep.range) return 'sweep';
    if (gap >= T.boss.arrow.minGap && gap <= T.boss.arrow.range && this.arrowCd <= 0) return 'arrow';
    if (gap >= T.boss.charge.minGap) return 'charge';
    return null;
  }

  private startMove(move: BossMove, followUp = false): void {
    this.move = move;
    this.followUp = followUp;
    this.enter('tele');
    this.world.bus.emit('telegraph', { enemy: this.id, x: this.pos.x, z: this.pos.z, radius: 0 });
  }

  private endAttack(): void {
    this.followUp = false;
    this.attacks++;
    this.cd = T.boss.cooldown * (this.phase === 2 ? T.boss.phase2CooldownMul : 1);
    this.enter('recover');
  }

  private strike(): void {
    const { bus } = this.world;
    const at = { enemy: this.id, x: this.pos.x, z: this.pos.z };
    const area = { x: this.pos.x, z: this.pos.z, facing: this.facing, fromX: this.pos.x, fromZ: this.pos.z };
    this.atkSeq++;
    switch (this.move) {
      case 'sweep': {
        const s = T.boss.sweep;
        bus.emit('bossSweep', { ...at, facing: this.facing, range: s.range, side: this.side });
        this.world.attackArea({ ...area, range: s.range, arcDeg: s.arcDeg, damage: s.damage });
        this.side = this.side === 1 ? -1 : 1;
        if (this.phase === 2 && !this.followUp) this.startMove('sweep', true);
        else this.endAttack();
        break;
      }
      case 'quake': {
        const q = T.boss.quake;
        bus.emit('enemyStrike', { ...at, radius: q.radius });
        this.world.attackArea({ ...area, range: q.radius, arcDeg: null, damage: q.damage });
        this.endAttack();
        break;
      }
      case 'charge':
        this.hitSet.clear();
        this.enter('charge');
        bus.emit('mobDash', { ...at, facing: this.facing });
        break;
      case 'arrow': {
        const a = T.boss.arrow;
        const f = facingVec(this.facing);
        this.world.addProjectile(at.x + f.x * a.muzzle, at.z + f.z * a.muzzle, f, a.speed, a.radius, a.damage, true);
        this.arrowCd = a.cooldown;
        this.endAttack();
        break;
      }
      case 'gale': {
        const g = T.boss.gale;
        this.galeCd = g.cooldown;
        for (let i = 0; i < g.count; i++) {
          const a = this.facing + ((i + 0.5) / g.count - 0.5) * Math.PI * 1.4;
          const f = facingVec(a);
          this.world.hazards.push(new WhirlwindSim(this.world, this.pos.x + f.x * 2.2, this.pos.z + f.z * 2.2, a));
        }
        bus.emit('gale', at);
        this.endAttack();
        break;
      }
    }
  }

  private updateCharge(dt: number): void {
    const c = T.boss.charge;
    const f = facingVec(this.facing);
    const step = (c.dist / c.time) * dt;
    this.pos.x += f.x * step;
    this.pos.z += f.z * step;
    this.judgeContact();
    if (this.state === 'charge' && this.t >= c.time) this.endAttack();
  }

  override judgeContact(): void {
    if (this.state !== 'charge') return;
    const c = T.boss.charge;
    for (const p of this.world.victims) {
      if (!p.alive || this.hitSet.has(p.id) || !circleHit(this.pos, c.radius, p.pos, p.radius)) continue;
      this.hitSet.add(p.id);
      if (p.receiveEnemyHit(c.damage, this.pos) !== 'blocked') continue;
      if (this.world.role === 'guest') this.world.outbox.push({ k: 'met', what: 'enemy', id: this.id, atk: this.atkSeq });
      else this.contactBlocked(this.atkSeq);
      return;
    }
  }

  /** 撞上露米的盾：暈眩，核心外露。隊友的回報會晚一點到，所以衝完後的空檔也算 */
  override contactBlocked(atk: number): void {
    if (this.move !== 'charge' || atk !== this.atkSeq || (this.state !== 'charge' && this.state !== 'recover')) return;
    if (this.state === 'charge') this.endAttack();
    this.enter('dizzy');
    this.world.bus.emit('enemyDizzy', { enemy: this.id, x: this.pos.x, z: this.pos.z });
  }

  snap(): BossSnap {
    return { ...this.snapCommon(), kind: 'boss', boss: this.boss, state: this.state, t: this.t, move: this.move, side: this.side, phase: this.phase, follow: this.followUp };
  }

  load(b: Blend<BossSnap>, dt: number): void {
    if (b.now.atk !== this.atkSeq) this.hitSet.clear();
    this.loadCommon(b, dt);
    this.state = b.now.state;
    this.t = blendT(b);
    this.move = b.now.move;
    this.side = b.now.side;
    this.phase = b.now.phase;
    this.followUp = b.now.follow;
  }
}
