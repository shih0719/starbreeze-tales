import * as THREE from 'three';
import { T, makeAttack } from '../tuning';
import { circleHit, type Vec2 } from '../combat/shapes';
import type { PlayerSim } from './player';
import type { SimWorld } from './world';

// 附魔與門檻帶來的附加傷害：燃燒地帶、落雷、重擊衝擊波。
// 這些傷害不造成頓幀與擊退、不累積共鳴，也不會再觸發其他效果。

/** 對範圍內所有敵人造成一次附加傷害（不影響星燈等機關） */
export function areaDamage(world: SimWorld, owner: PlayerSim, c: Vec2, radius: number, damage: number, stagger: number): void {
  const spec = makeAttack({ name: '附加傷害', damage: Math.round(damage * owner.stats.damageMul), stagger: stagger * owner.stats.staggerMul, hitstop: 0, shake: 0, knockback: 0 });
  for (const e of world.enemies) {
    if (!e.alive || !circleHit(c, radius, e.pos, e.radius)) continue;
    // 方向以玩家為準，Boss 才能判斷是不是打在背後的核心
    const dx = e.pos.x - owner.pos.x;
    const dz = e.pos.z - owner.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    const res = e.receiveHit({ spec, dirX: dx / d, dirZ: dz / d, heavy: false, breakBonus: 1, breakExtend: 0 });
    if (res.broke && owner.blade.tree.breaker) owner.blade.instant = true;
    world.bus.emit('hit', {
      source: 'effect', attacker: owner.id, target: e.id, x: e.pos.x, z: e.pos.z, dirX: dx / d, dirZ: dz / d,
      damage: res.damage, broke: res.broke, wasBroken: res.wasBroken, heavy: false, crit: false, shake: 0, knockback: 0,
    });
  }
}

export function lightning(world: SimWorld, owner: PlayerSim, at: Vec2, damage: number, stagger: number): void {
  world.bus.emit('lightning', { actor: owner.id, x: at.x, z: at.z, radius: T.enchants.thunder.radius });
  areaDamage(world, owner, at, T.enchants.thunder.radius, damage, stagger);
}

/** 火附魔留下的燃燒地帶：站在裡面的敵人持續受傷，不會傷到玩家 */
export class FireZoneSim {
  readonly pos: THREE.Vector3;
  removed = false;
  t = 0;
  private tickT = 0;

  constructor(
    private readonly world: SimWorld,
    readonly owner: PlayerSim,
    at: Vec2,
    readonly radius: number,
    private readonly damage: number,
  ) {
    this.pos = new THREE.Vector3(at.x, 0, at.z);
  }

  update(dt: number): void {
    const f = T.enchants.fire;
    this.t += dt;
    this.tickT += dt;
    if (this.tickT >= f.tick) {
      this.tickT -= f.tick;
      // 隊友的燃燒地帶只有畫面，傷害由隊友自己的電腦計算
      if (!this.owner.remote) areaDamage(this.world, this.owner, this.pos, this.radius, this.damage, f.stagger);
    }
    if (this.t >= f.life) this.removed = true;
  }
}

export function addFireZone(world: SimWorld, owner: PlayerSim, at: Vec2, radius: number, damage: number): void {
  placeFireZone(world, owner, at, radius, damage);
  world.bus.emit('ignite', { actor: owner.id, x: at.x, z: at.z, radius });
}

/** 只放置燃燒地帶，不發事件（顯示隊友的燃燒地帶時直接呼叫） */
export function placeFireZone(world: SimWorld, owner: PlayerSim, at: Vec2, radius: number, damage: number): void {
  const own = world.zones.filter((z) => z.owner === owner && !z.removed);
  // 超過上限時，最舊的先熄滅
  for (let i = 0; i <= own.length - T.enchants.fire.maxZones; i++) own[i].removed = true;
  world.zones.push(new FireZoneSim(world, owner, at, radius, damage));
}
