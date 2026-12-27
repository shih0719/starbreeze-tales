# 沉星地宮一打多 Implementation Plan

> 執行後使用者要求改短地圖、以路上冒怪取代伏兵廣場。本計畫是初版紀錄，現況以設計文件為準。

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 沉星地宮加到五段、路上有伏兵、雜兵 100 隻且血薄。

**Architecture:** 地圖仍由 `generateDungeon(seed)` 生成，多回傳每段兩個伏兵廣場。伏兵沿用 `TrialSim` 的 `fight` 階段與 `lock` 圓形封鎖，只多一個 `ambushCleared` 狀態。地宮專屬數值放在 `T.trial.dungeon`。

**Tech Stack:** TypeScript、Three.js、Vite、Vitest。

設計文件：[2026-12-27-dungeon-horde-design.md](../specs/2026-12-27-dungeon-horde-design.md)

## Global Constraints

- 所有指令在 worktree 根目錄執行。路徑相對於根目錄。
- 玩法只在 `src/sim/` 結算。
- 其他三個副本與訓練場的血量、掉落、波次不變。
- 不主動截圖或目視驗收（`AGENTS.md`）。畫面項目列為待使用者驗收。
- 註解與介面文字用繁體中文。
- 開工前先跑 `npm test`，記下原本就失敗的項目。

---

### Task 1: 地圖加到五段，守衛廳各兩波

**Files:**
- Modify: `src/sim/dungeon.ts`, `src/sim/trial.ts`, `src/tuning.ts`（`trial.dungeon`）
- Modify: `src/net/snapCheck.ts:49`, `src/net/events.ts:77,86`, `src/net/protocol.ts:15`
- Modify: `src/main.ts`（地宮提示）, `src/ui/hud.ts:163`, `src/view/presentation.ts:341`, `src/world/dungeon.ts`
- Test: `src/sim/dungeon.test.ts`, `src/sim/bosses/mapBoss.test.ts:31`, `src/net/session.test.ts`

**Interfaces:**
- Produces: `GUARD_HALLS = 5`、`AMBUSH_R = 9`、`Dungeon.ambushes: [Circle, Circle][]`（依序西、東，長度 5）、`TrialSim.bossStage: number`、`T.trial.dungeon.guards: MobGroup[][][]`、`T.trial.dungeon.ambushes: MobGroup[][]`

- [ ] **Step 1: 改測試**

`src/sim/dungeon.test.ts`：import 改成

```ts
import { AMBUSH_R, confineDungeon, generateDungeon, GUARD_HALLS } from './dungeon';
```

在 `wait` 後加入：

```ts
/** 把目前這場戰鬥的每一波都打完 */
function clear(world: SimWorld) {
  for (let i = 0; i < 20 && world.trial.phase === 'fight'; i++) {
    wait(world, T.trial.restTime + 0.2);
    strike(world);
    wait(world, 0.2);
  }
  expect(world.trial.phase).toBe('explore');
}
```

「逐段窮舉」測試：`forks` 長度改 `GUARD_HALLS`，`rooms` 改 `GUARD_HALLS + 1`，最後的 `map.rooms[2], map.rooms[3]` 改 `map.rooms[GUARD_HALLS - 1], map.rooms[GUARD_HALLS]`。迴圈內 `const room = map.rooms[stage];` 之後加入：

```ts
        const plazas = map.ambushes[stage];
        // 兩個廣場的地板不重疊，整個活動範圍都可走，而且擋在該側支路上
        expect(Math.abs(plazas[0].x - plazas[1].x)).toBeGreaterThanOrEqual(2 * (AMBUSH_R + 1));
        plazas.forEach((c, side) => {
          for (let a = 0; a < 16; a++) {
            const x = c.x + Math.cos(a * Math.PI / 8) * c.r, z = c.z + Math.sin(a * Math.PI / 8) * c.r;
            const p = { x, z };
            confineDungeon(p, map, stage);
            expect(p).toEqual({ x, z });
          }
          expect(fork.paths[side].at(-2)!.x).toBe(c.x);
          expect(c.z - c.r).toBeGreaterThan(room.z + room.r);
        });
```

