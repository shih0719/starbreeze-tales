// 破防條：打滿後進入「星碎」狀態，期間受到的傷害提高，破防條隨時間流失回 0。

export interface StaggerConfig {
  max: number;
  breakDuration: number;
  decayDelay: number;
  decayRate: number;
}

export class StaggerMeter {
  value = 0;
  broken = false;
  breakTimer = 0;
  /** 本次星碎已被延長的秒數 */
  extended = 0;
  private sinceHit = 0;

  /** cfg 以參照保存，調整數值會即時生效 */
  constructor(private readonly cfg: StaggerConfig) {}

  get ratio(): number {
    return this.cfg.max > 0 ? this.value / this.cfg.max : 0;
  }

  /** 累積破防值；這一下剛好打破時回傳 true */
  add(amount: number): boolean {
    if (this.broken || amount <= 0) return false;
    this.sinceHit = 0;
    this.value = Math.min(this.cfg.max, this.value + amount);
    if (this.value >= this.cfg.max) {
      this.broken = true;
      this.breakTimer = this.cfg.breakDuration;
      this.extended = 0;
      return true;
    }
    return false;
  }

  /** 星碎期間延長時間，總延長量不超過 cap；回傳實際延長秒數 */
  extend(seconds: number, cap: number): number {
    if (!this.broken || seconds <= 0) return 0;
    const add = Math.max(0, Math.min(seconds, cap - this.extended));
    this.breakTimer += add;
    this.extended += add;
    return add;
  }

  /** 暫停星碎倒數（例如聯攜技演出期間），不計入延長上限 */
  hold(seconds: number): void {
    if (this.broken && seconds > 0) this.breakTimer += seconds;
  }

  update(dt: number): void {
    if (this.broken) {
      this.breakTimer -= dt;
      this.value = this.cfg.max * Math.max(0, Math.min(1, this.breakTimer / this.cfg.breakDuration));
      if (this.breakTimer <= 0) this.reset();
      return;
    }
    this.sinceHit += dt;
    if (this.sinceHit > this.cfg.decayDelay) {
      this.value = Math.max(0, this.value - this.cfg.decayRate * dt);
    }
  }

  /** 再累積 amount 是否會打破（訪客端預測用，不改變狀態） */
  wouldBreak(amount: number): boolean {
    return !this.broken && amount > 0 && this.value + amount >= this.cfg.max;
  }

  /** 套用房主傳來的狀態 */
  load(value: number, broken: boolean): void {
    this.value = value;
    this.broken = broken;
  }

  reset(): void {
    this.value = 0;
    this.broken = false;
    this.breakTimer = 0;
    this.extended = 0;
    this.sinceHit = 0;
  }
}
