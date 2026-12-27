import { T, makeAttack } from '../tuning';
import { cloneLoadout, type Loadout } from '../progress/build';
import type { Act, PlayerSnap } from '../sim/snap';
import type { SimWorld } from '../sim/world';
import { guestMaySend, isShared, type NetEvent } from './events';
import { HOST_SLOT, PROTOCOL, ROOM_SIZE, SLOTS, cleanName, decodeGuest, encode, helloVersion, tuningHash, type GuestMsg, type HostMsg, type Member, type RejectReason } from './protocol';
import { HANDSHAKE, PING_EVERY, QUIET, SILENCE, replay, type Session, type SessionHooks } from './session';
import { SEND_EVERY, Timeline } from './timeline';
import type { Channel, Transport } from './transport';

/** 換場景時角色彼此錯開的距離要與 SimWorld.placePlayers 一致 */
const SPACING = 1;
/** 通知對方原因後，等訊息送達再中斷 */
const DROP_DELAY = 1;

interface Guest {
  peer: string;
  /** 還沒通過檢查時為 null */
  member: Member | null;
  timeline: Timeline<PlayerSnap>;
  acts: Act[];
  /** 等這一步結束後送出的事件 */
  out: NetEvent[];
  /** 等這一步結束後要送出的換場景位置 */
  warp: { x: number; z: number } | null;
  /** 多久沒收到訊息 */
  silent: number;
  /** 大於 0 時倒數後中斷 */
  dropIn: number;
  rtt: number | null;
}

/** 房主：模擬整個世界，把結果送給訪客，並結算訪客送來的動作 */
export class HostSession implements Session {
  readonly role = 'host';
  private readonly guests = new Map<string, Guest>();
  private readonly me: Member;
  private epoch = 1;
  private tick = 0;
  /** 正在重播哪位訪客的事件；不要再傳回給他 */
  private replaying: Guest | null = null;
  private readonly pings = new Map<number, number>();
  private ended = false;

  constructor(
    private readonly transport: Transport,
    private readonly world: SimWorld,
    name: string,
    private readonly hooks: SessionHooks = {},
  ) {
    const player = world.players.find((p) => !p.remote)!;
    this.me = { id: HOST_SLOT, name: cleanName(name), loadout: cloneLoadout(player.loadout) };
    world.role = 'host';
    world.bus.tap = (name, e) => this.onEvent([name, e] as NetEvent);
    transport.listen({
      open: (peer) => {
        this.guests.set(peer, { peer, member: null, timeline: new Timeline(), acts: [], out: [], warp: null, silent: 0, dropIn: 0, rtt: null });
      },
      message: (peer, data) => {
        const g = this.guests.get(peer);
        if (g && g.dropIn === 0) this.receive(g, data);
      },
      close: (peer) => {
        const g = this.guests.get(peer);
        if (g) this.remove(g);
      },
    });
  }

  private get joined(): (Guest & { member: Member })[] {
    return [...this.guests.values()].filter((g): g is Guest & { member: Member } => g.member !== null);
  }

  get members(): readonly Member[] {
    return [this.me, ...this.joined.map((g) => g.member)];
  }

  get playing(): boolean {
    return this.joined.length > 0;
  }

  get rtt(): number | null {
    return this.joined.reduce<number | null>((m, g) => (g.rtt === null ? m : Math.max(m ?? 0, g.rtt)), null);
  }

  get quiet(): boolean {
    return this.joined.some((g) => g.silent > QUIET);
  }

  // ───────────────────────── 收 ─────────────────────────

  private receive(g: Guest, data: string): void {
    g.silent = 0;
    if (!g.member) {
      const version = helloVersion(data);
      if (version === null) return;
      if (version !== PROTOCOL) return this.reject(g, 'version');
    }
    const m = decodeGuest(data);
    if (!m) return;
    if (g.member) this.handle(g, g.member, m);
    else if (m.t === 'hello') this.welcome(g, m);
  }

