# 戰中換武與武器技能綁定 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 出戰帶主、副兩把武器，戰鬥中按鍵互換，`U` 格跟著武器換成它的專屬武技。

**Architecture:** `Loadout` 由單一 `weapon/forged/crests` 改為 `hands[2]` 加每種武器的 `free` 格；紋章兩格由 `crestsOf(loadout, hand)` 推得。目前手別是 `PlayerSim.hand` 模擬狀態，切換不經 `setLoadout`，經快照同步給其他電腦。

**Tech Stack:** TypeScript、Vite、Three.js、Vitest。

**Spec:** `docs/superpowers/specs/2026-12-26-weapon-switching-design.md`

## Global Constraints

- 依 `AGENTS.md`：不截圖、不做目視驗收。畫面項目標為待使用者驗收。
- 主、副手武器類型必須不同。
- 切換冷卻 1 秒（`T.swap.cooldown`）。
- 專屬武技：大劍 `whirl`、巨錘 `smash`、長劍 `guard`、短匕 `dash`。
- 按鍵：`KeyQ`、`Pad4`。星環天文台只留 `Pad5`，沉星地宮只留 `KeyN`（兩者畫面按鈕保留）。
- 存檔版本 2，協定版號 11。
- 每個 Task 結束時 `npm run typecheck` 與 `npm test` 必須通過才提交。
- 既有的機器人通關與平衡測試若因多了專屬技而失敗，回報數字給使用者，不要自行放寬門檻。
- 提交訊息用繁體中文，結尾加 `Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>`。

## 開工前檢查

`git status` 應只剩 `.vitest/`。工作目錄目前還有一批未提交的招式特效減量改動（`fx.ts`、`playerView.ts`、`presentation.ts` 等），Task 1 會改到 `playerView.ts`。先請使用者決定提交或另存，不要混進本功能。

## 檔案分工

| 檔案 | 內容 |
|---|---|
| `src/tuning.ts` | `WeaponDef.crest`、`T.swap` |
| `src/progress/build.ts` | `Hand`、`Loadout`、`crestsOf`、`defaultHands` |
| `src/progress/profile.ts` | 存檔 v2、v1 轉換、換裝操作、`withTreasure` |
| `src/net/protocol.ts`、`snapCheck.ts` | 配置與快照檢查 |
| `src/sim/player.ts`、`crest.ts`、`world.ts`、`snap.ts` | 手別、切換規則、同步 |
| `src/core/input.ts` | 切換鍵、入口鍵調整 |
| `src/ui/camp.ts`、`hud.ts`、`src/main.ts`、`index.html` | 介面 |
| `src/view/playerView.ts` | 改讀 `sim.forged` |

---

### Task 1: 配置改為兩手武器（資料、存檔、營地）

型別變動牽涉所有讀 `loadout.weapon` 的地方，必須一次改完才能編譯。這個 Task 還不能切換，永遠拿主手。

**Files:**
- Modify: `src/tuning.ts`, `src/progress/build.ts`, `src/progress/profile.ts`, `src/net/protocol.ts`, `src/sim/player.ts`, `src/sim/crest.ts`, `src/ui/camp.ts`, `src/main.ts`, `src/view/playerView.ts`, `index.html`
- Test: `src/progress/profile.test.ts` 及下列既有測試

**Interfaces (Produces):**

```ts
interface Hand { weapon: number; forged?: Treasure }
type CrestPair = [CrestId, CrestId | null];
Loadout.hands: [Hand, Hand];
Loadout.free: (CrestId | null)[];              // 索引 = 武器類型
crestsOf(l: Loadout, hand: 0 | 1): CrestPair;
defaultHands(main: number): [Hand, Hand];
loadoutStats(l: Loadout, hand?: 0 | 1);
attackPreview(l: Loadout, stats?, hand?: 0 | 1);
Profile.equipWeapon(hand: 0 | 1, index: number): boolean;
Profile.equipFree(weapon: number, id: CrestId | null): boolean;
Profile.toggleTreasure(id: number, hand?: 0 | 1): boolean;
withTreasure(l: Loadout, item: Treasure, hand: 0 | 1): { next: Loadout; hand: 0 | 1 };
PlayerSim.hand: 0 | 1;  .held: Hand;  .forged: Treasure | undefined;  .crests: CrestPair;
```

- [ ] **Step 1: 寫失敗的測試**（加在 `src/progress/profile.test.ts` 的 `describe('profile')` 內，import 加上 `crestsOf`）

