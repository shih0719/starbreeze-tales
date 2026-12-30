import { ForestEvents } from './wilderness/events';
import { MajorBoss } from './wilderness/major';
import { bosses, type Major } from './wilderness/roster';
import { BELLS, FROST_SITES, LANDING, confineFrost } from './frost';
import { dist, type Vec2 } from '../combat/shapes';
import { clampCircle, inCircle, type Circle } from './trialMap';
import type { SimWorld } from './world';
import { ForestMob, type Field } from './wilderness/forestMob';
import { ROSTER, stream, roll, threshold, weight, minis, elites, type Difficulty, SAFE_TRAIL_Z } from './wilderness/roster';

// 北方為 -Z，單位為公尺。道路、地標與障礙同時供模擬與地圖繪製使用。
export const FOREST: Circle = { x: 0, z: 0, r: 53 };
export const TRAILHEAD = { x: 0, z: 48 };
export const JUNCTION = { x: 0, z: 26, r: 7 };
export const WOLVES = { x: -26, z: 26, r: 8 };
export const CAMP = { x: 26, z: 26, r: 8 };
export const MINE = { x: 26, z: -24, r: 8 };
export const TREE_COURT = { x: 0, z: -41, r: 10 };
export const CAVE = { x: -26, z: -24, r: 9 };
export const CAVE_WALL_RADIUS = 12;
export const CAVE_HALF_WIDTH = 2;
export const CAVE_GATES = [
  { x: CAVE.x, z: CAVE.z + CAVE_WALL_RADIUS, yaw: 0 },
  { x: CAVE.x + CAVE_WALL_RADIUS, z: CAVE.z, yaw: Math.PI / 2 },
] as const;
export const SITES = {
  mushroom: { x: -26, z: 0, r: 2, name: '月傘菇林' },
  arch: { x: 0, z: -24, r: 2, name: '古樹石門' },
  crystal: { x: 26, z: 0, r: 2, name: '晶簇泉' },
  shrine: { x: 0, z: 0, r: 2.4, name: '蕨光祭壇' },
};
export type SiteId = keyof typeof SITES | keyof typeof FROST_SITES;
export type Exploration = 'forest' | 'frost';
export type Site = Circle & { name: string };
export const GLADES = ['mushroom', 'arch', 'crystal'] as const;
export const FOREST_DUST = 20;

// 箱位 ID 同時用於探索度、地圖與領取紀錄。
export const CHESTS = [
  { id: 'wolves', x: -31, z: 29, r: 1.5 },
  { id: 'mushroom', x: -21, z: -4, r: 1.5 },
  { id: 'camp', x: 31, z: 29, r: 1.5 },
  { id: 'crystal', x: 21, z: 5, r: 1.5 },
  { id: 'arch', x: -6, z: -20, r: 1.5 },
] as const;

// 每段為二次貝茲曲線的起點、控制點、終點。洞口處分段，方便分開繪製封印內外。
export const ROADS: readonly (readonly [Vec2, Vec2, Vec2])[] = [
  [TRAILHEAD, { x: -2, z: 37 }, JUNCTION],
  [JUNCTION, { x: -13, z: 21 }, WOLVES],
  [JUNCTION, { x: 13, z: 30 }, CAMP],
  [JUNCTION, { x: 3, z: 13 }, SITES.shrine],
  [WOLVES, { x: -31, z: 13 }, SITES.mushroom],
  [CAMP, { x: 23, z: 13 }, SITES.crystal],
  [SITES.mushroom, { x: -13, z: 3 }, SITES.shrine],
  [SITES.shrine, { x: 13, z: -3 }, SITES.crystal],
  [SITES.shrine, { x: 2, z: -12 }, SITES.arch],
  [SITES.crystal, { x: 22, z: -12 }, MINE],
  [MINE, { x: 13, z: -19 }, SITES.arch],
  [SITES.arch, { x: 0, z: -32 }, TREE_COURT],
  [SITES.mushroom, { x: -26, z: -6 }, CAVE_GATES[0]],
  [SITES.arch, { x: -7, z: -21 }, CAVE_GATES[1]],
  [CAVE_GATES[0], { x: CAVE.x, z: -18 }, CAVE],
  [CAVE_GATES[1], { x: -20, z: CAVE.z }, CAVE],
];