「選路組合」測試：`it.each([0, 1, 2, 3, 4, 5, 6, 7])` 改 `it.each([0, 5, 10, 15, 16, 21, 26, 31])`；`wait(...)` 到 `strike(world); wait(world, 0.2);` 五行換成

```ts
      wait(world, T.trial.restTime + 0.2);
      expect(world.enemies.some(e => e.alive)).toBe(true);
      clear(world);
```

迴圈後的 `map.rooms[3]` 全部改 `map.rooms[GUARD_HALLS]`。

「倒下後」測試的 `toEqual([false, false, false])` 改 `toEqual(Array(GUARD_HALLS).fill(false))`。最後一個測試的 `trial.stage = 3` 改 `trial.stage = GUARD_HALLS`。

`src/sim/bosses/mapBoss.test.ts:31`：`world.trial.stage = STAGE.boss;` 改 `world.trial.stage = world.trial.bossStage;`（`STAGE` 若不再使用就移除 import）。

`src/net/session.test.ts` 地宮測試：`toEqual([true, false, false])` 改 `toEqual([true, false, false, false, false])`。

- [ ] **Step 2: 確認失敗**

Run: `npx vitest run src/sim/dungeon.test.ts`
Expected: FAIL，`GUARD_HALLS` 未匯出。

- [ ] **Step 3: 生成五段與廣場**

`src/sim/dungeon.ts`：在 `HALL_HALF` 下方加

```ts
export const GUARD_HALLS = 5;
/** 伏兵廣場封鎖時的活動半徑 */
export const AMBUSH_R = 9;
```

`Dungeon` 介面改成

```ts
  springs: Circle[];
  /** 每段的伏兵廣場，依序為西、東。 */
  ambushes: [Circle, Circle][];
  /** 前五間為守衛廳，最後一間為 Boss 房。半徑是戰鬥時的活動範圍。 */
  rooms: Circle[];
```

函式註解改成「一次開局只用一個亂數。24 位元切成五個重疊的 8 位元窗口，訪客可從同一個種子重建整座地宮。」，`const rooms` 後加 `const ambushes: [Circle, Circle][] = [];`，`chamber` 後加

```ts
  function plaza(x: number, z: number): Circle {
    floors.push({ x, z, hx: AMBUSH_R + 1, hz: AMBUSH_R + 1 });
    return { x, z, r: AMBUSH_R };
  }
```

迴圈開頭改成

```ts
  for (let i = 0; i < GUARD_HALLS; i++) {
    const bits = (seed >>> (4 * i)) & 255;
```

`bend` 改成 `const bend = long ? 12 : i % 2 ? 6 : 0;`。`forks.push(...)` 到迴圈結尾改成

```ts
    const paths: [Vec2[], Vec2[]] = [path(0), path(1)];
    forks.push({ split, join, paths, longSide });
    // 廣場放在匯流前最後一段直路上，走哪條都會經過
    const [west, east] = paths.map((p) => plaza(p[p.length - 2].x, join.z + 12));
    ambushes.push([west, east]);
    previous = chamber(join, 22, i === GUARD_HALLS - 1 ? 12 : 10);
  }
  chamber(previous, 48, 16);
  return { seed, start, floors, forks, springs, ambushes, rooms };
```

- [ ] **Step 4: 波次資料**

`src/tuning.ts` 的 `trial.dungeon` 整段換成