```ts
  const v1 = (over: object) => readSave({
    v: 1, dust: 0, gears: 0, crests: ['smash', 'whirl', 'dash'],
    presets: [{ weapon: 0, crests: ['smash', 'dash'], enchant: null, points: {} }], ...over,
  })!;

  it('v1 配置轉成兩手：原武器當主手，專屬招不重複放進 I 格', () => {
    const s = v1({});
    expect(s.v).toBe(2);
    expect(s.presets[0].hands).toEqual([{ weapon: 0 }, { weapon: 1 }]);
    expect(s.presets[0].free).toEqual(['smash', 'dash', 'smash', 'smash']);
    expect(crestsOf(s.presets[0], 0)).toEqual(['whirl', 'smash']);
    expect(crestsOf(s.presets[0], 1)).toEqual(['smash', 'dash']);
    const hammer = v1({ presets: [{ weapon: 1, crests: [null, null] }] });
    expect(hammer.presets[0].hands).toEqual([{ weapon: 1 }, { weapon: 0 }]);
  });

  it('花核心解鎖過鐵壁架的存檔只退一次', () => {
    const s = v1({ crests: ['guard'], gears: 1 });
    expect(s.gears).toBe(2);
    expect(readSave(JSON.parse(JSON.stringify(s)))!.gears).toBe(2);
    expect(v1({}).crests).toContain('guard');
  });

  it('兩手類型不能相同；選到另一手的武器時對調', () => {
    const p = new Profile();
    expect(p.equipWeapon(0, 1)).toBe(true);
    expect(p.loadout.hands.map(h => h.weapon)).toEqual([1, 0]);
    expect(p.equipWeapon(1, 3)).toBe(true);
    expect(p.loadout.hands.map(h => h.weapon)).toEqual([1, 3]);
    expect(p.equipFree(1, 'smash')).toBe(false);
    expect(p.equipFree(1, 'whirl')).toBe(true);
    expect(crestsOf(p.loadout, 0)).toEqual(['smash', 'whirl']);
  });
```

- [ ] **Step 2: 執行，確認失敗**

`npx vitest run src/progress/profile.test.ts`，預期因 `crestsOf`、`equipFree` 不存在而失敗。

- [ ] **Step 3: `tuning.ts`**

`WeaponDef` 加欄位 `crest: CrestId;`（註解：`/** 專屬武技，固定在 U 格 */`）。四把武器依序加 `crest: 'whirl'`、`crest: 'smash'`、`crest: 'guard'`、`crest: 'dash'`。在 `moveSpeed` 前加：

```ts
  /** 戰中切換武器 */
  swap: { cooldown: 1 },
```

- [ ] **Step 4: `build.ts`**

```ts
export interface Hand {
  weapon: number;
  forged?: Treasure;
}

export type CrestPair = [CrestId, CrestId | null];

export interface Loadout {
  /** 主手、副手；類型必須不同 */
  hands: [Hand, Hand];
  /** 各武器類型的 I 格 */
  free: (CrestId | null)[];
  talents?: Tree;
  equipment?: Equipment;
  relic?: Treasure;
  enchant: EnchantId | null;
  points: Record<StatId, number>;
}

export const defaultHands = (main: number): [Hand, Hand] => [{ weapon: main }, { weapon: main === 0 ? 1 : 0 }];

export const EMPTY_LOADOUT: Readonly<Loadout> = {
  hands: defaultHands(0), free: [null, null, null, null], enchant: null, points: { edge: 0, grit: 0, star: 0 },
};

export const crestsOf = (l: Loadout, hand: 0 | 1): CrestPair => {
  const w = l.hands[hand].weapon;
  return [T.weapons[w].crest, l.free[w] ?? null];
};

const copyHand = (h: Hand): Hand => ({ weapon: h.weapon, ...(h.forged && { forged: copyItem(h.forged) }) });

export const cloneLoadout = (l: Loadout): Loadout => ({
  hands: [copyHand(l.hands[0]), copyHand(l.hands[1])], free: [...l.free],
  ...(l.talents && { talents: { ...l.talents } }),
  ...(l.equipment && { equipment: l.equipment.map(p => p && { ...p }) }),
  ...(l.relic && { relic: copyItem(l.relic) }),
  enchant: l.enchant, points: { ...l.points },
});
```

`loadoutStats` 改簽名為 `loadoutStats(l: Loadout, hand: 0 | 1 = 0)`，其中 `treasureBonus(l.hands[hand].forged, l.relic)`。`attackPreview` 改為：

```ts
export function attackPreview(l: Loadout, stats = loadoutStats(l), hand: 0 | 1 = 0) {
  const scale = (spec: AttackSpec) => applyPower(applyWeapon(spec, weaponFor(l.hands[hand])), stats);
```

- [ ] **Step 5: `profile.ts`**

`SaveData.v` 改為 `2`；`newSave` 回傳 `v: 2`、`crests: ['smash', 'whirl', 'dash', 'guard']`，預設配置：

```ts
/** 每種武器的 I 格：取偏好清單中第一個不是該武器專屬的紋章 */
const defaultFree = (preferred: readonly (CrestId | null)[]) =>
  T.weapons.map(w => preferred.find(c => c !== null && c !== w.crest) ?? null);

// newSave 內
    presets: [
      { hands: defaultHands(0), free: defaultFree(['smash', 'dash']), enchant: 'fire', points: { edge: 5, grit: 0, star: 0 } },
      { hands: defaultHands(0), free: defaultFree(['whirl', 'smash']), enchant: 'ice', points: { edge: 0, grit: 5, star: 0 } },
      { hands: defaultHands(0), free: defaultFree(['dash', 'whirl']), enchant: 'thunder', points: { edge: 0, grit: 0, star: 5 } },
    ],
```

`readLoadout` 加第六個參數 `legacy: boolean`，開頭到建立 `out` 改為：

