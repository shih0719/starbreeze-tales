import type { Channel, Role, Transport, TransportHandlers } from './transport';

// 測試用的假連線：同一個程序內把房主與訪客接起來，可以模擬延遲、抖動與掉包。
// 時間由 advance 推進、亂數固定種子，所以測試結果每次都一樣。

export interface LinkQuality {
  /** 單程延遲（秒） */
  latency: number;
  /** 額外的隨機延遲上限（秒） */
  jitter: number;
  /** 掉包機率 0..1。可靠通道不會真的遺失，而是晚一個來回才送到 */
  loss: number;
}

export const PERFECT_LINK: LinkQuality = { latency: 0, jitter: 0, loss: 0 };

const HOST = 'host';

interface Packet {
  at: number;
  seq: number;
  from: string;
  to: string;
  data: string;
}

export class FakeNetwork {
  quality: LinkQuality;
  /** 送出、遺失的封包數與總字元數（觀察流量用） */
  readonly stats = { sent: 0, lost: 0, chars: 0 };
  readonly host: Transport;
  private readonly ends = new Map<string, FakeEnd>();
  private queue: Packet[] = [];
  private now = 0;
  private seq = 0;
  /** 可靠通道上一個封包的送達時間，後面的不能超車 */
  private readonly lastReliable = new Map<string, number>();
  private seed: number;

  constructor(quality: Partial<LinkQuality> = {}, seed = 1) {
    this.quality = { ...PERFECT_LINK, ...quality };
    this.seed = seed >>> 0;
    const host = new FakeEnd(this, HOST, 'host');
    this.ends.set(HOST, host);
    this.host = host;
  }

  /** 一位訪客連上房主；雙方的 open 會在下一次 advance 之前立刻通知 */
  join(id: string): Transport {
    if (this.ends.has(id)) throw new Error(`重複的連線 id：${id}`);
    const guest = new FakeEnd(this, id, 'guest');
    const host = this.ends.get(HOST)!;
    this.ends.set(id, guest);
    guest.link(HOST);
    host.link(id);
    return guest;
  }

  /** 推進時間，把到期的封包送達 */
  advance(dt: number): void {
    this.now += dt;
    for (;;) {
      const due = this.queue.filter((p) => p.at <= this.now + 1e-9).sort((a, b) => a.at - b.at || a.seq - b.seq)[0];
      if (!due) return;
      this.queue.splice(this.queue.indexOf(due), 1);
      this.ends.get(due.to)?.receive(due.from, due.data);
    }
  }

  transmit(from: string, to: string, channel: Channel, data: string): void {
    const { latency, jitter, loss } = this.quality;
    this.stats.sent++;
    this.stats.chars += data.length;
    let at = this.now + latency + this.rand() * jitter;
    if (channel === 'fast') {
      if (this.rand() < loss) {
        this.stats.lost++;
        return;
      }
    } else {
      // 每掉一次就多等一個來回重送
      while (this.rand() < Math.min(loss, 0.9)) at += latency * 2 + 0.02;
      const key = `${from}>${to}`;
      at = Math.max(at, this.lastReliable.get(key) ?? 0);
      this.lastReliable.set(key, at);
    }
    this.queue.push({ at, seq: this.seq++, from, to, data });
  }

  disconnect(a: string, b: string): void {
    this.queue = this.queue.filter((p) => !((p.from === a && p.to === b) || (p.from === b && p.to === a)));
    this.lastReliable.delete(`${a}>${b}`);
    this.lastReliable.delete(`${b}>${a}`);
    const [x, y] = [this.ends.get(a), this.ends.get(b)];
    for (const id of [a, b]) if (id !== HOST) this.ends.delete(id);
    x?.unlink(b);
    y?.unlink(a);
  }

  private rand(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }
}

class FakeEnd implements Transport {
  readonly peers: string[] = [];
  private handlers: TransportHandlers | null = null;

  constructor(
    private readonly net: FakeNetwork,
    private readonly id: string,
    readonly role: Role,
  ) {}

  listen(handlers: TransportHandlers): void {
    this.handlers = handlers;
    for (const p of [...this.peers]) handlers.open(p);
  }

  link(peer: string): void {
    this.peers.push(peer);
    this.handlers?.open(peer);
  }

  unlink(peer: string): void {
    const i = this.peers.indexOf(peer);
    if (i < 0) return;
    this.peers.splice(i, 1);
    this.handlers?.close(peer);
  }

  receive(from: string, data: string): void {
    if (this.peers.includes(from)) this.handlers?.message(from, data);
  }

  send(peer: string, channel: Channel, data: string): void {
    if (this.peers.includes(peer)) this.net.transmit(this.id, peer, channel, data);
  }

  drop(peer: string): void {
    this.net.disconnect(this.id, peer);
  }

  close(): void {
    for (const p of [...this.peers]) this.net.disconnect(this.id, p);
  }
}
