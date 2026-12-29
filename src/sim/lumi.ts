import * as THREE from 'three';
import { T, makeAttack, type AttackSpec } from '../tuning';
import type { Hittable } from '../core/types';
import { dist, facingVec } from '../combat/shapes';
import { blendNum, blendPos, type Blend, type LumiSnap } from './snap';
import type { PlayerInput, SimWorld } from './world';
import type { PlayerSim } from './player';

// 守護靈露米的邏輯層：三型態（盾 / 癒 / 鋒），戰鬥中可切換，切換有冷卻。

export type LumiFormId = 'shield' | 'heal' | 'blade';

export interface LumiFormDef {
  id: LumiFormId;
  name: string;
  /** 主色（特效、光暈） */
  color: number;
  /** 核心色（較淺） */
  core: number;
}

export const LUMI_FORMS: LumiFormDef[] = [
  { id: 'shield', name: '盾之型', color: 0xffc94d, core: 0xfff3c4 },
  { id: 'heal', name: '癒之型', color: 0x6fe39a, core: 0xdcffe6 },
  { id: 'blade', name: '鋒之型', color: 0xff7ad9, core: 0xffe0f6 },
];

export type BladeMode = 'follow' | 'dash' | 'return';

const tmp = new THREE.Vector3();

export class LumiSim {
  formIndex = 2;
  switchCd = 0;
  blockReady = true;
  blockT = 0;
  readonly pos = new THREE.Vector3();
  readonly prevPos = new THREE.Vector3();
  mode: BladeMode = 'follow';
  /** 聯攜技演出中（停止平常的回復/追擊，改為配合緹婭走位） */
  linking = false;
  linkT = 0;

  private t = 0;
  private healT = 0;
  private bladeT = 0;
  private modeT = 0;
  private dashTarget: Hittable | null = null;
  private readonly bladeSpec: AttackSpec;

  constructor(
    private readonly world: SimWorld,
    readonly owner: PlayerSim,
  ) {
    this.bladeSpec = makeAttack({ name: '露米追擊', damage: T.lumi.blade.damage, stagger: T.lumi.blade.stagger, knockback: 0.15 });
    this.reset();
  }

  get form(): LumiFormDef {
    return LUMI_FORMS[this.formIndex];
  }

  /** 切換冷卻的總長（乘風追擊滿級會縮短） */
  get switchMax(): number {
    return Math.max(0, T.lumi.switchCooldown - this.owner.stats.lumiCut);
  }

  /** 切換型態；冷卻中回傳 false（force 可忽略冷卻，給除錯面板用） */
  setForm(index: number, force = false): boolean {
    const n = LUMI_FORMS.length;
    const i = ((index % n) + n) % n;
    if (i === this.formIndex) return false;
    if (this.switchCd > 0 && !force) {
      this.world.bus.emit('lumiSwitchDenied', { owner: this.owner.id, remaining: this.switchCd });
      return false;
    }
    this.formIndex = i;
    this.switchCd = force ? 0 : this.switchMax;
    this.mode = 'follow';
    this.dashTarget = null;
    this.healT = 0;
    this.bladeT = 0;
    this.owner.taunting = this.form.id === 'shield';
    this.world.bus.emit('lumiForm', { owner: this.owner.id, form: i, x: this.pos.x, y: this.pos.y, z: this.pos.z });
    return true;
  }

  /** 主人受到攻擊時呼叫，回傳實際承受的傷害（0 = 被格擋） */
  filterDamage(damage: number): number {
    if (this.form.id !== 'shield') return damage;
    if (this.blockReady) {
      this.blockReady = false;
      this.blockT = T.lumi.shield.blockRecharge;
      this.world.bus.emit('blocked', { actor: this.owner.id, x: this.owner.pos.x, z: this.owner.pos.z });
      return 0;
    }
    return Math.max(1, Math.round(damage * (1 - T.lumi.shield.reduction)));
  }

  /** 聯攜技開始 */
  beginLink(): void {
    this.linking = true;
    this.linkT = 0;
    this.mode = 'follow';
    this.dashTarget = null;
  }