  private welcome(g: Guest, m: Extract<GuestMsg, { t: 'hello' }>): void {
    if (m.tuning !== tuningHash()) return this.reject(g, 'tuning');
    const slot = SLOTS.slice(0, ROOM_SIZE).find((s) => s !== HOST_SLOT && !this.joined.some((o) => o.member.id === s));
    if (!slot) return this.reject(g, 'full');
    if (this.world.trial.active) return this.reject(g, 'busy');

    g.member = { id: slot, name: cleanName(m.name), loadout: m.loadout };
    const host = this.world.players.find((p) => p.id === HOST_SLOT)!;
    const p = this.world.addPlayer(slot);
    p.remote = true;
    p.setLoadout(m.loadout);
    p.reset(host.pos.x + SPACING, host.pos.z);
    this.world.confine(p.pos);
    g.warp = { x: p.pos.x, z: p.pos.z };
    this.scaleEnemies();
    this.send(g, 'reliable', { t: 'welcome', you: slot, members: [...this.members] });
    this.tellMembers(g);
  }

  private scaleEnemies(): void {
    this.world.setEnemyHp(1 + (T.coop.enemyHp - 1) * (this.world.players.length - 1));
  }

  private reject(g: Guest, reason: RejectReason): void {
    this.send(g, 'reliable', { t: 'reject', reason });
    g.dropIn = DROP_DELAY;
  }

  private handle(g: Guest, member: Member, m: GuestMsg): void {
    switch (m.t) {
      case 'state':
        if (m.ep === this.epoch && m.me.id === member.id) g.timeline.push(m.at, m.me);
        break;
      case 'ev':
        if (m.ep === this.epoch) g.timeline.pushEvents(m.at, m.list.filter((ev) => guestMaySend(member.id, ev)));
        break;
      case 'acts':
        if (m.ep === this.epoch) g.acts.push(...m.list);
        break;
      case 'loadout':
        member.loadout = m.loadout;
        this.world.players.find((p) => p.id === member.id)?.setLoadout(m.loadout);
        this.tellMembers();
        break;
      case 'ping':
        this.send(g, 'reliable', { t: 'pong', id: m.id });
        break;
      case 'pong': {
        const at = this.pings.get(m.id);
        if (at !== undefined) g.rtt = performance.now() - at;
        break;
      }
    }
  }

  // ───────────────────────── 每個邏輯步 ─────────────────────────

  beforeStep(dt: number): void {
    for (const g of [...this.guests.values()]) {
      g.silent += dt;
      if (g.dropIn > 0) {
        g.dropIn -= dt;
        if (g.dropIn <= 0) this.transport.drop(g.peer);
        continue;
      }
      if (g.silent > (g.member ? SILENCE : HANDSHAKE)) {
        this.transport.drop(g.peer);
        continue;
      }
      if (!g.member) continue;
      const id = g.member.id;
      for (const act of g.acts.splice(0)) this.perform(act);
      g.timeline.advance(dt);
      // 換場景後時間軸是空的，訪客的狀態跟上之前會停在新位置
      const b = g.timeline.sample();
      if (b) this.world.players.find((p) => p.id === id)?.load(b);
      this.replaying = g;
      for (const ev of g.timeline.takeEvents()) replay(this.world, ev, HOST_SLOT);
      this.replaying = null;
    }
  }

