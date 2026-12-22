import { placeFireZone } from '../sim/effects';
import type { SimWorld } from '../sim/world';
import type { Loadout } from '../progress/build';
import { eventOwner, type NetEvent } from './events';
import type { Member, RejectReason } from './protocol';

// 房主與訪客連線流程的共用部分。

export type EndReason = RejectReason | 'left' | 'closed' | 'timeout' | 'noReply' | 'badData';

export const END_TEXT: Record<EndReason, string> = {
  full: '這個房間已經滿了',
  version: '兩邊的遊戲版本不同，請都重新整理頁面後再試',
  tuning: '兩邊的手感數值不同，請都按「數值還原預設」後再試',
  busy: '房主正在試煉中，請等房主回到訓練場後再加入',
  left: '已離開房間',
  closed: '房主離開了，或連線中斷了',
  timeout: '太久沒有收到對方的訊息，連線已結束',
  noReply: '已連上房主，但沒有收到回應。請確認房主的遊戲畫面還開著',
  badData: '收到無法辨識的資料，連線已結束',
};

/** 太久沒收到任何訊息就視為斷線 */
export const SILENCE = 30;
/** 超過這個秒數沒收到訊息時提示玩家 */
export const QUIET = 2;
/** 連上後等待對方回應的上限 */
export const HANDSHAKE = 10;
/** 沒有換場景等急事時，每秒確認一次延遲 */
export const PING_EVERY = 60;

export interface Session {
  readonly role: 'host' | 'guest';
  readonly members: readonly Member[];
  /** 已經可以一起玩（房主：有人在房裡；訪客：已經進入房主的世界） */
  readonly playing: boolean;
  /** 來回延遲（毫秒）；還沒量到時為 null */
  readonly rtt: number | null;
  /** 有一陣子沒收到對方的訊息 */
  readonly quiet: boolean;
  /** 每個邏輯步在 world.step 之前、之後各呼叫一次 */
  beforeStep(dt: number): void;
  afterStep(): void;
  setLoadout(l: Loadout): void;
  leave(): void;
}

export interface SessionHooks {
  /** 名單有變動 */
  members?(): void;
  /** 連線結束；世界已經恢復成單機 */
  end?(reason: EndReason): void;
}

/** 在這台電腦重播另一端傳來的事件 */
export function replay(world: SimWorld, ev: NetEvent, me: string): void {
  const who = eventOwner(ev);
  const owner = who === null ? null : world.players.find((p) => p.id === who);
  if (owner === undefined) return; // 已經離開的人
  const [name, e] = ev;
  if (name === 'enemyAttack') return world.judgeArea(e);
  if (name === 'ignite' && owner?.remote) placeFireZone(world, owner, e, e.radius, 0);
  // 房主替自己回血（風鈴花）
  if (name === 'heal' && e.actor === me) owner?.heal(e.amount);
  world.bus.emit(name, e as never);
}
