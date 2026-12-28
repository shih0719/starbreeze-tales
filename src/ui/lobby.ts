import { ConnectFailure, hostRoom, joinRoom, parseRoomCode, type PeerTransport } from '../net/peerTransport';
import { GuestSession } from '../net/guestSession';
import { HostSession } from '../net/hostSession';
import { withLag } from '../net/lag';
import { NAME_MAX, ROOM_SIZE, cleanName } from '../net/protocol';
import { END_TEXT, type EndReason, type Session } from '../net/session';
import type { Transport } from '../net/transport';
import type { SimWorld } from '../sim/world';
import { TRIAL_KINDS, type TrialKind } from '../sim/trial';

// 連線大廳：開房間、用房號或邀請連結加入、顯示連線狀態與失敗原因。

const NAME_KEY = 'starbreeze-tales.name';
const $ = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E;

export interface LobbyHooks {
  /** 不能連線的原因（例如正在試煉中）；可以就回傳 null */
  blocked(): string | null;
  /** 訪客可能一加入就收到試煉快照，先備妥場景。 */
  loadTrial(): Promise<void>;
  /** 連線即將建立，整理場地 */
  prepare(): void;
  /** 連線開始、結束、或名單改變 */
  changed(): void;
  notice(text: string): void;
  startTrial(kind: TrialKind): void;
}

