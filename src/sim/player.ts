import * as THREE from 'three';
import { T, makeAttack, type AttackSpec, type CrestId, type LinkDef, type LinkHitDef, type WeaponDef } from '../tuning';
import type { HitResult, Hittable } from '../core/types';
import { EMPTY_LOADOUT, applyPower, cloneLoadout, crestsOf, loadoutStats, type CrestPair, type Hand, type Loadout } from '../progress/build';
import { applyWeapon } from '../combat/weapons';
import { weaponFor } from '../progress/smith';
import { angleDiff, angleTo, circleHit, DEG, dist, facingVec, sectorHit, type Vec2 } from '../combat/shapes';
import { Starblade, lightMove } from './starblade';
import { CrestCtl } from './crest';
import { addFireZone, areaDamage, lightning } from './effects';
import type { PlayerInput, SimWorld } from './world';
import type { Targetable } from './targeting';
import { LUMI_FORMS } from './lumi';
import { blendNum, blendPos, blendT, type Blend, type PlayerSnap } from './snap';

// 緹婭的邏輯層。狀態機：idle / move / attack / charge / heavy / dodge / hurt / link / skill / down
// 不碰畫面：所有表現都透過 world.bus 的事件交給 view 層。

export type PlayerState = 'idle' | 'move' | 'attack' | 'charge' | 'heavy' | 'dodge' | 'hurt' | 'link' | 'skill' | 'rescue' | 'down';
export type EnemyHitResult = 'perfect' | 'dodged' | 'blocked' | 'hit';

export const ARENA_RADIUS = 13.5;

export interface MoveInput {
  x: number;
  z: number;
  len: number;
}

export interface StrikeOpts {
  heavy: boolean;
  /** 蓄力段數；1 以上才會觸發冰附魔 */
  level: number;
  /** 是否累積共鳴 */
  resonance: boolean;
  breakBonus?: number;
  breakExtend?: number;
  /** 命中震屏；預設用招式自己的數值 */
  shake?: number;
}

export class PlayerSim implements Targetable {
  readonly pos = new THREE.Vector3();
  /** 上一個邏輯步的位置／朝向（畫面插值用） */
  readonly prevPos = new THREE.Vector3();
  prevFacing = Math.PI;
  readonly radius = 0.45;
  facing = Math.PI;
  /** 目前的配置與換算出的能力；用 setLoadout 更換 */
  loadout: Loadout = cloneLoadout(EMPTY_LOADOUT);
  stats = loadoutStats(EMPTY_LOADOUT);
  readonly crest: CrestCtl;
  /** 雷附魔：下一擊落雷的剩餘時間 */
  thunderT = 0;
  hp = T.player.maxHp;
  resonance = 0;
  state: PlayerState = 'idle';
  /** 目前狀態已經過的時間 */
  t = 0;
  /** 由其他電腦操作的隊友：這裡只套用傳來的狀態，不模擬也不判定 */
  remote = false;
  /** 自己的頓幀剩餘時間（只凍結自己，不凍結世界） */
  hitstop = 0;
  /** 是否正在嘲諷（露米盾之型），敵人選目標時優先 */
  taunting = false;
  isHeavy = false;
  chargeT = 0;
  chargeLv = 0;
  /** 本次閃避有觸發完美閃避（畫面用來改殘影顏色） */
  perfectThisDodge = false;
  /** 聯攜技：發動時的露米型態、離地高度（星狐天墜，畫面用） */
  linkForm = 0;
  elev = 0;
  /** 受到傷害前的修正（露米盾之型），回傳實際承受的傷害 */
  damageFilter: ((damage: number) => number) | null = null;

  blade!: Starblade;
  private landed = false;
  private _spec: AttackSpec | null = null;
  private comboIndex = 0;
  private lightSpeed = 1;
  /** 第幾次揮擊（連線時讓隊友的畫面知道出了新的一招） */
  private swingNo = 0;
  private nextCombo = 0;
  private comboTimer = 0;
  private hitSet = new Set<number>();
  private activated = false;
  private lungeDist = 0;
  private bufAttack = 0;
  private bufDodge = 0;
  private bufHeavy = 0;
  private bufLink = 0;
  private bufSwap = 0;
  /** 切換武器的冷卻 */
  swapCd = 0;
  private linkDef: LinkDef | null = null;
  private linkHitIdx = 0;
  private linkTarget: Hittable | null = null;
  private readonly linkFrom = new THREE.Vector3();
  private readonly dodgeDir = new THREE.Vector3();
  private dodgeCd = 0;
  private readonly knockVel = new THREE.Vector3();
  private combatT = 0;
  private rescueCd = 0;
  /** 連線時完美閃避後的傷害提升剩餘時間 */
  boostT = 0;
  /** 受傷後的無敵剩餘時間 */
  hurtInvulnT = 0;

  constructor(
    private readonly world: SimWorld,
    /** 加入別人的房間時會改成房主分配的位置 */
    public id: string,
  ) {
    this.crest = new CrestCtl(this, world);
    this.reset();
  }

  /** 目前招式（已套用武器倍率） */
  get spec(): AttackSpec | null {
    return this._spec;
  }

  get alive(): boolean {
    return this.hp > 0;
  }

  /** 目前拿的是主手 0 或副手 1 */
  hand: 0 | 1 = 0;

