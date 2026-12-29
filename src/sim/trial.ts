import { T, makeAttack } from '../tuning';
import { angleDiff, dist, type Vec2 } from '../combat/shapes';
import { confineHarbor, PIER, ROAMS as PORT_ROAMS, PORT_ROOMS, portCheckpoint, WELLS, WINCH } from './harbor';
import { approach, arcOpen, confineOrbit, CORE, LANDING, SPRINGS, stationAt, STATIONS, STATION_SPOTS, ENTRY_SPOT, lit } from './orbit';
import { LampSim } from './lamp';
import { PickupSim, type PickupKind } from './pickup';
import { spawnGroups } from './waves';
import type { MobKind } from './enemy';
import { confineDungeon, generateDungeon, GUARD_HALLS, type Dungeon } from './dungeon';
import {
  CHECKPOINTS, FLOWERS, HUB_START, LAMPS, PLATES, ROOM_A, ROOM_B, ROOM_BOSS,
  ROAMS as WIND_ROAMS, carryByHub, clampCircle, confineToMap, inCircle, onHub, type Circle,
} from './trialMap';
import { blendNum, type Blend, type TrialSnap } from './snap';
import type { SimWorld } from './world';

// 風車殘響之間：第一戰 → 風向機關轉動浮橋 → 星燈之間 → Boss
// 沉星地宮：三段分岔與守衛廳 → Boss。
// 星環天文台：自由點亮三座星台 → 回到中央星盤迎戰 Boss。
// 倒下後從目前區域的起點重試，總時間繼續累計。

export type TrialPhase = 'off' | 'explore' | 'fight' | 'boss' | 'loot' | 'down' | 'failed' | 'result';
export const TRIAL_KINDS = ['wind', 'dungeon', 'orbit', 'harbor'] as const;
export type TrialKind = typeof TRIAL_KINDS[number];
export const trialName = (kind: TrialKind) => kind === 'wind' ? T.trial.name : T.trial[kind].name;

/** 風車試煉的進度與重試點。地宮用 0～4 表示守衛廳，5 是 Boss。 */
export const STAGE = { entrance: 0, wind: 1, lamps: 2, boss: 3 } as const;

export interface TrialResult {
  time: number;
  retries: number;
  /** 通關 / 沒有重試 / 時間內完成 */
  stars: [boolean, boolean, boolean];
  dust: number;
  /** 星等加成的星塵，已包含在 dust 內 */
  bonus: number;
  gears: number;
}

export class TrialSim {
  phase: TrialPhase = 'off';
  stage = 0;
  /** 遊玩時間（不含倒下與選單） */
  time = 0;
  retries = 0;
  dust = 0;
  gears = 0;
  result: TrialResult | null = null;
  dungeon: Dungeon | null = null;
  /** 由低至高三個位元分別記錄西、北、東星台。null 表示其他地圖。 */
  orbitMask: number | null = null;
  /** 赤帆斷港的絞盤啟動後保持到本局結束，其他地圖為 null。 */
  winch: boolean | null = null;
  /** 已經冒出來的批次（位元），以及上次過關時的紀錄 */
  private roamed = 0;
  private roamedSaved = 0;
  private checkpoint: Vec2 | null = null;

  hubAngle = HUB_START;
  prevHubAngle = HUB_START;
  private hubFrom = HUB_START;
  private hubTo = HUB_START;
  private hubT = 0;
  readonly plateDown = PLATES.map(() => false);
  readonly flowerUsed = FLOWERS.map(() => false);
  readonly lamps: LampSim[];
  readonly pickups: PickupSim[] = [];
  /** 戰鬥中把玩家關在這個範圍 */
  lock: Circle | null = null;

  private t = 0;
  private wave = 0;
  private resting = false;
  private savedDust = 0;
  /** 全員倒下已經過了幾秒 */
  private wipedT = 0;

