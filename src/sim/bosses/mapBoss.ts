import { T } from '../../tuning';
import type { HitInfo, HitResult } from '../../core/types';
import type { StaggerConfig } from '../../combat/stagger';
import { angleDiff, angleTo, dist, facingVec, type Vec2 } from '../../combat/shapes';
import { EnemySim } from '../enemy';
import type { PlayerSim } from '../player';
import { blendT, type Blend, type MapBossSnap } from '../snap';
import { selectTarget } from '../targeting';
import { clampCircle } from '../trialMap';
import type { SimWorld } from '../world';
import type { MapBossKind } from './info';

// 地宮、天文台、斷港 Boss 的共用部分。
// 每一招都是一組「標記」：開始出招時就固定位置，預警時間到了落下。
// 標記隨快照傳給訪客，兩端看到相同的預警；有沒有被打中由每位玩家自己的電腦判定。

export const MAP_BOSS_STATES = ['intro', 'stalk', 'cast', 'recover', 'open', 'broken', 'phase', 'dead'] as const;
export type MapBossState = typeof MAP_BOSS_STATES[number];
export const MAX_MARKS = 16;

export interface Mark {
  x: number;
  z: number;
  facing: number;
  /** 圓形、扇形、環形為半徑；直線為長度 */
  range: number;
  /** 扇形角度（最大 180）；null = 圓形、環形或直線 */
  arcDeg: number | null;
  /** 直線的全寬，從 (x, z) 往 facing 延伸；null = 不是直線 */
  width: number | null;
  /** 環形的安全內圈半徑；0 = 沒有 */
  inner: number;
  /** 出招後第幾秒開始預警、第幾秒落下 */
  from: number;
  at: number;
  damage: number;
}

export interface MapBossConfig {
  radius: number;
  maxHp: number;
  stagger: StaggerConfig;
  moveSpeed: number;
  turnSpeed: number;
  keepDist: number;
  introTime: number;
  phase2At: number;
  phaseTime: number;
  /** 出招後的空檔、兩招之間的間隔（第二階段再乘 phase2CooldownMul） */
  recovery: number;
  cooldown: number;
  phase2CooldownMul: number;
  /** 出手幾次後露出弱點、露出幾秒 */
  openEvery: number;
  openTime: number;
  /** 弱點沒露出時的破防值倍率 */
  closedMul: number;
}

interface Travel {
  fromX: number;
  fromZ: number;
  x: number;
  z: number;
  start: number;
  end: number;
}

const DEAD_TIME = 2.6;
/** 最後一個標記落下後，至少再留多久才離開出招狀態，讓訪客的畫面來得及播完 */
const TAIL = 0.3;

export abstract class MapBossSim<Move extends string = string> extends EnemySim {
  abstract readonly boss: MapBossKind;
  state: MapBossState = 'intro';
  /** 目前狀態已經過的時間 */
  t = 0;
  move: Move;
  phase: 1 | 2 = 1;
  marks: Mark[] = [];
  /** 各 Boss 自訂的同步數值（例如剩餘墓燈數），範圍 0～1000 */
  gauge = 0;
  protected cd = 0;
  /** 距離上次露出弱點已經出手幾次 */
  protected casts = 0;
  private fired = 0;
  private castEnd = 0;
  private travel: Travel | null = null;

  constructor(world: SimWorld, readonly cfg: MapBossConfig, readonly moves: readonly Move[], x: number, z: number) {
    super(world, 'boss', cfg.radius, cfg.stagger, cfg.maxHp, x, z);
    this.move = moves[0];
  }

  // ── 各 Boss 實作 ──

  /** 選下一招；null = 先繼續移動 */
  protected abstract chooseMove(target: PlayerSim, gap: number, off: number): Move | null;
  /** 開始出招：呼叫 mark、dash 安排攻擊。要用亂數時用 this.world.rand() */
  protected abstract startMove(move: Move, target: PlayerSim): void;
  /** 這一招做完（被破防打斷時不會呼叫） */
  protected afterMove(_move: Move): void {}
  /** 第 index 個標記落下 */
  protected onStrike(_mark: Mark, _index: number): void {}
  /** 每個邏輯步都會呼叫，dt 已扣除頓幀與緩速（只在單機與房主端） */
  protected think(_dt: number): void {}
  protected onPhase2(): void {}
  /** 這一擊的破防值倍率。訪客也會呼叫，只能依同步過的狀態計算 */
  protected staggerMul(_h: HitInfo): number {
    return this.coreOpen ? 1 : this.cfg.closedMul;
  }