  get held(): Hand { return this.loadout.hands[this.hand]; }
  get weaponIndex(): number { return this.held.weapon; }
  get weapon(): WeaponDef { return weaponFor(this.held); }
  get forged() { return this.held.forged; }
  get crests(): CrestPair { return crestsOf(this.loadout, this.hand); }

  /** 鍛造詞綴跟著手上的武器，換手要重算能力 */
  private setHand(hand: 0 | 1): void {
    this.hand = hand;
    this.stats = loadoutStats(this.loadout, hand);
  }

  get maxHp(): number {
    return this.stats.maxHp;
  }

  gainResonance(amount: number): void {
    this.resonance = Math.min(this.stats.maxResonance, this.resonance + amount * this.stats.resonanceMul);
  }

  /** 換上一套配置：HP 依比例換算，紋章冷卻歸零 */
  setLoadout(l: Loadout): void {
    const ratio = this.hp / this.maxHp;
    const main = l.hands[0];
    if ((main.weapon !== this.weaponIndex || main.forged?.id !== this.forged?.id) && ['charge', 'attack', 'heavy'].includes(this.state)) {
      this.enter('idle');
      this._spec = null;
      this.bufAttack = this.bufHeavy = 0;
    }
    this.loadout = cloneLoadout(l);
    this.setHand(0);
    this.resetBlade();
    this.hp = Math.round(this.maxHp * ratio);
    this.resonance = Math.min(this.resonance, this.stats.maxResonance);
    this.thunderT = 0;
    if (this.state === 'skill') this.enter('idle');
    this.crest.reset();
  }

  /** 套用三維、裝備及雙人閃避增益 */
  powered(spec: AttackSpec): AttackSpec {
    return applyPower(spec, this.stats, this.boostT > 0 ? T.coop.dodgeDamage : 1);
  }

  get inCombat(): boolean {
    return this.combatT > 0;
  }

  get invulnerable(): boolean {
    return (this.state === 'dodge' && this.t < T.dodge.iframes) || this.state === 'link' || this.crest.passing || this.hurtInvulnT > 0;
  }

  /** 目前施放中的聯攜技 */
  get link(): LinkDef | null {
    return this.state === 'link' ? this.linkDef : null;
  }

  /** 回復 HP，回傳實際回復量 */
  heal(amount: number): number {
    const before = this.hp;
    this.hp = Math.min(this.maxHp, this.hp + amount);
    return Math.round(this.hp - before);
  }

  private resetBlade(): void {
    this.blade = new Starblade(this.loadout.talents ?? {}, this.world, this);
    this.nextCombo = this.comboTimer = 0;
  }

  reset(x = 0, z = 4): void {
    this.pos.set(x, 0, z);
    this.prevPos.copy(this.pos);
    this.facing = this.prevFacing = Math.PI;
    this.resetBlade();
    if (this.hand) this.setHand(0);
    this.hp = this.maxHp;
    this.resonance = 0;
    this.thunderT = 0;
    this.crest.reset();
    this.combatT = 0;
    this.rescueCd = this.boostT = 0;
    this.dodgeCd = 0;
    this.knockVel.set(0,0,0);
    this.hurtInvulnT = 0;
    this.hitstop = 0;
    this.enter('idle');
    this.comboIndex = this.nextCombo = 0;
    this.comboTimer = 0;
    this.bufAttack = this.bufDodge = this.bufHeavy = this.bufLink = 0;
    this._spec = null;
    this.linkDef = null;
    this.elev = 0;
    this.bufSwap = this.swapCd = 0;
  }

  /** 切換森林戰場時終止進行中的招式，保留生命、共鳴與冷卻。 */
  endFieldAttack() {
    this.bufAttack = this.bufHeavy = this.bufLink = 0;
    if (!['attack','heavy','charge','skill','link'].includes(this.state)) return;
    this.crest.end();
    this.linkDef = this.linkTarget = this._spec = null;
    this.elev = 0;
    this.enter('idle');
  }

  private enter(s: PlayerState): void {
    this.state = s;
    this.t = 0;
  }

  // ───────────────────────── update ─────────────────────────