```ts
  if (!isObj(raw)) return cloneLoadout(fallback);
  const pick = (v: unknown): CrestId | null => unlocked.find((c) => c === v) ?? null;
  const itemOf = (ref: unknown) => isObj(ref) ? shop.items.find(t => t.id === ref.id) : undefined;
  const readHand = (h: unknown, d: Hand): Hand => {
    if (!isObj(h)) return { weapon: d.weapon };
    const weapon = count(h.weapon ?? d.weapon, T.weapons.length - 1);
    const item = itemOf(h.forged);
    return { weapon, ...(item?.kind === 'weapon' && item.base === weapon && { forged: copyItem(item) }) };
  };
  let hands: [Hand, Hand];
  let free: (CrestId | null)[];
  if (legacy) {
    const main = readHand(raw, fallback.hands[0]);
    hands = [main, { weapon: main.weapon === 0 ? 1 : 0 }];
    free = Array.isArray(raw.crests) ? defaultFree(raw.crests.map(pick)) : [...fallback.free];
  } else {
    const src = Array.isArray(raw.hands) ? raw.hands : [];
    const main = readHand(src[0], fallback.hands[0]);
    let sub = readHand(src[1], fallback.hands[1]);
    if (sub.weapon === main.weapon) sub = { weapon: main.weapon === 0 ? 1 : 0 };
    hands = [main, sub];
    const wanted = Array.isArray(raw.free) ? raw.free : [];
    free = T.weapons.map((w, i) => {
      const c = pick(wanted[i]);
      return c === w.crest ? null : c;
    });
  }
  const pts = isObj(raw.points) ? raw.points : {};
  const out: Loadout = {
    hands, free,
    enchant: ENCHANT_IDS.find((e) => e === raw.enchant) ?? null,
    points: { edge: count(pts.edge, T.growth.statMax), grit: count(pts.grit, T.growth.statMax), star: count(pts.star, T.growth.statMax) },
  };
```

（v1 的 preset 物件本身就是 `{ weapon, forged }`，所以直接當 `Hand` 讀。）後面原本的 `forged/relic` 迴圈只留遺物：

```ts
  const relic = itemOf(raw.relic);
  if (relic?.kind === 'relic') out.relic = copyItem(relic);
```

`readSave`：

```ts
  if (!isObj(raw) || (raw.v !== 1 && raw.v !== 2)) return null;
  const legacy = raw.v === 1;
  // ...
  // 鐵壁架改為直接解鎖，v1 花過的核心退還一次
  const refund = legacy && owned.includes('guard') ? T.growth.gearsPerCrest : 0;
  // 回傳物件中
    v: 2,
    gears: count(raw.gears) + refund,
    presets: base.presets.map((d, i) => readLoadout(presets[i], crests, dust,
      legacy ? { ...d, hands: defaultHands(legacyWeapon) } : d, workshop, legacy)),
```

以下取代 `equipCrest`、`equipWeapon`、`toggleTreasure`：

```ts
  equipFree(weapon: number, id: CrestId | null): boolean {
    const def = T.weapons[weapon];
    if (!def || (id !== null && (!this.unlocked(id) || id === def.crest))) return false;
    this.loadout.free[weapon] = id;
    return true;
  }

  equipWeapon(hand: 0 | 1, index: number): boolean {
    if (!Number.isInteger(index) || !T.weapons[index]) return false;
    const hands = this.loadout.hands;
    if (hands[hand ? 0 : 1].weapon === index) hands.reverse();
    else hands[hand] = { weapon: index };
    return true;
  }

  toggleTreasure(id: number, hand: 0 | 1 = 0): boolean {
    const item = this.data.workshop.items.find(t => t.id === id);
    if (!item) return false;
    this.data.presets[this.data.active] = withTreasure(this.loadout, item, hand).next;
    return true;
  }
```

檔案層級的純函式（營地預覽共用）：

```ts
export function withTreasure(l: Loadout, item: Treasure, hand: 0 | 1): { next: Loadout; hand: 0 | 1 } {
  const next = cloneLoadout(l);
  if (item.kind === 'relic') {
    if (next.relic?.id === item.id) delete next.relic;
    else next.relic = copyItem(item);
    return { next, hand };
  }
  const worn = next.hands.findIndex(h => h.forged?.id === item.id);
  if (worn >= 0) {
    delete next.hands[worn].forged;
    return { next, hand: worn as 0 | 1 };
  }
  const same = next.hands.findIndex(h => h.weapon === item.base);
  const at = (same < 0 ? hand : same) as 0 | 1;
  next.hands[at] = { weapon: item.base, forged: copyItem(item) };
  return { next, hand: at };
}
```

- [ ] **Step 6: `protocol.ts`**

`PROTOCOL = 11`。

