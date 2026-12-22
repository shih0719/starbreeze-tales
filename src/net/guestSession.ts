import { cloneLoadout, type Loadout } from '../progress/build';
import type { Act, WorldSnap } from '../sim/snap';
import type { PlayerSim } from '../sim/player';
import type { SimWorld } from '../sim/world';
import { guestMaySend, isShared, type NetEvent } from './events';
import { HOST_SLOT, PROTOCOL, cleanName, decodeHost, encode, tuningHash, type GuestMsg, type HostMsg, type Member } from './protocol';
import { Replica } from './replica';
import { HANDSHAKE, PING_EVERY, QUIET, SILENCE, replay, type EndReason, type Session, type SessionHooks } from './session';
import { SEND_EVERY, Timeline } from './timeline';
import type { Channel, Transport } from './transport';

/** 連續收到這麼多筆看不懂的訊息就放棄 */
const MAX_BAD = 20;

/** 訪客：只模擬自己的角色，其他一切照房主的快照播放 */
export class GuestSession implements Session {
  readonly role = 'guest';
  members: readonly Member[] = [];
  /** 已進入房主的世界 */
  playing = false;
  rtt: number | null = null;
  private readonly me: PlayerSim;
  private readonly timeline = new Timeline<WorldSnap>();
  private readonly replica: Replica;
  private readonly out: NetEvent[] = [];
  private epoch = 0;
  private tick = 0;
  private silent = 0;
  private bad = 0;
  private replaying = false;
  private ended = false;
  private peer: string | null = null;
  private readonly pings = new Map<number, number>();

  constructor(
    private readonly transport: Transport,
    private readonly world: SimWorld,
    name: string,
    private readonly hooks: SessionHooks = {},
  ) {
    this.me = world.players.find((p) => !p.remote)!;
    this.replica = new Replica(world, (id) => this.dress(id));
    transport.listen({
      open: (peer) => {
        this.peer = peer;
        this.send('reliable', { t: 'hello', protocol: PROTOCOL, tuning: tuningHash(), name: cleanName(name), loadout: cloneLoadout(this.me.loadout) });
      },
      message: (_peer, data) => this.receive(data),
      close: () => this.end('closed'),
    });
  }

  get quiet(): boolean {
    return this.silent > QUIET;
  }

  // ───────────────────────── 收 ─────────────────────────

  private receive(data: string): void {
    if (this.ended) return;
    const m = decodeHost(data);
    if (!m) {
      if (++this.bad >= MAX_BAD) this.end('badData');
      return;
    }
    this.bad = 0;
    this.silent = 0;
    this.handle(m);
  }

  private handle(m: HostMsg): void {
    switch (m.t) {
      case 'reject':
        this.end(m.reason);
        break;
      case 'welcome':
        if (!this.playing) this.enter(m.you);
        this.setMembers(m.members);
        break;
      case 'members':
        this.setMembers(m.members);
        break;
      case 'warp':
        if (this.playing) this.warp(m);
        break;
      case 'snap':
        if (m.ep === this.epoch) this.timeline.push(m.at, m.world);
        break;
      case 'ev':
        if (m.ep === this.epoch) this.timeline.pushEvents(m.at, m.list);
        break;
      case 'result':
        this.world.trial.result = m.result;
        break;
      case 'ping':
        this.send('reliable', { t: 'pong', id: m.id });
        break;
      case 'pong': {
        const at = this.pings.get(m.id);
        if (at !== undefined) this.rtt = performance.now() - at;
        break;
      }
    }
  }

  private enter(slot: string): void {
    const { world } = this;
    this.playing = true;
    world.role = 'guest';
    world.waves.phase = 'off';
    for (const p of [...world.players]) if (p !== this.me) world.removePlayer(p.id);
    this.replica.clear();
    this.me.id = slot;
    world.bus.tap = (name, e) => {
      const ev = [name, e] as NetEvent;
      if (!this.replaying && this.epoch > 0 && isShared(name) && guestMaySend(this.me.id, ev)) this.out.push(ev);
    };
  }

  private setMembers(list: readonly Member[]): void {
    this.members = list;
    for (const m of list) this.dress(m.id);
    this.hooks.members?.();
  }