```ts
    dungeon: {
      name: '沉星地宮',
      /** 每段路上的伏兵，一波。 */
      ambushes: [
        [{ kind: 'charger', count: 5 }, { kind: 'shooter', count: 1 }],
        [{ kind: 'charger', count: 5 }, { kind: 'shooter', count: 1 }],
        [{ kind: 'charger', count: 4 }, { kind: 'shooter', count: 2 }],
        [{ kind: 'charger', count: 4 }, { kind: 'shooter', count: 2 }],
        [{ kind: 'charger', count: 4 }, { kind: 'shooter', count: 1 }, { kind: 'brute', count: 1 }],
      ] as MobGroup[][],
      /** 每間守衛廳兩波。 */
      guards: [
        [[{ kind: 'charger', count: 5 }], [{ kind: 'charger', count: 4 }, { kind: 'shooter', count: 1 }]],
        [[{ kind: 'charger', count: 5 }, { kind: 'shooter', count: 1 }], [{ kind: 'charger', count: 4 }, { kind: 'shooter', count: 1 }, { kind: 'brute', count: 1 }]],
        [[{ kind: 'charger', count: 6 }, { kind: 'shooter', count: 1 }], [{ kind: 'charger', count: 4 }, { kind: 'shooter', count: 2 }, { kind: 'brute', count: 1 }]],
        [[{ kind: 'charger', count: 6 }, { kind: 'shooter', count: 2 }], [{ kind: 'charger', count: 5 }, { kind: 'shooter', count: 2 }, { kind: 'brute', count: 1 }]],
        [[{ kind: 'charger', count: 6 }, { kind: 'shooter', count: 2 }], [{ kind: 'charger', count: 6 }, { kind: 'shooter', count: 2 }, { kind: 'brute', count: 2 }]],
      ] as MobGroup[][][],
    },
```

- [ ] **Step 5: 試煉流程改用 `bossStage`**

`src/sim/trial.ts`：import 改 `import { confineDungeon, generateDungeon, GUARD_HALLS, type Dungeon } from './dungeon';`。在 `get gateOpen` 前加

```ts
  /** Boss 那一區的進度值；地宮的守衛廳比較多 */
  get bossStage(): number {
    return this.dungeon ? GUARD_HALLS : STAGE.boss;
  }
```

`gateOpen` 改 `return this.stage >= this.bossStage && this.winch !== false;`。`updateExplore` 的 `if (this.stage === STAGE.boss) {` 改 `if (this.stage === this.bossStage) {`。`updateFight` 的 `this.dungeon ? [T.trial.dungeon.guards[this.stage]]` 改 `this.dungeon ? T.trial.dungeon.guards[this.stage]`。`STAGE` 上方註解改成「地宮用 0～4 表示守衛廳，5 是 Boss。」

- [ ] **Step 6: 連線範圍與協定版本**

`src/net/snapCheck.ts`：`stage: int(0, 3)` 改 `stage: int(0, 5)`。`src/net/events.ts`：`roomClear` 與 `trialFail` 的 `int(0, 3)` 改 `int(0, 5)`。`src/net/protocol.ts`：`PROTOCOL = 12`。

- [ ] **Step 7: 畫面端的段數**

`src/main.ts`：`if (tr.stage === STAGE.boss) return '向北進入 Boss 房';` 改 `if (tr.stage === tr.bossStage) return '向北進入 Boss 房';`。

`src/ui/hud.ts:163`：

```ts
    const sections = t.kind === 'dungeon' ? GUARD_HALLS : 3;
    put('trial-stage', t.kind === 'orbit' ? `星台 ${t.stage}/3` : t.stage === sections ? 'Boss 房' : `第 ${t.stage + 1} / ${sections} 區`);
```

並加 `import { GUARD_HALLS } from '../sim/dungeon';`。

`src/view/presentation.ts:341` 改成

```ts
      } else {
        const text = e.kind !== 'dungeon' ? ROOM_CLEAR_TEXT[e.stage] : e.stage < GUARD_HALLS ? '守衛已擊退・北門開啟' : 'Boss 門開啟了';
        hud.banner(text ?? '', 'perfect');
      }
```

