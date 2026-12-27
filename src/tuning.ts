// 所有手感數值集中在這裡，lil-gui 會直接修改這個物件（即時生效）。

export type SwingKind = 'hR' | 'hL' | 'v';

export interface AttackSpec {
  name: string;
  /** 前搖（秒） */
  startup: number;
  /** 判定持續（秒） */
  active: number;
  /** 後搖（秒） */
  recovery: number;
  damage: number;
  /** 破防值 */
  stagger: number;
  /** 扇形半徑，或圓形判定半徑 */
  range: number;
  /** 扇形角度（度） */
  arcDeg: number;
  /** 出招時向前位移距離 */
  lunge: number;
  /** 命中頓幀（秒） */
  hitstop: number;
  /** 命中震屏強度 */
  shake: number;
  /** 對目標的擊退/晃動力度 */
  knockback: number;
  swing: SwingKind;
  shape: 'sector' | 'circle';
  /** 圓形判定中心在角色前方的距離 */
  offset: number;
}

export const makeAttack = (p: Partial<AttackSpec> & Pick<AttackSpec, 'name'>): AttackSpec => ({
  startup: 0.1,
  active: 0.08,
  recovery: 0.25,
  damage: 10,
  stagger: 8,
  range: 2.1,
  arcDeg: 120,
  lunge: 0.5,
  hitstop: 0.05,
  shake: 0.1,
  knockback: 0.3,
  swing: 'hR',
  shape: 'sector',
  offset: 0,
  ...p,
});

export type WeaponId = 'greatsword' | 'hammer' | 'longsword' | 'dagger';

/** 武器：同一套招式，以倍率改變節奏與數值 */
export interface WeaponDef {
  /** 專屬武技，固定在 U 格 */
  crest: CrestId;
  id: WeaponId;
  name: string;
  /** 攻速標籤（顯示用） */
  tag: string;
  /** 攻擊速度倍率：>1 越快（前搖/判定/後搖皆除以此值） */
  speed: number;
  damage: number;
  stagger: number;
  range: number;
  arc: number;
  lunge: number;
  hitstop: number;
  shake: number;
  /** 蓄力時間倍率：>1 越慢 */
  charge: number;
  /** 對星碎目標的額外傷害倍率（與星碎倍率相乘） */
  breakBonus: number;
  /** 每次命中星碎目標，延長星碎時間（秒） */
  breakExtend: number;
}

export type LinkMotion = 'dash' | 'spin' | 'plunge';

/** 聯攜技的一次判定（以緹婭為中心、朝向前方 offset 的圓形範圍，命中範圍內所有敵人） */
export interface LinkHitDef {
  /** 發動後第幾秒判定 */
  at: number;
  damage: number;
  /** 對未星碎敵人的破防值 */
  stagger: number;
  radius: number;
  offset: number;
  hitstop: number;
  shake: number;
  /** 最後一擊（演出更大） */
  final: boolean;
}

export interface LinkDef {
  name: string;
  duration: number;
  motion: LinkMotion;
  /** dash：衝刺距離；plunge：最多飛向目標的距離 */
  distance: number;
  /** 整招總回復量（平均分配到每次判定） */
  heal: number;
  hits: LinkHitDef[];
}

/** 雜兵數值；只有對應種類會用到的欄位，其他種類填 0 */
export interface MobDef {
  name: string;
  radius: number;
  maxHp: number;
  moveSpeed: number;
  turnSpeed: number;
  /** 走位時想維持的距離 */
  keepDist: number;
  /** 進入此距離才會出手 */
  attackRange: number;
  telegraph: number;
  /** 預警最後幾秒鎖定方向，不再追著玩家轉 */
  aimLock: number;
  recovery: number;
  cooldown: number;
  damage: number;
  /** 判定半徑：衝撞身體 / 孢子 / 砸地範圍 */
  attackRadius: number;
  /** 砸地圓心在身前的距離 */
  offset: number;
  dashDist: number;
  dashTime: number;
  projectileSpeed: number;
  /** 擊退倍率：0 = 完全打不退 */
  knockbackTaken: number;
  /** 招式擊退力度達到此值才會被打出硬直 */
  flinchAt: number;
  stagger: { max: number; breakDuration: number; decayDelay: number; decayRate: number };
}

