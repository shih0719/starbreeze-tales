/** 分頁在背景時仍以約 60Hz 呼叫 tick。房主切到別的視窗時，隊友的世界才不會停住 */
export class BackgroundTicker {
  private worker: Worker | null = null;

  constructor(private readonly tick: () => void) {
    document.addEventListener('visibilitychange', () => this.sync());
  }

  private wanted = false;

  /** 只在連線時需要 */
  enable(on: boolean): void {
    this.wanted = on;
    this.sync();
  }

  private sync(): void {
    const run = this.wanted && document.hidden;
    if (run && !this.worker) {
      this.worker = new Worker(new URL('./ticker.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = () => this.tick();
    } else if (!run && this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}
