import type { DataConnection, Peer, PeerOptions } from 'peerjs';
import type { Channel, Role, Transport, TransportHandlers } from './transport';

// WebRTC 直連。PeerJS 的公用伺服器只負責配對（交換連線資訊），遊戲資料不經過它。
// 目前沒有中繼：雙方網路都太嚴格時會連不上。之後要加 TURN，在 ICE 清單加一筆即可。

/** STUN 只用來查自己的對外位址。PeerJS 的預設值含有它自己的中繼，所以這裡明確指定 */
const ICE: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }];

/** 公用伺服器上所有人共用同一組 id，加前綴避免撞號；格式不相容時換掉 */
const PREFIX = 'sbt1-';
/** 去掉容易看錯的 0 O 1 I L */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_LENGTH = 6;

const JOIN_TIMEOUT = 15_000;
const FAST_ID = 100;
/** fast 通道塞車時直接丟掉新的快照 */
const FAST_BACKLOG = 32_000;

export type ConnectError = 'server' | 'notFound' | 'blocked';

export const CONNECT_ERROR_TEXT: Record<ConnectError, string> = {
  server: '連不上配對伺服器，請稍後再試',
  notFound: '找不到這個房間，請確認房號，並確認房主還開著遊戲',
  blocked: '找到房間了，但兩邊的網路無法直接連線。換一個網路（例如手機熱點）再試',
};

export class ConnectFailure extends Error {
  constructor(readonly reason: ConnectError) {
    super(CONNECT_ERROR_TEXT[reason]);
  }
}

export function newRoomCode(): string {
  // 31 個字元無法整除 256，超出的重抽，每個字元機率才會相同
  let out = '';
  while (out.length < CODE_LENGTH) {
    const [b] = crypto.getRandomValues(new Uint8Array(1));
    if (b < 248) out += ALPHABET[b % ALPHABET.length];
  }
  return out;
}

/** 整理玩家輸入的房號；格式不對回傳 null */
export function parseRoomCode(raw: string): string | null {
  const s = raw.toUpperCase().replace(/[\s-]/g, '');
  return s.length === CODE_LENGTH && [...s].every((c) => ALPHABET.includes(c)) ? s : null;
}

/** 實際走的路徑（測試頁顯示用） */
export interface PathInfo {
  local: string;
  remote: string;
  /** 來回時間（毫秒） */
  rtt: number | null;
}

interface Link {
  conn: DataConnection;
  fast: RTCDataChannel;
}

export class PeerTransport implements Transport {
  private readonly links = new Map<string, Link>();
  private handlers: TransportHandlers | null = null;
  private closed = false;
  private readonly onHide = () => this.close();

  constructor(
    private readonly peer: Peer,
    readonly role: Role,
  ) {
    // 關掉分頁時主動通知對方，不必等逾時
    window.addEventListener('pagehide', this.onHide);
  }

  get peers(): readonly string[] {
    return [...this.links.keys()];
  }

  listen(handlers: TransportHandlers): void {
    this.handlers = handlers;
    for (const p of this.peers) handlers.open(p);
  }

  /** 接上一條已經開啟的連線 */
  attach(conn: DataConnection): void {
    if (this.closed || this.links.has(conn.peer)) return conn.close();
    // 第二條通道沿用同一個連線，雙方約定相同編號就不必再交換資訊
    const fast = conn.peerConnection.createDataChannel('fast', { negotiated: true, id: FAST_ID, ordered: false, maxRetransmits: 0 });
    fast.onmessage = (e) => this.receive(conn.peer, e.data);
    this.links.set(conn.peer, { conn, fast });
    conn.on('data', (d) => this.receive(conn.peer, d));
    conn.on('close', () => this.lost(conn.peer));
    conn.on('error', () => this.drop(conn.peer));
    this.handlers?.open(conn.peer);
  }

  private receive(peer: string, data: unknown): void {
    if (typeof data === 'string' && this.links.has(peer)) this.handlers?.message(peer, data);
  }