export const POOLS: readonly Circle[] = [
  { x: 9, z: -10, r: 5 },
  { x: 33, z: -8, r: 4 },
  { x: -9, z: 10, r: 5 },
  { x: 27, z: -35, r: 4.8 },
];
export const GROVES: readonly Circle[] = [
  { x: -10, z: -9, r: 5 },
  { x: 10, z: 10, r: 5 },
  { x: -19, z: -10, r: 3.4 },
  { x: 17, z: 17, r: 3.2 },
  { x: -17, z: 17, r: 3.5 },
  { x: 17, z: -16, r: 3.2 },
  { x: -9, z: 34, r: 4 },
  { x: 9, z: 34, r: 4 },
  { x: -15, z: -37, r: 4.2 },
  { x: 15, z: -37, r: 5 },
  { x: -39, z: 9, r: 6 },
  { x: 39, z: 9, r: 6 },
  { x: -20, z: 39, r: 5 },
  { x: 20, z: 39, r: 5 },
];
export const STONE = { x: -1.8, z: -1.8, r: 1.1 };
export const RUINS: readonly Circle[] = [
  { x: 22, z: 22, r: 1.6 },
  { x: 30, z: 23, r: 1.6 },
  { x: 24, z: 31, r: 1.6 },
];
export const PILLARS = [-1, 1].map((sign) => ({ x: SITES.arch.x + sign * 2.5, z: SITES.arch.z - 1.6, r: 1 }));
export const FOXES = [-1, 1].map((sign) => ({ x: SITES.arch.x + sign * 5.6, z: SITES.arch.z - 3.8, r: 1.35 }));
export const CAPS = [-3, 0, 3].map((dz) => ({ x: SITES.mushroom.x - 3.6, z: SITES.mushroom.z + dz, r: 1.38 }));
export const GEMS = [-3, 0, 3].map((dz) => ({ x: SITES.crystal.x + 3.6, z: SITES.crystal.z + dz, r: 1.38 }));
// 石碑東側落點位於碰撞圈外，與祭壇中心分開。
export const CHECKPOINT = { x: STONE.x + STONE.r + .55, z: STONE.z };
const obstacles = [...GROVES, ...POOLS, ...PILLARS, ...FOXES, ...CAPS, ...GEMS, ...RUINS, STONE];

function confineCave(p: Vec2, unlocked: boolean): void {
  const x = p.x - CAVE.x;
  const z = p.z - CAVE.z;
  const d = Math.hypot(x, z);
  if (d >= CAVE_WALL_RADIUS) return;
  if (unlocked) {
    if (d <= CAVE.r) return;
    // 石壁內的點推回最近的洞口通道、內圈或外圈，讓角色能沿門框滑動。
    const edge = Math.min(d - CAVE.r, CAVE_WALL_RADIUS - d);
    if (z > 0 && Math.abs(x) < CAVE_HALF_WIDTH + edge) {
      p.x = CAVE.x + Math.sign(x) * Math.min(Math.abs(x), CAVE_HALF_WIDTH);
      return;
    }
    if (x > 0 && Math.abs(z) < CAVE_HALF_WIDTH + edge) {
      p.z = CAVE.z + Math.sign(z) * Math.min(Math.abs(z), CAVE_HALF_WIDTH);
      return;
    }
    if (d - CAVE.r < CAVE_WALL_RADIUS - d) return clampCircle(p, CAVE);
  }
  p.x = CAVE.x + (d ? x / d : 1) * CAVE_WALL_RADIUS;
  p.z = CAVE.z + (d ? z / d : 0) * CAVE_WALL_RADIUS;
}