  update(dt: number, input: PlayerInput): void {
    this.prevPos.copy(this.pos);
    this.prevFacing = this.facing;

    // 輸入緩衝用未凍結的時間衰減：頓幀期間按下的鍵會保留到頓幀結束
    this.bufAttack = Math.max(0, this.bufAttack - dt);
    this.bufDodge = Math.max(0, this.bufDodge - dt);
    this.bufHeavy = Math.max(0, this.bufHeavy - dt);
    if (input.attack) this.bufAttack = T.combo.bufferWindow;
    if (input.dodge) this.bufDodge = T.combo.bufferWindow;
    this.swapCd = Math.max(0, this.swapCd - dt);
    this.bufSwap = Math.max(0, this.bufSwap - dt);
    // 只有這些狀態收得下切換；閃避、受傷、施放中按了不算
    if (input.swap && this.swapCd <= T.combo.bufferWindow && ['idle', 'move', 'attack', 'heavy', 'charge'].includes(this.state)) {
      this.bufSwap = T.combo.bufferWindow;
    }
    if (input.heavy) this.bufHeavy = T.combo.bufferWindow;
    this.bufLink = Math.max(0, this.bufLink - dt);
    if (input.link) this.bufLink = T.combo.bufferWindow;

    this.blade.tick(dt);
    this.crest.tick(dt);
    if (input.skill1) this.crest.press(0);
    if (input.skill2) this.crest.press(1);
    this.thunderT = Math.max(0, this.thunderT - dt);
    this.boostT = Math.max(0, this.boostT - dt);
    this.rescueCd = Math.max(0, this.rescueCd - dt);

    // 自己的頓幀：凍結自己的狀態機
    let ldt = dt;
    if (this.hitstop > 0) {
      this.hitstop = Math.max(0, this.hitstop - dt);
      ldt = 0;
    }

    this.t += ldt;
    this.dodgeCd -= ldt;
    this.combatT = Math.max(0, this.combatT - dt);
    this.hurtInvulnT = Math.max(0, this.hurtInvulnT - dt);
    if (this.comboTimer > 0) {
      this.comboTimer -= ldt;
      if (this.comboTimer <= 0) this.nextCombo = 0;
    }

    const len = Math.min(1, Math.hypot(input.mx, input.mz));
    const mv: MoveInput = { x: input.mx, z: input.mz, len };
    // 聯攜技可以取消受擊以外的任何動作
    if (ldt > 0 && !this.tryLink()) this.crest.tryStart(mv);
    if (ldt > 0) this.trySwap(ldt);
    switch (this.state) {
      case 'link':
        this.updateLink(ldt);
        break;
      case 'skill':
        this.crest.update(ldt, mv);
        break;
      case 'idle':
      case 'move':
        if (input.rescue && this.tryRescue()) break;
        this.updateFree(ldt, mv);
        break;
      case 'rescue':
        this.updateRescue(mv, input.rescue);
        break;
      case 'attack':
      case 'heavy':
        this.updateSwing(ldt, mv);
        break;
      case 'charge':
        this.updateCharge(ldt, mv, input.heavyDown);
        break;
      case 'dodge':
        this.updateDodge(ldt);
        break;
      case 'hurt':
        this.pos.addScaledVector(this.knockVel, ldt);
        this.knockVel.multiplyScalar(Math.exp(-10 * ldt));
        if (this.stats.tech && this.bufDodge > 0 && this.t >= 0.08) this.startDodge(mv);
        else if (this.t >= T.player.hurtTime) this.enter('idle');
        break;
      case 'down':
        this.pos.addScaledVector(this.knockVel, ldt);
        this.knockVel.multiplyScalar(Math.exp(-10 * ldt));
        break;
    }

    this.resolveCollisions();
  }

  /** 可自由行動時的動作優先順序：閃避 > 重擊 > 普攻 > 移動 */
  private tryActions(mv: MoveInput): boolean {
    if (this.bufDodge > 0 && this.dodgeCd <= 0) {
      this.startDodge(mv);
      return true;
    }
    if (this.bufHeavy > 0) {
      this.startCharge();
      return true;
    }
    if (this.bufAttack > 0) {
      this.startLight(this.comboTimer > 0 ? this.nextCombo : 0, mv);
      return true;
    }
    return false;
  }

  private updateFree(dt: number, mv: MoveInput): void {
    if (this.tryActions(mv)) return;
    if (mv.len > 0.1) {
      if (this.state !== 'move') this.enter('move');
      const speed = this.blade.moveSpeed * this.world.forest.moveMultiplier;
      this.pos.x += mv.x * speed * dt;
      this.pos.z += mv.z * speed * dt;
      this.turnToward(Math.atan2(mv.x, mv.z), T.turnSpeed * dt);
    } else if (this.state !== 'idle') {
      this.enter('idle');
    }
  }

  private turnToward(target: number, maxStep: number): void {
    const d = angleDiff(target, this.facing);
    this.facing += Math.max(-maxStep, Math.min(maxStep, d));
  }

  // ───────────────────────── 武技紋章（由 CrestCtl 呼叫） ─────────────────────────

  /** 現在能不能放紋章：可行動、蓄力中或收招時；疾踏還能取消出招與受傷硬直 */
  canCast(id: CrestId): boolean {
    switch (this.state) {
      case 'idle':
      case 'move':
      case 'charge':
        return true;
      case 'attack':
      case 'heavy':
        return id === 'dash' || this.t >= this._spec!.startup + this._spec!.active;
      case 'hurt':
        return id === 'dash';
      default:
        return false;
    }
  }

  beginSkill(): void {
    this.bufAttack = this.bufHeavy = this.bufDodge = 0;
    this.nextCombo = 0;
    this.comboTimer = 0;
    this.enter('skill');
  }

  endSkill(): void {
    this.crest.end();
    this.enter('idle');
  }

  tryCancelSkill(mv: MoveInput): void {
    if (this.bufDodge <= 0 || this.dodgeCd > 0) return;
    this.crest.end();
    this.startDodge(mv);
  }

  /** 軟鎖定：出招時自動轉向附近目標，回傳鎖定目標的距離 */
  aim(mv: MoveInput): number | null {
    let best: { a: number; d: number; w: number } | null = null;
    for (const tg of this.world.targets) {
      if (!tg.alive) continue;
      const d = dist(this.pos, tg.pos);
      if (d > T.softLockRange) continue;
      const a = angleTo(this.pos, tg.pos);
      if (mv.len > 0.1 && Math.abs(angleDiff(a, Math.atan2(mv.x, mv.z))) > T.softLockAngle * DEG) continue;
      // 機關與敵人都在附近時，優先瞄準敵人
      const w = tg.prop ? d + 1.5 : d;
      if (!best || w < best.w) best = { a, d, w };
    }
    if (best) this.facing = best.a;
    else if (mv.len > 0.1) this.facing = Math.atan2(mv.x, mv.z);
    return best ? best.d : null;
  }