  /** 讓隊友的 HP 上限等能力與他的配置一致 */
  private dress(id: string): void {
    const m = this.members.find((x) => x.id === id);
    if (m && id !== this.me.id) this.world.players.find((p) => p.id === id)?.setLoadout(m.loadout);
  }

  /** 房主換了場景：把自己移過去並回滿狀態 */
  private warp(m: Extract<HostMsg, { t: 'warp' }>): void {
    const { world, me } = this;
    // 舊場景還沒播的事件要補完（獎勵），但不再判定攻擊
    this.play(this.timeline.restart().filter((ev) => ev[0] !== 'enemyAttack'));
    this.epoch = m.ep;
    this.out.length = 0;
    world.outbox.length = 0;
    this.replica.clear();
    this.timeline.push(m.at, m.world);
    // 先套用新場景，自己才不會被舊場景的邊界推走
    this.replica.apply({ now: m.world, next: null, u: 0, age: 0 }, 0, me.id);
    me.reset(m.x, m.z);
    world.lumiOf(me).reset();
    this.replaying = true;
    world.bus.emit('warp', { x: m.x, z: m.z });
    this.replaying = false;
  }

  private play(events: readonly NetEvent[]): void {
    for (const ev of events) {
      // 敵人攻擊的判定會產生自己的事件（受傷、格擋），那些要傳出去
      this.replaying = ev[0] !== 'enemyAttack';
      replay(this.world, ev, this.me.id);
    }
    this.replaying = false;
  }

  // ───────────────────────── 每個邏輯步 ─────────────────────────

  beforeStep(dt: number): void {
    if (this.ended) return;
    this.silent += dt;
    if (this.silent > (this.playing ? SILENCE : HANDSHAKE)) return this.end(this.playing ? 'timeout' : 'noReply');
    if (this.epoch === 0) return;
    this.timeline.advance(dt);
    const b = this.timeline.sample();
    if (b) this.replica.apply(b, dt, this.me.id);
    this.play(this.timeline.takeEvents());
  }

  afterStep(): void {
    if (this.ended || this.epoch === 0) return;
    this.tick++;
    const at = this.world.time;
    const ep = this.epoch;
    const { outbox } = this.world;
    const due = this.tick % SEND_EVERY === 0;
    // 拉動敵人每一步都會產生，合併後再送；其他動作立刻送
    if (outbox.length && (due || outbox.some((a) => a.k !== 'pull'))) this.send('reliable', { t: 'acts', ep, list: mergePulls(outbox.splice(0)) });
    if (this.out.length) this.send('reliable', { t: 'ev', at, ep, list: this.out.splice(0) });
    if (due) this.send('fast', { t: 'state', at, ep, me: this.me.snap() });
    if (this.tick % PING_EVERY === 0) {
      this.pings.delete(this.tick - PING_EVERY * SILENCE);
      this.pings.set(this.tick, performance.now());
      this.send('reliable', { t: 'ping', id: this.tick });
    }
  }

  // ───────────────────────── 送 ─────────────────────────

  private send(channel: Channel, m: GuestMsg): void {
    if (this.peer !== null) this.transport.send(this.peer, channel, encode(m));
  }

  setLoadout(l: Loadout): void {
    this.send('reliable', { t: 'loadout', loadout: cloneLoadout(l) });
  }

  leave(): void {
    this.end('left');
  }

  private end(reason: EndReason): void {
    if (this.ended) return;
    this.ended = true;
    const { world } = this;
    this.transport.close();
    if (this.playing) {
      world.bus.tap = null;
      world.role = 'solo';
      world.outbox.length = 0;
      for (const p of [...world.players]) if (p !== this.me) world.removePlayer(p.id);
      this.me.id = HOST_SLOT;
      this.replica.clear();
      world.enemyHp = 1;
      // 還在試煉中的話，會帶回已通過區域的獎勵
      world.startTraining();
      world.placePlayers(0, 4);
    }
    this.playing = false;
    this.hooks.end?.(reason);
  }
}

function mergePulls(list: Act[]): Act[] {
  const out: Act[] = [];
  for (const a of list) {
    const same = a.k === 'pull' ? out.find((o): o is typeof a => o.k === 'pull' && o.target === a.target) : undefined;
    if (same && a.k === 'pull') Object.assign(same, { x: a.x, z: a.z, amount: same.amount + a.amount });
    else out.push(a);
  }
  return out;
}