/** 一起出現的一群雜兵 */
export interface MobGroup {
  kind: 'charger' | 'shooter' | 'brute';
  count: number;
}

const linkHit = (p: Partial<LinkHitDef> & Pick<LinkHitDef, 'at' | 'damage'>): LinkHitDef => ({
  stagger: 30,
  radius: 2.5,
  offset: 0,
  hitstop: 0.06,
  shake: 0.25,
  final: false,
  ...p,
});

// ───────────── 養成 ─────────────

export type CrestId = 'smash' | 'whirl' | 'dash' | 'guard' | 'starRush' | 'windmill'
  | 'wave' | 'leap' | 'gather' | 'starfall' | 'swallow' | 'uppercut';
export type EnchantId = 'fire' | 'ice' | 'thunder';
export type StatId = 'edge' | 'grit' | 'star';

/** 武技紋章的一次判定（以緹婭為中心、朝向前方 offset 的圓形範圍） */
export interface CrestHitDef {
  at: number;
  damage: number;
  stagger: number;
  radius: number;
  offset: number;
  hitstop: number;
  shake: number;
  knockback: number;
}

/** 武技紋章；數值不受武器倍率影響，只受三維影響 */
export interface CrestDef {
  id: CrestId;
  name: string;
  cooldown: number;
  /** 消耗的共鳴值 */
  cost: number;
  duration: number;
  /** 第幾秒之後可以用閃避取消 */
  cancelAt: number;
  /** 施放中受傷不會被打斷 */
  armor: boolean;
  /** 施放中的移動速度倍率 */
  moveMul: number;
  /** 旋轉速度（弧度/秒） */
  spin: number;
  /** 疾踏：衝刺距離；星裂衝：搜尋星碎敵人的距離 */
  dist: number;
  moveTime: number;
  /** 把周圍雜兵往身邊拉的範圍 */
  pull: number;
  /** 視為一段蓄力重擊：火、冰附魔與衝擊波會生效 */
  enchanted: boolean;
  hits: CrestHitDef[];
}

const crestHit = (p: Partial<CrestHitDef> & Pick<CrestHitDef, 'at' | 'damage' | 'stagger'>): CrestHitDef => ({
  radius: 2.6,
  offset: 0,
  hitstop: 0.05,
  shake: 0.15,
  knockback: 0.3,
  ...p,
});

const crest = (p: Partial<CrestDef> & Pick<CrestDef, 'id' | 'name' | 'cooldown' | 'duration' | 'hits'>): CrestDef => ({
  cost: 0,
  cancelAt: 0,
  armor: false,
  moveMul: 0,
  spin: 0,
  dist: 0,
  moveTime: 0,
  pull: 0, enchanted: false,
  ...p,
});