  private startLight(index: number, mv: MoveInput): void {
    this.comboIndex = index;
    this.lightSpeed = this.blade.speed;
    const spec = applyWeapon(lightMove(index), { ...this.weapon, speed: this.weapon.speed * this.lightSpeed });
    if (this.blade.chase) spec.lunge += (this.blade.tree.chase ?? 0) * 0.4;
    this.blade.chase = false;
    this.startSwing(this.powered(spec), false, mv);
    this.enter('attack');
  }

  private startSwing(spec: AttackSpec, heavy: boolean, mv: MoveInput): void {
    this._spec = spec;
    this.swingNo++;
    this.isHeavy = heavy;
    this.landed = false;
    this.hitSet.clear();
    this.activated = false;
    this.bufAttack = 0;
    this.bufHeavy = 0;
    const d = this.aim(mv);
    // 吸附：鎖定目標時自動拉長前衝，補足與目標的距離
    this.lungeDist = spec.lunge;
    if (d !== null) {
      const stopAt = this.radius + 0.6 + 0.5;
      this.lungeDist += Math.max(0, Math.min(T.lungeAssist, d - stopAt - spec.lunge));
    }
  }

  private updateSwing(dt: number, mv: MoveInput): void {
    const s = this._spec!;
    const a = s.startup;
    const b = a + s.active;
    const c = b + s.recovery;

    // 出招時向前踏步，碰到目標就停下，避免穿過敵人
    if (this.t < b && dt > 0) {
      const f = facingVec(this.facing);
      const blocked = this.world.targets.some((tg) => tg.alive && dist(this.pos, tg.pos) < this.radius + tg.radius + 0.35);
      if (!blocked) {
        const step = (this.lungeDist / b) * dt;
        this.pos.x += f.x * step;
        this.pos.z += f.z * step;
      }
    }

    if (this.t >= a && !this.activated) {
      this.activated = true;
      this.emitSwing(s);
      if (this.isHeavy) {
        const f = facingVec(this.facing);
        const r = s.shape === 'circle' ? s.offset : s.range * 0.6;
        this.heavyLand({ x: this.pos.x + f.x * r, z: this.pos.z + f.z * r }, this.chargeLv, this.weapon.damage);
      }
    }
    // 本步時間區間與判定區間重疊即判定，快武器也不會漏判
    if (this.t >= a && this.t - dt < b) this.doHits(s);

    if (this.t >= b) {
      // 後搖：可被閃避、重擊（連段收招）、下一段普攻取消
      if (this.bufDodge > 0 && this.dodgeCd <= 0) return this.startDodge(mv);
      if (this.state === 'attack' && this.bufHeavy > 0) return this.startCharge();
      if (this.bufAttack > 0) {
        if (this.state === 'attack' && this.comboIndex < this.blade.comboSize - 1) return this.startLight(this.comboIndex + 1, mv);
        if (this.state === 'heavy' && this.t >= b + s.recovery * 0.5) return this.startLight(0, mv);
      }
      if (mv.len > 0.1 && this.t >= b + s.recovery * T.combo.moveCancelAt) {
        this.finishSwing();
        this.enter('move');
        return;
      }
    }
    if (this.t >= c) {
      this.finishSwing();
      this.enter('idle');
    }
  }

  private finishSwing(): void {
    if (this.state === 'attack') {
      this.nextCombo = (this.comboIndex + 1) % this.blade.comboSize;
      this.comboTimer = this.nextCombo === 0 ? 0 : T.combo.resetTime;
    } else {
      this.nextCombo = 0;
      this.comboTimer = 0;
    }
  }

  private emitSwing(s: AttackSpec): void {
    this.world.bus.emit('swing', {
      actor: this.id,
      x: this.pos.x,
      z: this.pos.z,
      facing: this.facing,
      swing: s.swing,
      range: s.range,
      arcDeg: s.arcDeg,
      shape: s.shape,
      offset: s.offset,
      heavy: this.isHeavy,
      speed: this.weapon.speed * (this.isHeavy ? 1 : this.lightSpeed),
      active: s.active,
      enchant: this.isHeavy ? this.loadout.enchant : null,
    });
  }

  private doHits(s: AttackSpec): void {
    const f = facingVec(this.facing);
    for (const tg of this.world.targets) {
      if (!tg.alive || this.hitSet.has(tg.id)) continue;
      const hit =
        s.shape === 'circle'
          ? circleHit({ x: this.pos.x + f.x * s.offset, z: this.pos.z + f.z * s.offset }, s.range, tg.pos, tg.radius)
          : sectorHit(this.pos, this.facing, s.range, s.arcDeg, tg.pos, tg.radius);
      if (!hit) continue;
      this.hitSet.add(tg.id);
      const w = this.weapon;
      this.strike(tg, s, {
        heavy: this.isHeavy,
        level: this.isHeavy ? this.chargeLv : 0,
        resonance: true,
        breakBonus: w.breakBonus,
        breakExtend: w.breakExtend,
      });
      if (!tg.prop && !this.landed) {
        this.landed = true;
        this.blade.firstHit(this.isHeavy, this.chargeLv, this.comboIndex, tg.pos);
      }
    }
  }