並加同一個 `GUARD_HALLS` import。

`src/world/dungeon.ts`：`colors` 改 `[AQUA, 0xb399ff, 0xffb77b, 0xff8fc4, 0x9fe870]`。水面改成

```ts
  const depth = 200 - boss.z;
  waterMesh.scale.set(220, 1, depth);
  waterMesh.position.set(0, -3, boss.z / 2);
  water.repeat.set(11, depth / 20);
```

`map.forks.forEach` 內 `arena(room.x, ...)` 後加

```ts
    for (const c of map.ambushes[i]) arena(c.x, 0, c.z, c.r * 2, 1, c.r * 2, color);
```

- [ ] **Step 8: 驗證**

Run: `npm run typecheck && npm test`
Expected: 全部通過。`trial.test.ts` 的地宮機器人若只因逾時失敗，把該測試的 `timeout` 改 `60000`。若停在 `failed` 或走不到結算，用 superpowers:systematic-debugging 查原因，不要放寬斷言。

- [ ] **Step 9: Commit**

```bash
git add src
git commit -m "沉星地宮加到五段，守衛廳各兩波"
```

---

### Task 2: 伏兵廣場

**Files:**
- Modify: `src/sim/trial.ts`, `src/sim/snap.ts`（`TrialSnap`）, `src/sim/events.ts:118`
- Modify: `src/net/snapCheck.ts`, `src/net/events.ts`
- Modify: `src/main.ts`, `src/view/presentation.ts`, `src/view/dungeonView.ts`
- Test: `src/sim/dungeon.test.ts`, `src/net/session.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `Dungeon.ambushes`、`T.trial.dungeon.ambushes`、`GUARD_HALLS`
- Produces: `TrialSim.ambushCleared: boolean`、`TrialSim.inAmbush: boolean`、`TrialSnap.ambushCleared`、事件 `ambushClear: { stage: number }`

- [ ] **Step 1: 寫失敗的測試**

`src/sim/dungeon.test.ts` 在 `clear` 後加

```ts
/** 走到目的地；路上遇到伏兵就打完再走 */
function travel(world: SimWorld, to: Vec2) {
  walk(world, to);
  if (!world.trial.inAmbush) return;
  clear(world);
  walk(world, to);
}
```

「選路組合」與「倒下後」兩個測試裡走支路與走向守衛廳的 `walk(world, ...)` 改用 `travel(world, ...)`（Boss 房那一行與第一個測試維持 `walk`）。「選路組合」在走完支路後加 `expect(trial.ambushCleared).toBe(true);`。

`describe` 內加

```ts
  it('伏兵封住廣場，清完才能開守衛廳；倒下後從上一廳重來並重新出現', () => {
    const { world, player, trial } = start();
    const map = trial.dungeon!;
    const plaza = map.ambushes[0][0];
    const enterPlaza = () => { for (const p of map.forks[0].paths[0]) walk(world, p); };

    enterPlaza();
    expect(trial.phase).toBe('fight');
    expect(trial.lock).toEqual(plaza);
    expect(trial.inAmbush).toBe(true);
    wait(world, T.trial.restTime + 0.2);
    expect(world.enemies.filter(e => e.alive)).toHaveLength(6);
    player.receiveEnemyHit(99999, plaza);
    wait(world, T.trial.downTime + 0.2);
    trial.retry();
    expect(trial.ambushCleared).toBe(false);
    expect(trial.lock).toBeNull();
    expect(dist(player.pos, map.start)).toBeLessThan(3);

    enterPlaza();
    expect(trial.lock).toEqual(plaza);
    clear(world);
    expect(trial.stage).toBe(0);
    expect(trial.ambushCleared).toBe(true);
    for (const p of map.forks[0].paths[0].slice(-2)) walk(world, p);
    walk(world, map.rooms[0]);
    expect(trial.lock).toEqual(map.rooms[0]);
    expect(trial.inAmbush).toBe(false);
    player.receiveEnemyHit(99999, map.rooms[0]);
    wait(world, T.trial.downTime + 0.2);
    trial.retry();
    expect(trial.ambushCleared).toBe(true);
    expect(inCircle(player.pos, map.rooms[0], 4)).toBe(true);
    walk(world, map.rooms[0]);
    clear(world);
    expect(trial.stage).toBe(1);
    expect(trial.ambushCleared).toBe(false);
  });

  it('沒打伏兵走到守衛廳不會開戰', () => {
    const { world, player, trial } = start();
    const room = trial.dungeon!.rooms[0];
    player.pos.set(room.x, 0, room.z);
    wait(world, 0.2);
    expect(trial.phase).toBe('explore');
    expect(trial.lock).toBeNull();
  });
