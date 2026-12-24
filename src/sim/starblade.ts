import { T, type AttackSpec } from '../tuning';
import type { Tree } from '../progress/talents';
import { applyHeavy } from '../progress/build';
import { areaDamage } from './effects';
import type { PlayerSim } from './player';
import type { SimWorld } from './world';
import type { Vec2 } from '../combat/shapes';

export function lightMove(index: number): AttackSpec {
  if (index === 3) return { ...T.light[1], name: '四段・旋斬', swing: 'hR', arcDeg: 240, damage: 18 };
  if (index === 4) return { ...T.light[2], name: '五段・落星劈', range: 3, damage: 32, stagger: 26 };
  return T.light[index];
}

export class Starblade {
  marks = 0;
  instant = false;
  chase = false;
  chain = 0;
  counterT = 0;
  tranceT = 0;
  private chainT = 0;
  private cooldown = { echo: 0, phantom: 0, quake: 0 };

  constructor(readonly tree: Tree, private world: SimWorld, private owner: PlayerSim) {}

  get moveSpeed() { return T.moveSpeed * [1, 1.04, 1.07, 1.10][this.tree.stride ?? 0]; }
  get speed() { return 1 + (this.tree.haste ?? 0) * 0.04 + (this.tranceT > 0 ? 0.2 : 0); }
  get comboSize() { return this.tree.dance ? 5 : 3; }

  tick(dt: number): void {
    this.counterT = Math.max(0, this.counterT - dt);
    this.tranceT = Math.max(0, this.tranceT - dt);
    this.chainT -= dt;
    if (this.chainT <= 0) this.chain = 0;
    this.cooldown.echo -= dt;
    this.cooldown.phantom -= dt;
    this.cooldown.quake -= dt;
  }

  perfect(): void {
    this.marks = Math.min(3, this.marks + 1);
    if (this.tree.trance) {
      this.marks = 3;
      this.tranceT = 3;
    }
    this.counterT = (this.tree.counter ?? 0) * 2;
    this.proc('phantom', this.owner.pos);
  }

  heavy(spec: AttackSpec, full = false): AttackSpec {
    const empowered = this.marks === 3;
    if (empowered) this.marks = 0;
    this.instant = false;
    return applyHeavy(spec, this.tree.crush ?? 0, empowered, full ? this.owner.stats.heavyMul : 1);
  }

  damage(back: boolean): number {
    return (1 + this.chain * (this.tree.chain ?? 0) * 0.01)
      * (back ? [1, 1.08, 1.14, 1.20][this.tree.backstab ?? 0] : 1);
  }

  directHit(): void {
    this.counterT = 0;
    if (this.tree.chain) {
      this.chain = Math.min(5, this.chain + 1);
      this.chainT = 2;
    }
  }

  // 同一揮擊命中多個敵人只累積一次。附加傷害不走直接命中流程。
  firstHit(heavy: boolean, level: number, combo: number, at: Vec2): void {
    if (heavy ? level > 0 : combo === 2) this.marks = Math.min(3, this.marks + 1);
    if (heavy && level === 2) this.proc('quake', at);
    if (!heavy && combo === 2) this.proc('echo', at);
  }

  private proc(id: 'echo' | 'quake' | 'phantom', at: Vec2): void {
    const rank = this.tree[id];
    if (!rank || this.cooldown[id] > 0) return;
    this.cooldown[id] = id === 'echo' ? 0.6 : 1;
    const radius = id === 'echo' ? 1.5 : 3;
    const event = { actor: this.owner.id, x: at.x, z: at.z, radius };
    if (id === 'quake') this.world.bus.emit('shock', event);
    else this.world.bus.emit('mirror', { ...event, facing: this.owner.facing });
    areaDamage(this.world, this.owner, at, radius, rank * (id === 'echo' ? 8 : 12), 0);
  }
}