  constructor(private readonly world: SimWorld) {
    this.lamps = LAMPS.map((p, i) => new LampSim(world, i, p.x, p.z));
    world.bus.on('trialBank', () => {
      // 房主宣布帶回獎勵後，訪客不能在斷線時再領一次
      if (world.role === 'guest') this.savedDust = 0;
    });
    world.bus.on('kill', (e) => {
      // 訪客收到的擊破只用來播特效，掉落與流程由房主決定
      if (world.role === 'guest') return;
      if (this.phase === 'boss' && e.kind === 'boss') {
        this.drop('dust', T.trial.dust.boss, 2, e);
        this.drop('gear', 1, 1, e);
        this.enter('loot');
      }
    });
  }

  get active(): boolean {
    return this.phase !== 'off';
  }

  get kind(): TrialKind {
    if (this.winch !== null) return 'harbor';
    return this.orbitMask !== null ? 'orbit' : this.dungeon ? 'dungeon' : 'wind';
  }

  get turning(): boolean {
    return this.hubFrom !== this.hubTo;
  }

  /** 風向機關可以踩：第一戰結束後才會啟動 */
  get platesActive(): boolean {
    return this.kind === 'wind' && this.stage >= STAGE.wind && this.phase === 'explore';
  }

  /** Boss 那一區的進度值；地宮的守衛廳比較多 */
  get bossStage(): number {
    return this.dungeon ? GUARD_HALLS : STAGE.boss;
  }

  /** 這張圖全部的冒怪批次；open = 目前走近會觸發 */
  get roams(): { stage: number; open: boolean; spots: Vec2[] }[] {
    const mask = this.orbitMask;
    if (mask !== null) {
      return [{ stage: 0, open: true, spots: [ENTRY_SPOT] },
        ...STATION_SPOTS.map((spots, i) => ({ stage: 0, open: !lit(mask, i), spots }))];
    }
    const list = this.dungeon
      ? this.dungeon.roams.flatMap((batches, stage) => batches.map(spots => ({ stage, spots })))
      : this.winch !== null ? PORT_ROAMS : WIND_ROAMS;
    return list.map(r => ({ ...r, open: r.stage === this.stage }));
  }

  get gateOpen(): boolean {
    return this.stage >= this.bossStage && this.winch !== false;
  }

  get litLamps(): number {
    return this.lamps.filter((l) => l.lit).length;
  }

  /** 星燈只在星燈之間的戰鬥中可以點 */
  get activeLamps(): readonly LampSim[] {
    return this.kind === 'wind' && this.phase === 'fight' && this.stage === STAGE.lamps ? this.lamps : [];
  }

  flowerReady(i: number): boolean {
    if (this.winch !== null) return this.stage > i && !this.flowerUsed[i];
    if (this.orbitMask !== null) return !this.flowerUsed[i] && arcOpen(this.orbitMask, i);
    return !this.flowerUsed[i] && (!!this.dungeon || i === 0 || this.gateOpen);
  }

  private enter(p: TrialPhase): void {
    this.phase = p;
    this.t = 0;
  }

  // ───────────────────────── 開始 / 重試 / 離開 ─────────────────────────

  /** 把已經通過的區域拿到的星塵帶回去（離開或從頭開始時） */
  private bankSaved(): void {
    if (this.savedDust > 0) this.world.bus.emit('trialBank', { dust: this.savedDust, gears: 0 });
    this.savedDust = 0;
  }

  start(kind: TrialKind = 'wind'): void {
    if (this.world.forest.active) return;
    this.bankSaved();
    this.world.waves.phase = 'off';
    this.dungeon = kind === 'dungeon' ? generateDungeon(Math.floor(this.world.rand() * 0x1000000)) : null;
    this.orbitMask = kind === 'orbit' ? 0 : null;
    this.winch = kind === 'harbor' ? false : null;
    this.checkpoint = kind === 'harbor' ? PIER : kind === 'orbit' ? LANDING : this.dungeon?.start ?? null;
    this.stage = STAGE.entrance;
    this.time = this.retries = this.dust = this.gears = this.savedDust = 0;
    this.result = null;
    this.roamed = this.roamedSaved = 0;
    this.hubAngle = this.prevHubAngle = this.hubFrom = this.hubTo = HUB_START;
    this.hubT = 0;
    this.flowerUsed.length = this.springs.length;
    this.flowerUsed.fill(false);
    for (const l of this.lamps) l.reset();
    this.respawn();
    this.world.bus.emit('trialStart', { kind });
  }

