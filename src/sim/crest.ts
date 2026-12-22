import * as THREE from 'three';
import { T, makeAttack, type CrestDef, type CrestHitDef, type CrestId } from '../tuning';
import type { Hittable } from '../core/types';
import { angleTo, circleHit, dist, facingVec } from '../combat/shapes';
import type { MoveInput, PlayerSim } from './player';
import type { SimWorld } from './world';

// 武技紋章：裝在兩個技能格上的招式。這裡管冷卻、發動條件與施放過程，
// 實際命中一律走 PlayerSim.strike，附魔與三維才會一起生效。

export type CrestDenied = 'empty' | 'cooldown' | 'resonance' | 'noBreak';

export class CrestCtl {
  /** 施放中的紋章 */
  def: CrestDef | null = null;
  /** 鐵壁架已經擋下攻擊，正在反擊 */
  countered = false;
  private readonly buf: [number, number] = [0, 0];
  private readonly cds = new Map<CrestId, number>();
  private hitIdx = 0;
  private readonly hitSet = new Set<number>();
  private target: Hittable | null = null;
  private readonly from = new THREE.Vector3();

  constructor(
    private readonly p: PlayerSim,
    private readonly world: SimWorld,
  ) {}

  cooldown(id: CrestId): number {
    return this.cds.get(id) ?? 0;
  }

  /** 冷卻總長（已含三維的縮減） */
  cooldownMax(id: CrestId): number {
    return T.crests[id].cooldown * this.p.stats.cooldownMul;
  }

  reset(): void {
    this.cds.clear();
    this.buf[0] = this.buf[1] = 0;
    this.end();
  }

  end(): void {
    this.def = null;
    this.countered = false;
    this.target = null;
  }

  private deny(slot: number, reason: CrestDenied): void {
    this.buf[slot] = 0;
    this.world.bus.emit('crestDenied', { actor: this.p.id, slot, reason });
  }

  press(slot: 0 | 1): void {
    const id = this.p.loadout.crests[slot];
    if (!id) this.deny(slot, 'empty');
    // 冷卻快好時先記著，轉好就出招
    else if (this.cooldown(id) > T.combo.bufferWindow) this.deny(slot, 'cooldown');
    else this.buf[slot] = T.combo.bufferWindow;
  }

  tick(dt: number): void {
    for (const s of [0, 1]) this.buf[s] = Math.max(0, this.buf[s] - dt);
    for (const [id, t] of this.cds) this.cds.set(id, Math.max(0, t - dt));
  }

  tryStart(mv: MoveInput): boolean {
    for (const slot of [0, 1] as const) {
      const id = this.p.loadout.crests[slot];
      if (this.buf[slot] <= 0 || !id || this.cooldown(id) > 0 || !this.p.canCast(id)) continue;
      const def = T.crests[id];
      if (this.p.resonance < def.cost) {
        this.deny(slot, 'resonance');
        continue;
      }
      const target = id === 'starRush' ? this.findBroken(def.dist) : null;
      if (id === 'starRush' && !target) {
        this.deny(slot, 'noBreak');
        continue;
      }
      this.start(def, mv, target);
      return true;
    }
    return false;
  }

  private findBroken(range: number): Hittable | null {
    let best: Hittable | null = null;
    let bd = range;
    for (const tg of this.world.targets) {
      const d = dist(this.p.pos, tg.pos);
      if (tg.alive && tg.broken && d <= bd) {
        bd = d;
        best = tg;
      }
    }
    return best;
  }

  private start(def: CrestDef, mv: MoveInput, target: Hittable | null): void {
    const p = this.p;
    this.buf[0] = this.buf[1] = 0;
    this.def = def;
    this.countered = false;
    this.hitIdx = 0;
    this.hitSet.clear();
    this.target = target;
    this.from.copy(p.pos);
    this.cds.set(def.id, this.cooldownMax(def.id));
    p.resonance -= def.cost;
    if (target) {
      p.facing = angleTo(p.pos, target.pos);
      target.holdBreak(def.duration);
    } else if (def.id === 'dash' && mv.len > 0.1) p.facing = Math.atan2(mv.x, mv.z);
    else p.aim(mv);
    p.beginSkill();
    this.world.bus.emit('crestStart', { actor: p.id, crest: def.id, x: p.pos.x, z: p.pos.z, facing: p.facing, duration: def.duration });
  }

  /** 疾踏衝刺途中可以穿過敵人 */
  get passing(): boolean {
    return this.def?.id === 'dash' && this.p.t < this.def.moveTime;
  }

