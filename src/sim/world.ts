import { EventBus } from './events';
import { ARENA_RADIUS, PlayerSim } from './player';
import { LumiSim } from './lumi';
import { DummySim } from './dummy';
import { MobSim } from './mob';
import { BossSim } from './boss';
import { createMapBoss } from './bosses';
import type { MapBossSim } from './bosses/mapBoss';
import type { WhirlwindSim } from './whirlwind';
import type { FireZoneSim } from './effects';
import { ProjectileSim } from './projectile';
import { WaveDirector, spawnPoint } from './waves';
import { TrialSim, type TrialKind } from './trial';
import { ForestSim } from './forest';
import { clampCircle, type Circle } from './trialMap';
import type { EnemySim, MobKind } from './enemy';
import { angleTo, areaHit, type Vec2 } from '../combat/shapes';
import type { Act, SimRole, WorldSnap } from './snap';
import type { EventMap } from './events';
import type { Hittable } from '../core/types';

// 邏輯世界：只有狀態與規則，不依賴畫面。以固定步長（60Hz）更新。

/** 單一玩家一個邏輯步的輸入（純資料，可序列化後經網路傳送） */
export interface PlayerInput {
  /** 移動方向（畫面基準：上 = -Z，右 = +X），長度 0..1 */
  mx: number;
  mz: number;
  /** 「按下」類輸入只在按下的那一步為 true */
  attack: boolean;
  heavy: boolean;
  heavyDown: boolean;
  dodge: boolean;
  /** 聯攜技 */
  link: boolean;
  /** 武技紋章（兩個技能格） */
  swap: boolean;
  skill1: boolean;
  skill2: boolean;
  lumiSelect: number | null;
  lumiCycle: boolean;
  /** 按住扶起倒下的隊友 */
  rescue: boolean;
}

export const NO_INPUT: Readonly<PlayerInput> = {
  mx: 0,
  mz: 0,
  attack: false,
  heavy: false,
  heavyDown: false,
  dodge: false,
  link: false,
  swap: false,
  skill1: false,
  skill2: false,
  lumiSelect: null,
  lumiCycle: false,
  rescue: false,
};

export const SIM_DT = 1 / 60;

/** 訓練場 */
const TRAINING: Circle = { x: 0, z: 0, r: ARENA_RADIUS };

export class SimWorld {
  readonly bus = new EventBus();
  role: SimRole = 'solo';
  /** 訪客端：等著送給房主結算的動作 */
  readonly outbox: Act[] = [];
  readonly players: PlayerSim[] = [];
  readonly lumis: LumiSim[] = [];
  readonly enemies: EnemySim[] = [];
  readonly projectiles: ProjectileSim[] = [];
  /** 場地上的持續性危險（卡隆的旋風） */
  readonly hazards: WhirlwindSim[] = [];
  /** 火附魔的燃燒地帶（只傷敵人） */
  readonly zones: FireZoneSim[] = [];
  /** 進行中的 Boss；沒有則為 null */
  boss: BossSim | MapBossSim | null = null;
  readonly waves = new WaveDirector(this);
  /** 敵人血量倍率；單機固定是 1 */
  enemyHp = 1;
  /** 目前的戰鬥範圍：敵人不會離開，也決定出生位置 */
  area: Circle = TRAINING;
  time = 0;
  private enemySeq = 0;
  readonly trial = new TrialSim(this);
  readonly forest = new ForestSim(this);
  get mode(): 'training' | 'trial' | 'forest' | 'frost' {
    return this.forest.active ? this.forest.kind : this.trial.active ? 'trial' : 'training';
  }
  private projectileSeq = 0;
  private objectSeq = 0;
  private seed: number;

  constructor(seed = 1) {
    this.seed = seed >>> 0;
    // 由倒下的人自己的電腦復原，隊友的畫面再跟著快照更新
    this.bus.on('rescued', (e) => this.victims.find((p) => p.id === e.mate)?.revive());
  }

  /** 房主端：依人數調整敵人血量 */
  setEnemyHp(mul: number): void {
    for (const e of this.enemies) e.rescale(mul / this.enemyHp);
    this.enemyHp = mul;
  }

