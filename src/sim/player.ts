import * as THREE from 'three';
import { T, makeAttack, type AttackSpec, type LinkDef, type LinkHitDef, type WeaponDef } from '../tuning';
import type { Hittable } from '../core/types';
import { applyWeapon } from '../combat/weapons';
import { angleDiff, angleTo, circleHit, DEG, dist, facingVec, sectorHit } from '../combat/shapes';
import type { PlayerInput, SimWorld } from './world';
import type { Targetable } from './targeting';

// 緹婭的邏輯層。狀態機：idle / move / attack / charge / heavy / dodge / hurt / link / down
// 不碰畫面：所有表現都透過 world.bus 的事件交給 view 層。

export type PlayerState = 'idle' | 'move' | 'attack' | 'charge' | 'heavy' | 'dodge' | 'hurt' | 'link' | 'down';
export type EnemyHitResult = 'perfect' | 'dodged' | 'blocked' | 'hit';

export const ARENA_RADIUS = 13.5;

interface MoveInput {
  x: number;
  z: number;
  len: number;
}

export class PlayerSim implements Targetable {
  readonly pos = new THREE.Vector3();
  /** 上一個邏輯步的位置／朝向（畫面插值用） */
  readonly prevPos = new THREE.Vector3();
  prevFacing = Math.PI;
  readonly radius = 0.45;
  facing = Math.PI;
  hp = T.player.maxHp;
  resonance = 0;
  state: PlayerState = 'idle';
  /** 目前狀態已經過的時間 */
  t = 0;
  weaponIndex = 0;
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

  private _spec: AttackSpec | null = null;
  private comboIndex = 0;
  private nextCombo = 0;
  private comboTimer = 0;
  private hitSet = new Set<number>();
  private activated = false;
  private lungeDist = 0;
  private bufAttack = 0;
  private bufDodge = 0;
  private bufHeavy = 0;
  private bufLink = 0;
  private linkDef: LinkDef | null = null;
  private linkHitIdx = 0;
  private linkTarget: Hittable | null = null;
  private readonly linkFrom = new THREE.Vector3();
  private readonly dodgeDir = new THREE.Vector3();
  private dodgeCd = 0;
  private readonly knockVel = new THREE.Vector3();
  private combatT = 0;
  /** 受傷後的無敵剩餘時間 */
  hurtInvulnT = 0;

  constructor(
    private readonly world: SimWorld,
    readonly id: string,
  ) {
    this.reset();
  }

  /** 目前招式（已套用武器倍率） */
  get spec(): AttackSpec | null {
    return this._spec;
  }

  get alive(): boolean {
    return this.hp > 0;
  }

  get weapon(): WeaponDef {
    return T.weapons[this.weaponIndex];
  }

  get inCombat(): boolean {
    return this.combatT > 0;
  }

  get invulnerable(): boolean {
    return (this.state === 'dodge' && this.t < T.dodge.iframes) || this.state === 'link' || this.hurtInvulnT > 0;
  }

  /** 目前施放中的聯攜技 */
  get link(): LinkDef | null {
    return this.state === 'link' ? this.linkDef : null;
  }

  /** 回復 HP，回傳實際回復量 */
  heal(amount: number): number {
    const before = this.hp;
    this.hp = Math.min(T.player.maxHp, this.hp + amount);
    return Math.round(this.hp - before);
  }

  /** 換武器：只在可自由行動時生效 */
  setWeapon(index: number, force = false): boolean {
    const n = T.weapons.length;
    const i = ((index % n) + n) % n;
    if (i === this.weaponIndex) return false;
    if (!force && this.state !== 'idle' && this.state !== 'move') return false;
    this.weaponIndex = i;
    this.nextCombo = 0;
    this.comboTimer = 0;
    this.world.bus.emit('weaponChanged', { actor: this.id, weapon: i, x: this.pos.x, z: this.pos.z });
    return true;
  }