```ts
const handCheck: Check<Hand> = also(
  obj<Omit<Hand, 'forged'>>({ weapon: int(0, T.weapons.length - 1) }),
  (h: Hand) => h.forged === undefined || (validTreasure(h.forged) && h.forged.kind === 'weapon' && h.forged.base === h.weapon),
);

export const loadoutCheck: Check<Loadout> = also(
  obj<Omit<Loadout, 'talents' | 'equipment' | 'relic'>>({
    hands: pair(handCheck),
    free: list(nullable(oneOf(...CREST_IDS)), T.weapons.length),
    enchant: nullable(oneOf(...ENCHANT_IDS)),
    points: obj({ edge: int(0, T.growth.statMax), grit: int(0, T.growth.statMax), star: int(0, T.growth.statMax) }),
  }),
  (l: Loadout) => l.hands[0].weapon !== l.hands[1].weapon &&
    l.free.length === T.weapons.length && l.free.every((c, i) => c !== T.weapons[i].crest) &&
    (l.equipment === undefined || validEquipment(l.equipment)) &&
    (l.relic === undefined || (validTreasure(l.relic) && l.relic.kind === 'relic' && l.hands.every(h => h.forged?.id !== l.relic!.id))) &&
    (l.talents === undefined || validTree(l.talents)) && pointsUsed(l) <= T.growth.maxPoints,
);
```

- [ ] **Step 7: `player.ts`、`crest.ts`**

取代 `weaponIndex`、`weapon` getter：

```ts
  /** 目前拿的是主手 0 或副手 1 */
  hand: 0 | 1 = 0;

  get held(): Hand { return this.loadout.hands[this.hand]; }
  get weaponIndex(): number { return this.held.weapon; }
  get weapon(): WeaponDef { return weaponFor(this.held); }
  get forged() { return this.held.forged; }
  get crests(): CrestPair { return crestsOf(this.loadout, this.hand); }

  /** 鍛造詞綴跟著手上的武器，換手要重算能力 */
  private setHand(hand: 0 | 1): void {
    this.hand = hand;
    this.stats = loadoutStats(this.loadout, hand);
  }
```

`setLoadout` 的中斷判斷與套用改為：

```ts
    const main = l.hands[0];
    if ((main.weapon !== this.weaponIndex || main.forged?.id !== this.forged?.id) && ['charge', 'attack', 'heavy'].includes(this.state)) {
      // （原本的三行）
    }
    this.loadout = cloneLoadout(l);
    this.setHand(0);
```

`reset()` 在 `this.hp = this.maxHp;` 前加 `if (this.hand) this.setHand(0);`。`receiveEnemyHit` 的 `if (down) this.resetBlade();` 改為：

```ts
    if (down) {
      this.resetBlade();
      if (this.hand) this.setHand(0);
    }
```

`crest.ts` 的 `press` 與 `tryStart` 兩處 `this.p.loadout.crests[slot]` 改為 `this.p.crests[slot]`。

- [ ] **Step 8: `main.ts`、`playerView.ts`**

- `main.ts` `weaponTier`：`p?.loadout.forged?.tier` → `p?.forged?.tier`。
- `main.ts` HUD：`player.loadout.crests.map(` → `player.crests.map(`。
- `playerView.ts` 兩處 `sim.loadout.forged?.tier` → `sim.forged?.tier`。

- [ ] **Step 9: 營地**

`index.html` 在 `<div class="grid" id="camp-weapons"></div>` 前加 `<div class="grid" id="camp-hands"></div>`，標題「基礎武器」改「出戰武器」。

`camp.ts`：
1. 欄位 `private slot: 0 | 1 = 0;` 換成 `private hand: 0 | 1 = 0;`，`show()` 裡歸零。
2. `sheet`：

```ts
function sheet(loadout: Loadout, hand: 0 | 1) {
  const s = loadoutStats(loadout, hand);
  const { light, heavy } = attackPreview(loadout, s, hand);
```

3. `previewEquipped` 讀 `this.profile.loadout.hands[this.hand]`。
4. 配置摘要：`parts` 用 `crestsOf(l, 0)`，`weapon` 用 `l.hands.map(h => weaponFor(h).name).join('／')`。
5. 武器頁（原本 `current-weapon` 到 `camp-weapons` 那段）。手別佔第 1 列，其後列號全部加一：武器 2、附魔 3、配點 `4 + i`、動作 7；`switchPage` 中的 `page === 'gear' ? 6 : 1` 改 `7 : 1`。

```ts
    const held = loadout.hands[this.hand];
    $('current-weapon').textContent = '選擇中 · ' + weaponFor(held).name + (held.forged ? ' #' + held.forged.id : '');
    $('camp-hands').replaceChildren(
      ...([0, 1] as const).map(i => {
        const title = i ? '副手' : '主手';
        return this.cell(1, title + '<small>' + weaponFor(loadout.hands[i]).name + '</small>', this.hand === i ? 'on' : '', title,
          '選擇要更換的手。出戰時拿主手，按 Q 或 LB 互換。', () => {
            this.hand = i;
            this.message = '';
            this.previewEquipped();
            this.render();
          });
      }),
    );
    $('camp-weapons').replaceChildren(
      ...T.weapons.map((w, i) => {
        const equipped = !held.forged && held.weapon === i;
        const label = w.name + '<small>' + (equipped ? '✓ 已裝備' : '攻速 ' + w.tag) + '</small>';
        const desc = '專屬武技：' + T.crests[w.crest].name + '<br>攻速 ×' + w.speed + '　傷害 ×' + w.damage + '　失衡 ×' + w.stagger + '　範圍 ×' + w.range
          + '<br>蓄力時間 ×' + w.charge + '　星碎傷害 ×' + w.breakBonus + '　星碎延長 ' + w.breakExtend + ' 秒';
        return this.cell(2, label, equipped ? 'on' : '', w.name, desc + (held.forged ? '<br>換回基礎武器，鍛造武器會留在收藏。' : ''), this.act(() => {
          profile.equipWeapon(this.hand, i);
          this.previewEquipped();
        }));
      }),
    );
```

