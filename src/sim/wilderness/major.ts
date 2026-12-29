import { dist, facingVec, type Vec2 } from '../../combat/shapes';
import type { HitInfo } from '../../core/types';
import type { SimWorld } from '../world';
import type { PlayerSim } from '../player';
import { ForestMob } from './forestMob';
import { roll, type Difficulty, type Spawn } from './roster';

const patterns = {
  guardian: [
    ['橫掃','藤刺','震擊'],
    ['毒霧','追蹤藤蔓','震擊'],
    ['連擊','爆發'],
  ],
  fenris: [
    ['星痕突襲','月牙爪擊','星影分身','隕星'],
    ['星痕突襲','隕星','月牙爪擊','星影分身','星痕突襲'],
    ['星痕突襲','星影分身','隕星','星痕突襲','月牙爪擊','隕星'],
  ],
};
type Point = {x:number; z:number};

export class MajorBoss extends ForestMob {
  armor = 0;
  move = '';
  readonly shadows: { start:Point; end:Point; pos:Point; time:number; hit:boolean }[] = [];
  private cursor = 0;
  private lastPhase = 0;
  private chain = 0;
  private window = 0;
  private contacted = false;
  private trail = 0;
  private dashStart: Point = {x:0,z:0};
  private dashEnd: Point = {x:0,z:0};

  constructor(world: SimWorld, home: Spawn, readonly level: Difficulty, seed: number) {
    super(world, home, roll(seed,level,home),seed);
    this.def.maxHp *= level === 'normal' ? 1 : level === 'hard' ? 1.25 : 1.5;
    this.hp = this.maxHp;
    this.intent = 'pursue';
    if (home.major === 'guardian') {
      this.armor = 180;
      this.shield = world.forest.guardianShield(240);
      this.shieldTime = Infinity;
    }
  }

  get phase() {
    const hp = this.hp / this.maxHp;
    if (this.home.major === 'guardian') return hp > .6 ? 1 : hp > .3 ? 2 : 3;
    return this.level === 'nightmare' && hp < .2 ? 3 : hp < .4 ? 2 : 1;
  }
  get exposed() { return this.window > 0; }
  get rushing() { return this.move === '星痕突襲'; }
  override get castingVines() { return false; }
  override get slamCenter() { return this.aim; }
  override get pushable() { return false; }
  override clampToArena() { this.world.confine(this.pos); }
  protected override target() { return this.world.players[0]; }

  override receiveHit(h: HitInfo) {
    if (this.world.forest.battle !== this || !this.alive) return {damage:0,broke:false,wasBroken:false};
    const damage = h.spec.damage;
    const front = facingVec(this.facing);
    const weak = this.exposed && (this.home.major === 'fenris' || h.dirX*front.x+h.dirZ*front.z <= 0);
    const absorbed = weak ? 0 : Math.min(this.armor, Math.max(0,damage-this.shield) * .5);
    this.armor -= absorbed;
    const stagger = this.shield > 0 ? 0 : h.spec.stagger * (weak ? 2 : 1);
    return super.receiveHit({...h,spec:{...h.spec,damage:damage-absorbed,stagger}});
  }

  override pullToward() {}

  override update(dt:number) {
    if (!this.alive) return;
    const p = this.world.players[0];
    for (let i=this.shadows.length-1;i>=0;i--) {
      const s = this.shadows[i];
      s.time += dt;
      if (s.time < 0) continue;
      const u = Math.min(1,s.time/.45);
      s.pos.x = s.start.x+(s.end.x-s.start.x)*u;
      s.pos.z = s.start.z+(s.end.z-s.start.z)*u;
      if (!s.hit && dist(p.pos,s.pos) <= 1+p.radius) {
        s.hit = true;
        // 殘影能被完閃，但不會讓本體露出弱點。
        p.receiveEnemyHit(13,s.pos);
      }
      if (u === 1) this.shadows.splice(i,1);
    }
    this.window = Math.max(0,this.window-dt);
    super.update(dt);
  }

  private warn(center:Vec2, radius:number, delay:number) {
    this.world.forest.fields.push({kind:'blast',center:{x:center.x,z:center.z},radius,
      remaining:delay,tick:delay,owner:this});
  }

