import { angleTo, dist, type Vec2 } from '../../combat/shapes';
import type { HitInfo } from '../../core/types';
import { MobSim } from '../mob';
import type { PlayerSim } from '../player';
import type { SimWorld } from '../world';
import { SAFE_TRAIL_Z, species, definition, stream, type Affix, type Spawn } from './roster';

export type Field = { kind: 'poison' | 'vines' | 'lava' | 'blast'; owner?: ForestMob; center: Vec2; radius: number; remaining: number; tick: number };

export class ForestMob extends MobSim {
  intent: 'patrol' | 'pursue' | 'return' = 'patrol';
  shield = 0;
  aim: Vec2;
  private patrolTime = 0;
  private wardCd = 0;
  protected shieldTime = 0;
  private returnTime = 0;
  private leapStart: Vec2;
  private leap = false;
  private flank = false;
  private vine = true;

  private armHp = [90, 90];
  get arms() { return this.home.mini === 'golem' ? this.armHp.filter(h => h > 0).length : 0; }
  get size() { return this.home.major ? 2 : this.home.mini ? 1.75 : this.home.elite ? 1.45 : this.home.source ? .7 : 1; }

  private summonCd = 4;
  private thunderCd = 2;
  private blinkCd = 5;
  private lavaCd = 0;
  private guardCd = 0;
  private lifetime = 16;
  private lastTrail?: Vec2;
  private combo = false;
  private readonly speed: number;

  constructor(world: SimWorld, readonly home: Spawn, readonly affixes: readonly Affix[] = [], seed = 0) {
    super(world, species[home.species].base, home.x, home.z, definition(home), stream(seed, 'combat/' + home.id));
    if (home.mini === 'golem') this.vine = false;
    this.speed = this.def.moveSpeed;
    if (home.elite === 'sentinel') this.guard();
    this.aim = this.leapStart = home;
    this.state = 'chase';
    this.cd = home.side > 0 ? .6 : 1.25;
  }

  get species() { return this.home.species; }
  get jumping() { return this.leap && this.state === 'attack'; }
  get castingVines() { return this.species === 'tree' && this.vine && this.state === 'tele'; }
  get resting() {
    return this.state === 'chase' && this.intent === 'patrol' && (!this.shield || this.home.elite === 'sentinel') && !this.chillT && !this.hitstop;
  }

  override receiveHit(hit: HitInfo) {
    if (this.world.forest.battle && this.world.forest.battle.id !== this.id) return {damage:0,broke:false,wasBroken:false};
    if (this.intent === 'patrol') this.intent = 'pursue';
    if (this.alive && this.arms) {
      // 逐一擊碎護臂，每破壞一側都削弱下次震擊。
      const index = this.arms - 1;
      const absorbed = Math.min(this.armHp[index], hit.spec.damage * .5);
      this.armHp[index] -= absorbed;
      hit = { ...hit, spec: { ...hit.spec, damage:hit.spec.damage - absorbed } };
    }
    const blocked = Math.min(this.shield, hit.spec.damage);
    this.shield -= blocked;
    if (blocked && !this.shield && this.home.elite === 'sentinel') this.blast(this.world.players[0].pos);
    return super.receiveHit(blocked ? { ...hit, spec: { ...hit.spec, damage: hit.spec.damage - blocked } } : hit);
  }

  get territory() { return this.home.mini ? 7 : this.home.elite ? 9 : this.home.post ? 8 : 12; }

  override clampToArena() {
    const gap = dist(this.pos, this.home);
    if (gap > this.territory) {
      this.pos.x = this.home.x + (this.pos.x - this.home.x) * this.territory / gap;
      this.pos.z = this.home.z + (this.pos.z - this.home.z) * this.territory / gap;
    }
    this.world.confine(this.pos);
    if (dist(this.pos, this.home) > this.territory + .001) this.pos.set(this.home.x, 0, this.home.z);
    // 出生區以南不追擊，避免玩家進場即遭包圍。
    this.pos.z = Math.min(SAFE_TRAIL_Z, this.pos.z);
  }