  /** 從目前區域的起點重來 */
  retry(): void {
    if (!this.active || this.phase === 'result' || this.phase === 'loot') return;
    this.retries++;
    // 在路上倒下：過關後冒過的怪重新出現。在戰場內倒下則不重冒
    if (!this.lock) this.roamed = this.roamedSaved;
    this.dust = this.savedDust;
    if (this.kind === 'wind' && this.stage === STAGE.lamps) for (const l of this.lamps) l.reset();
    this.respawn();
  }

  private respawn(): void {
    this.world.clearEnemies();
    this.pickups.length = 0;
    this.plateDown.fill(false);
    this.lock = null;
    this.wipedT = 0;
    this.enter('explore');
    const c = this.checkpoint ?? CHECKPOINTS[this.stage];
    this.world.placePlayers(c.x, c.z);
  }

  /** 只清掉試煉自己的狀態，場地由 SimWorld 復原 */
  stop(): void {
    this.bankSaved();
    this.enter('off');
    this.dungeon = null;
    this.orbitMask = null;
    this.winch = null;
    this.checkpoint = null;
    this.lock = null;
    this.pickups.length = 0;
  }

  // ───────────────────────── 場地 ─────────────────────────

  /** 把玩家限制在可走的範圍內 */
  confine(p: Vec2): void {
    if (this.lock) clampCircle(p, this.lock);
    else if (this.winch !== null) confineHarbor(p, this.stage, this.winch);
    else if (this.orbitMask !== null) confineOrbit(p, this.orbitMask);
    else if (this.dungeon) confineDungeon(p, this.dungeon, this.stage);
    else confineToMap(p, this.hubAngle, this.gateOpen);
  }

  private updateHub(dt: number): void {
    this.prevHubAngle = this.hubAngle;
    if (!this.turning) return;
    this.hubT = Math.min(1, this.hubT + dt / T.trial.turnTime);
    const u = this.hubT;
    const next = this.hubFrom + (this.hubTo - this.hubFrom) * u * u * (3 - 2 * u);
    this.carry(next);
    this.hubAngle = next;
    if (u >= 1) {
      this.hubAngle = this.hubTo = angleDiff(this.hubTo, 0);
      this.prevHubAngle = this.hubFrom = this.hubTo;
    }
  }

  /** 浮橋轉到 next 時，帶著站在上面的玩家。隊友由他自己的電腦帶動 */
  private carry(next: number): void {
    for (const p of this.world.victims) {
      if (!onHub(p.pos, this.hubAngle)) continue;
      carryByHub(p.pos, this.hubAngle, next);
      p.facing += angleDiff(next, this.hubAngle);
    }
  }

  private updatePlates(): void {
    PLATES.forEach((c, i) => {
      const down = this.platesActive && this.world.players.some((p) => p.alive && inCircle(p.pos, c));
      // 轉動途中踩上去不算，要等停下來再踩一次
      if (down && !this.plateDown[i] && !this.turning) {
        this.hubFrom = this.hubAngle;
        this.hubTo = this.hubAngle + Math.PI / 2;
        this.hubT = 0;
        this.world.bus.emit('windPlate', { index: i, x: c.x, z: c.z });
      }
      this.plateDown[i] = down;
    });
  }

  private get springs(): readonly Circle[] {
    if (this.winch !== null) return WELLS;
    return this.orbitMask !== null ? SPRINGS : this.dungeon?.springs ?? FLOWERS;
  }

