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
  /** 跳劈的實際距離 */
  private travel = 0;
  /** 燕返是否已經折返 */
  private turned = false;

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
    if (this.p.elev && this.p.state === 'skill') this.p.elev = 0;
  }

  private deny(slot: number, reason: CrestDenied): void {
    this.buf[slot] = 0;
    this.world.bus.emit('crestDenied', { actor: this.p.id, slot, reason });
  }

  press(slot: 0 | 1): void {
    const id = this.p.crests[slot];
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
      const id = this.p.crests[slot];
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
    } else if ((def.id === 'dash' || def.id === 'leap' || def.id === 'swallow') && mv.len > 0.1) p.facing = Math.atan2(mv.x, mv.z);
    else p.aim(mv);
    this.turned = false;
    this.travel = def.dist;
    // 站著放跳劈時，直接落在最近的敵人身上
    if (def.id === 'leap' && mv.len <= 0.1) {
      const gaps = this.world.targets.filter((tg) => tg.alive && !tg.prop).map((tg) => dist(p.pos, tg.pos));
      const near = Math.min(...gaps);
      if (near <= def.dist) this.travel = near;
    }
    p.beginSkill();
    this.world.bus.emit('crestStart', { actor: p.id, enchant: p.loadout.enchant, crest: def.id, x: p.pos.x, z: p.pos.z, facing: p.facing, duration: def.duration });
  }

  /** 疾踏衝刺途中可以穿過敵人 */
  get passing(): boolean {
    const id = this.def?.id;
    return (id === 'dash' || id === 'leap' || id === 'swallow') && this.p.t < this.def!.moveTime;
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
    if (def.pull > 0 && t < def.hits[def.hits.length - 1].at) this.pull(def.pull, this.ahead(def.id === 'gather' ? def.dist : 0), dt);

    if (def.id === 'dash') this.updateDash(def, dt);
    else if (def.id === 'swallow') this.updateSwallow(def, dt);
    else if (def.id === 'wave') this.updateWave(def);
    else {
      if (def.id === 'leap') this.updateLeap(def, dt);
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

  private ahead(distance: number): { x: number; z: number } {
    const f = facingVec(this.p.facing);
    return { x: this.p.pos.x + f.x * distance, z: this.p.pos.z + f.z * distance };
  }

  private updateLeap(def: CrestDef, dt: number): void {
    const u = Math.min(1, this.p.t / def.moveTime);
    this.p.elev = u < 1 ? Math.sin(Math.PI * u) * T.crest.leapHeight : 0;
    const step = Math.max(0, Math.min(dt, def.moveTime - (this.p.t - dt)));
    const f = facingVec(this.p.facing);
    this.p.pos.x += (f.x * this.travel * step) / def.moveTime;
    this.p.pos.z += (f.z * this.travel * step) / def.moveTime;
  }

  private updateSwallow(def: CrestDef, dt: number): void {
    if (this.p.t - dt >= def.moveTime || dt <= 0) return;
    const half = def.moveTime / 2;
    if (!this.turned && this.p.t >= half) {
      this.turned = true;
      this.hitSet.clear();
      this.finish(def, def.hits[0], { x: this.p.pos.x, z: this.p.pos.z });
    }
    const f = facingVec(this.p.facing);
    const step = (def.dist / half) * dt * (this.turned ? -1 : 1);
    this.p.pos.x += f.x * step;
    this.p.pos.z += f.z * step;
    this.hitCircle(def, def.hits[0], this.p.pos);
  }

  /** 判定圓從身前掃到 dist 處；分三段發事件讓畫面跟著畫月牙 */
  private updateWave(def: CrestDef): void {
    const h = def.hits[0];
    if (this.p.t < h.at || this.hitIdx >= 3) return;
    const u = Math.min(1, (this.p.t - h.at) / def.moveTime);
    const c = this.ahead(def.dist * u);
    this.hitCircle(def, h, c);
    while (this.hitIdx < 3 && u >= (this.hitIdx + 1) / 3) {
      const at = this.ahead((def.dist * ++this.hitIdx) / 3);
      if (this.hitIdx === 3) this.finish(def, h, at);
      else this.world.bus.emit('crestHit', { actor: this.p.id, enchant: this.p.loadout.enchant, crest: def.id, x: at.x, z: at.z, radius: h.radius, final: false });
    }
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

  /** 雜兵往 to 靠攏；Boss 與木樁不受影響 */
  private pull(range: number, to: { x: number; z: number }, dt: number): void {
    for (const e of this.world.enemies) {
      const d = dist(e.pos, to);
      if (e.alive && d <= range && d > this.p.radius + e.radius + 0.5) e.pullToward(to, Math.min(d, T.crest.pullSpeed * dt));
    }
  }

  private land(def: CrestDef, h: CrestHitDef): void {
    const c = this.ahead(def.id === 'gather' ? def.dist : h.offset);
    this.hitCircle(def, h, c);
    if (def.id === 'uppercut') this.launch(c, h.radius);
    this.finish(def, h, c);
  }

  /** 命中事件；附魔招式在最後一下觸發落地效果 */
  private finish(def: CrestDef, h: CrestHitDef, c: { x: number; z: number }): void {
    const final = h === def.hits[def.hits.length - 1];
    // 崩山等招視為一段蓄力重擊：附魔與衝擊波都會生效
    if (def.enchanted && final) this.p.heavyLand(c, 1, 1);
    this.world.bus.emit('crestHit', { actor: this.p.id, enchant: this.p.loadout.enchant, crest: def.id, x: c.x, z: c.z, radius: h.radius, final });
  }

  private launch(c: { x: number; z: number }, radius: number): void {
    for (const e of this.world.enemies) {
      if (e.alive && circleHit(c, radius, e.pos, e.radius)) e.launch(T.crest.launchTime);
    }
  }

  private hitCircle(def: CrestDef, h: CrestHitDef, c: { x: number; z: number }): void {
    const p = this.p;
    const spec = p.powered(makeAttack({ name: def.name, damage: h.damage, stagger: h.stagger, hitstop: h.hitstop, shake: h.shake, knockback: h.knockback }));
    for (const tg of this.world.targets) {
      if (!tg.alive || !circleHit(c, h.radius, tg.pos, tg.radius)) continue;
      // 沿路判定的招式每個敵人只算一次；機關每次施放只碰一次
      if ((def.id === 'dash' || def.id === 'swallow' || def.id === 'wave' || tg.prop) && this.hitSet.has(tg.id)) continue;
      this.hitSet.add(tg.id);
      p.strike(tg, spec, { heavy: h.damage >= 25, level: def.enchanted ? 1 : 0, resonance: def.cost === 0 });
    }
  }
}
