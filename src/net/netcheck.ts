import { ConnectFailure, hostRoom, joinRoom, parseRoomCode, type PeerTransport } from './peerTransport';

// 連線測試頁（只在開發伺服器提供）：確認能否直連，並量測延遲與掉包。

const $ = <E extends HTMLElement>(id: string) => document.getElementById(id) as E;
const log = (s: string) => ($('log').textContent += `${s}\n`);

const RATE = 20;
const SECONDS = 10;
/** 接近一份遊戲快照的大小 */
const PAD = 'x'.repeat(900);

function run(tr: PeerTransport): void {
  tr.listen({
    open: (peer) => {
      log('已連上，測試 10 秒…');
      const sentAt = new Map<string, number>();
      const rtts: Record<string, number[]> = { fast: [], reliable: [] };
      waiting.set(peer, (tag) => {
        const t = sentAt.get(tag);
        if (t !== undefined) rtts[tag.split(':')[0]].push(performance.now() - t);
        sentAt.delete(tag);
      });
      let n = 0;
      const timer = setInterval(() => {
        for (const ch of ['fast', 'reliable'] as const) {
          sentAt.set(`${ch}:${n}`, performance.now());
          tr.send(peer, ch, `ping|${ch}:${n}|${PAD}`);
        }
        if (++n < RATE * SECONDS) return;
        clearInterval(timer);
        setTimeout(async () => {
          const p = await tr.path(peer);
          log(p ? `路徑：${p.local} ↔ ${p.remote}（${p.local === 'relay' || p.remote === 'relay' ? '中繼' : '直連'}）` : '路徑：查不到');
          for (const ch of ['fast', 'reliable']) {
            const r = rtts[ch].sort((a, b) => a - b);
            const at = (q: number) => (r.length ? r[Math.floor((r.length - 1) * q)].toFixed(1) : '-');
            log(`${ch}：收到 ${r.length} / ${n}，來回中位數 ${at(0.5)} ms，最慢 5% 為 ${at(0.95)} ms`);
          }
          log('測試完成');
        }, 1500);
      }, 1000 / RATE);
    },
    message: (peer, data) => {
      const [kind, tag] = data.split('|');
      if (kind === 'ping') tr.send(peer, tag.startsWith('fast') ? 'fast' : 'reliable', `pong|${tag}|${PAD}`);
      else waiting.get(peer)?.(tag);
    },
    close: () => log('對方已離線'),
  });
}

const waiting = new Map<string, (tag: string) => void>();

async function attempt(work: () => Promise<PeerTransport>): Promise<void> {
  $<HTMLButtonElement>('host').disabled = $<HTMLButtonElement>('join').disabled = true;
  try {
    run(await work());
  } catch (e) {
    log(e instanceof ConnectFailure ? `失敗：${e.message}` : `失敗：${String(e)}`);
    $<HTMLButtonElement>('host').disabled = $<HTMLButtonElement>('join').disabled = false;
  }
}

$('host').onclick = () =>
  attempt(async () => {
    const { transport, code } = await hostRoom();
    $('code').textContent = code;
    log('房間已建立，等待對方加入');
    return transport;
  });

$('join').onclick = () => {
  const code = parseRoomCode($<HTMLInputElement>('room').value);
  if (!code) return log('房號格式不對，應該是 6 個英數字');
  void attempt(() => joinRoom(code));
};