  private updateFlowers(): void {
    this.springs.forEach((c, i) => {
      if (!this.flowerReady(i)) return;
      for (const p of this.world.players) {
        if (!p.alive || p.hp >= p.maxHp || !inCircle(p.pos, c, p.radius)) continue;
        this.flowerUsed[i] = true;
        this.world.bus.emit('heal', { actor: p.id, x: p.pos.x, z: p.pos.z, amount: p.heal(T.trial.flowerHeal) });
        return;
      }
    });
  }

  // ───────────────────────── 獎勵 ─────────────────────────

  private drop(kind: PickupKind, total: number, each: number, at: Vec2): void {
    for (let left = total; left > 0; left -= each) {
      const a = this.world.rand() * Math.PI * 2;
      const k = 0.4 + this.world.rand() * 0.6;
      this.pickups.push(new PickupSim(this.world, kind, Math.min(each, left), at.x, at.z, Math.cos(a) * k, Math.sin(a) * k));
    }
  }

  private updatePickups(dt: number): void {
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const p = this.pickups[i];
      if (p.update(dt)) {
        if (p.kind === 'dust') this.dust += p.amount;
        else this.gears += p.amount;
        this.world.bus.emit('pickup', { kind: p.kind, amount: p.amount, x: p.pos.x, z: p.pos.z });
      }
      if (p.removed) this.pickups.splice(i, 1);
    }
  }

  private finish(): void {
    const stars: TrialResult['stars'] = [true, this.retries === 0, this.time <= T.trial.parTime];
    const bonus = stars.filter(Boolean).length * T.trial.starBonus;
    this.dust += bonus;
    this.result = { time: this.time, retries: this.retries, stars, dust: this.dust, bonus, gears: this.gears };
    this.enter('result');
    this.savedDust = 0;
    this.world.bus.emit('trialBank', { dust: this.dust, gears: this.gears });
    this.world.bus.emit('trialClear', { time: this.time, stars: stars.filter(Boolean).length });
  }

  // ───────────────────────── 流程 ─────────────────────────

  get nextRoom(): Circle {
    if (this.winch !== null) return PORT_ROOMS[this.stage];
    const mask = this.orbitMask;
    if (mask !== null) return this.lock ?? STATIONS.find((_, i) => !lit(mask, i)) ?? CORE;
    if (this.dungeon) return this.dungeon.rooms[this.stage];
    if (this.stage === STAGE.entrance) return ROOM_A;
    return this.stage === STAGE.boss ? ROOM_BOSS : ROOM_B;
  }

  insideRoom(p: Vec2): boolean {
    if (this.orbitMask !== null && !this.gateOpen) return stationAt(p, this.orbitMask) >= 0;
    return inCircle(p, this.nextRoom, this.kind === 'wind' && this.stage === STAGE.boss ? -3 : -2);
  }

  private closeRoom(room: Circle): void {
    this.lock = room;
    // 地宮倒下後在這間門外重試，不用重走剛才的岔路。
    if (this.winch !== null) this.checkpoint = portCheckpoint(this.stage);
    if (this.dungeon) this.checkpoint = { x: room.x, z: room.z + room.r + 3 };
    if (this.orbitMask !== null) this.checkpoint = room === CORE ? { x: 0, z: CORE.r + 3 } : approach(room);
    this.world.area = room;
    this.wave = 0;
    this.resting = true;
    this.world.bus.emit('roomLock', { x: room.x, z: room.z, r: room.r });
  }

  /** 走近冒怪點就在路上生怪；不封路，也不必清完 */
  private updateRoams(): void {
    const { roamRange, roamRing, roam } = T.trial;
    this.roams.forEach(({ open, spots }, batch) => {
      if (!open || this.roamed & (1 << batch)) return;
      const at = spots.find(c => this.world.players.some(p => p.alive && dist(p.pos, c) <= roamRange));
      if (!at) return;
      this.roamed |= 1 << batch;
      const kinds = roam.flatMap(g => Array<MobKind>(g.count).fill(g.kind));
      const base = this.world.rand() * Math.PI * 2;
      kinds.forEach((kind, i) => {
        const a = base + (i / kinds.length) * Math.PI * 2;
        const p = { x: at.x + Math.cos(a) * roamRing, z: at.z + Math.sin(a) * roamRing };
        this.confine(p);
        this.world.addMob(kind, p.x, p.z);
      });
    });
  }

  private advance(stage: number): void {
    if (this.kind !== 'wind') this.checkpoint = this.lock;
    if (this.orbitMask !== null) this.orbitMask |= 1 << this.stationIndex;
    this.lock = null;
    this.stage = stage;
    this.roamedSaved = this.roamed;
    // 還在飛的星塵也算這一區拿到的
    this.savedDust = this.dust + this.pickups.reduce((n, p) => n + (p.kind === 'dust' ? p.amount : 0), 0);
    this.enter('explore');
    this.world.bus.emit('roomClear', { stage, kind: this.kind });
  }

  private updateExplore(): void {
    // 可以分頭走。所有人都活著且走進房間內側才鎖門。
    const ps = this.world.players;
    if (this.winch === false && this.stage >= 2) {
      if (ps.some(p => p.alive && inCircle(p.pos, WINCH))) {
        this.winch = true;
        this.world.bus.emit('portWinch', { x: WINCH.x, z: WINCH.z });
      } else if (this.stage === STAGE.boss) return;
    }
    if (!ps.length || !ps.every(p => p.alive)) return;
    this.updateRoams();
    let room = this.nextRoom;
    if (this.orbitMask !== null && !this.gateOpen) {
      const i = stationAt(ps[0].pos, this.orbitMask);
      if (i < 0 || !ps.every(p => inCircle(p.pos, STATIONS[i], -2))) return;
      room = STATIONS[i];
    } else if (!ps.every(p => this.insideRoom(p.pos))) return;
    if (this.kind === 'wind' && this.stage === STAGE.wind) this.stage = STAGE.lamps;
    if (this.stage === this.bossStage) {
      this.closeRoom(room);
      this.world.spawnTrialBoss();
      this.enter('boss');
    } else {
      this.enter('fight');
      this.closeRoom(room);
    }
  }

  /** 房主鎖定的星台由實際進入的房間決定，與通關順序無關。 */
  private get stationIndex(): number {
    return STATIONS.findIndex(room => room === this.lock);
  }

  private updateFight(dt: number): void {
    const lampRoom = this.kind === 'wind' && this.stage === STAGE.lamps;
    if (lampRoom) this.updateLamps(dt);
    const waves = this.winch !== null ? T.trial.harbor.waves[this.stage]
      : this.orbitMask !== null ? T.trial.orbit.waves[this.stationIndex]
      : this.dungeon ? T.trial.dungeon.guards[this.stage] : lampRoom ? T.trial.roomB : T.trial.roomA;
    if (this.resting) {
      if (this.t < T.trial.restTime) return;
      this.resting = false;
      spawnGroups(this.world, waves[this.wave]);
      return;
    }
    const alive = this.world.enemies.filter((e) => e.alive).length;
    if (this.wave < waves.length - 1) {
      if (alive > T.trial.reinforceAt) return;
      this.wave++;
      this.resting = true;
      this.t = 0;
      return;
    }
    if (alive > 0) return;
    // 星燈之間要等三燈全亮才算清完
    if (lampRoom && !this.lamps.every((l) => l.fixed)) return;
    this.drop('dust', T.trial.hallDust[this.kind], 1, this.lock!);
    this.advance(this.stage + 1);
  }

  private updateLamps(dt: number): void {
    if (this.lamps[0].fixed) return;
    for (const l of this.lamps) l.update(dt);
    if (!this.lamps.every((l) => l.lit)) return;
    for (const l of this.lamps) l.fixed = true;
    this.world.bus.emit('lampsDone', { x: ROOM_B.x, z: ROOM_B.z, r: ROOM_B.r });
    // 星光震盪：場上的敵人全部星碎
    const spec = makeAttack({ name: '星光震盪', damage: 0, stagger: 9999, hitstop: 0, knockback: 0 });
    for (const e of this.world.enemies) {
      if (e.alive && !e.broken) e.receiveHit({ spec, dirX: 0, dirZ: 0, heavy: false, breakBonus: 1, breakExtend: 0 });
    }
  }

  snap(): TrialSnap {
    return {
      winch: this.winch,
      orbitMask: this.orbitMask,
      dungeonSeed: this.dungeon?.seed ?? null,
      phase: this.phase, stage: this.stage, time: this.time, retries: this.retries, dust: this.dust, saved: this.savedDust, gears: this.gears, hub: this.hubAngle, turning: this.turning,
      plates: [...this.plateDown], flowers: [...this.flowerUsed], lamps: this.lamps.map((l) => ({ burn: l.burn, fixed: l.fixed })),
      lock: this.lock && { x: this.lock.x, z: this.lock.z, r: this.lock.r },
    };
  }

  /** 訪客端：套用房主的進度與場地狀態 */
  load(b: Blend<TrialSnap>): void {
    const { now, next, u } = b;
    if ((this.dungeon?.seed ?? null) !== now.dungeonSeed) {
      this.dungeon = now.dungeonSeed === null ? null : generateDungeon(now.dungeonSeed);
    }
    this.winch = now.winch;
    this.orbitMask = now.orbitMask;
    this.phase = now.phase;
    this.stage = now.stage;
    this.time = blendNum(b, (s) => s.time);
    this.retries = now.retries;
    this.dust = now.dust;
    this.savedDust = now.saved;
    this.gears = now.gears;
    now.plates.forEach((v, i) => (this.plateDown[i] = v));
    this.flowerUsed.length = now.flowers.length;
    now.flowers.forEach((v, i) => (this.flowerUsed[i] = v));
    now.lamps.forEach((l, i) => Object.assign(this.lamps[i], l));
    this.lock = now.lock;
    const hub = now.hub + (next ? angleDiff(next.hub, now.hub) * u : 0);
    const turn = angleDiff(hub, this.hubAngle);
    if (now.turning && turn !== 0) this.carry(hub);
    this.hubAngle = hub;
    this.prevHubAngle = hub - turn;
    this.hubFrom = hub;
    this.hubTo = now.turning ? hub + 1 : hub;
  }

  update(dt: number): void {
    if (this.phase === 'off' || this.phase === 'failed' || this.phase === 'result') return;
    this.t += dt;
    if (this.kind === 'wind') {
      this.updateHub(dt);
      this.updatePlates();
    }
    this.updateFlowers();
    this.updatePickups(dt);

    const playing = this.phase === 'explore' || this.phase === 'fight' || this.phase === 'boss';
    if (playing) {
      this.time += dt;
      if (this.world.players.every((p) => !p.alive)) {
        this.wipedT += dt;
        // 連線時多等一下：隊友可能剛扶起人，訊息還在路上
        if (this.world.role === 'solo' || this.world.players.length < 2 || this.wipedT >= T.coop.failGrace) {
          this.enter('down');
          return;
        }
      } else this.wipedT = 0;
    }
    switch (this.phase) {
      case 'explore':
        this.updateExplore();
        break;
      case 'fight':
        this.updateFight(dt);
        break;
      case 'loot':
        if (this.t >= T.trial.lootTime && this.pickups.length === 0) this.finish();
        break;
      case 'down':
        if (this.t >= T.trial.downTime) {
          this.enter('failed');
          this.world.bus.emit('trialFail', { stage: this.stage });
        }
        break;
    }
  }
}
