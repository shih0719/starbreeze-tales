import type { CrestId, EnchantId, SwingKind } from '../tuning';
import type { CrestDenied } from './crest';
import type { TrialKind } from './trial';
import type { SiteId, Site } from './forest';
import type { EnemyKind, MobKind } from './enemy';

// 戰鬥事件：邏輯層（sim）只發事件，畫面層（view）訂閱事件播特效/音效/HUD。
// 之後多人連線時，這些事件就是要在網路上傳送的內容，所以只放可序列化的純資料。

export interface EventMap {
  /** 攻擊判定開始（刀光、揮砍音效） */
  swing: {
    actor: string;
    x: number;
    z: number;
    facing: number;
    swing: SwingKind;
    range: number;
    arcDeg: number;
    shape: 'sector' | 'circle';
    offset: number;
    heavy: boolean;
    speed: number;
    active: number;
    enchant: EnchantId | null;
  };
  /** 攻擊命中敵人 */
  hit: {
    /** effect = 附魔、衝擊波等附加傷害 */
    source: 'player' | 'lumi' | 'effect';
    attacker: string;
    target: number;
    x: number;
    z: number;
    dirX: number;
    dirZ: number;
    damage: number;
    broke: boolean;
    wasBroken: boolean;
    heavy: boolean;
    crit: boolean;
    shake: number;
    /** 擊退力度（畫面用：木樁晃動幅度） */
    knockback: number;
  };
  /** 敵人進入星碎 */
  break: { target: number; kind: EnemyKind; x: number; z: number };
  /** 敵人被擊破 */
  kill: { target: number; kind: EnemyKind; x: number; z: number };
  chargeLevel: { actor: string; x: number; z: number; level: number };
  dodge: { actor: string };
  perfectDodge: { actor: string; x: number; z: number };
  hurt: { actor: string; x: number; z: number; damage: number; down: boolean; /** 倒下後立刻復原（訓練場） */ revived: boolean };
  /** 扶起倒下的隊友；mate = 被扶起的人 */
  rescued: { actor: string; mate: string; x: number; z: number };
  /** 露米盾之型完整格擋 */
  blocked: { actor: string; x: number; z: number };
  heal: { actor: string; x: number; z: number; amount: number };
  lumiForm: { owner: string; form: number; x: number; y: number; z: number };
  lumiSwitchDenied: { owner: string; remaining: number };
  lumiHit: { owner: string; x: number; y: number; z: number; facing: number; broke: boolean };
  blockReady: { owner: string; x: number; z: number };
  /** 聯攜技發動 */
  linkStart: { actor: string; form: number; enchant: EnchantId | null; name: string; x: number; z: number; duration: number };
  /** 聯攜技的一次判定 */
  linkHit: { actor: string; form: number; enchant: EnchantId | null; x: number; z: number; radius: number; final: boolean };
  linkEnd: { actor: string; form: number };
  /** 無法發動：共鳴不足 / 附近沒有星碎中的敵人 */
  linkDenied: { actor: string; reason: 'resonance' | 'noBreak' };
  /** 武技紋章發動 */
  crestStart: { actor: string; enchant: EnchantId | null; crest: CrestId; x: number; z: number; facing: number; duration: number };
  /** 武技紋章的一次判定（疾踏沿路判定，不發這個事件） */
  crestHit: { actor: string; enchant: EnchantId | null; crest: CrestId; x: number; z: number; radius: number; final: boolean };
  /** 鐵壁架擋下攻擊 */
  crestGuard: { actor: string; x: number; z: number };
  crestDenied: { actor: string; slot: number; reason: CrestDenied };
  /** 燃燒地帶出現 */
  ignite: { actor: string; x: number; z: number; radius: number };
  chilled: { actor: string; target: number; x: number; z: number };
  lightning: { actor: string; x: number; z: number; radius: number };
  /** 雷附魔蓄電完成，下一擊落雷 */
  thunderReady: { actor: string; x: number; z: number };
  /** 大地震顫的滿蓄力衝擊波 */
  mirror: { actor: string; x: number; z: number; radius: number; facing: number };
  shock: { actor: string; x: number; z: number; radius: number };
  telegraph: { enemy: number; x: number; z: number; radius: number };
  enemyStrike: { enemy: number; x: number; z: number; radius: number };
  /** 敵人的範圍攻擊落下；arcDeg 為 null 是圓形，width 不為 null 是往 facing 延伸的直線，inner 是環形的安全內圈。連線時由每位玩家自己的電腦判定有沒有被打中 */
  enemyAttack: { x: number; z: number; facing: number; range: number; arcDeg: number | null; width: number | null; inner: number; damage: number; fromX: number; fromZ: number };
  mobSpawn: { enemy: number; kind: MobKind; x: number; z: number };
  /** 衝撞被格擋，敵人暈眩 */
  enemyDizzy: { enemy: number; x: number; z: number };
  /** 滾滾蒲開始衝撞 */
  mobDash: { enemy: number; x: number; z: number; facing: number };
  /** 燈籠蕈射出孢子 */
  mobShoot: { enemy: number; x: number; z: number; facing: number };
  projectileHit: { arrow: boolean; x: number; z: number };
  bossIntro: { enemy: number; x: number; z: number };
  /** Boss 進入第二階段 */
  bossPhase: { enemy: number; x: number; z: number };
  bossSweep: { enemy: number; x: number; z: number; facing: number; range: number; side: 1 | -1 };
  /** 核心過熱外露 */
  coreOpen: { enemy: number; x: number; z: number };
  /** 從背後打中核心；open = 核心外露，破防值全額累積 */
  coreHit: { enemy: number; x: number; z: number; open: boolean };
  /** 召喚旋風 */
  gale: { enemy: number; x: number; z: number };
  whirlwindEnd: { x: number; z: number };
  waveStart: { index: number; total: number };
  waveClear: { index: number; total: number; last: boolean };
  /** 玩家被移到別處，鏡頭要直接跟上 */
  warp: { x: number; z: number };
  forestRecovery: { kind:'supply' | 'revive'; remaining:number };
  forestProgress: { caveReady?: boolean; victory?: string; awakened: boolean; gained: string[] };
  forestAltar: { missing: string[] };
  forestDiscovery: { id: SiteId; site: Site; dust: number };
  trialStart: { kind: TrialKind };
  /** 房間封鎖，戰鬥開始 */
  roomLock: { x: number; z: number; r: number };
  /** 房間通過；stage = 新的進度 */
  roomClear: { stage: number; kind: TrialKind };
  portWinch: { x: number; z: number };
  /** 踩下風向機關，浮橋開始轉 */
  windPlate: { index: number; x: number; z: number };
  lampLit: { index: number; x: number; z: number };
  lampOut: { index: number; x: number; z: number };
  /** 三座星燈同時點亮 */
  lampsDone: { x: number; z: number; r: number };
  pickup: { kind: 'dust' | 'gear'; amount: number; x: number; z: number };
  /** 帶回獎勵：通關，或離開試煉時已經通過的區域 */
  trialBank: { dust: number; gears: number };
  trainingLoot: { enemy: number };
  trialFail: { stage: number };
  trialClear: { time: number; stars: number };
}

export type EventName = keyof EventMap;
type Handler<K extends EventName> = (e: EventMap[K]) => void;

export class EventBus {
  private handlers = new Map<EventName, Handler<any>[]>();
  /** 所有事件都會先交給它（連線時用來轉送）；沒有連線時為 null */
  tap: (<K extends EventName>(name: K, e: EventMap[K]) => void) | null = null;

  /** 訂閱事件，回傳取消訂閱的函式 */
  on<K extends EventName>(name: K, fn: Handler<K>): () => void {
    let list = this.handlers.get(name);
    if (!list) this.handlers.set(name, (list = []));
    list.push(fn);
    return () => {
      const i = list!.indexOf(fn);
      if (i >= 0) list!.splice(i, 1);
    };
  }

  emit<K extends EventName>(name: K, e: EventMap[K]): void {
    this.tap?.(name, e);
    const list = this.handlers.get(name);
    if (!list) return;
    for (const fn of [...list]) fn(e);
  }
}