```

`src/net/session.test.ts`：原地宮測試在 `const map = trial.dungeon!;` 後加 `trial.ambushCleared = true;`，並新增

```ts
  it('地宮伏兵要兩人都進廣場才開戰，清完後訪客同步', () => {
    const r = room(BAD);
    const trial = r.a.world.trial;
    trial.start('dungeon');
    r.step(0.7);
    const map = trial.dungeon!;
    const plaza = map.ambushes[0][0];
    for (const machine of [r.a, r.b]) {
      const path = map.forks[0].paths[0];
      let next = 0;
      machine.hands = () => {
        if (next === path.length) return {};
        const to = path[next];
        const dx = to.x - machine.me.pos.x, dz = to.z - machine.me.pos.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.12) { next++; return {}; }
        return { mx: dx / d, mz: dz / d };
      };
    }
    expect(r.step(40, () => trial.phase === 'fight')).toBe(true);
    r.a.hands = r.b.hands = idle;
    r.step(0.6);
    expect(trial.lock).toEqual(plaza);
    expect(r.b.world.trial.lock).toEqual(plaza);
    expect(r.b.world.trial.inAmbush).toBe(true);
    r.step(1.2);
    const spec = makeAttack({ name: 'test', damage: 99999, stagger: 0, hitstop: 0 });
    for (const e of r.a.world.enemies) e.receiveHit({ spec, dirX: 0, dirZ: 1, heavy: false, breakBonus: 1, breakExtend: 0 });
    r.step(0.7);
    expect(trial.ambushCleared).toBe(true);
    expect(r.b.world.trial.ambushCleared).toBe(true);
    expect(r.b.events('ambushClear')).toEqual([{ stage: 0 }]);
  });
```

檔頭的 tuning import 改 `import { makeAttack, T } from '../tuning';`。

- [ ] **Step 2: 確認失敗**

Run: `npx vitest run src/sim/dungeon.test.ts src/net/session.test.ts`
Expected: FAIL，`inAmbush` 為 undefined。

- [ ] **Step 3: 實作狀態與流程**

`src/sim/trial.ts`：`winch` 欄位下加

```ts
  /** 地宮目前這一段的伏兵是否已清除 */
  ambushCleared = false;
```

`bossStage` 下加

```ts
  get inAmbush(): boolean {
    return !!this.dungeon && this.stage < GUARD_HALLS && !this.ambushCleared && this.lock !== null;
  }
```

`start` 內 `this.result = null;` 後加 `this.ambushCleared = false;`。`stop` 內也加同一行。`retry` 不動：伏兵戰中本來就還沒清除。

`advance` 內 `this.stage = stage;` 後加 `this.ambushCleared = false;`。

`updateExplore` 內 `if (!ps.length || !ps.every(p => p.alive)) return;` 後加

```ts
    if (this.dungeon && this.stage < GUARD_HALLS && !this.ambushCleared) {
      const plaza = this.dungeon.ambushes[this.stage].find(c => ps.every(p => inCircle(p.pos, c, -2)));
      if (plaza) this.startAmbush(plaza);
      return;
    }