export function confineForest(p: Vec2, caveUnlocked = false): void {
  clampCircle(p, FOREST);
  confineCave(p, caveUnlocked);
  for (const c of obstacles) {
    const dx = p.x - c.x;
    const dz = p.z - c.z;
    const d = Math.hypot(dx, dz);
    if (d >= c.r) continue;
    p.x = c.x + (d ? dx / d : 1) * c.r;
    p.z = c.z + (d ? dz / d : 0) * c.r;
  }
}

interface ExplorationMap {
  name: string;
  key: string;
  start: Vec2;
  sites: Partial<Record<SiteId, Site>>;
  targets: readonly SiteId[];
  confine: (p: Vec2) => void;
}

export const MAPS: Record<Exploration, ExplorationMap> = {
  forest: { name: '蕨光之森', key: 'M', start: TRAILHEAD, sites: SITES, targets: GLADES, confine: confineForest },
  frost: { name: '霜鈴群島', key: 'Y', start: LANDING, sites: FROST_SITES, targets: BELLS, confine: confineFrost },
};

type Visit = (kind: Exploration, id: SiteId) => { ok: true; dust: number } | { ok: false };
interface ExplorationOptions {
  caveUnlocked?: boolean;
  opened?: string[];
  eventReward?:()=>boolean;
  eventRandom?:()=>number;
  fog?:number[];
  reveal?:(cells:number[])=>boolean;
  openChest?: (id:string)=>boolean;
  commitMilestone?: (level: Difficulty, result: Major | 'cave') => boolean;
  legacyShrinePending?: boolean;
  commit?: Visit;
  seed?: number;
  difficulty?: Difficulty;
  commitKills?: (count: number, wins: string[], bonus: number) => boolean;
}

const forestSites: readonly SiteId[] = [...GLADES, 'shrine'];

export const fogCell=(p:Vec2)=>Math.floor((p.x+54)/4)+27*Math.floor((p.z+54)/4);
export function forestExploration(found: readonly SiteId[], wins: readonly string[] = [], opened:readonly string[]=[]): number {
  const unique = new Set(wins.map(key => key.split('/')[1]));
  const major = (unique.delete('guardian') ? 15 : 0) + (unique.delete('fenris') ? 10 : 0);
  return major + (forestSites.filter(id => found.includes(id)).length + unique.size) * 5 + CHESTS.filter(c=>opened.some(k=>k.endsWith("/"+c.id))).length * 6;
}

export const blessings = {
  parasol: { name:'月傘', source:minis.parasol },
  golem: { name:'晶簇', source:minis.golem },
  sentinel: { name:'古樹', source:elites.sentinel },
};
type Blessing = keyof typeof blessings;
const blessingIds = Object.keys(blessings) as Blessing[];

class WildernessRun {
  battle?: MajorBoss;
  arena?: Circle;
  attempt = 0;
  pendingResult?: Major | 'cave';
  private outside: ForestMob[] = [];
  potions = 3;
  revives = 3;
  checkpoint = false;
  readonly orbs: Vec2[] = [];

  dropOrb(mob: ForestMob) {
    if (stream(this.seed, 'orb/' + mob.home.id)() < .2) {
      this.orbs.push({x:mob.pos.x,z:mob.pos.z});
    }
  }

  score = 0;
  readonly blessings = new Set<Blessing>();
  readonly pending: ForestMob[] = [];

  settle() {
    const before = this.score;
    const gained: string[] = [];
    for (const mob of this.pending) {
      this.score += weight(mob.home);
      this.dropOrb(mob);
      const id = mob.home.mini ?? mob.home.elite;
      if (id === 'sentinel' || id === 'parasol' || id === 'golem') {
        this.blessings.add(id);
        gained.push(blessings[id].name);
      }
    }
    this.pending.length = 0;
    const awakened = before < threshold && this.score >= threshold;
    if (awakened || gained.length) this.world.bus.emit('forestProgress', {
      awakened, gained, caveReady: gained.length > 0 && !this.caveUnlocked && this.blessings.size === blessingIds.length,
    });
  }