  reset(x = 0, z = 4): void {
    this.pos.set(x, 0, z);
    this.prevPos.copy(this.pos);
    this.facing = this.prevFacing = Math.PI;
    this.hp = T.player.maxHp;
    this.resonance = 0;
    this.combatT = 0;
    this.hurtInvulnT = 0;
    this.hitstop = 0;
    this.enter('idle');
    this.comboIndex = this.nextCombo = 0;
    this.comboTimer = 0;
    this.bufAttack = this.bufDodge = this.bufHeavy = this.bufLink = 0;
    this._spec = null;
    this.linkDef = null;
    this.elev = 0;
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
    if (input.heavy) this.bufHeavy = T.combo.bufferWindow;
    this.bufLink = Math.max(0, this.bufLink - dt);
    if (input.link) this.bufLink = T.combo.bufferWindow;

    if (input.weaponSelect !== null) this.setWeapon(input.weaponSelect);
    else if (input.weaponCycle !== 0) this.setWeapon(this.weaponIndex + input.weaponCycle);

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
    if (ldt > 0) this.tryLink();
    switch (this.state) {
      case 'link':
        this.updateLink(ldt);
        break;
      case 'idle':
      case 'move':
        this.updateFree(ldt, mv);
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
        if (this.t >= T.player.hurtTime) this.enter('idle');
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
      this.pos.x += mv.x * T.moveSpeed * dt;
      this.pos.z += mv.z * T.moveSpeed * dt;
      this.turnToward(Math.atan2(mv.x, mv.z), T.turnSpeed * dt);
    } else if (this.state !== 'idle') {
      this.enter('idle');
    }
  }

  private turnToward(target: number, maxStep: number): void {
    const d = angleDiff(target, this.facing);
    this.facing += Math.max(-maxStep, Math.min(maxStep, d));
  }

  /** 軟鎖定：出招時自動轉向附近目標，回傳鎖定目標的距離 */
  private aim(mv: MoveInput): number | null {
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
    this.startSwing(applyWeapon(T.light[index], this.weapon), false, mv);
    this.enter('attack');
  }

  private startSwing(spec: AttackSpec, heavy: boolean, mv: MoveInput): void {
    this._spec = spec;
    this.isHeavy = heavy;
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
    }
    // 本步時間區間與判定區間重疊即判定，快武器也不會漏判
    if (this.t >= a && this.t - dt < b) this.doHits(s);