  protected override target() {
    const p = this.world.players[0];
    if (this.intent === 'return') return null;
    if (!p?.alive || p.pos.z > SAFE_TRAIL_Z || dist(p.pos, this.home) > this.territory + 1) {
      if (this.intent === 'pursue') this.intent = 'return';
      return null;
    }
    const gap = dist(p.pos, this.pos);
    if (this.intent === 'patrol' && gap <= (this.species === 'sprite' ? 9 : 7)) this.intent = 'pursue';
    if (gap > 14 && this.intent === 'pursue') this.intent = 'return';
    return this.intent === 'pursue' ? p : null;
  }

  protected walk(to: Vec2, step: number) {
    const d = dist(this.pos, to);
    if (d < .06) return;
    this.facing = angleTo(this.pos, to);
    this.pos.x += (to.x - this.pos.x) * Math.min(1, step / d);
    this.pos.z += (to.z - this.pos.z) * Math.min(1, step / d);
  }

  override onDamageDealt() {
    if (this.affixes.includes('冰霜')) this.world.forest.frostTime = 1.6;
    if (this.alive && this.affixes.includes('吸血')) this.hp = Math.min(this.maxHp, this.hp + 6);
  }

  private guard() {
    this.shield = 45;
    this.shieldTime = Infinity;
    this.guardCd = 10;
  }

  private blast({x,z}: Vec2) {
    this.world.forest.fields.push({ kind:'blast', center:{x,z}, remaining:1.1, tick:1.1, radius:2.2, owner:this });
  }

  defeated() {
    if (this.affixes.includes('自爆')) this.blast(this.pos);
    if (this.affixes.includes('分裂')) this.world.forest.spawn(this, 'split');
  }

  private abilities(dt: number, p: PlayerSim) {
    const a = this.affixes;
    if (this.home.elite === 'sentinel' && (this.guardCd -= dt) <= 0) this.guard();
    if ((this.home.elite === 'silverfang' || this.home.mini === 'parasol' || a.includes('召喚')) && (this.summonCd -= dt) <= 0) {
      this.world.forest.spawn(this, 'summon');
      this.summonCd = (this.home.elite === 'silverfang' || this.home.mini === 'parasol') && a.includes('召喚') ? 6 : 9;
    }
    if (a.includes('雷鳴') && (this.thunderCd -= dt) <= 0) {
      this.blast(p.pos);
      this.thunderCd = 5;
    }
    if (a.includes('瞬移') && (this.blinkCd -= dt) <= 0 && this.state === 'chase') {
      this.walk(p.pos, Math.min(4, Math.max(0, dist(this.pos, p.pos) - 1.5)));
      this.clampToArena();
      this.prevPos.copy(this.pos);
      this.blinkCd = 7;
    }
    if (a.includes('熔岩') && (this.lavaCd -= dt) <= 0 && dist(this.lastTrail ?? this.home, this.pos) > .9) {
      this.lastTrail = {x:this.pos.x,z:this.pos.z};
      this.world.forest.fields.push({kind:'lava', center:this.lastTrail, remaining:2, tick:0, radius:.8, owner:this});
      this.lavaCd = .7;
    }
  }

  override update(dt: number) {
    if (this.home.source && (this.lifetime -= dt) <= 0) {
      this.removed = true;
      return;
    }
    if (this.affixes.includes('狂暴')) this.def.moveSpeed = this.speed * (this.hp < this.maxHp * .3 ? 1.6 : 1);
    if (this.alive && this.intent === 'pursue' && this.target()) this.abilities(dt, this.world.players[0]);
    this.wardCd -= dt;
    if ((this.shieldTime -= dt) <= 0) this.shield = 0;
    super.update(dt);
    if (this.state !== 'chase' || this.targetId || this.hitstop > 0) return;
    if (this.intent === 'return') {
      this.returnTime += dt;
      this.walk(this.home, dt * 4);
      // 若被地形卡住，僅在遠離玩家後歸位，保留同一實體及血量。
      if (this.returnTime > 5 && dist(this.pos, this.world.players[0].pos) > 16) {
        this.pos.set(this.home.x, 0, this.home.z);
        this.prevPos.copy(this.pos);
      }
      if (dist(this.pos, this.home) < .25) {
        this.intent = 'patrol';
        this.returnTime = this.patrolTime = 0;
      }
    } else {
      this.patrolTime += dt;
      const offset = Math.sin(this.patrolTime * .72) * this.home.side;
      this.walk({ x: this.home.x + 1.6 * offset, z: this.home.z + .8 * offset }, dt * 1.4);
    }
    this.clampToArena();
  }