  readonly roster: ForestMob[];
  private readonly awake = new Set<ForestMob>();
  credited = 0;
  pendingKills = 0;
  wins: string[] = [];
  bonus = 0;
  sequence = 0;
  private defeated = new Set<ForestMob>();

  constructor(private world: SimWorld, public legacyRewardPending: boolean,
    readonly seed: number, readonly difficulty: Difficulty,
    public caveUnlocked: boolean,
    readonly commitMilestone: NonNullable<ExplorationOptions['commitMilestone']> = () => true,
    readonly commitKills: NonNullable<ExplorationOptions['commitKills']> = () => true) {
    this.roster = ROSTER.map(home => new ForestMob(world, home, roll(seed, difficulty, home), seed));
  }

  begin(id: Major) {
    const index = this.roster.findIndex(m => m.home.major === id);
    const old = this.roster[index];
    if (this.battle || !old.alive) return;
    this.arena = id === 'guardian' ? TREE_COURT : CAVE;
    this.attempt++;
    // 外場固定怪暫停，戰鬥期間所有索敵和範圍攻擊只看本場實體。
    this.outside = [...this.awake].filter(m => m.alive);
    this.world.players[0].endFieldAttack();
    this.world.clearEnemies();
    this.world.forest.fields.length = 0;
    this.world.forest.frostTime = 0;
    this.battle = new MajorBoss(this.world,old.home,this.difficulty,this.seed);
    this.roster[index] = this.battle;
    this.world.enemies.push(this.battle);
  }

  finish(victory:boolean) {
    if (!this.battle) return;
    if (victory) this.dropOrb(this.battle);
    else {
      const home = this.battle.home;
      this.roster[this.roster.indexOf(this.battle)] = new ForestMob(this.world,home,this.battle.affixes,this.seed);
    }
    this.world.players[0].endFieldAttack();
    this.world.clearEnemies();
    this.world.forest.fields.length = 0;
    this.world.forest.frostTime = 0;
    this.world.enemies.push(...this.outside);
    this.outside = [];
    this.arena = undefined;
    this.battle = undefined;
  }

  update(pos: Vec2) {
    let killed = 0;
    for (const mob of this.roster) {
      if (mob.home.major) continue;
      if (!mob.alive) {
        killed++;
        if (!this.defeated.has(mob)) {
          this.defeated.add(mob);
          mob.defeated();
          this.pending.push(mob);
          const named = mob.home.mini ?? mob.home.elite;
          if (named) this.wins.push(this.difficulty + '/' + named);
          this.bonus += mob.affixes.length;
        }
        this.awake.delete(mob);
        continue;
      }
      const gap = dist(pos, mob.pos);
      if (!this.awake.has(mob)) {
        if (gap > 15) continue;
        this.awake.add(mob);
        this.world.enemies.push(mob);
      } else if (gap > 19 && mob.resting) {
        this.awake.delete(mob);
        this.world.removeEnemy(mob);
      }
    }
    this.pendingKills = killed - this.credited;
  }

  next(pos: Vec2, found: ReadonlySet<SiteId>, ready: boolean): SiteId | undefined {
    return forestSites.find(id => (!found.has(id) || (id === 'shrine' && ready && this.legacyRewardPending))
      && inCircle(pos, MAPS.forest.sites[id]!));
  }
}