  // ── 共用 ──

  get maxHp(): number {
    return this.cfg.maxHp * this.hpMul;
  }

  get alive(): boolean {
    return this.state !== 'dead';
  }

  /** 弱點露出，破防值累積較快 */
  get coreOpen(): boolean {
    return this.state === 'open' || this.state === 'broken';
  }

  protected override get chillSlow(): number {
    return T.enchants.ice.bossSlow;
  }

  protected enter(s: MapBossState): void {
    this.state = s;
    this.t = 0;
    if (s === 'cast') return;
    this.marks = [];
    this.travel = null;
  }

  protected cancelAttack(): void {
    this.marks = [];
    this.travel = null;
  }

  protected die(): void {
    this.enter('dead');
    this.world.hazards.length = 0;
    this.world.projectiles.length = 0;
  }

  /** 露出弱點 */
  protected openUp(): void {
    this.casts = 0;
    this.enter('open');
    this.world.bus.emit('coreOpen', { enemy: this.id, x: this.pos.x, z: this.pos.z });
  }

  /** 安排一次攻擊。省略的欄位：位置與朝向用自己的，at 為預警秒數（從 from 起算） */
  protected mark(m: Partial<Omit<Mark, 'at'>> & { range: number; damage: number; warn: number }): Mark {
    const { warn, ...rest } = m;
    const from = m.from ?? 0;
    const full: Mark = { x: this.pos.x, z: this.pos.z, facing: this.facing, arcDeg: null, width: null, inner: 0, ...rest, from, at: from + warn };
    if (this.marks.length >= MAX_MARKS) throw new Error(`一招最多 ${MAX_MARKS} 個標記`);
    this.marks.push(full);
    return full;
  }

  /** 出招期間在 start～end 秒之間移動到指定位置（傷害另外用 mark 安排） */
  protected dash(to: Vec2, start: number, end: number): void {
    const goal = { x: to.x, z: to.z };
    clampCircle(goal, this.world.area, this.radius);
    this.travel = { fromX: this.pos.x, fromZ: this.pos.z, ...goal, start, end };
  }

  /** 把點限制在戰鬥範圍內 */
  protected inArena(p: Vec2, pad = 0): Vec2 {
    const q = { x: p.x, z: p.z };
    clampCircle(q, this.world.area, pad);
    return q;
  }

  private begin(move: Move, tg: PlayerSim): void {
    this.move = move;
    this.marks = [];
    this.travel = null;
    this.fired = 0;
    this.atkSeq++;
    this.enter('cast');
    this.startMove(move, tg);
    this.marks.sort((a, b) => a.at - b.at);
    this.castEnd = Math.max(0.2, this.travel ? (this.travel as Travel).end : 0, ...this.marks.map((m) => m.at + TAIL));
    this.world.bus.emit('telegraph', { enemy: this.id, x: this.pos.x, z: this.pos.z, radius: 0 });
  }

  override receiveHit(h: HitInfo): HitResult {
    const mul = this.staggerMul(h);
    if (this.world.role === 'guest') return this.requestHit(h, mul);
    if (this.state === 'open' && mul > 0) this.world.bus.emit('coreHit', { enemy: this.id, x: this.pos.x, z: this.pos.z, open: true });
    return super.receiveHit({ ...h, spec: { ...h.spec, stagger: h.spec.stagger * mul } });
  }

  protected override onHit(_h: HitInfo, broke: boolean): void {
    if (broke) this.enter('broken');
  }

  update(dt: number): void {
    this.prevPos.copy(this.pos);
    this.prevFacing = this.facing;
    const ldt = this.tick(dt);
    this.t += ldt;
    this.cd -= ldt;
    const tg = selectTarget(this.pos, this.world.players, 60, T.lumi.shield.tauntRange);
    this.targetId = tg ? tg.id : null;
    if (this.alive && ldt > 0) this.think(ldt);

    switch (this.state) {
      case 'intro':
        if (tg) this.turnToward(tg.pos, ldt);
        if (this.t >= this.cfg.introTime) this.enter('stalk');
        break;
      case 'stalk':
        if (tg && ldt > 0) this.updateStalk(ldt, tg);
        break;
      case 'cast':
        this.updateCast();
        break;
      case 'recover':
        if (this.t >= this.cfg.recovery) this.enter('stalk');
        break;
      case 'open':
        if (this.t >= this.cfg.openTime) this.enter('stalk');
        break;
      case 'broken':
        if (!this.stagger.broken) {
          this.casts = 0;
          this.enter('stalk');
        }
        break;
      case 'phase':
        if (this.t >= this.cfg.phaseTime) {
          this.phase = 2;
          this.cd = 0;
          this.casts = 0;
          this.onPhase2();
          this.enter('stalk');
        }
        break;
      case 'dead':
        if (this.t >= DEAD_TIME) this.removed = true;
        break;
    }
    clampCircle(this.pos, this.world.area, this.radius);
  }