6. 收藏頁：

```ts
    $('worn').innerHTML = loadout.hands.map((h, i) => (i ? '副手　' : '主手　') + weaponFor(h).name + (h.forged ? ' #' + h.forged.id : '')).join('<br>')
      + '<br>遺物　' + (loadout.relic ? itemName(loadout.relic) + ' #' + loadout.relic.id : '未裝備');
    // slice.map 內
      const worn = t.kind === 'weapon' ? loadout.hands.some(h => h.forged?.id === t.id) : loadout.relic?.id === t.id;
      const origin = /* 原樣 */;
      const { next, hand } = withTreasure(loadout, t, this.hand);
      const a = sheet(loadout, hand), b = sheet(next, hand);
    // act 內
          this.profile.toggleTreasure(t.id, this.hand);
```

7. `renderEquipment`：`sheet(loadout)` → `sheet(loadout, this.hand)`；`sheet({ ...loadout, equipment: next })` → `sheet({ ...loadout, equipment: next }, this.hand)`。
8. `renderCrests` 整個換成：

```ts
  private renderCrests(): void {
    const { profile } = this;
    const { loadout } = profile;
    $('crest-slots').replaceChildren(...([0, 1] as const).map(i => {
      const [own, free] = crestsOf(loadout, i);
      const title = (i ? '副手 · ' : '主手 · ') + weaponFor(loadout.hands[i]).name;
      const label = title + '<small>U ' + T.crests[own].name + '　I ' + (free ? T.crests[free].name : '未裝備') + '</small>';
      return this.cell(2, label, this.hand === i ? 'on' : '', title, 'U 是武器的專屬武技，不能更換。選擇一把武器後，點下方武技裝到它的 I 欄。', () => {
        this.hand = i;
        this.message = '';
        this.previewEquipped();
        this.render();
      });
    }));
    const weapon = loadout.hands[this.hand].weapon;
    const [own, free] = crestsOf(loadout, this.hand);
    $('camp-crests').replaceChildren(...CREST_IDS.map((id, i) => {
      const open = profile.unlocked(id);
      const need = T.growth.gearsPerCrest;
      const status = !open ? '⚙ ' + need + ' 解鎖' : id === own ? '專屬 · U' : id === free ? '已裝備 · I' : '可裝備';
      const hint = id === own ? '這把武器的專屬武技，固定在 U。'
        : open ? '點選裝備至 I 欄。' : '擊敗卡隆取得齒輪核心。點選消耗 ' + need + ' 個解鎖，再點一次裝備。';
      const label = CREST_ICON[id] + ' ' + T.crests[id].name + '<small>' + status + '</small>';
      return this.cell(i < 3 ? 3 : 4, label, id === own || id === free ? 'on' : open ? '' : 'locked',
        T.crests[id].name, crestText(id) + '<br>' + hint, this.act(() => {
          if (id === own) return '專屬武技固定在 U';
          if (open) profile.equipFree(weapon, id);
          else if (!profile.unlockCrest(id)) return '齒輪核心不足';
        }));
    }));
    this.treeActions(5);
  }
```

`treeActions` 的非 passive 分支改為：

```ts
      : this.cell(row, '清空 I 欄', '', '清空 I 欄', '卸下目前選擇武器的 I 欄武技。',
          this.act(() => { this.profile.equipFree(this.profile.loadout.hands[this.hand].weapon, null); }));
```

- [ ] **Step 10: 更新既有測試**

`npm run typecheck` 會列出全部。改法：

| 位置 | 改法 |
|---|---|
| `boss`、`dungeonBoss`、`harborBoss`、`orbitBoss`、`mob`、`trial`、`equipment` 測試的 `{ ...l, weapon }` | `{ ...l, hands: defaultHands(weapon) }` |
| `trial.test.ts` 的 `p.loadout.crests[s]` | `p.crests[s]` |
| `smith.test.ts`、`session.test.ts`、`forgedWeapon.test.ts` 的 `forged` | 放進 `hands[0]`：`hands: [{ weapon: forged.base, forged }, { weapon: forged.base === 0 ? 1 : 0 }]`；讀取用 `loadout.hands[0].forged` |
| `smith.test.ts` 的 `{ ...p.loadout, weapon: 1 }` | `{ ...p.loadout, hands: [{ ...p.loadout.hands[0], weapon: 1 }, { weapon: 0 }] }` |
| `smith.test.ts` 的 `equipWeapon(2)` | `equipWeapon(0, 2)` |
| `net.test.ts` 的 `weapon: 4` | `hands: [{ weapon: 4 }, { weapon: 1 }]` |
| `net.test.ts` 的重複紋章、未知紋章 | `free: ['whirl', null, null, null]`、`free: ['nope', null, null, null]`，都應被拒絕 |
| `net.test.ts`、`session.test.ts` 的 `LOADOUT` | `{ hands: defaultHands(0), free: ['smash', null, null, null], ... }` |
| `session.test.ts` 迴風旋案例 | `skill2` → `skill1` |
| `session.test.ts` 疾踏案例 | `{ ...LOADOUT, free: ['dash', null, null, null] }`，`skill1` → `skill2` |