```

`closeRoom` 後加

```ts
  /** 不更新重試點：伏兵中倒下要回到上一間守衛廳 */
  private startAmbush(plaza: Circle): void {
    this.enter('fight');
    this.lock = plaza;
    this.world.area = plaza;
    this.wave = 0;
    this.resting = true;
    this.world.bus.emit('roomLock', { x: plaza.x, z: plaza.z, r: plaza.r });
  }

  private clearAmbush(): void {
    this.lock = null;
    this.ambushCleared = true;
    this.savedDust = this.dust + this.pickups.reduce((n, p) => n + (p.kind === 'dust' ? p.amount : 0), 0);
    this.enter('explore');
    this.world.bus.emit('ambushClear', { stage: this.stage });
  }
```

`updateFight` 的地宮分支改成

```ts
      : this.dungeon ? (this.inAmbush ? [T.trial.dungeon.ambushes[this.stage]] : T.trial.dungeon.guards[this.stage])
```

最後一行改成

```ts
    } else if (this.inAmbush) this.clearAmbush();
    else if (!lampRoom || this.lamps.every((l) => l.fixed)) this.advance(this.stage + 1);
```

`snap()` 加 `ambushCleared: this.ambushCleared,`；`load()` 加 `this.ambushCleared = now.ambushCleared;`。

- [ ] **Step 4: 型別與連線檢查**

`src/sim/snap.ts` 的 `TrialSnap` 在 `dungeonSeed` 後加 `ambushCleared: boolean;`。
`src/net/snapCheck.ts` 的 `trial` 物件加 `ambushCleared: bool,`。
`src/sim/events.ts` 在 `roomClear` 後加

```ts
  /** 地宮一段路上的伏兵清完 */
  ambushClear: { stage: number };
```

`src/net/events.ts` 在 `roomClear` 後加 `ambushClear: obj({ stage: int(0, 4) }),`。

- [ ] **Step 5: 提示、橫幅、小地圖**

`src/view/presentation.ts` 在 `roomClear` 訂閱前加

```ts
    bus.on('ambushClear', () => {
      hud.banner('伏兵已擊退', 'perfect');
      sfx.perfect();
    }),
```

`src/main.ts` 地宮提示段落，從 `if (z < tr.nextRoom.z + tr.nextRoom.r)` 到 `const { split, join, longSide } = ...` 改成

```ts
        if (tr.stage === tr.bossStage) return z < tr.nextRoom.z + tr.nextRoom.r ? '走向大廳中央' : '向北進入 Boss 房';
        const { split, join, longSide } = tr.dungeon.forks[tr.stage];
        if (!tr.ambushCleared) {
          if (world.players.length > 1 && tr.dungeon.ambushes[tr.stage].some((c) => inCircle(player.pos, c, -2))) return '等隊友一起進來';
          if (z < join.z + HALL_HALF) return '伏兵未清除・回頭到廣場會合';
        }
        if (z < tr.nextRoom.z + tr.nextRoom.r) return '走向大廳中央';
