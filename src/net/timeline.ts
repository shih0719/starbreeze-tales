import type { Blend } from '../sim/snap';
import type { NetEvent } from './events';

// 收到的資料有快有慢。這裡把另一端的狀態與事件延後一小段時間，照原本的節奏重播，
// 畫面才不會忽快忽慢。延後多久依網路的抖動自動調整。

/** 狀態每秒傳 20 次 */
export const SEND_EVERY = 3;

const MIN_DELAY = 0.075;
const MAX_DELAY = 0.3;
const MARGIN = 0.01;
/** 用最近幾份快照的抵達時間估計延遲與抖動（約 2 秒） */
const WINDOW = 40;
/** 播放位置差太多就直接跳過去，否則以略快或略慢的速度追上 */
const SNAP_GAP = 0.4;
const MAX_SLEW = 0.1;
/** 沒有新資料時最多往後推算的秒數 */
const MAX_AGE = 0.25;
/** 敵人的範圍攻擊晚到超過這麼久就不判定，避免打到早就離開的人 */
const LATE_ATTACK = 0.5;

export class Timeline<S> {
  /** 目前播放到另一端的哪個時間；還沒有資料時為 null */
  play: number | null = null;
  private clock = 0;
  /** 每份快照抵達時，比它自己的時間晚了多久 */
  private delays: number[] = [];
  /** 每份快照抵達時，比「上一份收到的快照」的時間晚了多久；掉包時會變大 */
  private gaps: number[] = [];
  private buf: { at: number; s: S }[] = [];
  private events: { at: number; ev: NetEvent }[] = [];

  /** 收到一份狀態 */
  push(at: number, s: S): void {
    const d = this.clock - at;
    // 其中一方曾經停住（例如分頁被放到背景），舊的估計不能再用
    if (this.delays.length && Math.abs(d - this.delays[this.delays.length - 1]) > 1) {
      this.delays = [];
      this.gaps = [];
    }
    this.delays.push(d);
    if (this.delays.length > WINDOW) this.delays.shift();

    const last = this.buf[this.buf.length - 1];
    if (last && at <= last.at) return; // 順序顛倒或重複
    this.buf.push({ at, s });
    if (!last || at - last.at > 1) return;
    this.gaps.push(this.clock - last.at);
    if (this.gaps.length > WINDOW) this.gaps.shift();
  }

  pushEvents(at: number, list: readonly NetEvent[]): void {
    for (const ev of list) this.events.push({ at, ev });
  }

  /** 目前刻意延後的秒數：播完一份時，下一份幾乎都已經到了（容許最差的 5% 來不及） */
  get delay(): number {
    if (!this.gaps.length) return MIN_DELAY;
    const s = [...this.gaps].sort((a, b) => a - b);
    const need = s[Math.floor((s.length - 1) * 0.95)] - Math.min(...this.delays);
    return Math.max(MIN_DELAY, Math.min(MAX_DELAY, need + MARGIN));
  }

  advance(dt: number): void {
    this.clock += dt;
    if (!this.delays.length) return;
    const target = this.clock - Math.min(...this.delays) - this.delay;
    if (this.play === null || Math.abs(target - this.play) > SNAP_GAP) this.play = target;
    else {
      const next = this.play + dt;
      this.play = next + Math.max(-MAX_SLEW * dt, Math.min(MAX_SLEW * dt, target - next));
    }
    // 只留播放位置之前的最後一份，與之後的全部
    while (this.buf.length > 1 && this.buf[1].at <= this.play) this.buf.shift();
  }

  sample(): Blend<S> | null {
    if (this.play === null || !this.buf.length) return null;
    const [a, b] = this.buf;
    const age = Math.max(0, Math.min(MAX_AGE, this.play - a.at));
    // 還沒播到第一份：先停在第一份
    if (!b || this.play < a.at) return { now: a.s, next: null, u: 0, age };
    return { now: a.s, next: b.s, u: Math.min(1, (this.play - a.at) / (b.at - a.at)), age };
  }

  /** 取出時間到了的事件；晚到的立刻處理 */
  takeEvents(): NetEvent[] {
    const play = this.play;
    if (!this.events.length || play === null) return [];
    const due = this.events.filter((e) => e.at <= play);
    if (due.length) this.events = this.events.filter((e) => e.at > play);
    return due.filter((e) => e.ev[0] !== 'enemyAttack' || play - e.at < LATE_ATTACK).map((e) => e.ev);
  }

  /** 換場景：丟掉舊狀態。回傳還沒播的事件，由呼叫端決定要不要處理 */
  restart(): NetEvent[] {
    const rest = this.events.map((e) => e.ev);
    this.events = [];
    this.buf = [];
    this.play = null;
    return rest;
  }
}