export class ForestSim {
  kind: Exploration = 'forest';
  get map() { return MAPS[this.kind]; }
  private run?: WildernessRun;
  private visit?: Visit;
  private pending?: SiteId;
  private readonly visited = new Set<SiteId>();
  readonly fields: Field[] = [];
  get roster(): readonly ForestMob[] { return this.run?.roster ?? []; }
  get kills() { return this.run?.credited ?? 0; }
  get savingKills() { return !!this.run?.pendingKills; }
  get score() { return this.run?.score ?? 0; }
  get awakened() { return this.score >= threshold; }
  get activeBlessings() { return blessingIds.filter(id => this.run?.blessings.has(id)).map(id => blessings[id].name); }
  get staggerMultiplier() { return this.run?.blessings.has('golem') ? 1.2 : 1; }
  guardianShield(base: number) { return this.run?.blessings.has('sentinel') ? 0 : base; }
  get attempt() { return this.run?.attempt ?? 0; }
  get battle() { return this.run?.battle; }
  get arena() { return this.run?.arena; }
  get difficulty() { return this.run?.difficulty ?? 'normal'; }
  get caveUnlocked() { return !!this.run?.caveUnlocked; }
  get savingResult() { return !!this.run?.pendingResult; }
  confine(p: Vec2) {
    if (this.arena) clampCircle(p,this.arena);
    else if (this.run) confineForest(p,this.run.caveUnlocked);
    else this.map.confine(p);
  }

  get potions() { return this.run?.potions ?? 0; }
  get revives() { return this.run?.revives ?? 0; }
  get checkpoint() { return !!this.run?.checkpoint; }
  get orbs(): readonly Vec2[] { return this.battle ? [] : this.run?.orbs ?? []; }

  private heal(fraction:number) {
    const p = this.world.players[0];
    const amount = p.heal(p.maxHp * fraction);
    if (amount > 0) this.world.bus.emit('heal',{actor:p.id,x:p.pos.x,z:p.pos.z,amount});
  }

  drink() {
    const p = this.world.players[0];
    if (!this.run || this.saveBlocked || !this.potions || !p.alive || p.hp >= p.maxHp) return false;
    this.run.potions--;
    this.heal(.4);
    return true;
  }

  resolveDown() {
    const run = this.run;
    if (!run || this.saveBlocked || this.world.players[0].alive) return;
    if (!run.revives) {
      this.world.returnToTraining();
      return;
    }
    run.revives--;
    this.frostTime = 0;
    const spawn = run.checkpoint ? CHECKPOINT : TRAILHEAD;
    this.world.placePlayers(spawn.x,spawn.z);
    this.world.players[0].hurtInvulnT = 2;
    this.world.bus.emit('forestRecovery',{kind:'revive',remaining:run.revives});
  }

  events?:ForestEvents;
  fog=new Set<number>();
  private reveal?:ExplorationOptions['reveal'];
  private lastCell=-1;
  private explore(pos:Vec2){
    const cell=fogCell(pos);
    if(cell===this.lastCell) return;
    const added:number[]=[];
    for(let z=-2;z<=2;z++) for(let x=-2;x<=2;x++){
      const col=cell%27+x,row=Math.floor(cell/27)+z;
      const id=col+27*row;
      if(col>=0&&col<27&&row>=0&&row<27&&x*x+z*z<=5&&!this.fog.has(id)) added.push(id);
    }
    if(!added.length || !this.reveal || this.reveal(added)){
      for(const id of added)this.fog.add(id);
      this.lastCell=cell;
    }
  }
  opened = new Set<string>();
  private openChest?: ExplorationOptions['openChest'];
  get nearbyChest() {
    return CHESTS.find(c=>!this.opened.has(c.id) && inCircle(this.world.players[0].pos,c));
  }

  get interactionTarget() {
    const p = this.world.players[0];
    if (!this.run || this.saveBlocked || !p.alive || this.battle || p.state === 'link' || p.state === 'skill') return null;
    if (this.openChest && this.nearbyChest) return '寶箱';
    if (!this.checkpoint && dist(p.pos,STONE) <= 2.4) return '石碑';
    if (inCircle(p.pos,SITES.shrine)) return '祭壇';
    const id = this.awakened && inCircle(p.pos,TREE_COURT) ? 'guardian'
      : this.caveUnlocked && inCircle(p.pos,CAVE) ? 'fenris' : null;
    return id && this.roster.some(m => m.home.major === id && m.alive) ? id : null;
  }

