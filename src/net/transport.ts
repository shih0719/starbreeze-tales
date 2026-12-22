// 連線的最底層介面：只負責把文字送到另一端，不知道遊戲內容。
// 目前有測試用的假連線與 PeerJS 直連；之後要加 TURN 或 Cloudflare，只需要換掉實作。
//
// 拓樸是星狀：所有訪客只連到房主，訪客之間的資料由房主轉送。

/**
 * fast：不保證送達、不保證順序，給每秒多次的狀態快照用，掉了就等下一份。
 * reliable：保證送達且依序，給命中請求與流程事件用。
 */
export type Channel = 'fast' | 'reliable';

export type Role = 'host' | 'guest';

export interface TransportHandlers {
  /** 另一端連上，可以開始傳送 */
  open(peer: string): void;
  message(peer: string, data: string): void;
  /** 另一端離開或斷線；同一個 peer 只會通知一次 */
  close(peer: string): void;
}

export interface Transport {
  readonly role: Role;
  /** 目前連著的另一端。訪客只會有房主一個 */
  readonly peers: readonly string[];
  /** 設定接收者；一個連線只有一個接收者 */
  listen(handlers: TransportHandlers): void;
  /** 送給已經斷線的對象時直接忽略 */
  send(peer: string, channel: Channel, data: string): void;
  /** 中斷某一個對象（房主拒絕加入時用） */
  drop(peer: string): void;
  /** 結束整個連線 */
  close(): void;
}