`build.test.ts` 的 `build` 輔助函式一律拿大劍，指定的紋章放 `I` 格，避免改變武器數值：

```ts
function build(l: { crest?: CrestId; enchant?: Loadout['enchant']; points?: Partial<Loadout['points']> } = {}) {
  // ...
  const free = [l.crest && l.crest !== 'whirl' ? l.crest : null, null, null, null];
  p.setLoadout({ hands: defaultHands(0), free, enchant: l.enchant ?? null, points: { edge: 0, grit: 0, star: 0, ...l.points } });
```

呼叫端 `crests: ['X', null]` → `crest: 'X'`，該案例的 `skill1` → `skill2`、`slot: 0` → `slot: 1`（`whirl` 保持 `skill1`）。「空欄」案例照舊用 `skill2`。

`profile.test.ts`：
- 起始配置案例的紋章檢查改為 `for (const c of crestsOf(p.loadout, 0)) expect(p.unlocked(c!)).toBe(true);`。
- 紋章解鎖案例改用 `starRush`（`guard` 已解鎖）：`equipFree(0, 'starRush')` 在解鎖前為 `false`，解鎖後為 `true`。
- 武器遷移案例：斷言改看 `l.hands[0].weapon`，`equipWeapon(n)` 改 `equipWeapon(0, n)`，`equipCrest(1, 'dash')` 改 `equipFree(0, 'dash')`，第二組預期 `crestsOf(saved.presets[1], 0)` 為 `['whirl', 'dash']`。該案例的 `legacy` 要改成手寫的 v1 物件（`newSave()` 現在是 v2）：

```ts
const legacy = { v: 1, presets: [['smash', 'dash'], ['whirl', 'smash'], ['dash', 'whirl']].map(crests => ({ crests, enchant: null, points: {} })) };
```

- 「cleans illegal values」：`crests` 預期不變；兩個 preset 改為

```ts
    expect(s.presets[0].hands).toEqual([{ weapon: 1 }, { weapon: 0 }]);
    expect(s.presets[0].free).toEqual(['guard', 'guard', null, 'guard']);
```

`starRush` 未解鎖，所以偏好清單是 `[null, 'guard']`。第二組 `['dash','dash']` 的結果為 `['dash', 'dash', 'dash', null]`。

- [ ] **Step 11: 驗證並提交**

`npm run typecheck && npm test && npm run build`，全部通過。

```bash
git add src index.html
git commit -m "配置改為主副兩把武器，各帶專屬武技，存檔升為 v2"
```

---

### Task 2: 戰中切換

**Files:**
- Modify: `src/sim/player.ts`, `src/sim/world.ts`, `src/core/input.ts`
- Create: `src/sim/swap.test.ts`

**Interfaces:**
- Consumes: `setHand`、`crests`、`T.swap`。
- Produces: `PlayerInput.swap: boolean`、`PlayerSim.swapCd: number`。

- [ ] **Step 1: 寫失敗的測試** `src/sim/swap.test.ts`