export const T = {
  weapons: [
    { id: 'greatsword', crest: 'whirl', name: '轉風刃', tag: '標準', speed: 1.0, damage: 1.0, stagger: 1.0, range: 1.0, arc: 1.0, lunge: 1.0, hitstop: 1.0, shake: 1.0, charge: 1.0, breakBonus: 1.0, breakExtend: 0 },
    { id: 'hammer', crest: 'smash', name: '磨坊巨錘', tag: '慢', speed: 0.65, damage: 1.6, stagger: 1.8, range: 1.1, arc: 1.0, lunge: 0.8, hitstop: 1.4, shake: 1.5, charge: 1.2, breakBonus: 1.0, breakExtend: 0 },
    { id: 'longsword', crest: 'guard', name: '晴空長劍', tag: '快', speed: 1.25, damage: 0.8, stagger: 0.8, range: 1.05, arc: 0.95, lunge: 1.0, hitstop: 0.8, shake: 0.8, charge: 0.85, breakBonus: 1.15, breakExtend: 0.05 },
    { id: 'dagger', crest: 'dash', name: '燕尾短匕', tag: '極快', speed: 1.8, damage: 0.55, stagger: 0.5, range: 0.7, arc: 0.9, lunge: 1.2, hitstop: 0.5, shake: 0.5, charge: 0.7, breakBonus: 1.6, breakExtend: 0.15 },
  ] as WeaponDef[],

  /** 戰中切換武器 */
  swap: { cooldown: 1 },

  moveSpeed: 6.5,
  turnSpeed: 15,
  softLockRange: 4.5,
  /** 軟鎖定：輸入方向與目標方向夾角小於此值（度）時自動轉向目標 */
  softLockAngle: 70,
  /** 鎖定目標時，前衝最多額外補多少距離 */
  lungeAssist: 1.5,

  dodge: {
    distance: 4.2,
    duration: 0.45,
    iframes: 0.35,
    /** 在閃避開始後這段時間內被打中 = 完美閃避 */
    perfectWindow: 0.16,
    cooldown: 0.12,
    perfectResonance: 25,
  },

  combo: {
    /** 輸入緩衝（真實秒數） */
    bufferWindow: 0.3,
    /** 攻擊結束後多久內再按可以接續下一段 */
    resetTime: 0.45,
    /** 後搖進行到多少比例後，移動輸入可以取消後搖 */
    moveCancelAt: 0.6,
  },

  light: [
    makeAttack({ name: '一段・橫斬', startup: 0.1, active: 0.08, recovery: 0.22, damage: 12, stagger: 8, range: 2.1, arcDeg: 130, lunge: 0.5, hitstop: 0.05, shake: 0.08, knockback: 0.25, swing: 'hR' }),
    makeAttack({ name: '二段・回斬', startup: 0.09, active: 0.08, recovery: 0.24, damage: 14, stagger: 10, range: 2.1, arcDeg: 140, lunge: 0.5, hitstop: 0.055, shake: 0.1, knockback: 0.3, swing: 'hL' }),
    makeAttack({ name: '三段・落葉劈', startup: 0.18, active: 0.1, recovery: 0.42, damage: 22, stagger: 18, range: 2.5, arcDeg: 90, lunge: 0.9, hitstop: 0.09, shake: 0.22, knockback: 0.7, swing: 'v' }),
  ],

  heavy: {
    chargeLv1: 0.45,
    chargeLv2: 1.0,
    moveSpeedMul: 0.3,
    levels: [
      makeAttack({ name: '重擊 Lv0', startup: 0.12, active: 0.1, recovery: 0.4, damage: 20, stagger: 20, range: 2.4, arcDeg: 100, lunge: 0.3, hitstop: 0.08, shake: 0.2, knockback: 0.6, swing: 'v' }),
      makeAttack({ name: '重擊 Lv1', startup: 0.1, active: 0.1, recovery: 0.45, damage: 34, stagger: 32, range: 2.6, arcDeg: 110, lunge: 0.6, hitstop: 0.11, shake: 0.35, knockback: 0.9, swing: 'v' }),
      makeAttack({ name: '重擊 Lv2・崩風', startup: 0.1, active: 0.12, recovery: 0.55, damage: 55, stagger: 65, range: 2.8, arcDeg: 360, lunge: 0.4, hitstop: 0.16, shake: 0.6, knockback: 1.2, swing: 'v', shape: 'circle', offset: 1.4 }),
    ],
  },

  /** 全域倍率：方便一次調整整體打擊感 */
  hitstopScale: 1,
  shakeScale: 1,

  player: {
    maxHp: 100,
    hurtTime: 0.35,
    hurtKnock: 6,
    /** 受傷後的短暫無敵（從受傷當下起算），避免被多隻敵人連續打中 */
    hurtInvuln: 0.8,
    /** 命中或被命中後維持「戰鬥中」的秒數（鋒之型只在戰鬥中出手） */
    combatWindow: 5,
  },

  stagger: {
    max: 100,
    breakDuration: 5,
    breakDamageMul: 1.5,
    /** 單次星碎最多可被延長的秒數 */
    maxExtend: 2,
    /** 多久沒被打後破防條開始回復 */
    decayDelay: 2.5,
    decayRate: 15,
  },

  dummy: {
    maxHp: 600,
    attackEnabled: true,
    attackInterval: 3.2,
    telegraph: 1.0,
    attackRadius: 3.2,
    attackDamage: 15,
    /** 選擇目標的範圍 */
    aggroRange: 14,
  },

  mobs: {
    /** 同時最多幾隻雜兵可以預警或出手 */
    maxAttackers: 2,
    aggroRange: 40,
    /** 擊退初速 = 招式擊退 × 此值 × 雜兵的擊退倍率 */
    knockback: 12,
    /** 星碎中的擊退倍率（避免爆發時把目標打飛） */
    brokenKnockMul: 0.35,
    stunTime: 0.4,
    /** 衝撞被露米盾之型格擋後的暈眩秒數 */
    blockStun: 1.8,
    charger: {
      name: '滾滾蒲', radius: 0.5, maxHp: 120, moveSpeed: 3.6, turnSpeed: 7, keepDist: 3.6, attackRange: 5.2,
      telegraph: 0.75, aimLock: 0.25, recovery: 0.9, cooldown: 2.6, damage: 12, attackRadius: 0.6, offset: 0,
      dashDist: 6.5, dashTime: 0.45, projectileSpeed: 0, knockbackTaken: 1, flinchAt: 0.2,
      stagger: { max: 45, breakDuration: 3, decayDelay: 2.5, decayRate: 12 },
    },
    shooter: {
      name: '燈籠蕈', radius: 0.45, maxHp: 85, moveSpeed: 2.8, turnSpeed: 6, keepDist: 6.5, attackRange: 9,
      telegraph: 0.8, aimLock: 0.2, recovery: 0.6, cooldown: 2.8, damage: 9, attackRadius: 0.35, offset: 0,
      dashDist: 0, dashTime: 0, projectileSpeed: 8, knockbackTaken: 1.1, flinchAt: 0.2,
      stagger: { max: 35, breakDuration: 3, decayDelay: 2.5, decayRate: 12 },
    },
    brute: {
      name: '苔岩像', radius: 0.85, maxHp: 380, moveSpeed: 2.1, turnSpeed: 3, keepDist: 1.9, attackRange: 3,
      telegraph: 1.1, aimLock: 0.4, recovery: 1.3, cooldown: 2.4, damage: 22, attackRadius: 2.4, offset: 1.5,
      dashDist: 0, dashTime: 0, projectileSpeed: 0, knockbackTaken: 0.12, flinchAt: 99,
      stagger: { max: 130, breakDuration: 4.5, decayDelay: 3, decayRate: 10 },
    },
  },

  boss: {
    name: '齒輪守衛 卡隆',
    radius: 1.3,
    maxHp: 3600,
    moveSpeed: 2.6,
    turnSpeed: 2.2,
    keepDist: 3,
    introTime: 1.8,
    /** 出手前最後幾秒鎖定方向 */
    aimLock: 0.35,
    recovery: 0.9,
    cooldown: 1.1,
    /** 血量低於此比例進入第二階段 */
    phase2At: 0.5,
    phaseTime: 1.8,
    phase2CooldownMul: 0.7,
    /** 背後多少角度內算打中核心 */
    coreArcDeg: 130,
    /** 核心半閉時的破防值倍率（正面固定為 0） */
    closedCoreMul: 0.35,
    /** 出手幾次後過熱、核心外露幾秒 */
    ventEvery: 3,
    ventTime: 4,
    /** 衝撞被格擋後的暈眩秒數（核心也會外露） */
    dizzyTime: 3,
    stagger: { max: 120, breakDuration: 6, decayDelay: 12, decayRate: 5 },
    sweep: { telegraph: 0.95, followTelegraph: 0.6, range: 4.4, arcDeg: 170, damage: 16 },
    arrow: { telegraph: 1.2, minGap: 7, range: 22, speed: 16, radius: 0.55, damage: 18, cooldown: 8, muzzle: 2.2 },
    charge: { telegraph: 1.0, minGap: 5.5, dist: 9, time: 0.6, radius: 1.5, damage: 20 },
    quake: { telegraph: 0.9, radius: 3.6, damage: 14 },
    gale: { telegraph: 1.2, count: 3, cooldown: 14, life: 8, armTime: 0.6, speed: 3, turnSpeed: 1.3, radius: 0.8, damage: 10 },
  },

  waves: {
    /** 每波開始前的休息時間 */
    restTime: 2,
    /** 全部清完後多久回到木樁訓練 */
    doneTime: 3.5,
    /** 出生點與玩家的最短距離 */
    minSpawnGap: 6,
    list: [
      [{ kind: 'charger', count: 3 }],
      [{ kind: 'charger', count: 2 }, { kind: 'shooter', count: 2 }],
      [{ kind: 'brute', count: 1 }, { kind: 'charger', count: 2 }, { kind: 'shooter', count: 1 }],
    ] as MobGroup[][],
  },

  /** 只在連線時生效 */
  coop: {
    /** 兩人時敵人的血量倍率（攻擊力不變） */
    enemyHp: 1.5,
    /** 救援：靠近按住的秒數、距離、恢復的血量比例、起身後的無敵秒數 */
    rescueTime: 3,
    rescueRange: 1.8,
    rescueHp: 0.4,
    rescueInvuln: 1.5,
    /** 全員倒下後多久才算失敗；留給還在路上的救援訊息 */
    failGrace: 0.6,
    /** 連線時完美閃避不會放慢時間，改為短時間提高傷害 */
    dodgeDamage: 1.2,
    dodgeTime: 3,
  },
  trial: {
    name: '風車殘響之間',
    /** 第三顆星的時間門檻（秒） */
    parTime: 300,
    /** 副本雜兵血量，讓一招能清一片；訓練場用 mobs 的原值 */
    hp: { charger: 40, shooter: 30, brute: 150 },
    /** 房間場上剩幾隻就放下一波 */
    reinforceAt: 4,
    /** 清完一處戰場掉的星塵，雜兵不逐隻掉落 */
    hallDust: { wind: 38, dungeon: 23, orbit: 33, harbor: 34 },
    /** 玩家走到冒怪點多近時觸發；怪出現在該點周圍多遠 */
    roamRange: 5,
    roamRing: 3,
    /** 路上每一批 */
    roam: [{ kind: 'charger', count: 4 }, { kind: 'shooter', count: 1 }] as MobGroup[],
    /** 浮橋轉 90 度的時間 */
    turnTime: 1.1,
    /** 星燈點亮後幾秒熄滅 */
    lampBurn: 12,
    /** 每波敵人出現前的間隔 */
    restTime: 1.2,
    /** 倒下後多久跳出重試選單 */
    downTime: 1.6,
    /** 打倒 Boss 到結算的最短時間 */
    lootTime: 3.2,
    /** 風鈴花回復量 */
    flowerHeal: 60,
    /** 掉落物彈開後，停多久才飛向玩家 */
    pickupHold: 0.55,
    dust: { boss: 30 },
    /** 每顆星追加的星塵 */
    starBonus: 10,
    roomA: [
      [{ kind: 'charger', count: 9 }],
      [{ kind: 'charger', count: 7 }, { kind: 'shooter', count: 2 }],
      [{ kind: 'charger', count: 7 }, { kind: 'shooter', count: 2 }, { kind: 'brute', count: 1 }],
    ] as MobGroup[][],
    roomB: [
      [{ kind: 'charger', count: 7 }, { kind: 'shooter', count: 2 }],
      [{ kind: 'charger', count: 7 }, { kind: 'shooter', count: 2 }, { kind: 'brute', count: 1 }],
      [{ kind: 'charger', count: 6 }, { kind: 'shooter', count: 2 }, { kind: 'brute', count: 2 }],
    ] as MobGroup[][],
    harbor: {
      name: '赤帆斷港',
      waves: [
        [[{ kind: 'charger', count: 5 }], [{ kind: 'charger', count: 4 }, { kind: 'shooter', count: 1 }]],
        [[{ kind: 'charger', count: 6 }, { kind: 'shooter', count: 1 }], [{ kind: 'charger', count: 4 }, { kind: 'shooter', count: 2 }, { kind: 'brute', count: 1 }]],
        [[{ kind: 'charger', count: 5 }, { kind: 'shooter', count: 1 }], [{ kind: 'charger', count: 4 }, { kind: 'shooter', count: 1 }, { kind: 'brute', count: 2 }]],
      ] as MobGroup[][][],
    },
    orbit: {
      name: '星環天文台',
      // 西台近戰突襲、北台兩波交替、東台遠近夾擊。
      waves: [
        [[{ kind: 'charger', count: 8 }], [{ kind: 'charger', count: 6 }, { kind: 'brute', count: 2 }]],
        [[{ kind: 'charger', count: 5 }, { kind: 'shooter', count: 4 }], [{ kind: 'charger', count: 6 }, { kind: 'shooter', count: 2 }, { kind: 'brute', count: 1 }]],
        [[{ kind: 'charger', count: 6 }, { kind: 'shooter', count: 3 }], [{ kind: 'charger', count: 6 }, { kind: 'shooter', count: 2 }, { kind: 'brute', count: 1 }]],
      ] as MobGroup[][][],
    },
    dungeon: {
      name: '沉星地宮',
      /** 每間守衛廳兩波。 */
      guards: [
        [[{ kind: 'charger', count: 5 }], [{ kind: 'charger', count: 4 }, { kind: 'shooter', count: 1 }]],
        [[{ kind: 'charger', count: 6 }, { kind: 'shooter', count: 1 }], [{ kind: 'charger', count: 4 }, { kind: 'shooter', count: 2 }, { kind: 'brute', count: 1 }]],
        [[{ kind: 'charger', count: 6 }, { kind: 'shooter', count: 2 }], [{ kind: 'charger', count: 6 }, { kind: 'shooter', count: 2 }, { kind: 'brute', count: 2 }]],
      ] as MobGroup[][][],
    },
  },

  lumi: {
    /** 型態切換冷卻（秒） */
    switchCooldown: 8,
    shield: {
      /** 被動減傷比例 */
      reduction: 0.3,
      /** 完整格擋後的充能時間 */
      blockRecharge: 10,
      /** 嘲諷有效範圍：此範圍內的敵人優先以盾之型玩家為目標 */
      tauntRange: 10,
    },
    heal: {
      interval: 2,
      amount: 6,
    },
    blade: {
      interval: 1.2,
      damage: 5,
      stagger: 7,
      /** 以緹婭為中心的索敵範圍 */
      range: 7,
      dashSpeed: 20,
    },
  },


  link: {
    /** 發動消耗的共鳴值 */
    cost: 100,
    /** 每點攻擊傷害累積的共鳴值 */
    resonancePerDamage: 0.4,
    /** 露米鋒之型每次追擊累積的共鳴值 */
    resonancePerLumiHit: 2,
    /** 搜尋星碎敵人的範圍 */
    range: 6,
    /** 依露米型態：盾 / 癒 / 鋒 */
    moves: {
      shield: {
        name: '風壁破城',
        duration: 1.1,
        motion: 'dash',
        distance: 4,
        heal: 0,
        hits: [
          linkHit({ at: 0.35, damage: 35, radius: 2.0, offset: 1.0, hitstop: 0.08, shake: 0.3 }),
          linkHit({ at: 0.8, damage: 70, radius: 3.2, offset: 1.4, hitstop: 0.18, shake: 0.7, final: true }),
        ],
      },
      heal: {
        name: '花嵐迴斬',
        duration: 1.3,
        motion: 'spin',
        distance: 0,
        heal: 30,
        hits: [
          ...[0.15, 0.3, 0.45, 0.6, 0.75, 0.9].map((at) => linkHit({ at, damage: 14, radius: 3.2, hitstop: 0.03, shake: 0.12 })),
          linkHit({ at: 1.05, damage: 30, radius: 3.6, hitstop: 0.14, shake: 0.5, final: true }),
        ],
      },
      blade: {
        name: '星狐天墜',
        duration: 1.2,
        motion: 'plunge',
        distance: 6,
        heal: 0,
        hits: [linkHit({ at: 0.85, damage: 110, radius: 2.8, hitstop: 0.22, shake: 0.9, final: true })],
      },
    } as Record<'shield' | 'heal' | 'blade', LinkDef>,
  },

  // ───────────── 養成 ─────────────

  crests: {
    smash: crest({
      id: 'smash', name: '崩山', cooldown: 9, duration: 1.0, cancelAt: 0.72, armor: true, enchanted: true,
      hits: [crestHit({ at: 0.55, damage: 45, stagger: 90, radius: 2.4, offset: 1.5, hitstop: 0.15, shake: 0.6, knockback: 1.0 })],
    }),
    whirl: crest({
      id: 'whirl', name: '迴風旋', cooldown: 8, duration: 1.05, cancelAt: 0.2, armor: true, moveMul: 0.35, spin: 18, pull: 6,
      hits: [0.2, 0.36, 0.52, 0.68].map((at) => crestHit({ at, damage: 9, stagger: 8, radius: 2.9, hitstop: 0.02, shake: 0.08, knockback: 0.05 }))
        .concat(crestHit({ at: 0.86, damage: 18, stagger: 16, radius: 3.1, hitstop: 0.08, shake: 0.3, knockback: 0.9 })),
    }),
    dash: crest({
      id: 'dash', name: '疾踏', cooldown: 4.5, duration: 0.34, cancelAt: 0.24, dist: 5.2, moveTime: 0.22,
      // 沿路碰到的敵人各判定一次
      hits: [crestHit({ at: 0, damage: 26, stagger: 18, radius: 1.2, hitstop: 0.04, shake: 0.15, knockback: 0.3 })],
    }),
    guard: crest({
      id: 'guard', name: '鐵壁架', cooldown: 7, duration: 0.8, cancelAt: 0.5,
      // 架勢成功後才開始計時的反擊
      hits: [crestHit({ at: 0.12, damage: 45, stagger: 60, radius: 3.0, offset: 0.6, hitstop: 0.14, shake: 0.5, knockback: 1.0 })],
    }),
    starRush: crest({
      id: 'starRush', name: '星裂衝', cooldown: 5, duration: 0.6, cancelAt: 0.42, dist: 9, moveTime: 0.26,
      hits: [crestHit({ at: 0.28, damage: 70, stagger: 0, radius: 1.9, offset: 0.8, hitstop: 0.14, shake: 0.5, knockback: 0.1 })],
    }),
    windmill: crest({
      id: 'windmill', name: '風車連轉', cooldown: 1, cost: 50, duration: 1.6, cancelAt: 0.2, armor: true, moveMul: 0.7, spin: 22,
      hits: [0.15, 0.32, 0.49, 0.66, 0.83, 1.0, 1.17].map((at) => crestHit({ at, damage: 12, stagger: 6, radius: 2.9, hitstop: 0.02, shake: 0.08, knockback: 0.1 }))
        .concat(crestHit({ at: 1.36, damage: 26, stagger: 14, radius: 3.4, hitstop: 0.12, shake: 0.45, knockback: 1.0 })),
    }),
    wave: crest({
      id: 'wave', name: '星風斬波', cooldown: 7, duration: 0.65, cancelAt: 0.45, dist: 12, moveTime: 0.25, enchanted: true,
      // 判定圓沿直線往前掃，每個敵人只算一次
      hits: [crestHit({ at: 0.2, damage: 30, stagger: 20, radius: 1.5, hitstop: 0.04, shake: 0.15, knockback: 0.3 })],
    }),
    leap: crest({
      id: 'leap', name: '踏星跳劈', cooldown: 8, duration: 0.75, cancelAt: 0.55, dist: 7, moveTime: 0.4, enchanted: true,
      hits: [crestHit({ at: 0.4, damage: 40, stagger: 45, radius: 3, hitstop: 0.12, shake: 0.45, knockback: 1.2 })],
    }),
    gather: crest({
      id: 'gather', name: '聚星陣', cooldown: 10, duration: 1.1, cancelAt: 0.85, dist: 5, pull: 4.5, enchanted: true,
      hits: [crestHit({ at: 0.8, damage: 35, stagger: 30, radius: 3, hitstop: 0.1, shake: 0.4, knockback: 0.2 })],
    }),
    starfall: crest({
      id: 'starfall', name: '落星雨', cooldown: 14, duration: 1.55, cancelAt: 1.3, armor: true, enchanted: true,
      hits: [0.5, 0.7, 0.9, 1.1, 1.3].map((at) => crestHit({ at, damage: 16, stagger: 10, radius: 5, hitstop: 0.02, shake: 0.2, knockback: 0.1 })),
    }),
    swallow: crest({
      id: 'swallow', name: '燕返', cooldown: 6, duration: 0.6, cancelAt: 0.48, dist: 5, moveTime: 0.44, enchanted: true,
      // 去程與回程各判定一次
      hits: [crestHit({ at: 0, damage: 22, stagger: 14, radius: 1.4, hitstop: 0.03, shake: 0.12, knockback: 0.1 })],
    }),
    uppercut: crest({
      id: 'uppercut', name: '挑空斬', cooldown: 9, duration: 0.6, cancelAt: 0.4, enchanted: true,
      hits: [crestHit({ at: 0.2, damage: 20, stagger: 15, radius: 3.2, hitstop: 0.08, shake: 0.3, knockback: 0.1 })],
    }),
  } as Record<CrestId, CrestDef>,

  crest: {
    /** 鐵壁架：可以擋下攻擊的秒數 */
    guardWindow: 0.6,
    /** 反擊動作的總長 */
    counterTime: 0.5,
    guardResonance: 20,
    /** 擋下後剩餘冷卻打幾折 */
    guardRefund: 0.5,
    pullSpeed: 7,
    /** 挑空後不能行動的秒數 */
    launchTime: 1.6,
    /** 踏星跳劈最高點 */
    leapHeight: 2.2,
  },

  enchants: {
    /** 蓄力重擊（Lv1 以上）與崩山留下燃燒地帶；陣列依蓄力段數 */
    fire: { life: 4, tick: 0.5, maxZones: 2, radius: [0, 1.7, 2.3], damage: [0, 4, 7], stagger: 1, linkRadius: 3.2, linkDamage: 8 },
    /** 蓄力重擊與崩山造成緩速，緩速期間破防值不會自然下降 */
    ice: { time: 4, slow: 0.5, bossSlow: 0.75, linkTime: 6, linkHold: 1 },
    /** 完美閃避後，下一擊落雷 */
    thunder: { window: 5, damage: 40, stagger: 40, radius: 2.2, linkDamage: 30 },
  },

  stats: {
    edge: { damage: 0.02, stagger: 0.015, shockDamage: 10, shockStagger: 12, shockRadius: 3.4, critChance: 0.3, critMul: 1.5 },
    grit: { hp: 4, window: 0.004, dodgeHeal: 12, techInvuln: 0.4 },
    star: { cooldown: 0.02, resonance: 0.03, lumiCut: 3, linkStock: 2 },
  },

  growth: {
    startPoints: 5,
    maxPoints: 20,
    dustPerPoint: 20,
    statMax: 10,
    /** 質變門檻 */
    tiers: [5, 10],
    /** 解鎖一個紋章需要的齒輪核心 */
    gearsPerCrest: 1,
  },

  debug: {
    showHitboxes: false,
    timeScale: 1,
  },

  audio: {
    enabled: true,
    volume: 0.5,
  },
};

export type Tuning = typeof T;

/** 預設值快照，用於「重置數值」 */
export const DEFAULTS: Tuning = JSON.parse(JSON.stringify(T));

/** 遞迴地把 src 的值寫回 dst（保留物件參照，讓 GUI 與 StaggerMeter 持續有效） */
export function assignDeep(dst: any, src: any): void {
  for (const k of Object.keys(src)) {
    const v = src[k];
    if (v && typeof v === 'object' && dst[k] && typeof dst[k] === 'object') assignDeep(dst[k], v);
    else dst[k] = v;
  }
}
