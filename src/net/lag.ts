import type { Channel, Transport } from './transport';

/** 測試用：在真的連線上再加單程延遲（毫秒）與掉包（%），在同一台電腦上也能感受遠距離連線 */
export function withLag(inner: Transport, ms: number, loss: number): Transport {
  if (ms <= 0 && loss <= 0) return inner;
  const later = (peer: string, channel: Channel, data: string) => {
    if (channel === 'fast' && Math.random() * 100 < loss) return;
    // 固定延遲，可靠通道的順序才不會亂；抖動由計時器本身產生
    setTimeout(() => inner.send(peer, channel, data), ms);
  };
  return {
    role: inner.role,
    get peers() {
      return inner.peers;
    },
    listen: (h) => inner.listen(h),
    send: later,
    drop: (p) => inner.drop(p),
    close: () => inner.close(),
  };
}
