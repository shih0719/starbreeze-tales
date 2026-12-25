// 玩家用滾輪調整的鏡頭距離倍率，乘在各場景的自動遠近之上。
export const ZOOM_MIN = 0.7;
export const ZOOM_MAX = 1.4;
const key = 'starbreeze-tales.zoom.v1';
const clamp = (v: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v));

export class CameraZoom {
  /** 目前的倍率，平滑追上 target */
  value = 1;
  private target = 1;

  constructor(private readonly store: () => Storage = () => localStorage) {
    try {
      const saved = parseFloat(store().getItem(key) ?? '');
      if (Number.isFinite(saved)) this.value = this.target = clamp(saved);
    } catch {
      // 不能讀取儲存空間時，使用預設距離。
    }
  }

  /** 滾輪位移（像素）：往上拉近，往下拉遠。一格約 10% */
  scroll(pixels: number): void {
    if (!pixels) return;
    const next = clamp(this.target * Math.exp(pixels * 0.001));
    if (next === this.target) return;
    this.target = next;
    try {
      this.store().setItem(key, String(next));
    } catch {
      // 不能儲存時，距離只在本次有效。
    }
  }

  update(dt: number): void {
    this.value += (this.target - this.value) * (1 - Math.exp(-12 * dt));
  }
}