  protected turnToward(to: Vec2, dt: number): void {
    const max = this.cfg.turnSpeed * dt;
    const d = angleDiff(angleTo(this.pos, to), this.facing);
    this.facing += Math.max(-max, Math.min(max, d));
  }

  private updateStalk(dt: number, tg: PlayerSim): void {
    if (this.phase === 1 && this.hp <= this.maxHp * this.cfg.phase2At) {
      this.enter('phase');
      this.world.bus.emit('bossPhase', { enemy: this.id, x: this.pos.x, z: this.pos.z });
      return;
    }
    if (this.casts >= this.cfg.openEvery) return this.openUp();
    this.turnToward(tg.pos, dt);
    const gap = dist(this.pos, tg.pos);
    if (this.cd <= 0) {
      const move = this.chooseMove(tg, gap, Math.abs(angleDiff(angleTo(this.pos, tg.pos), this.facing)));
      if (move) return this.begin(move, tg);
    }
    if (gap <= this.cfg.keepDist) return;
    const f = facingVec(this.facing);
    this.pos.x += f.x * this.cfg.moveSpeed * dt;
    this.pos.z += f.z * this.cfg.moveSpeed * dt;
  }

  private updateCast(): void {
    const v = this.travel;
    if (v) {
      const u = Math.max(0, Math.min(1, (this.t - v.start) / Math.max(0.01, v.end - v.start)));
      this.pos.x = v.fromX + (v.x - v.fromX) * u;
      this.pos.z = v.fromZ + (v.z - v.fromZ) * u;
    }
    while (this.state === 'cast' && this.fired < this.marks.length && this.t >= this.marks[this.fired].at) {
      const i = this.fired++;
      this.strike(this.marks[i], i);
    }
    if (this.state !== 'cast' || this.t < this.castEnd) return;
    this.casts++;
    this.cd = this.cfg.cooldown * (this.phase === 2 ? this.cfg.phase2CooldownMul : 1);
    this.enter('recover');
    this.afterMove(this.move);
  }

  private strike(m: Mark, index: number): void {
    const { bus } = this.world;
    const at = { enemy: this.id, x: m.x, z: m.z };
    if (m.arcDeg !== null) bus.emit('bossSweep', { ...at, facing: m.facing, range: m.range, side: index % 2 ? -1 : 1 });
    else if (m.width !== null) {
      // 直線本身的特效由各 Boss 的畫面負責。同時落下的一整波只播一次音效與震動
      const prev = this.marks[index - 1];
      if (!prev || prev.width === null || prev.at !== m.at) {
        bus.emit('enemyStrike', { enemy: this.id, x: this.pos.x, z: this.pos.z, radius: this.radius });
      }
    } else bus.emit('enemyStrike', { ...at, radius: m.range });
    this.world.attackArea({
      x: m.x, z: m.z, facing: m.facing, range: m.range, arcDeg: m.arcDeg, width: m.width, inner: m.inner, damage: m.damage, fromX: m.x, fromZ: m.z,
    });
    this.onStrike(m, index);
  }

  snap(): MapBossSnap {
    return {
      ...this.snapCommon(), kind: 'boss', boss: this.boss, state: this.state, t: this.t, move: this.move, phase: this.phase, gauge: this.gauge,
      marks: this.marks.map((m) => ({ ...m })),
    };
  }

  load(b: Blend<MapBossSnap>, dt: number): void {
    this.loadCommon(b, dt);
    this.state = b.now.state;
    this.t = blendT(b);
    if (this.moves.includes(b.now.move as Move)) this.move = b.now.move as Move;
    this.phase = b.now.phase;
    this.gauge = b.now.gauge;
    this.marks = b.now.marks;
  }
}