  /** 固定種子的亂數（0..1）。邏輯層不用 Math.random，同樣的輸入才會得到同樣的結果 */
  rand(): number {
    this.seed = (this.seed + 0x6d2b79f5) >>> 0;
    let t = this.seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  nextEnemyId(): number {
    return ++this.enemySeq;
  }

  /** 旋風與掉落物的編號 */
  nextObjectId(): number {
    return ++this.objectSeq;
  }

  /** 由這台電腦判定有沒有被打中的玩家。連線時隊友由他自己的電腦判定 */
  get victims(): readonly PlayerSim[] {
    return this.players.filter((p) => !p.remote);
  }

  /** 敵人的範圍攻擊落下 */
  attackArea(area: Omit<EventMap['enemyAttack'], 'width' | 'inner'> & { width?: number | null; inner?: number }, onHit?: () => void): void {
    const a = { ...area, width: area.width ?? null, inner: area.inner ?? 0 };
    this.judgeArea(a, onHit);
    this.bus.emit('enemyAttack', a);
  }

  judgeArea(a: EventMap['enemyAttack'], onHit?: () => void): void {
    const from = { x: a.fromX, z: a.fromZ };
    for (const p of this.victims) {
      if (!p.alive) continue;
      if (areaHit(a, p.pos, p.radius) && p.receiveEnemyHit(a.damage, from) === 'hit') onHit?.();
    }
  }

  /** 正在預警或出手的雜兵數量 */
  get attackingMobs(): number {
    return this.enemies.filter((e) => e instanceof MobSim && e.attacking).length;
  }

  /** 玩家攻擊可以命中的對象 */
  get targets(): readonly Hittable[] {
    const lamps = this.trial.activeLamps;
    return lamps.length ? [...this.enemies, ...lamps] : this.enemies;
  }

  /** 會擋路的東西 */
  get obstacles(): readonly Hittable[] {
    // 木樁移動時由攻擊本身判定，不能先把玩家推離落點或一路推回原位。
    const es = this.enemies.filter((e) => e.alive && !(e instanceof DummySim && e.cast?.moving && (e.cast.height > 0 || !e.cast.warning)));
    return this.trial.active && this.trial.kind === 'wind' ? [...es, ...this.trial.lamps] : es;
  }

  /** 把玩家限制在可走的範圍內（就地修改） */
  confine(p: Vec2): void {
    if (this.forest.active) this.forest.map.confine(p);
    else if (this.trial.active) this.trial.confine(p);
    else clampCircle(p, this.area);
  }

  /** 把所有玩家（與露米）放到指定位置並回滿狀態 */
  placePlayers(x: number, z: number): void {
    this.players.forEach((p, i) => {
      p.reset(x + i, z);
      this.lumiOf(p).reset();
    });
    this.bus.emit('warp', { x, z });
  }

  /** 離開試煉，玩家回到訓練場 */
  leaveTrial(): void {
    if (!this.trial.active) return;
    this.trial.stop();
    this.area = TRAINING;
    this.placePlayers(0, 4);
  }

  addPlayer(id: string): PlayerSim {
    const p = new PlayerSim(this, id);
    const lumi = new LumiSim(this, p);
    p.damageFilter = (dmg) => lumi.filterDamage(dmg);
    this.players.push(p);
    this.lumis.push(lumi);
    return p;
  }

  removePlayer(id: string): void {
    const i = this.players.findIndex((p) => p.id === id);
    if (i < 0) return;
    this.players.splice(i, 1);
    this.lumis.splice(i, 1);
  }

  lumiOf(p: PlayerSim): LumiSim {
    return this.lumis.find((l) => l.owner === p)!;
  }

  addDummy(x: number, z: number, attacker = true): DummySim {
    const d = new DummySim(this, x, z, attacker);
    this.enemies.push(d);
    return d;
  }

  addMob(kind: MobKind, x: number, z: number): MobSim {
    const m = new MobSim(this, kind, x, z);
    this.enemies.push(m);
    this.bus.emit('mobSpawn', { enemy: m.id, kind, x, z });
    return m;
  }

  /** 在指定方向的場邊生成，並避開玩家身邊 */
  addMobAwayFromPlayers(kind: MobKind, dx: number, dz: number): MobSim {
    const p = spawnPoint(this, dx, dz);
    return this.addMob(kind, p.x, p.z);
  }

  addProjectile(x: number, z: number, dir: Vec2, speed: number, radius: number, damage: number, arrow = false, onHit?: () => void): void {
    this.projectiles.push(new ProjectileSim(this, ++this.projectileSeq, x, z, dir, speed, radius, damage, arrow, onHit));
  }

  clearEnemies(): void {
    this.enemies.length = 0;
    this.projectiles.length = 0;
    this.hazards.length = 0;
    this.zones.length = 0;
    this.boss = null;
  }

  /** 回到木樁訓練（結束雜兵戰、Boss 戰與試煉） */
  startTraining(): void {
    this.forest.leave();
    this.leaveTrial();
    this.area = TRAINING;
    this.waves.phase = 'off';
    this.clearEnemies();
    this.addDummy(0, -2.5);
  }

  /** 訓練場的 Boss 戰。kind 為 Boss 所屬的地圖，省略時是卡隆 */
  startBoss(): BossSim;
  startBoss(kind: TrialKind): BossSim | MapBossSim;
  startBoss(kind: TrialKind = 'wind'): BossSim | MapBossSim {
    if (this.forest.active) throw new Error('探索期間不能啟動訓練 Boss');
    this.leaveTrial();
    this.waves.phase = 'off';
    return this.spawnBoss(kind);
  }

  /** 試煉的最後一戰：風車是卡隆，其他地圖各有自己的 Boss */
  spawnTrialBoss(): void {
    this.spawnBoss(this.trial.kind);
  }

  /** 在目前的戰鬥範圍內叫出 Boss */
  private spawnBoss(kind: TrialKind): BossSim | MapBossSim {
    this.clearEnemies();
    const p = spawnPoint(this, 0, -1);
    const { x, z } = this.area;
    const bx = x + (p.x - x) * 0.7;
    const bz = z + (p.z - z) * 0.7;
    const boss = kind === 'wind' ? new BossSim(this, bx, bz) : createMapBoss(this, kind, bx, bz);
    boss.facing = boss.prevFacing = angleTo(boss.pos, this.players[0]?.pos ?? { x: 0, z: 0 });
    this.enemies.push(boss);
    this.boss = boss;
    this.bus.emit('bossIntro', { enemy: boss.id, x: boss.pos.x, z: boss.pos.z });
    return boss;
  }

  removeEnemy(e: EnemySim): void {
    const i = this.enemies.indexOf(e);
    if (i >= 0) this.enemies.splice(i, 1);
  }

  /** 推進一個邏輯步；inputs 依玩家 id 提供輸入 */
  step(dt: number, inputs: (playerId: string) => PlayerInput): void {
    if (this.forest.saveBlocked) return;
    this.time += dt;
    for (const p of this.players) if (!p.remote) p.update(dt, inputs(p.id));
    for (const l of this.lumis) if (!l.owner.remote) l.update(dt, inputs(l.owner.id));
    if (this.role === 'guest') return this.stepGuest(dt);
    for (const e of this.enemies) e.update(dt);
    this.separateEnemies();
    for (const p of this.projectiles) p.update(dt);
    for (const h of this.hazards) h.update(dt);
    for (const z of this.zones) z.update(dt);
    sweep(this.enemies);
    sweep(this.projectiles);
    sweep(this.hazards);
    sweep(this.zones);
    if (this.boss?.removed) {
      if (this.mode === 'training') this.startTraining();
      else this.boss = null;
    }
    this.waves.update(dt);
    this.trial.update(dt);
    this.forest.update(dt);
    if (this.mode === 'forest' && !this.forest.saveBlocked && !this.players[0].alive) {
      this.startTraining();
      this.placePlayers(0, 4);
    }
  }

  /** 訪客端：敵人與場地照房主的快照，只判定自己有沒有被移動中的攻擊碰到 */
  private stepGuest(dt: number): void {
    for (const e of this.enemies) e.judgeContact();
    for (const p of this.projectiles) p.judge();
    for (const h of this.hazards) h.judge();
    for (const z of this.zones) z.update(dt);
    sweep(this.projectiles);
    sweep(this.hazards);
    sweep(this.zones);
  }

  snap(): WorldSnap {
    const { waves } = this;
    return {
      time: this.time,
      players: this.players.map((p) => p.snap()),
      enemies: this.enemies.map((e) => e.snap()),
      shots: this.projectiles.map((p) => p.snap()),
      winds: this.hazards.map((h) => h.snap()),
      pickups: this.trial.pickups.map((p) => p.snap()),
      trial: this.trial.snap(),
      enemyHp: this.enemyHp,
      wave: { phase: waves.phase, index: waves.index },
    };
  }

  /** 敵人之間互相推開，避免疊在一起 */
  private separateEnemies(): void {
    const es = this.enemies;
    for (let i = 0; i < es.length; i++) {
      for (let j = i + 1; j < es.length; j++) {
        const a = es[i];
        const b = es[j];
        if (!a.alive || !b.alive || (!a.pushable && !b.pushable)) continue;
        const min = a.radius + b.radius;
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const d = Math.hypot(dx, dz);
        if (d >= min) continue;
        // 完全重疊時固定往 +X 推開
        const nx = d > 1e-4 ? dx / d : 1;
        const nz = d > 1e-4 ? dz / d : 0;
        const over = min - d;
        const ka = a.pushable ? (b.pushable ? 0.5 : 1) : 0;
        const kb = b.pushable ? (a.pushable ? 0.5 : 1) : 0;
        a.pos.x -= nx * over * ka;
        a.pos.z -= nz * over * ka;
        b.pos.x += nx * over * kb;
        b.pos.z += nz * over * kb;
      }
    }
    for (const e of es) if (e instanceof MobSim) e.clampToArena();
  }
}

function sweep<E extends { removed: boolean }>(list: E[]): void {
  for (let i = list.length - 1; i >= 0; i--) if (list[i].removed) list.splice(i, 1);
}
