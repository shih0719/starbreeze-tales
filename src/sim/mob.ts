import * as THREE from 'three';
import { T, type MobDef } from '../tuning';
import type { HitInfo } from '../core/types';
import { angleDiff, angleTo, circleHit, dist, facingVec, type Vec2 } from '../combat/shapes';
import { selectTarget } from './targeting';
import { EnemySim, type MobKind } from './enemy';
import type { PlayerSim } from './player';
import { clampCircle } from './trialMap';
import { blendT, type Blend, type MobSnap } from './snap';
import type { SimWorld } from './world';

// 雜兵的邏輯層。三種雜兵共用同一套狀態機，差別在走位距離與出手方式：
//   charger 滾滾蒲：預警直線後高速衝撞
//   shooter 燈籠蕈：保持距離，射出慢速孢子
//   brute   苔岩像：走得慢、打不退，近距離重砸地面

export type MobState = 'spawn' | 'chase' | 'tele' | 'attack' | 'recover' | 'stun' | 'broken' | 'dead';

const SPAWN_TIME = 0.6;
const DEAD_TIME = 0.45;
/** 擊退速度的衰減率；總位移 = 初速 / KNOCK_DECAY */
const KNOCK_DECAY = 8;

export class MobSim extends EnemySim {
  state: MobState = 'spawn';
  /** 目前狀態已經過的時間 */
  t = 0;
  protected cd: number;
  /** 這次硬直的總秒數（一般受擊短、衝撞被格擋時長） */
  private stunFor = 0;
  private readonly knockVel = new THREE.Vector3();
  private strafe: 1 | -1;
  private strafeT = 0;
  private readonly hitSet = new Set<string>();

  constructor(
    world: SimWorld,
    readonly mob: MobKind,
    x: number,
    z: number,
    readonly def: MobDef = T.mobs[mob],
    private readonly random = () => world.rand(),
  ) {
    super(world, mob, def.radius, def.stagger, def.maxHp, x, z);
    this.hp = this.maxHp;
    this.strafe = this.random() < 0.5 ? 1 : -1;
    // 首次出手時間錯開，避免同一波同時攻擊
    this.cd = this.def.cooldown * (0.2 + 0.6 * this.random());
    this.facing = this.prevFacing = angleTo(this.pos, world.area);
  }

  get maxHp(): number {
    // 副本直接用自己的血量表；用倍率換算會出現 30.000000000000004，剛好的傷害打不死
    return (this.world.trial.active ? T.trial.hp[this.mob] : this.def.maxHp) * this.hpMul;
  }

  get alive(): boolean {
    return this.state !== 'dead';
  }

  /** 衝撞途中不會被同伴推歪 */
  override get pushable(): boolean {
    return this.alive && this.state !== 'attack';
  }

  /** 正在占用出手名額 */
  get attacking(): boolean {
    return this.state === 'tele' || this.state === 'attack';
  }

  /** 砸地的判定圓心 */
  get slamCenter(): { x: number; z: number } {
    const f = facingVec(this.facing);
    return { x: this.pos.x + f.x * this.def.offset, z: this.pos.z + f.z * this.def.offset };
  }

  protected enter(s: MobState): void {
    this.state = s;
    this.t = 0;
  }

  private stun(seconds: number): void {
    this.enter('stun');
    this.stunFor = seconds;
  }

  /** 衝撞被格擋後的長暈眩（畫面顯示頭上星星） */
  get dizzy(): boolean {
    return this.state === 'stun' && this.stunFor - this.t > T.mobs.stunTime;
  }

  /** 出手中與打不退的苔岩像比較拉不動 */
  override pullToward(to: Vec2, amount: number): void {
    if (this.state === 'attack' || this.state === 'spawn') return;
    if (this.world.role === 'guest') {
      this.world.outbox.push({ k: 'pull', target: this.id, x: to.x, z: to.z, amount });
      return;
    }
    const d = dist(this.pos, to) || 1;
    const k = (amount * Math.min(1, Math.max(0.25, this.def.knockbackTaken))) / d;
    this.pos.x += (to.x - this.pos.x) * k;
    this.pos.z += (to.z - this.pos.z) * k;
  }

  /** 打不退的苔岩像挑不起來 */
  override launch(seconds: number): void {
    if (this.state === 'dead' || this.state === 'spawn' || this.state === 'broken' || this.def.knockbackTaken < 0.5) return;
    if (this.world.role === 'guest') {
      this.world.outbox.push({ k: 'launch', target: this.id, secs: seconds });
      return;
    }
    this.cancelAttack();
    this.stun(seconds);
  }

