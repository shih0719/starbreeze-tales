import { T } from '../tuning';

// 本地時間控制：只負責子彈時間（完美閃避）與除錯用的全域時間倍率。
// 頓幀已改為每個角色各自計算（sim 層），不再凍結整個世界。
// 多人模式時子彈時間不會改變邏輯速度，只保留畫面效果。

export class TimeCtl {
  private slowmo = 0;
  private slowScale = 1;

  addSlowmo(seconds: number, scale: number): void {
    this.slowmo = Math.max(this.slowmo, seconds);
    this.slowScale = scale;
  }

  get inSlowmo(): boolean {
    return this.slowmo > 0;
  }

  /** 把真實的幀時間轉成要餵給邏輯的時間 */
  scale(realDt: number): number {
    let dt = realDt * T.debug.timeScale;
    if (this.slowmo > 0) {
      this.slowmo -= realDt;
      dt *= this.slowScale;
    }
    return dt;
  }

  reset(): void {
    this.slowmo = 0;
  }
}