  /** 聯攜技結束；盾之型（風壁破城）結束時格擋立刻充能完畢 */
  endLink(form: number): void {
    this.linking = false;
    if (LUMI_FORMS[form].id === 'shield' && !this.blockReady) {
      this.blockReady = true;
      this.blockT = 0;
      this.world.bus.emit('blockReady', { owner: this.owner.id, x: this.owner.pos.x, z: this.owner.pos.z });
    }
  }

  reset(): void {
    this.linking = false;
    this.switchCd = 0;
    this.blockReady = true;
    this.blockT = 0;
    this.healT = 0;
    this.bladeT = 0;
    this.mode = 'follow';
    this.dashTarget = null;
    this.pos.set(this.owner.pos.x, 2, this.owner.pos.z);
    this.prevPos.copy(this.pos);
    this.owner.taunting = this.form.id === 'shield';
  }

  update(dt: number, input: PlayerInput): void {
    this.prevPos.copy(this.pos);
    if (input.lumiSelect !== null) this.setForm(input.lumiSelect);
    else if (input.lumiCycle) this.setForm(this.formIndex + 1);

    this.t += dt;
    this.switchCd = Math.max(0, this.switchCd - dt);

    // 格擋充能不受型態影響，持續計時（切回盾之型時可能已就緒）
    if (!this.blockReady) {
      this.blockT -= dt;
      if (this.blockT <= 0) {
        this.blockReady = true;
        if (this.form.id === 'shield') {
          this.world.bus.emit('blockReady', { owner: this.owner.id, x: this.owner.pos.x, z: this.owner.pos.z });
        }
      }
    }

    if (this.linking) {
      this.linkT += dt;
      this.updateLinkMotion(dt);
      return;
    }

    if (this.form.id === 'heal') this.updateHeal(dt);
    else if (this.form.id === 'blade') this.updateBlade(dt);

    this.updateMotion(dt);
  }

  snap(): LumiSnap {
    return { form: this.formIndex, x: this.pos.x, y: this.pos.y, z: this.pos.z, ready: this.blockReady, mode: this.mode, linking: this.linking };
  }

  /** 套用隊友電腦傳來的狀態 */
  load(b: Blend<LumiSnap>): void {
    const { now } = b;
    this.prevPos.copy(this.pos);
    blendPos(b, this.pos);
    this.pos.y = blendNum(b, (s) => s.y);
    this.formIndex = now.form;
    this.blockReady = now.ready;
    this.mode = now.mode;
    this.linking = now.linking;
    this.owner.taunting = this.form.id === 'shield';
  }

  private updateHeal(dt: number): void {
    const p = this.owner;
    if (!p.alive || p.hp >= p.maxHp) {
      this.healT = 0;
      return;
    }
    this.healT += dt;
    if (this.healT < T.lumi.heal.interval) return;
    this.healT = 0;
    const healed = p.heal(T.lumi.heal.amount);
    if (healed > 0) this.world.bus.emit('heal', { actor: p.id, x: p.pos.x, z: p.pos.z, amount: healed });
  }

  private findTarget(): Hittable | null {
    let best: Hittable | null = null;
    let bd = Infinity;
    for (const tg of this.world.targets) {
      if (!tg.alive || tg.prop) continue;
      const d = dist(this.owner.pos, tg.pos);
      if (d <= T.lumi.blade.range && d < bd) {
        bd = d;
        best = tg;
      }
    }
    return best;
  }

  private updateBlade(dt: number): void {
    this.modeT += dt;
    if (this.mode === 'follow') {
      this.bladeT += dt;
      if (this.bladeT < T.lumi.blade.interval || !this.owner.inCombat || !this.owner.alive) return;
      const tg = this.findTarget();
      if (!tg) return;
      this.bladeT = 0;
      this.dashTarget = tg;
      this.mode = 'dash';
      this.modeT = 0;
      return;
    }
    if (this.mode === 'dash') {
      const tg = this.dashTarget;
      if (!tg || !tg.alive || this.modeT > 0.6) {
        this.mode = 'return';
        this.modeT = 0;
        return;
      }
      if (Math.hypot(this.pos.x - tg.pos.x, this.pos.z - tg.pos.z) < tg.radius + 0.35) this.strike(tg);
      return;
    }
    if (this.modeT > 0.35) {
      this.mode = 'follow';
      this.modeT = 0;
    }
  }