  /** 正在空中（畫面抬高用） */
  get airborne(): boolean {
    return this.state === 'stun' && Math.abs(this.stunFor - T.crest.launchTime) < 0.01;
  }

  protected cancelAttack(): void {
    if (this.attacking) this.cd = this.def.cooldown;
  }

  protected die(): void {
    this.enter('dead');
  }

  protected override onHit(h: HitInfo, broke: boolean): void {
    const d = this.def;
    const k = h.spec.knockback * T.mobs.knockback * d.knockbackTaken * (this.broken && !broke ? T.mobs.brokenKnockMul : 1);
    // 衝撞途中有霸體：會受傷，但不會被打斷，除非破防
    if (broke) this.enter('broken');
    else if (this.state === 'attack') return;
    else if (this.state !== 'broken' && h.spec.knockback >= d.flinchAt) {
      this.cancelAttack();
      // 暈眩中再被打，不會因為重新計時而提早醒來
      const left = this.state === 'stun' ? this.stunFor - this.t : 0;
      this.stun(Math.max(T.mobs.stunTime, left));
    }
    // 燃燒等附加傷害沒有擊退，不能把原本的擊退蓋掉
    if (k > 0) this.knockVel.set(h.dirX * k, 0, h.dirZ * k);
  }

  update(dt: number): void {
    this.prevPos.copy(this.pos);
    this.prevFacing = this.facing;
    const ldt = this.tick(dt);
    this.t += ldt;
    this.cd -= ldt;

    if (this.state === 'dead') {
      if (this.t >= DEAD_TIME) this.removed = true;
      return;
    }

    this.pos.addScaledVector(this.knockVel, ldt);
    this.knockVel.multiplyScalar(Math.exp(-KNOCK_DECAY * ldt));

    const tg = this.target();
    this.targetId = tg ? tg.id : null;

    switch (this.state) {
      case 'spawn':
        if (this.t >= SPAWN_TIME) this.enter('chase');
        break;
      case 'chase':
        if (tg && ldt > 0) this.updateChase(ldt, tg);
        break;
      case 'tele':
        // 預警前段持續瞄準，最後 aimLock 秒鎖定方向，留給玩家閃避的空間
        if (tg && this.t < this.def.telegraph - this.def.aimLock) this.turnToward(tg, ldt);
        if (this.t >= this.def.telegraph) this.strike();
        break;
      case 'attack':
        this.updateDash(ldt);
        break;
      case 'recover':
        if (this.t >= this.def.recovery) this.enter('chase');
        break;
      case 'stun':
        if (this.t >= this.stunFor) this.enter('chase');
        break;
      case 'broken':
        if (!this.stagger.broken) this.enter('chase');
        break;
    }
    this.clampToArena();
  }

  protected target(): PlayerSim | null {
    return selectTarget(this.pos, this.world.players, T.mobs.aggroRange, T.lumi.shield.tauntRange);
  }

  protected turnToward(tg: PlayerSim, dt: number): void {
    const d = angleDiff(angleTo(this.pos, tg.pos), this.facing);
    const max = this.def.turnSpeed * dt;
    this.facing += Math.max(-max, Math.min(max, d));
  }

  protected windUp(_target: PlayerSim): void {
    this.enter('tele');
    const radius = this.mob === 'brute' ? this.def.attackRadius : 0;
    this.world.bus.emit('telegraph', { enemy: this.id, x: this.pos.x, z: this.pos.z, radius });
  }

  /** 走位：太遠就靠近、太近就後退，在理想距離附近左右繞行等待出手 */
  protected updateChase(dt: number, tg: PlayerSim): void {
    const d = this.def;
    this.turnToward(tg, dt);
    const gap = dist(this.pos, tg.pos);

    if (this.cd <= 0 && gap <= d.attackRange && this.world.attackingMobs < T.mobs.maxAttackers) {
      this.windUp(tg);
      return;
    }

    this.strafeT -= dt;
    if (this.strafeT <= 0) {
      this.strafeT = 1.2 + this.random() * 1.6;
      if (this.random() < 0.4) this.strafe = this.strafe === 1 ? -1 : 1;
    }

    const nx = (tg.pos.x - this.pos.x) / (gap || 1);
    const nz = (tg.pos.z - this.pos.z) / (gap || 1);
    const off = gap - d.keepDist;
    const band = 0.7;
    const radial = off > band ? 1 : off < -band ? -0.7 : 0;
    const side = radial === 0 ? 0.45 * this.strafe : 0;
    this.pos.x += (nx * radial - nz * side) * d.moveSpeed * dt;
    this.pos.z += (nz * radial + nx * side) * d.moveSpeed * dt;
  }