```

`src/view/dungeonView.ts` 在 `map.springs.forEach` 前加

```ts
    // 尚未清除的伏兵廣場標紅
    if (!this.sim.ambushCleared) {
      ctx.fillStyle = '#8c3f4c';
      for (const { x, z, r } of map.ambushes[stage] ?? []) {
        ctx.beginPath();
        ctx.arc(x, z, r, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
```

- [ ] **Step 6: 驗證**

Run: `npm run typecheck && npm test`
Expected: 全部通過。

- [ ] **Step 7: Commit**

```bash
git add src
git commit -m "沉星地宮路上加入伏兵廣場"
```

---

### Task 3: 血量、第二波時機、星塵、三星時間

**Files:**
- Modify: `src/tuning.ts`, `src/sim/mob.ts`, `src/sim/trial.ts`, `src/main.ts:452`
- Test: `src/sim/dungeon.test.ts`

**Interfaces:**
- Consumes: Task 2 的 `inAmbush`、`clearAmbush()`
- Produces: `TrialSim.parTime: number`、`T.trial.dungeon.{hp, parTime, reinforceAt, ambushDust, hallDust}`

- [ ] **Step 1: 寫失敗的測試**

`src/sim/dungeon.test.ts` 的 `describe` 內加

```ts
  it('地宮雜兵血薄，離開後恢復原值', () => {
    const { world, trial } = start();
    expect(world.addMob('charger', 0, -4).maxHp).toBe(40);
    expect(world.addMob('shooter', 1, -4).hp).toBe(30);
    expect(world.addMob('brute', 2, -4).hp).toBe(150);
    expect(trial.parTime).toBe(480);
    world.startTraining();
    expect(world.addMob('charger', 0, -4).maxHp).toBe(T.mobs.charger.maxHp);
    expect(trial.parTime).toBe(T.trial.parTime);
  });

  it('守衛廳剩 4 隻就放第二波，每清完一處固定掉星塵', () => {
    const { world, player, trial } = start();
    const map = trial.dungeon!;
    // 鋒之型露米會自己打怪，數量斷言改用癒之型
    world.lumiOf(player).setForm(1, true);
    for (const p of map.forks[0].paths[0]) travel(world, p);
    wait(world, 3);
    expect(trial.dust).toBe(T.trial.dungeon.ambushDust);
    walk(world, map.rooms[0]);
    wait(world, T.trial.restTime + 0.2);
    const first = world.enemies.filter(e => e.alive);
    expect(first).toHaveLength(5);
    const spec = makeAttack({ name: 'test', damage: 99999, stagger: 0, hitstop: 0 });
    first[0].receiveHit({ spec, dirX: 0, dirZ: 1, heavy: false, breakBonus: 1, breakExtend: 0 });
    wait(world, T.trial.restTime + 0.2);
    expect(world.enemies.filter(e => e.alive)).toHaveLength(9);
    strike(world);
    wait(world, 3);
    expect(trial.stage).toBe(1);
    expect(trial.dust).toBe(T.trial.dungeon.ambushDust + T.trial.dungeon.hallDust);
  });
```

- [ ] **Step 2: 確認失敗**

Run: `npx vitest run src/sim/dungeon.test.ts`
Expected: FAIL，`maxHp` 是 120 而不是 40。

- [ ] **Step 3: 數值**

`src/tuning.ts` 的 `trial.dungeon` 在 `name` 後加

```ts
      /** 地宮雜兵血量，讓一招能清一片 */
      hp: { charger: 40, shooter: 30, brute: 150 },
      parTime: 480,
      /** 守衛廳場上剩幾隻就放下一波 */
      reinforceAt: 4,
      /** 清完一處掉的星塵，地宮雜兵不逐隻掉落 */
      ambushDust: 5,
      hallDust: 9,
```

- [ ] **Step 4: 血量倍率**

`src/sim/mob.ts` 的 `maxHp` getter 前加

```ts
  protected override get hpMul(): number {
    // 基底建構子就會呼叫，這時 this.mob 還沒指定，只能用 kind
    const kind = this.kind as MobKind;
    const map = this.world.trial.dungeon ? T.trial.dungeon.hp[kind] / T.mobs[kind].maxHp : 1;
    return super.hpMul * map;
  }
```

- [ ] **Step 5: 掉落、波次、時間**

`src/sim/trial.ts`：`kill` 事件的第一個條件改成

```ts
      // 地宮雜兵太多，改成清完一處才掉
      if (this.phase === 'fight' && e.kind !== 'dummy') {
        if (!this.dungeon) this.drop('dust', T.trial.dust[e.kind], 1, e);
      } else if (this.phase === 'boss' && e.kind === 'boss') {
```

`bossStage` 下加

```ts
  get parTime(): number {
    return this.dungeon ? T.trial.dungeon.parTime : T.trial.parTime;
  }
```

`finish` 的 `this.time <= T.trial.parTime` 改 `this.time <= this.parTime`。

`updateFight` 從 `if (this.world.enemies.some(...)) return;` 到函式結尾改成

```ts
    const alive = this.world.enemies.filter((e) => e.alive).length;
    if (this.wave < waves.length - 1) {
      if (alive > (this.dungeon ? T.trial.dungeon.reinforceAt : 0)) return;
      this.wave++;
      this.resting = true;
      this.t = 0;
      return;
    }
    if (alive > 0) return;
    if (this.dungeon) this.drop('dust', this.inAmbush ? T.trial.dungeon.ambushDust : T.trial.dungeon.hallDust, 1, this.lock!);
    if (this.inAmbush) this.clearAmbush();
    else if (!lampRoom || this.lamps.every((l) => l.fixed)) this.advance(this.stage + 1);
```

`src/main.ts:452` 的 `formatTime(T.trial.parTime)` 改 `formatTime(world.trial.parTime)`。

- [ ] **Step 6: 驗證**

Run: `npm run typecheck && npm test`
Expected: 全部通過。

- [ ] **Step 7: Commit**

```bash
git add src
git commit -m "地宮雜兵降血、第二波提早、星塵改為清完一處掉落"
```

---

### Task 4: 文件與總驗證

**Files:**
- Modify: `README.md`, `docs/DECISIONS.md`, `docs/ROADMAP.md`, 設計文件

- [ ] **Step 1: README**

在「### 地圖專屬 Boss」前加

```markdown
### 第二試煉「沉星地宮」

在訓練場按 `N` 進入，地形每局重新生成。共五段：分岔路上有伏兵廣場，走進去會封住，清完放行；接著是兩波敵人的守衛廳。最後挑戰諾克斯。地宮雜兵血量較低、數量多。伏兵中倒下從上一間守衛廳重來，守衛廳中倒下在廳門外重試。雙人需一起進入伏兵廣場才會開戰。
```

- [ ] **Step 2: 決策紀錄**

`docs/DECISIONS.md` 在「## 待決事項」前加

```markdown
## D-010｜沉星地宮改為一打多

2026-12-27 · 已實作，數值待試玩

- 使用者要一打多的爽感與更長的地圖。地宮加到五段、路上加伏兵，雜兵 8 → 100 隻並降血，沿用現有三種。先做地宮當樣板。
- 放棄新增小怪（需要新模型與行為）與四個副本一次改完。
- 協定 12，存檔不變。
- 重評條件：同時出手上限 2 讓壓力過低、場上太擠看不清預警、或一場時間遠離 8 分鐘。
- 詳見[設計文件](superpowers/specs/2026-12-27-dungeon-horde-design.md)。
```

- [ ] **Step 3: 狀態標記**

設計文件開頭的「尚未實作」改「已實作，待試玩」。`docs/ROADMAP.md`「沉星地宮樣板」那一項保持未勾，後面加「（已實作，待試玩）」。

- [ ] **Step 4: 總驗證**

Run: `npm run typecheck && npm test && npm run build`
Expected: 全部通過。

- [ ] **Step 5: Commit**

```bash
git add README.md docs
git commit -m "文件：沉星地宮一打多"
```

- [ ] **Step 6: 交付待驗收清單**

啟動 `npm run dev`（預設 http://localhost:5173），在訓練場按 `N`。請使用者確認：

- 清怪爽感，以及壓力是否太低。
- 同場 14 隻時的流暢度、紅色預警是否看得清。
- 伏兵廣場的地面標記、封鎖提示、小地圖紅點。
- 五段的地板、牆、燈柱配色與水面是否完整。
- 一場實際分鐘數、聯攜技累積速度、苔岩像是否還需要破防。
- 雙人（兩個視窗，按 `O`）：分走岔路與會合的提示。