  protected override updateChase(dt:number,p:PlayerSim) {
    if (this.lastPhase !== this.phase && !this.chain) {
      this.cursor = 0;
      this.lastPhase = this.phase;
    }
    const list = patterns[this.home.major!][this.lastPhase - 1];
    const move = this.chain ? this.move : list[this.cursor % list.length];
    const melee = ['橫掃','震擊','爆發','連擊','月牙爪擊'].includes(move);
    const gap = dist(this.pos,p.pos);
    if (!this.chain && (this.cd > 0 || (melee && gap > 3))) {
      if (gap > 2) this.walk(p.pos, dt*this.def.moveSpeed*(this.phase === 3 ? 2 : 1.55));
      return;
    }
    this.move = move;
    if (!this.chain) {
      this.cursor++;
      this.chain = move === '月牙爪擊' ? 3 : move === '連擊' ? 2 : 1;
    }
    const fast = this.phase > 1 || this.level !== 'normal';
    this.def.telegraph = move === '月牙爪擊' ? .5 : this.rushing ? (fast ? .62 : .9) : this.phase === 3 ? .75 : 1.1;
    this.def.attackRadius = this.rushing ? 1.1 : move === '爆發' ? 5 : melee ? 3.4 : 2;
    this.windUp(p);
    if (melee) this.aim = {x:this.pos.x,z:this.pos.z};
    if (this.rushing) {
      this.def.dashDist = Math.min(gap+3,14);
      this.def.dashTime = fast ? .28 : .44;
    }
    if (move === '隕星' || move === '星影分身') {
      if (move === '星影分身') {
        for (const sign of [-1,1]) {
          const start = {x:p.pos.x-5,z:p.pos.z-sign*5};
          const end = {x:p.pos.x+5,z:p.pos.z+sign*5};
          this.world.confine(start);
          this.world.confine(end);
          this.shadows.push({start,end,pos:{...start},time:-this.def.telegraph,hit:false});
        }
        return;
      }
      const count = 3 + this.phase;
      for (let i=0;i<count;i++) {
        const a = Math.PI*2*i/count;
        this.warn({x:p.pos.x+4*Math.cos(a),z:p.pos.z+4*Math.sin(a)},1.65,1.45);
      }
    }
  }

  protected override strike() {
    this.atkSeq++;
    this.chain--;
    if (this.rushing) {
      const f = facingVec(this.facing);
      this.dashStart = {x:this.pos.x,z:this.pos.z};
      this.dashEnd = {x:this.pos.x+f.x*this.def.dashDist,z:this.pos.z+f.z*this.def.dashDist};
      this.world.confine(this.dashEnd);
      this.contacted = false;
      this.trail = 0;
      this.enter('attack');
      return;
    }
    if (this.move === '星影分身') return this.rest(false);
    if (this.move === '毒霧' || this.move === '追蹤藤蔓') {
      this.world.forest.fields.push({kind:this.move === '毒霧' ? 'poison' : 'vines',center:this.aim,
        owner:this,radius:this.def.attackRadius,remaining:4,tick:0});
      if (this.move === '追蹤藤蔓') this.warn(this.world.players[0].pos,1.6,.85);
    } else {
      const radius = this.def.attackRadius;
      this.world.bus.emit('enemyStrike',{enemy:this.id,...this.aim,radius});
      this.world.attackArea({...this.aim,facing:this.facing,range:radius,arcDeg:null,
        damage:this.move === '月牙爪擊' ? 9 : 16,fromX:this.pos.x,fromZ:this.pos.z},()=>this.onDamageDealt());
    }
    this.rest(!this.chain && ['震擊','爆發','連擊'].includes(this.move));
  }

  private rest(expose:boolean) {
    this.window = expose ? 2.25 : 0;
    this.def.recovery = expose ? this.window : this.chain ? .1 : this.phase === 1 ? 1 : .65;
    this.cd = 0;
    this.enter('recover');
  }

  protected override updateDash(dt:number) {
    const t = Math.min(1,this.t/this.def.dashTime);
    this.pos.x = this.dashStart.x+(this.dashEnd.x-this.dashStart.x)*t;
    this.pos.z = this.dashStart.z+(this.dashEnd.z-this.dashStart.z)*t;
    if ((this.trail -= dt) <= 0) {
      this.warn(this.pos,1.25,1);
      this.trail = .06;
    }
    const p = this.world.players[0];
    if (!this.contacted && dist(this.pos,p.pos) <= this.def.attackRadius+p.radius) {
      this.contacted = true;
      const result = p.receiveEnemyHit(20,this.pos);
      if (result === 'perfect') return this.rest(true);
    }
    if (t === 1) this.rest(false);
  }
}