  interact(expected = this.interactionTarget) {
    if (!expected || expected !== this.interactionTarget || !this.run) return;
    if(expected==='寶箱') {
      const chest=this.nearbyChest;
      if(chest && this.openChest?.(chest.id)) this.opened.add(chest.id);
      return;
    }
    if (expected === '石碑') {
      this.run.checkpoint = true;
      this.run.potions = 3;
      this.heal(1);
      this.world.bus.emit('forestRecovery',{kind:'supply',remaining:this.revives});
      return;
    }
    if (expected !== '祭壇') { this.events?.clear(); return this.run.begin(expected); }
    const missing = blessingIds.filter(id => !this.run?.blessings.has(id)).map(id => blessings[id].source);
    if (!missing.length && !this.caveUnlocked) {
      this.run.pendingResult = 'cave';
      this.commitVisit();
    } else this.world.bus.emit('forestAltar', { missing });
  }

  frostTime = 0;
  spawn(parent: ForestMob, source: 'split' | 'summon') {
    const run = this.run;
    if (!run || run.battle || parent.home.source || !run.roster.includes(parent)) return;
    const children = this.world.enemies.filter(e => e instanceof ForestMob && e.home.source && e.alive);
    if (children.length >= 8) return;
    for (const side of [-1,1]) {
      const point = {x:parent.pos.x + side, z:parent.pos.z};
      this.world.confine(point);
      point.z = Math.min(point.z, SAFE_TRAIL_Z);
      const child = new ForestMob(this.world, { ...point, id:parent.home.id + '/' + ++run.sequence,
        species:parent.species, side, source }, [], run.seed);
      this.world.enemies.push(child);
      if (children.length === 7) break;
    }
  }

  get moveMultiplier() {
    if (this.frostTime > 0) return .5;
    return this.fields.some(f => f.kind === 'vines' && dist(f.center, this.world.players[0].pos) <= f.radius) ? .5 : 1;
  }
  get found(): ReadonlySet<SiteId> { return this.visited; }
  get active(): boolean { return !!this.visit; }
  get legacyRewardPending(): boolean { return !!this.run?.legacyRewardPending; }
  get saveBlocked(): boolean { return !!this.pending || this.savingKills || this.savingResult; }

  constructor(private readonly world: SimWorld) {}

  get ready(): boolean {
    return this.map.targets.every((id) => this.found.has(id));
  }

  start(saved: readonly SiteId[], kind: Exploration = 'forest', options: ExplorationOptions = {}): void {
    const w = this.world;
    if (this.active || w.role !== 'solo' || w.players.length !== 1 || w.trial.active || w.waves.active || w.boss) return;
    w.clearEnemies();
    this.kind = kind;
    this.run = kind === 'forest' ? new WildernessRun(w, !!options.legacyShrinePending, options.seed ?? Math.floor(w.rand() * 2 ** 32), options.difficulty ?? 'normal', !!options.caveUnlocked, options.commitMilestone, options.commitKills) : undefined;
    this.events=this.run?new ForestEvents(w,this.run.seed,options.eventReward??(()=>true),options.eventRandom):undefined;
    this.fog=new Set(options.fog);
    this.reveal=options.reveal;
    this.openChest=options.openChest;
    this.opened=new Set(CHESTS.filter(c=>options.opened?.includes(this.difficulty+'/'+c.id)).map(c=>c.id));
    if (this.run) w.area = FOREST;
    for (const id of saved) if (this.map.sites[id]) this.visited.add(id);
    this.visit = options.commit ?? (() => ({ ok: true, dust: 0 }));
    w.placePlayers(this.map.start.x, this.map.start.z);
    this.run?.update(this.map.start);
  }