  protected override updateChase(dt: number, p: PlayerSim) {
    const gap = dist(this.pos, p.pos);
    if ((this.species === 'sprite' || this.affixes.includes('守護')) && this.wardCd <= 0) {
      const ally = this.world.enemies.find(e => e instanceof ForestMob && e !== this && e.alive &&
        !e.shield && dist(e.pos, this.pos) <= 7);
      if (ally instanceof ForestMob) {
        ally.shield = 18;
        ally.shieldTime = 4;
        this.wardCd = this.affixes.includes('守護') ? 5 : 8;
      }
    }
    if (this.species === 'wolf') {
      const packAttacking = this.world.enemies.some(e => e instanceof ForestMob && e.species === 'wolf' &&
        (e.attacking || (e.state === 'recover' && e.t < .35)) && dist(e.pos, this.pos) < 10);
      if ((!this.combo && packAttacking) || (!this.flank && this.cd > 0 && gap > 2)) {
        const sign = this.home.side;
        this.walk({ x: p.pos.x + sign * 3, z: p.pos.z + sign * 1.2 }, dt * this.def.moveSpeed);
        return;
      }
      this.flank = true;
    }
    // 藤蔓後必須走近才能重擊。
    if (this.species === 'tree' && !this.vine && gap > 3) {
      this.walk(p.pos, dt * this.def.moveSpeed);
      return;
    }
    super.updateChase(dt, p);
  }

  protected override windUp(p: PlayerSim) {
    this.facing = angleTo(this.pos, p.pos);
    this.aim = { x: p.pos.x, z: p.pos.z };
    super.windUp(p);
  }

  protected override strike() {
    const d = this.def;
    if (this.species === 'wolf' || this.species === 'sprite') {
      this.flank = false;
      super.strike();
      if (this.home.elite === 'silverfang') {
        this.combo = !this.combo;
        if (this.combo) this.cd = 0;
      }
      return;
    }
    this.atkSeq++;
    this.cd = d.cooldown;
    if (this.species === 'slime') {
      this.leapStart = { x: this.pos.x, z: this.pos.z };
      this.leap = true;
      this.enter('attack');
      return;
    }
    if (this.home.mini === 'parasol') {
      this.world.bus.emit('enemyStrike', { enemy:this.id, ...this.aim, radius:d.attackRadius });
      this.world.attackArea({ ...this.aim, facing:this.facing, range:d.attackRadius, arcDeg:null,
        damage:d.damage, fromX:this.pos.x, fromZ:this.pos.z }, () => this.onDamageDealt());
    } else if (this.species === 'tree' && !this.vine) {
      this.vine = !this.home.mini;
      const c = this.slamCenter;
      this.world.bus.emit('enemyStrike', { enemy: this.id, ...c, radius: d.attackRadius });
      this.world.attackArea({ ...c, facing: this.facing, range: d.attackRadius, arcDeg: null,
        damage: d.damage + this.arms * 4, fromX: this.pos.x, fromZ: this.pos.z }, () => this.onDamageDealt());
    } else {
      const poison = this.species === 'cap';
      this.world.forest.fields.push({ kind: poison ? 'poison' : 'vines', center: this.aim, owner:this,
        radius: d.attackRadius, remaining: poison ? 3 : 2.5, tick: 0 });
      this.vine = false;
    }
    this.enter('recover');
  }

  protected override updateDash(dt: number) {
    if (!this.jumping) return super.updateDash(dt);
    const u = Math.min(1, this.t / .4);
    this.pos.x = this.leapStart.x + (this.aim.x - this.leapStart.x) * u;
    this.pos.z = this.leapStart.z + (this.aim.z - this.leapStart.z) * u;
    this.clampToArena();
    if (u < 1) return;
    const { x, z } = this.pos;
    const range = this.def.attackRadius;
    this.world.bus.emit('enemyStrike', { enemy: this.id, x, z, radius: range });
    this.world.attackArea({ x, z, range, damage: this.def.damage, arcDeg: null, facing: this.facing,
      fromX: this.leapStart.x, fromZ: this.leapStart.z }, () => this.onDamageDealt());
    this.leap = false;
    this.enter('recover');
  }
}
