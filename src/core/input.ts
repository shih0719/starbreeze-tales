import type { PlayerInput } from '../sim/world';

// 鍵鼠與手把輸入。所有按鍵轉成字串代碼，手把按鈕為 'Pad<index>'（標準配置）。
// 每個邏輯步呼叫一次 sample() 取得純資料的 PlayerInput；
// 「按下」類輸入會累積到下一次 sample()，高更新率螢幕上一幀沒有邏輯步時也不會遺失。

const ATTACK = ['KeyJ', 'Mouse0', 'Pad2'];
const HEAVY = ['KeyK', 'Mouse2', 'Pad3'];
const DODGE = ['Space', 'ShiftLeft', 'ShiftRight', 'KeyL', 'Pad0'];
const RESET = ['KeyR', 'Pad9'];
const WAVES = ['KeyT', 'Pad8'];
const BOSS = ['KeyB', 'Pad10'];
/** 訓練場：進入試煉；試煉中：開關暫停選單 */
const TRIAL = ['KeyG', 'Escape', 'Pad11'];
const MENU_PREV = ['ArrowUp', 'ArrowLeft', 'KeyW', 'KeyA', 'Pad12', 'Pad14'];
const MENU_NEXT = ['ArrowDown', 'ArrowRight', 'KeyS', 'KeyD', 'Pad13', 'Pad15'];
const MENU_OK = ['Enter', 'Space', 'Pad0'];
const WEAPON_PREV = ['KeyQ', 'Pad4'];
const WEAPON_NEXT = ['KeyE', 'Pad5'];
const LUMI_FORMS = [
  ['KeyZ', 'Pad14'],
  ['KeyX', 'Pad12'],
  ['KeyC', 'Pad15'],
];
const LUMI_CYCLE = ['KeyF', 'Pad1'];
const LINK = ['KeyV', 'Mouse1', 'Pad7'];
const PREVENT = ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

function isTyping(t: EventTarget | null): boolean {
  return t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;
}

export class Input {
  private down = new Set<string>();
  /** 自上次 sample() 以來按下過的鍵 */
  private pressed = new Set<string>();
  /** 自上次 consumeReset() 以來是否按過重置（不屬於玩家輸入，由主迴圈處理） */
  private resetFlag = false;
  private wavesFlag = false;
  private bossFlag = false;
  private trialKey: string | null = null;
  private padPrev: boolean[] = [];
  private padX = 0;
  private padZ = 0;

  constructor(canvas: HTMLElement, onInteract: () => void) {
    window.addEventListener('keydown', (e) => {
      if (isTyping(e.target)) return;
      onInteract();
      if (PREVENT.includes(e.code)) e.preventDefault();
      if (!e.repeat) this.press(e.code);
    });
    window.addEventListener('keyup', (e) => this.release(e.code));
    canvas.addEventListener('mousedown', (e) => {
      onInteract();
      if (e.button === 1) e.preventDefault(); // 中鍵：避免瀏覽器自動捲動
      this.press('Mouse' + e.button);
    });
    window.addEventListener('mouseup', (e) => this.release('Mouse' + e.button));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('blur', () => {
      for (const c of [...this.down]) this.release(c);
    });
  }

  private press(code: string): void {
    if (this.down.has(code)) return;
    this.down.add(code);
    this.pressed.add(code);
    if (RESET.includes(code)) this.resetFlag = true;
    if (WAVES.includes(code)) this.wavesFlag = true;
    if (BOSS.includes(code)) this.bossFlag = true;
    if (TRIAL.includes(code)) this.trialKey = code;
  }

  private release(code: string): void {
    this.down.delete(code);
  }

  /** 每幀呼叫一次，讀取手把狀態 */
  poll(): void {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = Array.from(pads).find((p): p is Gamepad => p !== null);
    if (!gp) {
      this.padX = this.padZ = 0;
      return;
    }
    gp.buttons.forEach((b, i) => {
      const was = this.padPrev[i] ?? false;
      if (b.pressed && !was) this.press('Pad' + i);
      if (!b.pressed && was) this.release('Pad' + i);
      this.padPrev[i] = b.pressed;
    });
    const ax = gp.axes[0] ?? 0;
    const az = gp.axes[1] ?? 0;
    const mag = Math.hypot(ax, az);
    if (mag < 0.2) {
      this.padX = this.padZ = 0;
    } else {
      const k = Math.min(1, (mag - 0.2) / 0.8) / mag;
      this.padX = ax * k;
      this.padZ = az * k;
    }
  }

  consumeReset(): boolean {
    const r = this.resetFlag;
    this.resetFlag = false;
    return r;
  }

  /** 是否按過「開始／結束雜兵戰」 */
  consumeWaves(): boolean {
    const r = this.wavesFlag;
    this.wavesFlag = false;
    return r;
  }

  /** 是否按過「開始／結束 Boss 戰」 */
  consumeBoss(): boolean {
    const r = this.bossFlag;
    this.bossFlag = false;
    return r;
  }

  /** 是否按過「試煉／暫停」；回傳按下的鍵 */
  consumeTrial(): string | null {
    const r = this.trialKey;
    this.trialKey = null;
    return r;
  }

  /** 選單開著時取代 sample()：讀取選單操作並清除「按下」狀態 */
  sampleMenu(): { move: -1 | 0 | 1; ok: boolean } {
    const move = this.anyPressed(MENU_PREV) ? -1 : this.anyPressed(MENU_NEXT) ? 1 : 0;
    const ok = this.anyPressed(MENU_OK);
    this.pressed.clear();
    return { move, ok };
  }

  private anyPressed(codes: string[]): boolean {
    return codes.some((c) => this.pressed.has(c));
  }

  /** 取樣一個邏輯步的輸入，並清除「按下」狀態 */
  sample(): PlayerInput {
    const d = this.down;
    let x = 0;
    let z = 0;
    if (d.has('KeyA') || d.has('ArrowLeft')) x -= 1;
    if (d.has('KeyD') || d.has('ArrowRight')) x += 1;
    if (d.has('KeyW') || d.has('ArrowUp')) z -= 1;
    if (d.has('KeyS') || d.has('ArrowDown')) z += 1;
    x += this.padX;
    z += this.padZ;
    const len = Math.hypot(x, z);
    if (len > 1) {
      x /= len;
      z /= len;
    }

    let weaponSelect: number | null = null;
    for (let i = 1; i <= 9; i++) if (this.pressed.has('Digit' + i)) weaponSelect = i - 1;
    const lumiIdx = LUMI_FORMS.findIndex((codes) => this.anyPressed(codes));

    const out: PlayerInput = {
      mx: x,
      mz: z,
      attack: this.anyPressed(ATTACK),
      heavy: this.anyPressed(HEAVY),
      heavyDown: HEAVY.some((c) => d.has(c)),
      dodge: this.anyPressed(DODGE),
      link: this.anyPressed(LINK),
      weaponSelect,
      weaponCycle: this.anyPressed(WEAPON_PREV) ? -1 : this.anyPressed(WEAPON_NEXT) ? 1 : 0,
      lumiSelect: lumiIdx >= 0 ? lumiIdx : null,
      lumiCycle: this.anyPressed(LUMI_CYCLE),
    };
    this.pressed.clear();
    return out;
  }
}
