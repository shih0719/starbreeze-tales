import { BossSim } from '../sim/boss';
import { createMapBoss } from '../sim/bosses';
import { MapBossSim } from '../sim/bosses/mapBoss';
import { DummySim } from '../sim/dummy';
import type { EnemySim } from '../sim/enemy';
import { MobSim } from '../sim/mob';
import { PickupSim } from '../sim/pickup';
import { ProjectileSim } from '../sim/projectile';
import { WhirlwindSim } from '../sim/whirlwind';
import type { Blend, BossSnap, DummySnap, EnemySnap, MapBossSnap, MobSnap, WorldSnap } from '../sim/snap';
import type { SimWorld } from '../sim/world';

// 訪客端的世界複本：照房主的快照建立、更新、移除敵人與場地物件。

interface Item {
  id: number;
}

/** 在下一份快照裡找同一個物件，組成它自己的前後狀態 */
function blendOf<S extends Item>(b: Blend<WorldSnap>, now: S, next: readonly Item[] | undefined): Blend<S> {
  const n = (next?.find((x) => x.id === now.id) as S | undefined) ?? null;
  return { now, next: n, u: b.u, age: b.age };
}

export class Replica {
  private readonly enemies = new Map<number, EnemySim>();
  private readonly shots = new Map<number, ProjectileSim>();
  private readonly winds = new Map<number, WhirlwindSim>();
  private readonly pickups = new Map<number, PickupSim>();

  constructor(
    private readonly world: SimWorld,
    /** 有新的隊友出現 */
    private readonly onMate: (id: string) => void,
  ) {}

  clear(): void {
    this.world.clearEnemies();
    this.world.trial.pickups.length = 0;
    for (const m of [this.enemies, this.shots, this.winds, this.pickups]) m.clear();
  }

  apply(b: Blend<WorldSnap>, dt: number, me: string): void {
    const { world } = this;
    const { now, next } = b;
    world.trial.load({ ...b, now: now.trial, next: next?.trial ?? null });
    world.enemyHp = now.enemyHp;
    world.waves.phase = now.wave.phase;
    world.waves.index = now.wave.index;

    this.sync(this.enemies, now.enemies, world.enemies, (s) => this.makeEnemy(s), (sim, s) => loadEnemy(sim, blendOf(b, s, next?.enemies), dt));
    world.boss = world.enemies.find((e): e is BossSim | MapBossSim => e instanceof BossSim || e instanceof MapBossSim) ?? null;
    this.sync(this.shots, now.shots, world.projectiles, (s) => new ProjectileSim(world, s.id, s.x, s.z, { x: s.dx, z: s.dz }, 0, s.r, s.damage, s.arrow), (sim, s) => sim.load(blendOf(b, s, next?.shots)));
    this.sync(this.winds, now.winds, world.hazards, (s) => new WhirlwindSim(world, s.x, s.z, 0), (sim, s) => sim.load(blendOf(b, s, next?.winds)));
    this.sync(this.pickups, now.pickups, world.trial.pickups, (s) => new PickupSim(world, s.kind, 0, s.x, s.z, 0, 0), (sim, s) => sim.load(blendOf(b, s, next?.pickups)));
    this.applyMates(b, me);
  }

  private applyMates(b: Blend<WorldSnap>, me: string): void {
    const { players } = b.now;
    for (const p of [...this.world.players]) if (p.id !== me && !players.some((s) => s.id === p.id)) this.world.removePlayer(p.id);
    for (const s of players) {
      if (s.id === me) continue;
      let sim = this.world.players.find((p) => p.id === s.id);
      if (!sim) {
        sim = this.world.addPlayer(s.id);
        sim.remote = true;
        this.onMate(s.id);
        sim.pos.set(s.x, 0, s.z);
      }
      sim.load({ now: s, next: b.next?.players.find((n) => n.id === s.id) ?? null, u: b.u, age: b.age });
    }
  }

  /**
   * 讓清單與快照一致。自己剛打掉的物件（removed）在快照跟上之前不會重新出現，
   * 因為對照表會留到房主也移除為止。
   */
  private sync<S extends Item & { x: number; z: number }, M extends { id: number; removed: boolean; pos: { x: number; z: number } }>(
    known: Map<number, M>, snaps: readonly S[], out: M[], make: (s: S) => M, load: (sim: M, s: S) => void,
  ): void {
    const ids = new Set(snaps.map((s) => s.id));
    for (const id of known.keys()) if (!ids.has(id)) known.delete(id);
    out.length = 0;
    for (const s of snaps) {
      let sim = known.get(s.id);
      if (!sim) {
        sim = make(s);
        sim.id = s.id;
        known.set(s.id, sim);
      }
      if (sim.removed) continue;
      load(sim, s);
      out.push(sim);
    }
  }

  private makeEnemy(s: EnemySnap): EnemySim {
    if (s.kind === 'boss') return s.boss === 'wind' ? new BossSim(this.world, s.x, s.z) : createMapBoss(this.world, s.boss, s.x, s.z);
    if (s.kind === 'dummy') return new DummySim(this.world, s.x, s.z);
    return new MobSim(this.world, s.kind, s.x, s.z);
  }
}

function loadEnemy(sim: EnemySim, b: Blend<EnemySnap>, dt: number): void {
  if (sim instanceof BossSim) sim.load(b as Blend<BossSnap>, dt);
  else if (sim instanceof MapBossSim) sim.load(b as Blend<MapBossSnap>, dt);
  else if (sim instanceof MobSim) sim.load(b as Blend<MobSnap>, dt);
  else if (sim instanceof DummySim) sim.load(b as Blend<DummySnap>, dt);
}
