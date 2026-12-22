// 固定步長：邏輯以固定 dt 更新（穩定、可重現、方便同步），畫面以 alpha 在前後兩步之間插值。

export class FixedStep {
  private acc = 0;

  constructor(
    readonly dt: number,
    /** 單幀最多補幾步，避免卡頓後狂補造成「死亡螺旋」 */
    private readonly maxSteps = 5,
  ) {}

  /** 推進 frameDt 秒，對每個邏輯步呼叫 step；回傳插值用的 alpha（0..1） */
  advance(frameDt: number, step: (dt: number) => void): number {
    this.acc += Math.max(0, frameDt);
    let n = 0;
    while (this.acc >= this.dt && n < this.maxSteps) {
      step(this.dt);
      this.acc -= this.dt;
      n++;
    }
    if (n === this.maxSteps && this.acc >= this.dt) this.acc = 0;
    return this.acc / this.dt;
  }

  reset(): void {
    this.acc = 0;
  }
}
