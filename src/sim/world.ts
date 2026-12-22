import { EventBus } from './events';
import { PlayerSim } from './player';
import { LumiSim } from './lumi';
import { DummySim } from './dummy';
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
  weaponSelect: number | null;
  weaponCycle: -1 | 0 | 1;
  lumiSelect: number | null;
  lumiCycle: boolean;
}

export const NO_INPUT: Readonly<PlayerInput> = {
  mx: 0,
  mz: 0,
  attack: false,
  heavy: false,
  heavyDown: false,
  dodge: false,
  link: false,
  weaponSelect: null,
  weaponCycle: 0,
  lumiSelect: null,
  lumiCycle: false,
};

export const SIM_DT = 1 / 60;

export class SimWorld {
  readonly bus = new EventBus();
  readonly players: PlayerSim[] = [];
  readonly lumis: LumiSim[] = [];
  readonly enemies: DummySim[] = [];
  time = 0;

  /** 玩家攻擊可以命中的對象 */
  get targets(): readonly Hittable[] {
    return this.enemies;
  }

  addPlayer(id: string): PlayerSim {
    const p = new PlayerSim(this, id);
    const lumi = new LumiSim(this, p);
    p.damageFilter = (dmg) => lumi.filterDamage(dmg);
    this.players.push(p);
    this.lumis.push(lumi);
    return p;
  }

  lumiOf(p: PlayerSim): LumiSim {
    return this.lumis.find((l) => l.owner === p)!;
  }

  addDummy(x: number, z: number, attacker = true): DummySim {
    const d = new DummySim(this, x, z, attacker);
    this.enemies.push(d);
    return d;
  }

  removeEnemy(e: DummySim): void {
    const i = this.enemies.indexOf(e);
    if (i >= 0) this.enemies.splice(i, 1);
  }

  /** 推進一個邏輯步；inputs 依玩家 id 提供輸入 */
  step(dt: number, inputs: (playerId: string) => PlayerInput): void {
    this.time += dt;
    for (const p of this.players) p.update(dt, inputs(p.id));
    for (const l of this.lumis) l.update(dt, inputs(l.owner.id));
    for (const e of this.enemies) e.update(dt);
  }
}