  /** 施放中受到攻擊：擋下 / 閃過 / 硬吃但不中斷 / 照常受傷 */
  intercept(): 'guard' | 'dodged' | 'armor' | null {
    const def = this.def;
    if (!def) return null;
    if (def.id === 'guard') {
      if (this.countered) return 'dodged';
      if (this.p.t > T.crest.guardWindow) return null;
      this.countered = true;
      this.p.t = 0;
      this.p.gainResonance(T.crest.guardResonance);
      this.cds.set('guard', this.cooldown('guard') * T.crest.guardRefund);
      this.world.bus.emit('crestGuard', { actor: this.p.id, x: this.p.pos.x, z: this.p.pos.z });
      return 'guard';
    }
    if (this.passing || (def.id === 'starRush' && this.p.t < def.cancelAt)) return 'dodged';
    return def.armor ? 'armor' : null;
  }

  update(dt: number, mv: MoveInput): void {
    const def = this.def!;
    const p = this.p;
    const t = p.t;

    if (def.moveMul > 0 && mv.len > 0.1) {
      const v = T.moveSpeed * def.moveMul * dt;
      p.pos.x += mv.x * v;
      p.pos.z += mv.z * v;
    }
    p.facing += def.spin * dt;
    if (def.pull > 0 && t < def.hits[def.hits.length - 1].at) this.pull(def.pull, dt);

    if (def.id === 'dash') this.updateDash(def, dt);
    else {
      if (def.id === 'starRush') this.updateRush(def);
      // 鐵壁架要先擋到攻擊，才會打出反擊
      if (def.id !== 'guard' || this.countered) {
        while (this.hitIdx < def.hits.length && t >= def.hits[this.hitIdx].at) this.land(def, def.hits[this.hitIdx++]);
      }
    }

    if (t >= (this.countered ? T.crest.counterTime : def.duration)) p.endSkill();
    else if (t >= def.cancelAt && !this.countered) p.tryCancelSkill(mv);
  }

  private updateDash(def: CrestDef, dt: number): void {
    if (this.p.t - dt >= def.moveTime || dt <= 0) return;
    const f = facingVec(this.p.facing);
    const step = (def.dist / def.moveTime) * dt;
    this.p.pos.x += f.x * step;
    this.p.pos.z += f.z * step;
    this.hitCircle(def, def.hits[0], this.p.pos);
  }

  private updateRush(def: CrestDef): void {
    const tg = this.target!;
    const dx = tg.pos.x - this.from.x;
    const dz = tg.pos.z - this.from.z;
    const d = Math.hypot(dx, dz) || 1;
    const travel = Math.max(0, d - (tg.radius + this.p.radius + 0.15));
    const u = Math.min(1, this.p.t / def.moveTime);
    if (this.p.t > def.cancelAt) return;
    this.p.pos.x = this.from.x + (dx / d) * travel * u;
    this.p.pos.z = this.from.z + (dz / d) * travel * u;
  }

  /** 雜兵往身邊靠攏；Boss 與木樁不受影響 */
  private pull(range: number, dt: number): void {
    for (const e of this.world.enemies) {
      const d = dist(e.pos, this.p.pos);
      if (e.alive && d <= range && d > this.p.radius + e.radius + 0.5) e.pullToward(this.p.pos, Math.min(d, T.crest.pullSpeed * dt));
    }
  }

  private land(def: CrestDef, h: CrestHitDef): void {
    const f = facingVec(this.p.facing);
    const c = { x: this.p.pos.x + f.x * h.offset, z: this.p.pos.z + f.z * h.offset };
    this.hitCircle(def, h, c);
    // 崩山視為一段蓄力重擊：附魔與衝擊波都會生效
    if (def.id === 'smash') this.p.heavyLand(c, 1, 1);
    this.world.bus.emit('crestHit', { actor: this.p.id, crest: def.id, x: c.x, z: c.z, radius: h.radius, final: h === def.hits[def.hits.length - 1] });
  }

  private hitCircle(def: CrestDef, h: CrestHitDef, c: { x: number; z: number }): void {
    const p = this.p;
    const spec = p.powered(makeAttack({ name: def.name, damage: h.damage, stagger: h.stagger, hitstop: h.hitstop, shake: h.shake, knockback: h.knockback }));
    for (const tg of this.world.targets) {
      if (!tg.alive || !circleHit(c, h.radius, tg.pos, tg.radius)) continue;
      // 疾踏沿路每個敵人只算一次；機關每次施放只碰一次
      if ((def.id === 'dash' || tg.prop) && this.hitSet.has(tg.id)) continue;
      this.hitSet.add(tg.id);
      p.strike(tg, spec, { heavy: h.damage >= 25, level: def.id === 'smash' ? 1 : 0, resonance: def.cost === 0 });
    }
  }
}