  leave(): void {
    this.frostTime = 0;
    this.fields.length = 0;
    this.visit = undefined;
    this.events?.clear();
    this.events=undefined;
    this.lastCell=-1;
    this.opened.clear();
    this.fog.clear();
    this.run = undefined;
    this.pending = undefined;
    this.visited.clear();
  }

  update(dt: number): void {
    if (!this.active || this.saveBlocked) return;
    const p = this.world.players[0];
    if (this.run) {
      if (this.battle && !this.battle.alive) {
        this.run.pendingResult = this.battle.home.major;
        this.commitVisit();
        return;
      }
      this.frostTime -= dt;
      for (let i = this.fields.length - 1; i >= 0; i--) {
        const field = this.fields[i];
        field.remaining -= dt;
        field.tick -= dt;
        if (field.remaining <= 0) this.fields.splice(i, 1);
        if (field.kind === 'poison' && this.run.blessings.has('parasol')) continue;
        const blast = field.kind === 'blast';
        if (blast && field.remaining <= 0) this.world.bus.emit('enemyStrike', {
          enemy:field.owner!.id, ...field.center, radius:field.radius });
        if (field.kind !== 'vines' && field.tick <= 0 && p.pos.z <= SAFE_TRAIL_Z && dist(field.center, p.pos) <= field.radius) {
          if (p.receiveEnemyHit(blast ? 14 : 4, field.center) === 'hit') field.owner?.onDamageDealt();
          field.tick = .85;
        }
      }
      if (this.battle) {
        if (!p.alive) this.run.finish(false);
        return;
      }
      this.run.update(p.pos);
      if (this.savingKills) this.commitVisit();
      if (this.saveBlocked || !p.alive) return;
      this.explore(p.pos);
      if(dist(p.pos,STONE)>2.4) this.events?.update(dt);
      const orbs = this.run.orbs;
      for (let i=orbs.length-1;i>=0 && p.hp<p.maxHp;i--) {
        if (dist(p.pos,orbs[i]) > 1.4) continue;
        orbs.splice(i,1);
        this.heal(.1);
      }
    }
    const { sites, targets } = this.map;
    const candidates: readonly SiteId[] = this.ready ? ['shrine'] : targets;
    const id = this.run ? this.run.next(p.pos, this.found, this.ready)
      : candidates.find(k => !this.found.has(k) && inCircle(p.pos, sites[k]!));
    if (id) {
      this.pending = id;
      this.commitVisit();
    }
  }

  commitVisit(): void {
    if (this.run?.pendingResult) {
      const result = this.run.pendingResult;
      if (!this.run.commitMilestone(this.difficulty,result)) return;
      this.run.pendingResult = undefined;
      if (result === 'cave') {
        this.run.caveUnlocked = true;
        this.world.bus.emit('forestAltar', {missing:[]});
      } else {
        this.run.finish(true);
        this.world.bus.emit('forestProgress',{awakened:false,gained:[],victory:bosses[result]});
      }
      return;
    }
    if (this.run?.pendingKills) {
      if (!this.run.commitKills(this.run.pendingKills, [...this.run.wins], this.run.bonus)) return;
      this.run.settle();
      this.run.wins = [];
      this.run.bonus = 0;
      this.run.credited += this.run.pendingKills;
      this.run.pendingKills = 0;
      return;
    }
    const id = this.pending;
    if (!id || !this.visit) return;
    const result = this.visit(this.kind, id);
    if (!result.ok) return;
    this.pending = undefined;
    this.visited.add(id);
    if (this.run && id === 'shrine' && this.ready) this.run.legacyRewardPending = false;
    this.world.bus.emit('forestDiscovery', { id, site: this.map.sites[id]!, dust: result.dust });
  }
}