  private lost(peer: string): void {
    if (this.links.delete(peer)) this.handlers?.close(peer);
  }

  send(peer: string, channel: Channel, data: string): void {
    const link = this.links.get(peer);
    if (!link) return;
    if (channel === 'fast' && link.fast.readyState === 'open') {
      if (link.fast.bufferedAmount < FAST_BACKLOG) link.fast.send(data);
    } else if (link.conn.open) void link.conn.send(data);
  }

  drop(peer: string): void {
    const link = this.links.get(peer);
    if (!link) return;
    this.lost(peer);
    link.conn.close();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    window.removeEventListener('pagehide', this.onHide);
    for (const p of this.peers) this.drop(p);
    this.peer.destroy();
  }

  async path(peer: string): Promise<PathInfo | null> {
    const pc = this.links.get(peer)?.conn.peerConnection;
    if (!pc) return null;
    const stats = await pc.getStats();
    for (const s of stats.values()) {
      if (s.type !== 'candidate-pair' || !s.nominated || s.state !== 'succeeded') continue;
      const type = (id: string): string => (stats.get(id) as { candidateType?: string } | undefined)?.candidateType ?? '?';
      return { local: type(s.localCandidateId), remote: type(s.remoteCandidateId), rtt: typeof s.currentRoundTripTime === 'number' ? s.currentRoundTripTime * 1000 : null };
    }
    return null;
  }
}

/** 連上配對伺服器；id 已被使用時回傳 null */
async function openPeer(id?: string): Promise<Peer | null> {
  // 單機遊玩用不到，需要時才下載
  const lib = await import('peerjs');
  const options: PeerOptions = { config: { iceServers: ICE }, debug: 0 };
  const peer = id ? new lib.Peer(id, options) : new lib.Peer(options);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => fail(), JOIN_TIMEOUT);
    const fail = () => {
      clearTimeout(timer);
      peer.destroy();
      reject(new ConnectFailure('server'));
    };
    peer.once('open', () => {
      clearTimeout(timer);
      peer.off('error');
      resolve(peer);
    });
    peer.on('error', (e) => {
      if (e.type !== 'unavailable-id') return fail();
      clearTimeout(timer);
      peer.destroy();
      resolve(null);
    });
  });
}

/** 開一個房間。人數限制由上層的 HostSession 處理 */
export async function hostRoom(): Promise<{ transport: PeerTransport; code: string }> {
  for (let i = 0; i < 5; i++) {
    const code = newRoomCode();
    const peer = await openPeer(PREFIX + code);
    if (!peer) continue;
    const transport = new PeerTransport(peer, 'host');
    peer.on('connection', (conn) => conn.once('open', () => transport.attach(conn)));
    // 配對伺服器斷線不影響已經連上的人；重新連上後，新的人才能加入
    peer.on('disconnected', () => {
      if (!peer.destroyed) setTimeout(() => !peer.destroyed && peer.disconnected && peer.reconnect(), 2000);
    });
    peer.on('error', () => {});
    return { transport, code };
  }
  throw new ConnectFailure('server');
}

export async function joinRoom(code: string): Promise<PeerTransport> {
  const peer = await openPeer();
  if (!peer) throw new ConnectFailure('server');
  return new Promise((resolve, reject) => {
    const fail = (reason: ConnectError) => {
      clearTimeout(timer);
      peer.destroy();
      reject(new ConnectFailure(reason));
    };
    const timer = setTimeout(() => fail('blocked'), JOIN_TIMEOUT);
    const conn = peer.connect(PREFIX + code, { serialization: 'raw', reliable: true });
    peer.on('error', (e) => {
      if (!conn.open) fail(e.type === 'peer-unavailable' ? 'notFound' : e.type === 'webrtc' ? 'blocked' : 'server');
    });
    conn.on('error', () => {
      if (!conn.open) fail('blocked');
    });
    conn.once('open', () => {
      clearTimeout(timer);
      const transport = new PeerTransport(peer, 'guest');
      transport.attach(conn);
      resolve(transport);
    });
  });
}
