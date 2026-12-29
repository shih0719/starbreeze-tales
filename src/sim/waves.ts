import { T, type MobGroup } from '../tuning';
import type { MobKind } from './enemy';
import type { SimWorld } from './world';

// 雜兵戰的波次流程：清空場上敵人 → 短暫休息 → 下一波 → 全部清完後回到木樁訓練。

export type WavePhase = 'off' | 'rest' | 'fight' | 'done';

export class WaveDirector {
  phase: WavePhase = 'off';
  /** 目前波數（從 0 起算） */
  index = 0;
  private t = 0;

  constructor(private readonly world: SimWorld) {}

  get active(): boolean {
    return this.phase !== 'off';
  }

  get total(): number {
    return T.waves.list.length;
  }

  get remaining(): number {
    return this.world.enemies.filter((e) => e.alive).length;
  }

  start(): void {
    if (this.world.forest.active) return;
    this.world.leaveTrial();
    this.world.clearEnemies();
    this.index = 0;
    this.phase = 'rest';
    this.t = 0;
  }

  /** 結束雜兵戰，回到木樁訓練 */
  stop(): void {
    this.world.startTraining();
  }

  update(dt: number): void {
    if (this.phase === 'off') return;
    this.t += dt;
    if (this.phase === 'rest' && this.t >= T.waves.restTime) this.spawn();
    else if (this.phase === 'fight' && this.remaining === 0) {
      this.t = 0;
      const last = this.index >= this.total - 1;
      this.world.bus.emit('waveClear', { index: this.index, total: this.total, last });
      if (last) this.phase = 'done';
      else {
        this.index++;
        this.phase = 'rest';
      }
    } else if (this.phase === 'done' && this.t >= T.waves.doneTime) this.stop();
  }

  private spawn(): void {
    this.phase = 'fight';
    this.t = 0;
    spawnGroups(this.world, T.waves.list[this.index]);
    this.world.bus.emit('waveStart', { index: this.index, total: this.total });
  }
}

/** 一群雜兵圍成一圈出現，起始角度隨機 */
export function spawnGroups(world: SimWorld, groups: readonly MobGroup[]): void {
  const kinds = groups.flatMap((g) => Array<MobKind>(g.count).fill(g.kind));
  const base = world.rand() * Math.PI * 2;
  kinds.forEach((kind, i) => {
    const a = base + (i / kinds.length) * Math.PI * 2;
    world.addMobAwayFromPlayers(kind, Math.cos(a), Math.sin(a));
  });
}

/** 從 (dx, dz) 方向上找一個離所有玩家夠遠的出生點；都不夠遠時取最遠的 */
export function spawnPoint(world: SimWorld, dx: number, dz: number): { x: number; z: number } {
  let best = { x: 0, z: 0 };
  let bestGap = -1;
  const a0 = Math.atan2(dz, dx);
  for (let i = 0; i < 8; i++) {
    // 由原方向開始往兩側找
    const a = a0 + Math.ceil(i / 2) * (i % 2 ? 1 : -1) * 0.5;
    const r = world.area.r * 0.68;
    const p = { x: world.area.x + Math.cos(a) * r, z: world.area.z + Math.sin(a) * r };
    const gap = Math.min(...world.players.map((pl) => Math.hypot(pl.pos.x - p.x, pl.pos.z - p.z)));
    if (gap >= T.waves.minSpawnGap) return p;
    if (gap > bestGap) {
      bestGap = gap;
      best = p;
    }
  }
  return best;
}