/** 接受房號，也接受整條邀請連結 */
export function readInvite(raw: string): string | null {
  const m = /[?&]room=([^&#]+)/.exec(raw);
  return parseRoomCode(m ? m[1] : raw);
}

export class Lobby {
  open = false;
  session: Session | null = null;
  private code = '';
  private busy = false;
  /** 每次嘗試連線加 1；取消後才完成的連線要丟掉 */
  private attempt = 0;
  private known: string[] = [];

  constructor(
    private readonly world: SimWorld,
    private readonly hooks: LobbyHooks,
  ) {
    const name = $<HTMLInputElement>('lobby-name');
    name.maxLength = NAME_MAX;
    try {
      name.value = localStorage.getItem(NAME_KEY) ?? '';
    } catch {
      // 沒有存檔權限時每次重新輸入即可
    }
    $('lobby-host').onclick = () => void this.host();
    $('lobby-join').onclick = () => void this.join();
    $('lobby-cancel').onclick = () => this.cancel();
    $('lobby-leave').onclick = () => this.session?.leave();
    $('lobby-copy').onclick = () => void this.copy();
    $('lobby-close').onclick = () => this.hide();
    for (const kind of TRIAL_KINDS) {
      $('lobby-' + kind).onclick = () => {
        this.hide();
        hooks.startTrial(kind);
      };
    }
    $('net').onclick = () => (this.open ? this.hide() : this.show());
    $('lobby').addEventListener('keydown', (e) => {
      // 大廳裡的按鍵不能傳到遊戲
      e.stopPropagation();
      if (e.key === 'Escape') this.hide();
      if (e.key === 'Enter' && e.target === $('lobby-code')) void this.join();
    });
    this.render();

    const invite = new URLSearchParams(location.search).get('room');
    if (invite) {
      $<HTMLInputElement>('lobby-code').value = invite.toUpperCase();
      this.show();
      this.say(parseRoomCode(invite) ? '你收到了邀請。輸入名字後按「加入」' : '邀請連結裡的房號不正確，請再跟房主確認', !parseRoomCode(invite));
    }
  }

  show(): void {
    this.open = true;
    $('lobby').classList.add('show');
    this.render();
    if (!this.session && !this.busy) $<HTMLInputElement>('lobby-name').focus();
  }

  hide(): void {
    this.open = false;
    $('lobby').classList.remove('show');
    (document.activeElement as HTMLElement | null)?.blur();
  }

  nameOf(id: string): string | null {
    return this.session?.members.find((m) => m.id === id)?.name ?? null;
  }

  private say(text: string, bad = false): void {
    $('lobby-message').textContent = text;
    $('lobby-message').classList.toggle('bad', bad);
  }

  private myName(): string {
    const name = cleanName($<HTMLInputElement>('lobby-name').value);
    try {
      localStorage.setItem(NAME_KEY, name);
    } catch {
      // 同上
    }
    return name;
  }

  /** 共同流程：檢查能不能連線、顯示等待、失敗時說明原因 */
  private async connect(text: string, open: () => Promise<PeerTransport>, start: (t: Transport) => void): Promise<void> {
    if (this.busy || this.session) return;
    const why = this.hooks.blocked();
    if (why) return this.say(why, true);
    const mine = ++this.attempt;
    this.busy = true;
    this.say(text);
    this.render();
    try {
      await this.hooks.loadTrial();
      if (mine !== this.attempt) return;
      const transport = await open();
      if (mine !== this.attempt) return transport.close();
      const blocked = this.hooks.blocked();
      if (blocked) {
        transport.close();
        throw new Error(blocked);
      }
      this.hooks.prepare();
      const q = new URLSearchParams(location.search);
      start(withLag(transport, Number(q.get('lag')) || 0, Number(q.get('loss')) || 0));
    } catch (e) {
      if (mine !== this.attempt) return;
      this.busy = false;
      this.say(e instanceof ConnectFailure || e instanceof Error ? e.message : '連線失敗，請再試一次', true);
    }
    this.render();
  }

  private host(): Promise<void> {
    return this.connect(
      '建立房間中…',
      async () => {
        const { transport, code } = await hostRoom();
        this.code = code;
        return transport;
      },
      (t) => {
        this.busy = false;
        this.say('把邀請連結或房號傳給朋友');
        this.known = [];
        this.session = new HostSession(t, this.world, this.myName(), { members: () => this.onMembers(), end: (r) => this.onEnd(r) });
        this.hooks.changed();
      },
    );
  }

  private join(): Promise<void> {
    const code = readInvite($<HTMLInputElement>('lobby-code').value);
    if (!code) {
      this.say('房號是 6 個英文字母或數字，也可以直接貼上邀請連結', true);
      return Promise.resolve();
    }
    return this.connect(
      '連線中…最多需要 15 秒',
      () => joinRoom(code),
      (t) => {
        this.code = code;
        this.known = [];
        this.say('已連上，等待房主回應…');
        this.session = new GuestSession(t, this.world, this.myName(), { members: () => this.onMembers(), end: (r) => this.onEnd(r) });
        this.hooks.changed();
      },
    );
  }

  private cancel(): void {
    this.attempt++;
    this.busy = false;
    if (this.session) this.session.leave();
    else this.say('已取消');
    this.render();
  }

  private onMembers(): void {
    const s = this.session;
    if (!s) return;
    const names = s.members.map((m) => m.name);
    if (s.role === 'guest' && this.busy) {
      this.busy = false;
      this.hide();
      this.hooks.notice(`已加入 ${names[0]} 的房間`);
    } else if (s.role === 'host') {
      if (names.length > Math.max(1, this.known.length)) this.hooks.notice(`${names[names.length - 1]} 加入了`);
      if (names.length < this.known.length) this.hooks.notice(`${this.known[this.known.length - 1]} 離開了`);
    }
    this.known = names;
    this.say(s.members.length < ROOM_SIZE ? '把邀請連結或房號傳給朋友' : s.role === 'host' ? '人到齊了，可以開始試煉' : '由房主決定何時開始試煉');
    this.hooks.changed();
    this.render();
  }

  private onEnd(reason: EndReason): void {
    this.session = null;
    this.busy = false;
    this.attempt++;
    this.say(END_TEXT[reason], reason !== 'left');
    this.hooks.changed();
    // 不是自己離開的，要讓玩家看到原因
    if (reason !== 'left') this.show();
    this.render();
  }

  private get link(): string {
    return `${location.origin}${location.pathname}?room=${this.code}`;
  }

  private async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.link);
      this.say('已複製邀請連結');
    } catch {
      this.say('瀏覽器不允許複製，請直接把房號告訴朋友', true);
    }
  }

  private render(): void {
    const s = this.session;
    const inRoom = s !== null && !this.busy;
    $('lobby-out').hidden = inRoom || this.busy;
    $('lobby-in').hidden = !inRoom;
    $('lobby-cancel').hidden = !this.busy;
    $('lobby-room').textContent = this.code;
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
    $('lobby-local').hidden = !local;
    for (const kind of TRIAL_KINDS) {
      const button = $<HTMLButtonElement>('lobby-' + kind);
      button.hidden = s?.role !== 'host';
      button.disabled = !s?.playing || this.world.trial.active;
    }
    // 名字來自其他玩家，只能用 textContent
    $('lobby-members').replaceChildren(
      ...Array.from({ length: ROOM_SIZE }, (_, i) => {
        const li = document.createElement('li');
        const m = s?.members[i];
        li.className = m ? m.id : 'empty';
        li.textContent = m ? `${m.name}${i === 0 ? '（房主）' : ''}` : '等待朋友加入…';
        return li;
      }),
    );
    this.update();
  }

  /** 每幀更新狀態列 */
  update(): void {
    const s = this.session;
    let text = document.body.classList.contains('mobile') ? '兩人連線' : '👥 兩人連線（O）';
    if (this.busy) text = '連線中…';
    else if (s && !s.playing) text = `房間 ${this.code}・等待朋友`;
    else if (s) text = s.quiet ? '⚠ 等待對方回應…' : `房間 ${this.code}${s.rtt === null ? '' : `・延遲 ${Math.round(s.rtt)} ms`}`;
    const el = $('net');
    if (el.textContent !== text) el.textContent = text;
    el.classList.toggle('connected', !!s);
    el.classList.toggle('bad', !!s?.quiet);
  }
}