  private strike(tg: Hittable): void {
    const p = this.owner;
    this.bladeSpec.damage = T.lumi.blade.damage;
    this.bladeSpec.stagger = T.lumi.blade.stagger;
    const dx = tg.pos.x - p.pos.x;
    const dz = tg.pos.z - p.pos.z;
    const dl = Math.hypot(dx, dz) || 1;
    const res = tg.receiveHit({ spec: this.bladeSpec, dirX: dx / dl, dirZ: dz / dl, heavy: false, breakBonus: 1, breakExtend: 0 });
    p.gainResonance(T.link.resonancePerLumiHit);
    this.world.bus.emit('lumiHit', {
      owner: p.id,
      x: this.pos.x,
      y: this.pos.y,
      z: this.pos.z,
      facing: Math.atan2(dx, dz),
      broke: res.broke,
    });
    this.world.bus.emit('hit', {
      source: 'lumi',
      attacker: p.id,
      target: tg.id,
      x: tg.pos.x,
      z: tg.pos.z,
      dirX: dx / dl,
      dirZ: dz / dl,
      damage: res.damage,
      broke: res.broke,
      wasBroken: res.wasBroken,
      heavy: false,
      crit: false,
      shake: 0,
      knockback: this.bladeSpec.knockback,
    });
    this.mode = 'return';
    this.modeT = 0;
  }

  /** 聯攜技期間的走位：盾在身前、癒繞身旋轉、鋒先在腳邊拋起緹婭再隨她升空 */
  private updateLinkMotion(dt: number): void {
    const p = this.owner;
    const f = facingVec(p.facing);
    let tx = p.pos.x;
    let tz = p.pos.z;
    let ty = 1.0;
    switch (this.form.id) {
      case 'shield':
        // 巨盾在身前、略高於頭頂，朝畫面上方衝刺時也不會被緹婭擋住
        tx += f.x * 1.0;
        tz += f.z * 1.0;
        ty = 1.5;
        break;
      case 'heal': {
        const a = this.linkT * 12;
        tx += Math.cos(a) * 1.6;
        tz += Math.sin(a) * 1.6;
        break;
      }
      case 'blade':
        if (this.linkT < 0.3) {
          tx += f.x * 0.4;
          tz += f.z * 0.4;
          ty = 0.4;
        } else {
          tx -= f.x * 0.6;
          tz -= f.z * 0.6;
          ty = p.elev + 1.6;
        }
        break;
    }
    const k = 1 - Math.exp(-20 * dt);
    this.pos.x += (tx - this.pos.x) * k;
    this.pos.z += (tz - this.pos.z) * k;
    this.pos.y += (ty - this.pos.y) * k;
  }

  private updateMotion(dt: number): void {
    const p = this.owner;
    if (this.mode === 'dash' && this.dashTarget) {
      tmp.set(this.dashTarget.pos.x, 1.2, this.dashTarget.pos.z).sub(this.pos);
      const d = tmp.length();
      const step = Math.min(d, T.lumi.blade.dashSpeed * dt);
      if (d > 1e-4) this.pos.addScaledVector(tmp, step / d);
      return;
    }
    const f = facingVec(p.facing);
    // 盾之型貼近身前，其他型態在左後方
    const near = this.form.id === 'shield';
    const back = near ? -0.55 : 0.7;
    const side = near ? 0.35 : 0.8;
    const tx = p.pos.x - f.x * back + f.z * side;
    const tz = p.pos.z - f.z * back - f.x * side;
    const ty = (near ? 1.5 : 2.0) + Math.sin(this.t * 3) * 0.12;
    const rate = this.mode === 'return' ? 12 : 5;
    const k = 1 - Math.exp(-rate * dt);
    this.pos.x += (tx - this.pos.x) * k;
    this.pos.z += (tz - this.pos.z) * k;
    this.pos.y += (ty - this.pos.y) * k;
  }
}