    if (this.t >= b) {
      // 後搖：可被閃避、重擊（連段收招）、下一段普攻取消
      if (this.bufDodge > 0 && this.dodgeCd <= 0) return this.startDodge(mv);
      if (this.state === 'attack' && this.bufHeavy > 0) return this.startCharge();
      if (this.bufAttack > 0) {
        if (this.state === 'attack' && this.comboIndex < T.light.length - 1) return this.startLight(this.comboIndex + 1, mv);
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
      this.nextCombo = (this.comboIndex + 1) % T.light.length;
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
      speed: this.weapon.speed,
      active: s.active,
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
      if (!tg.prop) this.combatT = T.player.combatWindow;

      const dx = tg.pos.x - this.pos.x;
      const dz = tg.pos.z - this.pos.z;
      const dl = Math.hypot(dx, dz) || 1;
      const w = this.weapon;
      const res = tg.receiveHit({
        spec: s,
        dirX: dx / dl,
        dirZ: dz / dl,
        heavy: this.isHeavy,
        breakBonus: w.breakBonus,
        breakExtend: w.breakExtend,
      });

      // 攻擊方自己的頓幀（目標的頓幀由目標自己處理）
      this.hitstop = Math.max(this.hitstop, s.hitstop * (res.broke ? 2.2 : 1) * T.hitstopScale);
      if (tg.prop) continue;
      this.resonance = Math.min(100, this.resonance + s.damage * T.link.resonancePerDamage);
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
        heavy: this.isHeavy,
        shake: s.shake * (res.broke ? 1.8 : 1),
        knockback: s.knockback,
      });
    }
  }

  private startCharge(): void {
    this.bufHeavy = 0;
    this.bufAttack = 0;
    this.chargeT = 0;
    this.chargeLv = 0;
    this.enter('charge');
  }

  private updateCharge(dt: number, mv: MoveInput, heavyDown: boolean): void {
    if (this.bufDodge > 0 && this.dodgeCd <= 0) return this.startDodge(mv);

    if (!heavyDown) {
      this.startSwing(applyWeapon(T.heavy.levels[this.chargeLv], this.weapon), true, mv);
      this.enter('heavy');
      return;
    }

    this.chargeT += dt;
    const ck = this.weapon.charge;
    const lv = this.chargeT >= T.heavy.chargeLv2 * ck ? 2 : this.chargeT >= T.heavy.chargeLv1 * ck ? 1 : 0;
    if (lv > this.chargeLv) {
      this.chargeLv = lv;
      this.world.bus.emit('chargeLevel', { actor: this.id, x: this.pos.x, z: this.pos.z, level: lv });
    }

    if (mv.len > 0.1) {
      const sp = T.moveSpeed * T.heavy.moveSpeedMul;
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

  // ───────────────────────── 聯攜技 ─────────────────────────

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
    this.enter('link');
    lumi.beginLink();
    this.world.bus.emit('linkStart', {
      actor: this.id,
      form: this.linkForm,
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
    const spec = makeAttack({ name: def.name, damage: h.damage, stagger: h.stagger, hitstop: h.hitstop, knockback: h.final ? 1.2 : 0.4 });
    for (const tg of this.world.targets) {
      if (!tg.alive || !circleHit({ x: cx, z: cz }, h.radius, tg.pos, tg.radius)) continue;
      const dx = tg.pos.x - this.pos.x;
      const dz = tg.pos.z - this.pos.z;
      const dl = Math.hypot(dx, dz) || 1;
      const res = tg.receiveHit({ spec, dirX: dx / dl, dirZ: dz / dl, heavy: h.final, breakBonus: 1, breakExtend: 0 });
      if (tg.prop) continue;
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
        heavy: h.final,
        shake: 0,
        knockback: spec.knockback,
      });
    }
    this.hitstop = Math.max(this.hitstop, h.hitstop * T.hitstopScale);
    if (def.heal > 0) {
      const healed = this.heal(def.heal / def.hits.length);
      if (healed > 0) this.world.bus.emit('heal', { actor: this.id, x: this.pos.x, z: this.pos.z, amount: healed });
    }
    this.world.bus.emit('linkHit', { actor: this.id, form: this.linkForm, x: cx, z: cz, radius: h.radius, final: h.final });
  }

  private finishLink(): void {
    this.elev = 0;
    this.linkTarget = null;
    this.world.lumiOf(this).endLink(this.linkForm);
    this.world.bus.emit('linkEnd', { actor: this.id, form: this.linkForm });
    this.enter('idle');
  }

  /** 敵人攻擊命中判定時呼叫。多人時由「被攻擊的玩家自己的電腦」判定 */
  receiveEnemyHit(damage: number, from: THREE.Vector3): EnemyHitResult {
    if (this.state === 'link' || !this.alive) return 'dodged';
    if (this.state === 'dodge' && this.t < T.dodge.iframes) {
      // 同一次閃避躲過多個攻擊時，完美閃避只觸發一次
      if (this.t <= T.dodge.perfectWindow && !this.perfectThisDodge) {
        this.perfectThisDodge = true;
        this.resonance = Math.min(100, this.resonance + T.dodge.perfectResonance);
        this.world.bus.emit('perfectDodge', { actor: this.id, x: this.pos.x, z: this.pos.z });
        return 'perfect';
      }
      return 'dodged';
    }
    if (this.hurtInvulnT > 0) return 'dodged';
    this.combatT = T.player.combatWindow;
    const dmg = this.damageFilter ? this.damageFilter(damage) : damage;
    if (dmg <= 0) return 'blocked';
    this.hp = Math.max(0, this.hp - dmg);
    this.hurtInvulnT = T.player.hurtInvuln;
    this.knockVel.set(this.pos.x - from.x, 0, this.pos.z - from.z).normalize().multiplyScalar(T.player.hurtKnock);
    const down = this.hp <= 0;
    // 試煉中倒下就爬不起來；訓練場直接復原
    const revived = down && !this.world.trial.active;
    if (revived) this.hp = T.player.maxHp;
    this.enter(down && !revived ? 'down' : 'hurt');
    this.world.bus.emit('hurt', { actor: this.id, x: this.pos.x, z: this.pos.z, damage: dmg, down, revived });
    return 'hit';
  }

  private resolveCollisions(): void {
    for (const tg of this.world.obstacles) {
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