```ts
import { expect, it } from 'vitest';
import { EMPTY_LOADOUT, type Loadout } from '../progress/build';
import { NO_INPUT, SIM_DT, SimWorld, type PlayerInput } from './world';

function setup(over: Partial<Loadout> = {}) {
  const world = new SimWorld(3);
  const p = world.addPlayer('p1');
  world.lumiOf(p).setForm(1, true);
  p.setLoadout({ ...EMPTY_LOADOUT, free: ['smash', null, null, null], ...over });
  p.reset(0, 0);
  const tick = (input: Partial<PlayerInput> = {}, steps = 1) => {
    for (let i = 0; i < steps; i++) world.step(SIM_DT, () => ({ ...NO_INPUT, ...input }));
  };
  return { world, p, tick };
}

it('待機時立即切換，紋章跟著換，一秒內不能再切', () => {
  const { p, tick } = setup();
  expect(p.crests).toEqual(['whirl', 'smash']);
  tick({ swap: true });
  expect(p.hand).toBe(1);
  expect(p.crests).toEqual(['smash', null]);
  tick({ swap: true });
  tick({}, 30);
  expect(p.hand).toBe(1);
  tick({}, 40);
  tick({ swap: true });
  expect(p.hand).toBe(0);
});

it('前搖與判定中暫存，進入後搖才換，下一擊從第一段開始', () => {
  const { p, tick } = setup();
  tick({ attack: true });
  tick({}, 5);
  tick({ swap: true });
  expect(p.hand).toBe(0);
  tick({}, 10);
  expect(p.hand).toBe(1);
  expect(p.state).toBe('idle');
  tick({ attack: true });
  expect(p.snap().combo).toBe(0);
});

it('蓄力中切換會取消蓄力', () => {
  const { p, tick } = setup();
  tick({ heavy: true, heavyDown: true });
  tick({ heavyDown: true }, 30);
  tick({ heavyDown: true, swap: true });
  expect(p.state).toBe('idle');
  expect(p.hand).toBe(1);
  expect(p.chargeT).toBe(0);
});

it('閃避、受傷、紋章施放中不切換，按鍵也不留到之後', () => {
  for (const start of ['dodge', 'hurt', 'skill'] as const) {
    const { p, tick } = setup();
    if (start === 'dodge') tick({ dodge: true });
    if (start === 'hurt') p.receiveEnemyHit(5, { x: 0, z: -1 });
    if (start === 'skill') tick({ skill1: true });
    expect(p.state).toBe(start);
    tick({ swap: true });
    tick({}, 90);
    expect(p.hand).toBe(0);
  }
});

it('切換不重置紋章冷卻、星紋、共鳴與雷附魔', () => {
  const { p, tick } = setup();
  tick({ skill1: true });
  tick({}, 120);
  p.blade.marks = 3;
  p.blade.instant = true;
  p.resonance = 40;
  p.thunderT = 4;
  const cd = p.crest.cooldown('whirl');
  expect(cd).toBeGreaterThan(0);
  tick({ swap: true });
  expect(p.crest.cooldown('whirl')).toBeCloseTo(cd - SIM_DT);
  expect([p.blade.marks, p.blade.instant, p.resonance]).toEqual([3, true, 40]);
  expect(p.thunderT).toBeGreaterThan(3.9);
});

it('生命依比例換算，重置與重新套用配置回到主手', () => {
  const { p, tick } = setup();
  p.hp = p.maxHp / 2;
  tick({ swap: true });
  expect(p.hp / p.maxHp).toBeCloseTo(0.5);
  p.reset();
  expect(p.hand).toBe(0);
  tick({ swap: true });
  p.setLoadout(p.loadout);
  expect(p.hand).toBe(0);
});
```

- [ ] **Step 2: 執行，確認失敗** `npx vitest run src/sim/swap.test.ts`，預期 `hand` 一直是 0。

- [ ] **Step 3: 實作**

`world.ts`：`PlayerInput` 加 `swap: boolean;`，`NO_INPUT` 加 `swap: false,`。

`player.ts` 欄位：

```ts
  private bufSwap = 0;
  /** 切換武器的冷卻 */
  swapCd = 0;
```

`update` 內，緩衝區段加：

```ts
    this.swapCd = Math.max(0, this.swapCd - dt);
    this.bufSwap = Math.max(0, this.bufSwap - dt);
    // 只有這些狀態收得下切換；閃避、受傷、施放中按了不算
    if (input.swap && this.swapCd <= T.combo.bufferWindow && ['idle', 'move', 'attack', 'heavy', 'charge'].includes(this.state)) {
      this.bufSwap = T.combo.bufferWindow;
    }
```

在 `if (ldt > 0 && !this.tryLink()) this.crest.tryStart(mv);` 之後加 `if (ldt > 0) this.trySwap(ldt);`，並新增：

```ts
  private trySwap(dt: number): void {
    if (this.bufSwap <= 0 || this.swapCd > 0) return;
    const swinging = this.state === 'attack' || this.state === 'heavy';
    if (swinging) {
      // 上一步已離開判定期間才換，避免漏掉最後一段判定
      if (this.t - dt < this._spec!.startup + this._spec!.active) return;
    } else if (this.state !== 'idle' && this.state !== 'move' && this.state !== 'charge') return;
    this.bufSwap = 0;
    this.swapCd = T.swap.cooldown;
    if (swinging || this.state === 'charge') this.enter('idle');
    this._spec = null;
    this.chargeT = this.chargeLv = 0;
    this.comboIndex = this.nextCombo = 0;
    this.comboTimer = 0;
    const ratio = this.hp / this.maxHp;
    this.setHand(this.hand ? 0 : 1);
    this.hp = Math.min(this.maxHp, this.maxHp * ratio);
  }
```

`reset()` 加 `this.bufSwap = this.swapCd = 0;`。

`input.ts`：

```ts
const ORBIT = ['Pad5'];
const DUNGEON = ['KeyN'];
/** 切換主副手武器 */
const SWAP = ['KeyQ', 'Pad4'];
// sample() 的 out
      swap: this.anyPressed(SWAP),
```

- [ ] **Step 4: 驗證並提交** `npm run typecheck && npm test`

```bash
git add src/sim src/core/input.ts
git commit -m "新增戰中切換武器（Q / LB）"
```

---

### Task 3: 連線同步

**Files:**
- Modify: `src/sim/snap.ts`, `src/sim/player.ts`, `src/net/snapCheck.ts`
- Test: `src/net/session.test.ts`

- [ ] **Step 1: 寫失敗的測試**（加在 `session.test.ts` 同一個 `describe` 內）