  /** 緹婭親手打中目標的共同流程：暴擊、共鳴、命中事件、冰與雷附魔 */
  strike(tg: Hittable, spec: AttackSpec, o: StrikeOpts): HitResult {
    const dx = tg.pos.x - this.pos.x;
    const dz = tg.pos.z - this.pos.z;
    const dl = Math.hypot(dx, dz) || 1;
    const crit = !tg.prop && (this.blade.counterT > 0 || (tg.broken && this.stats.crit && this.world.rand() < T.stats.edge.critChance));
    const back = tg.facing !== undefined && dx * Math.sin(tg.facing) + dz * Math.cos(tg.facing) > 0;
    const mul = tg.prop ? 1 : this.blade.damage(back) * (crit ? T.stats.edge.critMul : 1);
    const s = mul === 1 ? spec : { ...spec, damage: Math.round(spec.damage * mul) };
    const res = tg.receiveHit({ spec: s, dirX: dx / dl, dirZ: dz / dl, heavy: o.heavy, breakBonus: o.breakBonus ?? 1, breakExtend: o.breakExtend ?? 0 });
    // 攻擊方自己的頓幀（目標的頓幀由目標自己處理）
    this.hitstop = Math.max(this.hitstop, s.hitstop * (res.broke ? 2.2 : 1) * T.hitstopScale);
    if (tg.prop) return res;
    this.blade.directHit();
    if (res.broke && this.blade.tree.breaker) this.blade.instant = true;

    this.combatT = T.player.combatWindow;
    if (o.resonance) this.gainResonance(spec.damage * T.link.resonancePerDamage);
    this.world.bus.emit('hit', {
      source: 'player',
      attacker: this.id,
      target: tg.id,
      x: tg.pos.x,
      z: tg.pos.z,
      dirX: dx / dl,
      dirZ: dz / dl,
      damage: res.damage,
      broke: res.broke,
      wasBroken: res.wasBroken,
      heavy: o.heavy,
      crit,
      shake: o.shake ?? s.shake * (res.broke ? 1.8 : 1),
      knockback: s.knockback,
    });
    if (this.loadout.enchant === 'ice' && o.level >= 1) this.chillTarget(tg, T.enchants.ice.time);
    if (this.thunderT > 0) {
      this.thunderT = 0;
      lightning(this.world, this, tg.pos, T.enchants.thunder.damage, T.enchants.thunder.stagger);
    }
    return res;
  }

  private chillTarget(tg: Hittable, seconds: number): void {
    if (!tg.alive || !tg.chill) return;
    tg.chill(seconds);
    this.world.bus.emit('chilled', { actor: this.id, target: tg.id, x: tg.pos.x, z: tg.pos.z });
  }

  /** 蓄力重擊（或崩山）落下時的附加效果；level 0 沒有效果。power：衝擊波的武器倍率 */
  heavyLand(at: Vec2, level: number, power: number): void {
    if (level < 1) return;
    if (this.stats.shock) {
      const e = T.stats.edge;
      this.world.bus.emit('shock', { actor: this.id, x: at.x, z: at.z, radius: e.shockRadius });
      areaDamage(this.world, this, at, e.shockRadius, e.shockDamage * power, e.shockStagger * power);
    }
    const f = T.enchants.fire;
    if (this.loadout.enchant === 'fire') addFireZone(this.world, this, at, f.radius[level], f.damage[level]);
  }

  private startCharge(): void {
    this.bufHeavy = 0;
    this.bufAttack = 0;
    this.chargeT = 0;
    this.chargeLv = 0;
    if (this.blade.instant) {
      this.chargeLv = 2;
      this.chargeT = T.heavy.chargeLv2 * this.weapon.charge;
      this.world.bus.emit('chargeLevel', { actor: this.id, x: this.pos.x, z: this.pos.z, level: 2 });
    }
    this.enter('charge');
  }

  private updateCharge(dt: number, mv: MoveInput, heavyDown: boolean): void {
    if (this.bufDodge > 0 && this.dodgeCd <= 0) return this.startDodge(mv);

    if (!heavyDown) {
      const swing = this.blade.heavy(this.powered(applyWeapon(T.heavy.levels[this.chargeLv], this.weapon)), this.chargeLv === 2);
      this.startSwing(swing, true, mv);
      this.enter('heavy');
      return;
    }

    this.chargeT += dt * [1, 1.08, 1.14, 1.20][this.blade.tree.focus ?? 0];
    const ck = this.weapon.charge;
    const lv = this.chargeT >= T.heavy.chargeLv2 * ck ? 2 : this.chargeT >= T.heavy.chargeLv1 * ck ? 1 : 0;
    if (lv > this.chargeLv) {
      this.chargeLv = lv;
      this.world.bus.emit('chargeLevel', { actor: this.id, x: this.pos.x, z: this.pos.z, level: lv });
    }

    if (mv.len > 0.1) {
      const sp = this.blade.moveSpeed * T.heavy.moveSpeedMul * this.world.forest.moveMultiplier;
      this.pos.x += mv.x * sp * dt;
      this.pos.z += mv.z * sp * dt;
      this.turnToward(Math.atan2(mv.x, mv.z), T.turnSpeed * 0.5 * dt);
    }
  }