  protected onDamageDealt() {}

  protected strike(): void {
    const d = this.def;
    this.atkSeq++;
    this.cd = d.cooldown * (0.8 + 0.4 * this.random());
    const f = facingVec(this.facing);
    switch (this.mob) {
      case 'charger':
        this.hitSet.clear();
        this.enter('attack');
        this.world.bus.emit('mobDash', { enemy: this.id, x: this.pos.x, z: this.pos.z, facing: this.facing });
        break;
      case 'shooter': {
        const x = this.pos.x + f.x * (this.radius + 0.3);
        const z = this.pos.z + f.z * (this.radius + 0.3);
        this.world.addProjectile(x, z, f, d.projectileSpeed, d.attackRadius, d.damage, false, () => this.onDamageDealt());
        this.world.bus.emit('mobShoot', { enemy: this.id, x, z, facing: this.facing });
        this.enter('recover');
        break;
      }
      case 'brute': {
        const c = this.slamCenter;
        this.world.bus.emit('enemyStrike', { enemy: this.id, x: c.x, z: c.z, radius: d.attackRadius });
        this.world.attackArea({ x: c.x, z: c.z, facing: this.facing, range: d.attackRadius, arcDeg: null, damage: d.damage, fromX: this.pos.x, fromZ: this.pos.z });
        this.enter('recover');
        break;
      }
    }
  }

  protected updateDash(dt: number): void {
    const d = this.def;
    const f = facingVec(this.facing);
    const step = (d.dashDist / d.dashTime) * dt;
    this.pos.x += f.x * step;
    this.pos.z += f.z * step;
    if (this.world.mode === 'forest') this.clampToArena();
    this.judgeContact();
    if (this.state === 'attack' && this.t >= d.dashTime) this.enter('recover');
  }

  override judgeContact(): void {
    if (this.state !== 'attack') return;
    const d = this.def;
    for (const p of this.world.victims) {
      // 每次衝撞對同一玩家只判定一次；閃掉就是閃掉了
      if (!p.alive || this.hitSet.has(p.id) || !circleHit(this.pos, d.attackRadius, p.pos, p.radius)) continue;
      this.hitSet.add(p.id);
      const result = p.receiveEnemyHit(d.damage, this.pos);
      if (result === 'hit') this.onDamageDealt();
      if (result !== 'blocked') continue;
      if (this.world.role === 'guest') this.world.outbox.push({ k: 'met', what: 'enemy', id: this.id, atk: this.atkSeq });
      else this.contactBlocked(this.atkSeq);
      return;
    }
  }

  /** 撞上露米的盾：彈開並暈眩。隊友的回報會晚一點到，所以衝完後的空檔也算 */
  override contactBlocked(atk: number): void {
    if (this.mob !== 'charger' || atk !== this.atkSeq || (this.state !== 'attack' && this.state !== 'recover')) return;
    const f = facingVec(this.facing);
    this.knockVel.set(-f.x, 0, -f.z).multiplyScalar(T.mobs.knockback * 0.6);
    this.stun(T.mobs.blockStun);
    this.world.bus.emit('enemyDizzy', { enemy: this.id, x: this.pos.x, z: this.pos.z });
  }

  snap(): MobSnap {
    return { ...this.snapCommon(), kind: this.mob, state: this.state, t: this.t, stun: this.stunFor };
  }

  load(b: Blend<MobSnap>, dt: number): void {
    if (b.now.atk !== this.atkSeq) this.hitSet.clear();
    this.loadCommon(b, dt);
    this.state = b.now.state;
    this.t = blendT(b);
    this.stunFor = b.now.stun;
  }

  clampToArena(): void {
    const { trial } = this.world;
    // 副本路上的怪沒有圓形場地，貼著走道邊界移動
    if (trial.active && !trial.lock) trial.confine(this.pos);
    else clampCircle(this.pos, this.world.area, this.radius);
  }
}