```ts
  it('任一方換手後，另一端看到同一把武器與紋章', () => {
    const r = room();
    const once = () => {
      let done = false;
      return () => ({ swap: !done && (done = true) });
    };
    r.a.hands = once();
    r.b.hands = once();
    r.step(1);
    for (const m of [r.a, r.b]) {
      const remote = m.world.players.find(p => p.remote)!;
      expect(remote.hand).toBe(1);
      expect(remote.weaponIndex).toBe(1);
      expect(remote.crests[0]).toBe('smash');
    }
  });
```

- [ ] **Step 2: 執行，確認失敗** `npx vitest run src/net/session.test.ts`

- [ ] **Step 3: 實作**

`snap.ts` 的 `PlayerSnap` 加：

```ts
  /** 拿主手 0 或副手 1 */
  hand: 0 | 1;
```

`snapCheck.ts` 的 `playerCheck` 加 `hand: oneOf(0, 1),`。

`player.ts` `snap()` 加 `hand: this.hand,`。`load()` 在重建 `_spec` 之前加：

```ts
    if (now.hand !== this.hand) {
      this.setHand(now.hand);
      this._spec = null;
    }
```

- [ ] **Step 4: 驗證並提交** `npm run typecheck && npm test`

```bash
git add src/sim src/net
git commit -m "連線同步目前手持的武器"
```

---

### Task 4: HUD 與說明

**Files:** `index.html`, `src/ui/hud.ts`, `src/main.ts`, `README.md`, `docs/DECISIONS.md`, `docs/combat/WEAPONS.md`

- [ ] **Step 1: HUD**

`index.html` 把 `#player-panel` 的 `<small>營地裝備</small>` 改為 `<small id="weapon-alt"></small>`。`hud.ts`：

```ts
  setWeapon(name: string, tag: string, alt: string): void {
    const put = (id: string, text: string) => {
      const el = document.getElementById(id)!;
      if (el.textContent !== text) el.textContent = text;
    };
    put('weapon-name', name);
    put('weapon-tag', `攻速 ${tag}`);
    put('weapon-alt', alt);
  }
```

`main.ts` 刪掉 `applyLoadout` 與啟動處的兩行 `hud.setWeapon(...)`，改在每幀 `hud.setBlade(player.blade);` 旁加：

```ts
  const spare = weaponFor(player.loadout.hands[player.hand ? 0 : 1]).name;
  hud.setWeapon(player.weapon.name, player.weapon.tag, player.swapCd > 0 ? `${spare}・${player.swapCd.toFixed(1)}s` : `Q 換${spare}`);
```

並 import `weaponFor`（`./progress/smith`）。

- [ ] **Step 2: 操作說明**

`index.html` `#help`：
- 星環按鈕的 `<span><kbd>Q</kbd> / <kbd>RB</kbd></span>` → `<kbd>RB</kbd>`。
- 地宮按鈕的 `<span><kbd>N</kbd> / <kbd>LB</kbd></span>` → `<kbd>N</kbd>`。
- 在「蓄力重擊」後加 `<div><b>切換武器</b><kbd>Q</kbd> / <kbd>LB</kbd></div>`。

同步搜尋 `index.html`、`src/` 中其他「按 Q」「LB」的提示文字（`grep -rnE "Q|LB" src/ui src/main.ts index.html`）一併修正。

`README.md`：操作表加「切換武器｜`Q`｜`LB`」，改掉星環與地宮的按鍵；「武器」一節改寫為兩手配置、四把的專屬武技、切換規則（照設計文件的表）；養成與紋章段落中「兩個紋章」改為「`U` 專屬、`I` 自選」，鐵壁架移除 🔒；第三試煉的「按 `Q`」改掉。

`docs/DECISIONS.md` 加一筆：

```markdown
## D-009｜戰中換武與專屬武技

2026-12-26 · 已實作，切換冷卻待試玩 · 取代「戰鬥中沒有換武」

- 使用者要依情況換武器。出戰帶兩把，`U` 為武器專屬武技，`I` 自選。
- 鐵壁架因成為長劍專屬招改為直接解鎖，舊存檔退核心。存檔 v2、協定 11。
- 重評條件：若實玩多數人只用一把，或切換被當成固定連段而非應對情況，檢查冷卻與專屬招分配。
- 詳見[設計文件](superpowers/specs/2026-12-26-weapon-switching-design.md)。
```

`docs/combat/WEAPONS.md`：開頭「每組配置在營地選一把」改為兩把，表格後加一行列出四把的專屬武技。

- [ ] **Step 3: 驗證並提交** `npm run typecheck && npm test && npm run build`

```bash
git add index.html src README.md docs
git commit -m "換武 HUD 與操作說明"
```

- [ ] **Step 4: 交付驗收清單**

`npm run dev`（http://localhost:5173），請使用者確認：
1. 訓練場按 `Q`，模型換成副手，刀光無殘留。
2. 普攻後搖、蓄力中按 `Q` 的手感與 1 秒冷卻長短。
3. HUD 左上角武器名稱、冷卻、`U`／`I` 格是否正確且不擠版。
4. 營地主副手選擇、紋章頁、收藏頁排版與方向鍵移動。
5. 兩個視窗連線，看得到隊友換武。

以上標為待驗收。