  private startDodge(mv: MoveInput): void {
    this.bufDodge = 0;
    this.bufAttack = 0;
    this.bufHeavy = 0;
    if (mv.len > 0.1) this.dodgeDir.set(mv.x, 0, mv.z).normalize();
    else {
      const f = facingVec(this.facing);
      this.dodgeDir.set(f.x, 0, f.z);
    }
    this.facing = Math.atan2(this.dodgeDir.x, this.dodgeDir.z);
    this.dodgeCd = T.dodge.duration + T.dodge.cooldown;
    this.blade.chase = true;
    this.perfectThisDodge = false;
    this.nextCombo = 0;
    this.comboTimer = 0;
    this.enter('dodge');
    this.world.bus.emit('dodge', { actor: this.id });
  }

  private updateDodge(dt: number): void {
    const D = T.dodge.distance;
    const dur = T.dodge.duration;
    const u = Math.min(1, this.t / dur);
    // 位移曲線 d(u) = D(1-(1-u)^2)，速度 = 2D(1-u)/dur
    const v = (2 * D * (1 - u)) / dur;
    this.pos.addScaledVector(this.dodgeDir, v * dt);
    if (this.t >= dur) this.enter('idle');
  }

  // ───────────────────────── 救援 ─────────────────────────

  /** 身邊倒下的隊友；沒有就是 null */
  get fallenMate(): PlayerSim | null {
    if (!this.alive) return null;
    let best: PlayerSim | null = null;
    let bd: number = T.coop.rescueRange;
    for (const p of this.world.players) {
      const d = dist(this.pos, p.pos);
      if (p !== this && p.state === 'down' && d <= bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  }

  private tryRescue(): boolean {
    const mate = this.rescueCd > 0 ? null : this.fallenMate;
    if (!mate) return false;
    this.facing = angleTo(this.pos, mate.pos);
    // 手把的救援鍵與重擊相同，救援時不要同時開始蓄力
    this.bufHeavy = 0;
    this.enter('rescue');
    return true;
  }

  /** 放開按鍵、改做其他動作或受傷都會中斷 */
  private updateRescue(mv: MoveInput, held: boolean): void {
    this.bufHeavy = 0;
    const mate = this.fallenMate;
    if (!held || !mate) return this.enter('idle');
    if (this.tryActions(mv)) return;
    if (this.t < T.coop.rescueTime) return;
    this.enter('idle');
    // 對方的電腦收到之前還會顯示倒下，先不要重複扶
    this.rescueCd = 1;
    this.world.bus.emit('rescued', { actor: this.id, mate: mate.id, x: mate.pos.x, z: mate.pos.z });
  }

  /** 被隊友扶起 */
  revive(): void {
    if (this.state !== 'down') return;
    this.hp = Math.round(this.maxHp * T.coop.rescueHp);
    this.hurtInvulnT = T.coop.rescueInvuln;
    this.bufAttack = this.bufDodge = this.bufHeavy = this.bufLink = 0;
    this.enter('idle');
  }

  // ───────────────────────── 聯攜技 ─────────────────────────

  private trySwap(dt: number): void {
    if (this.bufSwap <= 0 || this.swapCd > 0) return;
    const swinging = this.state === 'attack' || this.state === 'heavy';
    if (swinging) {
      // 上一步已離開判定期間才換，避免漏掉最後一段判定
      if (this.t - dt < this._spec!.startup + this._spec!.active) return;
    } else if (this.state !== 'idle' && this.state !== 'move' && this.state !== 'charge') return;
    this.bufSwap = 0;
    this.swapCd = T.swap.cooldown;
    if (swinging || this.state === 'charge') this.enter('idle');
    this._spec = null;
    this.chargeT = this.chargeLv = 0;
    this.comboIndex = this.nextCombo = 0;
    this.comboTimer = 0;
    const ratio = this.hp / this.maxHp;
    this.setHand(this.hand ? 0 : 1);
    this.hp = Math.min(this.maxHp, this.maxHp * ratio);
  }

  private tryLink(): boolean {
    if (this.bufLink <= 0 || !this.alive || this.state === 'hurt' || this.state === 'link') return false;
    this.bufLink = 0;
    if (this.resonance < T.link.cost) {
      this.world.bus.emit('linkDenied', { actor: this.id, reason: 'resonance' });
      return false;
    }
    let target: Hittable | null = null;
    let bd = Infinity;
    for (const tg of this.world.targets) {
      const d = dist(this.pos, tg.pos);
      if (tg.alive && tg.broken && d <= T.link.range && d < bd) {
        bd = d;
        target = tg;
      }
    }
    if (!target) {
      this.world.bus.emit('linkDenied', { actor: this.id, reason: 'noBreak' });
      return false;
    }

    const lumi = this.world.lumiOf(this);
    const def = T.link.moves[lumi.form.id];
    this.resonance -= T.link.cost;
    this.facing = angleTo(this.pos, target.pos);
    // 演出期間暫停目標的星碎倒數
    target.holdBreak(def.duration + 0.3);
    this.linkDef = def;
    this.linkHitIdx = 0;
    this.linkTarget = target;
    this.linkForm = lumi.formIndex;
    this.linkFrom.copy(this.pos);
    this.combatT = T.player.combatWindow;
    this.bufAttack = this.bufHeavy = this.bufDodge = 0;
    this.crest.end();
    this.enter('link');
    lumi.beginLink();
    this.world.bus.emit('linkStart', {
      actor: this.id,
      form: this.linkForm,
      enchant: this.loadout.enchant,
      name: def.name,
      x: this.pos.x,
      z: this.pos.z,
      duration: def.duration,
    });
    return true;
  }

  private updateLink(dt: number): void {
    const def = this.linkDef!;
    const t = this.t;
    const tg = this.linkTarget;

    if (def.motion === 'dash' && t < 0.8 && dt > 0) {
      const blocked = tg && tg.alive && dist(this.pos, tg.pos) < this.radius + tg.radius + 0.3;
      if (!blocked) {
        const f = facingVec(this.facing);
        const step = (def.distance / 0.8) * dt;
        this.pos.x += f.x * step;
        this.pos.z += f.z * step;
      }
    } else if (def.motion === 'spin') {
      this.facing += 16 * dt;
    } else if (def.motion === 'plunge') {
      const land = 0.85;
      const u = Math.min(1, t / land);
      if (tg) {
        // 落點：目標身前
        const dx = tg.pos.x - this.linkFrom.x;
        const dz = tg.pos.z - this.linkFrom.z;
        const d = Math.hypot(dx, dz) || 1;
        const travel = Math.min(def.distance, Math.max(0, d - (tg.radius + this.radius)));
        const e = 1 - Math.pow(1 - u, 2);
        this.pos.x = this.linkFrom.x + (dx / d) * travel * e;
        this.pos.z = this.linkFrom.z + (dz / d) * travel * e;
      }
      // 先快速升空，再急速下墜
      this.elev = u < 0.6 ? 3.5 * (1 - Math.pow(1 - u / 0.6, 2)) : 3.5 * (1 - Math.pow((u - 0.6) / 0.4, 2));
      if (u >= 1) this.elev = 0;
    }

    while (this.linkHitIdx < def.hits.length && t >= def.hits[this.linkHitIdx].at) {
      this.doLinkHit(def, def.hits[this.linkHitIdx]);
      this.linkHitIdx++;
    }

    if (t >= def.duration) this.finishLink();
  }

  private doLinkHit(def: LinkDef, h: LinkHitDef): void {
    const f = facingVec(this.facing);
    const cx = this.pos.x + f.x * h.offset;
    const cz = this.pos.z + f.z * h.offset;
    const spec = this.powered(makeAttack({ name: def.name, damage: h.damage, stagger: h.stagger, hitstop: h.hitstop, knockback: h.final ? 1.2 : 0.4 }));
    spec.damage = Math.round(spec.damage * this.stats.linkMul);
    const en = this.loadout.enchant;
    const bolts: Vec2[] = [];
    for (const tg of this.world.targets) {
      if (!tg.alive || !circleHit({ x: cx, z: cz }, h.radius, tg.pos, tg.radius)) continue;
      this.strike(tg, spec, { heavy: h.final, level: 0, resonance: false, shake: 0 });
      if (tg.prop) continue;
      if (en === 'ice') {
        this.chillTarget(tg, h.final ? T.enchants.ice.linkTime : 1);
        if (h.final) tg.holdBreak(T.enchants.ice.linkHold);
      }
      if (en === 'thunder' && h.final) bolts.push(tg.pos.clone());
    }
    for (const b of bolts) lightning(this.world, this, b, T.enchants.thunder.linkDamage, 0);
    if (en === 'fire' && h.final) addFireZone(this.world, this, { x: cx, z: cz }, T.enchants.fire.linkRadius, T.enchants.fire.linkDamage);
    this.hitstop = Math.max(this.hitstop, h.hitstop * T.hitstopScale);
    if (def.heal > 0) {
      const healed = this.heal(def.heal / def.hits.length);
      if (healed > 0) this.world.bus.emit('heal', { actor: this.id, x: this.pos.x, z: this.pos.z, amount: healed });
    }
    this.world.bus.emit('linkHit', { actor: this.id, form: this.linkForm, enchant: en, x: cx, z: cz, radius: h.radius, final: h.final });
  }

  private finishLink(): void {
    this.elev = 0;
    this.linkTarget = null;
    this.world.lumiOf(this).endLink(this.linkForm);
    this.world.bus.emit('linkEnd', { actor: this.id, form: this.linkForm });
    this.enter('idle');
  }

  /** 敵人攻擊命中判定時呼叫。多人時由「被攻擊的玩家自己的電腦」判定 */
  receiveEnemyHit(damage: number, from: Vec2): EnemyHitResult {
    if (this.state === 'link' || !this.alive) return 'dodged';
    if (this.state === 'dodge' && this.t < T.dodge.iframes) {
      // 同一次閃避躲過多個攻擊時，完美閃避只觸發一次
      if (this.t <= T.dodge.perfectWindow + this.stats.perfectBonus && !this.perfectThisDodge) {
        this.perfectThisDodge = true;
        this.blade.perfect();
        this.gainResonance(T.dodge.perfectResonance + (this.blade.tree.calm ?? 0) * 4);
        if (this.world.role !== 'solo' && this.world.players.length > 1) this.boostT = T.coop.dodgeTime;
        const healed = this.stats.dodgeHeal > 0 ? this.heal(this.stats.dodgeHeal) : 0;
        if (healed > 0) this.world.bus.emit('heal', { actor: this.id, x: this.pos.x, z: this.pos.z, amount: healed });
        if (this.loadout.enchant === 'thunder') {
          this.thunderT = T.enchants.thunder.window;
          this.world.bus.emit('thunderReady', { actor: this.id, x: this.pos.x, z: this.pos.z });
        }
        this.world.bus.emit('perfectDodge', { actor: this.id, x: this.pos.x, z: this.pos.z });
        return 'perfect';
      }
      return 'dodged';
    }
    const guard = this.state === 'skill' ? this.crest.intercept() : null;
    if (guard === 'guard') {
      this.combatT = T.player.combatWindow;
      return 'blocked';
    }
    if (guard === 'dodged' || this.hurtInvulnT > 0) return 'dodged';
    this.combatT = T.player.combatWindow;
    const filtered = this.damageFilter ? this.damageFilter(damage) : damage;
    const dmg = this.state === 'charge' && this.blade.tree.brace
      ? Math.round(filtered * (1 - 0.1 * this.blade.tree.brace)) : filtered;
    if (dmg <= 0) return 'blocked';
    this.hp = Math.max(0, this.hp - dmg);
    this.hurtInvulnT = T.player.hurtInvuln + (this.stats.tech ? T.stats.grit.techInvuln : 0);
    this.knockVel.set(this.pos.x - from.x, 0, this.pos.z - from.z).normalize().multiplyScalar(T.player.hurtKnock);
    const down = this.hp <= 0;
    // 試煉中倒下就爬不起來；訓練場直接復原
    const revived = down && this.world.mode === 'training';
    if (down) {
      this.resetBlade();
      if (this.hand) this.setHand(0);
    }
    if (revived) this.hp = this.maxHp;
    // 霸體中的紋章硬吃傷害，不會被打斷
    if (down || guard !== 'armor') {
      this.crest.end();
      this.enter(down && !revived ? 'down' : 'hurt');
    }
    this.world.bus.emit('hurt', { actor: this.id, x: this.pos.x, z: this.pos.z, damage: dmg, down, revived });
    return 'hit';
  }

  // ───────────────────────── 連線 ─────────────────────────

  snap(): PlayerSnap {
    return {
      id: this.id, hand: this.hand, x: this.pos.x, z: this.pos.z, facing: this.facing, state: this.state, t: this.t, hp: this.hp,
      swing: this.swingNo, combo: this.comboIndex, lightSpeed: this.lightSpeed, chargeLv: this.chargeLv, chargeT: this.chargeT, crest: this.crest.def?.id ?? null, countered: this.crest.countered,
      linkForm: this.linkForm, elev: this.elev, invuln: this.hurtInvulnT, perfect: this.perfectThisDodge, thunder: this.thunderT, lumi: this.world.lumiOf(this).snap(),
    };
  }

  /** 套用隊友電腦傳來的狀態（只有 remote 的玩家使用）。每個邏輯步呼叫一次 */
  load(b: Blend<PlayerSnap>): void {
    const { now, next, u } = b;
    this.prevPos.copy(this.pos);
    this.prevFacing = this.facing;
    blendPos(b, this.pos);
    this.facing = now.facing + (next ? angleDiff(next.facing, now.facing) * u : 0);
    this.chargeLv = now.chargeLv;
    this.chargeT = blendNum(b, (s) => s.chargeT);
    this.hp = now.hp;
    this.state = now.state;
    this.t = blendT(b);
    this.isHeavy = now.state === 'heavy';
    if (now.hand !== this.hand) {
      this.setHand(now.hand);
      this._spec = null;
    }
    // 揮擊的動作資料由招式編號重建，每一招都要是新的物件，畫面才知道要重新擺姿勢
    if (now.swing !== this.swingNo || !this._spec) {
      this.lightSpeed = now.lightSpeed;
      this._spec = this.isHeavy ? applyWeapon(T.heavy.levels[now.chargeLv], this.weapon)
        : applyWeapon(lightMove(now.combo), { ...this.weapon, speed: this.weapon.speed * this.lightSpeed });
    }
    this.swingNo = now.swing;
    this.comboIndex = now.combo;
    this.crest.def = now.crest ? T.crests[now.crest] : null;
    this.crest.countered = now.countered;
    this.linkForm = now.linkForm;
    this.linkDef = T.link.moves[LUMI_FORMS[now.linkForm].id];
    this.elev = blendNum(b, (s) => s.elev);
    this.hurtInvulnT = now.invuln;
    this.perfectThisDodge = now.perfect;
    this.thunderT = now.thunder;
    this.world.lumiOf(this).load({ ...b, now: now.lumi, next: next?.lumi ?? null });
  }

  private resolveCollisions(): void {
    for (const tg of this.world.obstacles) {
      if (this.crest.passing && !tg.prop) continue;
      const dx = this.pos.x - tg.pos.x;
      const dz = this.pos.z - tg.pos.z;
      const d = Math.hypot(dx, dz);
      const min = this.radius + tg.radius;
      if (d < min && d > 1e-4) {
        this.pos.x = tg.pos.x + (dx / d) * min;
        this.pos.z = tg.pos.z + (dz / d) * min;
      }
    }
    this.world.confine(this.pos);
    this.pos.y = 0;
  }
}