  /** 結算訪客的動作 */
  private perform(act: Act): void {
    const { world } = this;
    if (act.k === 'met') {
      // 訪客已經自己播過消失的特效，這裡只把物件拿掉
      const shot = act.what === 'shot' ? world.projectiles.find((p) => p.id === act.id) : act.what === 'wind' ? world.hazards.find((h) => h.id === act.id) : undefined;
      if (shot) shot.removed = true;
      if (act.what === 'enemy') world.enemies.find((e) => e.id === act.id && e.alive)?.contactBlocked(act.atk);
      return;
    }
    const tg = world.targets.find((x) => x.id === act.target);
    if (!tg?.alive) return;
    switch (act.k) {
      case 'hit': {
        const spec = makeAttack({ name: '隊友', damage: act.damage, stagger: act.stagger, hitstop: act.hitstop, knockback: act.knockback });
        tg.receiveHit({ spec, dirX: act.dirX, dirZ: act.dirZ, heavy: act.heavy, breakBonus: act.breakBonus, breakExtend: act.breakExtend });
        break;
      }
      case 'hold':
        tg.holdBreak(act.secs);
        break;
      case 'chill':
        tg.chill?.(act.secs);
        break;
      case 'launch':
        world.enemies.find((e) => e.id === act.target)?.launch(act.secs);
        break;
      case 'pull':
        world.enemies.find((e) => e.id === act.target)?.pullToward(act, act.amount);
        break;
    }
  }

  private onEvent(ev: NetEvent): void {
    if (ev[0] === 'warp') return this.newEpoch(ev[1]);
    if (!isShared(ev[0])) return;
    if (ev[0] === 'trialClear' && this.world.trial.result) this.broadcast('reliable', { t: 'result', result: this.world.trial.result });
    for (const g of this.joined) if (g !== this.replaying) g.out.push(ev);
  }

  private newEpoch(at: { x: number; z: number }): void {
    // 舊場景最後的事件（例如帶回獎勵）要先送出
    this.flush();
    this.epoch++;
    for (const g of this.joined) {
      const i = this.world.players.findIndex((p) => p.id === g.member.id);
      g.warp = { x: at.x + i * SPACING, z: at.z };
      g.acts = [];
      g.timeline.restart();
    }
  }

  private flush(): void {
    for (const g of this.joined) if (g.out.length && !g.warp) this.send(g, 'reliable', { t: 'ev', at: this.world.time, ep: this.epoch, list: g.out.splice(0) });
  }

  afterStep(): void {
    if (!this.playing) return;
    const { world } = this;
    const head = { at: world.time, ep: this.epoch };
    const due = ++this.tick % SEND_EVERY === 0;
    const snap = due || this.joined.some((g) => g.warp) ? world.snap() : null;
    if (snap) {
      const fast = due ? encode({ t: 'snap', ...head, world: snap }) : '';
      for (const g of this.joined) {
        if (g.warp) {
          this.send(g, 'reliable', { t: 'warp', ...head, ...g.warp, world: snap });
          g.warp = null;
        } else if (due) this.transport.send(g.peer, 'fast', fast);
      }
    }
    this.flush();
    if (this.tick % PING_EVERY === 0) this.ping();
  }

  private ping(): void {
    this.pings.delete(this.tick - PING_EVERY * SILENCE);
    this.pings.set(this.tick, performance.now());
    this.broadcast('reliable', { t: 'ping', id: this.tick });
  }

  // ───────────────────────── 送 ─────────────────────────

  private send(g: Guest, channel: Channel, m: HostMsg): void {
    this.transport.send(g.peer, channel, encode(m));
  }

  private broadcast(channel: Channel, m: HostMsg): void {
    for (const g of this.joined) this.send(g, channel, m);
  }

  private tellMembers(except?: Guest): void {
    for (const g of this.joined) if (g !== except) this.send(g, 'reliable', { t: 'members', members: [...this.members] });
    this.hooks.members?.();
  }

  setLoadout(l: Loadout): void {
    this.me.loadout = cloneLoadout(l);
    this.tellMembers();
  }

  private remove(g: Guest): void {
    this.guests.delete(g.peer);
    if (!g.member) return;
    this.world.removePlayer(g.member.id);
    this.scaleEnemies();
    if (!this.ended) this.tellMembers();
  }

  leave(): void {
    if (this.ended) return;
    this.ended = true;
    this.transport.close();
    for (const g of [...this.guests.values()]) this.remove(g);
    this.world.bus.tap = null;
    this.world.role = 'solo';
    this.hooks.end?.('left');
  }
}
