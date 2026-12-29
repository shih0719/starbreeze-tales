import type { Exploration } from '../sim/forest';
import type { PlayerInput } from '../sim/world';
import type { TrialKind } from '../sim/trial';

// 鍵鼠、觸控與手把輸入。所有按鍵轉成字串代碼，手把按鈕為 'Pad<index>'（標準配置）。
// 每個邏輯步呼叫一次 sample() 取得純資料的 PlayerInput；
// 「按下」類輸入會累積到下一次 sample()，高更新率螢幕上一幀沒有邏輯步時也不會遺失。

export type TouchAction = 'attack' | 'heavy' | 'dodge' | 'swap' | 'lumi' | 'skill1' | 'skill2' | 'rescue' | 'link' | 'interact' | 'potion';
export type TouchCommand = Exploration | TrialKind | 'pause' | 'camp' | 'reset' | 'waves' | 'boss';

const ATTACK = ['KeyJ', 'Mouse0', 'Pad2', 'touch:attack'];
const HEAVY = ['KeyK', 'Mouse2', 'Pad3', 'touch:heavy'];
const DODGE = ['Space', 'ShiftLeft', 'ShiftRight', 'KeyL', 'Pad0', 'touch:dodge'];
const RESET = ['KeyR', 'Pad9'];
const WAVES = ['KeyT', 'Pad8'];
const BOSS = ['KeyB', 'Pad10'];
/** 訓練場：進入試煉；試煉中：開關暫停選單 */
const TRIAL = ['KeyG', 'Pad11'];
const ORBIT = ['Pad5'];
const DUNGEON = ['KeyN'];
/** 切換主副手武器 */
const SWAP = ['KeyQ', 'Pad4', 'touch:swap'];
const MENU_UP = ['ArrowUp', 'KeyW', 'Pad12'];
const MENU_DOWN = ['ArrowDown', 'KeyS', 'Pad13'];
const MENU_LEFT = ['ArrowLeft', 'KeyA', 'Pad14'];
const MENU_RIGHT = ['ArrowRight', 'KeyD', 'Pad15'];
const MENU_OK = ['Enter', 'Space', 'Pad0'];
const LUMI_FORMS = [
  ['KeyZ', 'Pad14'],
  ['KeyX', 'Pad12'],
  ['KeyC', 'Pad15'],
];
const LUMI_CYCLE = ['KeyF', 'touch:lumi'];
/** 武技紋章：技能格 1、2（滑鼠側鍵也可以） */
const SKILL1 = ['KeyU', 'Mouse3', 'Pad6', 'touch:skill1'];
const SKILL2 = ['KeyI', 'Mouse4', 'Pad1', 'touch:skill2'];
/** 訓練場：開關營地 */
const CAMP = ['Tab', 'Pad13'];
/** 開關連線大廳 */
const LOBBY = ['KeyO'];
const MENU_BACK = ['Tab', 'Escape', 'Pad1'];
/** 扶起倒下的隊友（按住）。手把與重擊同一顆，身邊有人倒下時才算救援 */
const RESCUE = ['KeyH', 'Pad3', 'touch:rescue'];
const LINK = ['KeyV', 'Mouse1', 'Pad7', 'touch:link'];
const PREVENT = ['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

function isTyping(t: EventTarget | null): boolean {
  return t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;
}

/** 一幀的選單操作 */
export interface MenuCmd {
  dx: -1 | 0 | 1;
  dy: -1 | 0 | 1;
  ok: boolean;
  back: boolean;
}

export class Input {
  private down = new Set<string>();
  /** 自上次 sample() 以來按下過的鍵 */
  private pressed = new Set<string>();
  /** 自上次 consumeReset() 以來是否按過重置（不屬於玩家輸入，由主迴圈處理） */
  private resetFlag = false;
  private wavesFlag = false;
  private bossFlag = false;
  private forestFlag: Exploration | null = null;
  private campFlag = false;
  private appearanceFlag = false;
  private lobbyFlag = false;
  private trialKey: TrialKind | 'pause' | null = null;
  /** 自上次 consumeWheel() 以來的滾輪位移（像素） */
  private wheel = 0;
  private padPrev: boolean[] = [];
  private padX = 0;
  private padZ = 0;
  private mapStickHeld = false;
  private touchX = 0;
  private touchZ = 0;

  constructor(canvas: HTMLElement, onInteract: () => void) {
    window.addEventListener('keydown', (e) => {
      if (isTyping(e.target)) return;
      if (e.code === 'KeyP' && (e.ctrlKey || e.metaKey || e.altKey)) return;
      onInteract();
      if (PREVENT.includes(e.code)) e.preventDefault();
      if (!e.repeat) this.press(e.code);
    });
    window.addEventListener('keyup', (e) => this.release(e.code));
    canvas.addEventListener('mousedown', (e) => {
      onInteract();
      if (e.button !== 0) e.preventDefault(); // 中鍵：避免自動捲動；側鍵：避免跳上一頁
      this.press('Mouse' + e.button);
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button > 2) e.preventDefault();
      this.release('Mouse' + e.button);
    });
    canvas.addEventListener('wheel', (e) => {
      if (e.ctrlKey) return; // 保留瀏覽器的頁面縮放
      e.preventDefault();
      // 部分瀏覽器以行或頁為單位
      this.wheel += e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 100 : 1);
    }, { passive: false });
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
    if (code === 'KeyM') this.forestFlag = 'forest';
    if (code === 'KeyY') this.forestFlag = 'frost';
    if (CAMP.includes(code)) this.campFlag = true;
    if (code === 'KeyP') this.appearanceFlag = true;
    if (LOBBY.includes(code)) this.lobbyFlag = true;
    if (TRIAL.includes(code)) this.trialKey = 'wind';
    if (code === 'KeyE') this.trialKey = 'harbor';
    if (ORBIT.includes(code)) this.trialKey = 'orbit';
    if (DUNGEON.includes(code)) this.trialKey = 'dungeon';
    if (code === 'Escape') this.trialKey = 'pause';
  }

  private release(code: string): void {
    this.down.delete(code);
  }

  touchMove(x: number, z: number): void {
    this.touchX = x;
    this.touchZ = z;
  }

  touchButton(action: TouchAction, held: boolean): void {
    const code = 'touch:' + action;
    if (held) this.press(code);
    else this.release(code);
  }

  clearTouch(): void {
    this.touchMove(0, 0);
    for (const keys of [this.down, this.pressed]) {
      for (const key of keys) if (key.startsWith('touch:')) keys.delete(key);
    }
  }

  touchCommand(cmd: TouchCommand): void {
    switch (cmd) {
      case 'forest': case 'frost': this.forestFlag = cmd; break;
      case 'camp': this.campFlag = true; break;
      case 'reset': this.resetFlag = true; break;
      case 'waves': this.wavesFlag = true; break;
      case 'boss': this.bossFlag = true; break;
      default: this.trialKey = cmd;
    }
  }

  /** 每幀呼叫一次，讀取手把狀態 */
  poll(): void {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = Array.from(pads).find((p): p is Gamepad => p !== null);
    if (!gp) {
      this.padX = this.padZ = 0;
      this.mapStickHeld = false;
      return;
    }
    // 右搖桿上推一次開地圖，回到中心後才接受下一次。
    const rightY = gp.axes[3] ?? 0;
    if (rightY < -0.75 && !this.mapStickHeld) {
      this.forestFlag = 'forest';
      this.mapStickHeld = true;
    } else if (rightY > -0.3) this.mapStickHeld = false;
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

  consumePotion(): boolean {
    const key = this.pressed.delete('Digit1');
    const pad = this.pressed.delete('Pad13');
    const touch = this.pressed.delete('touch:potion');
    if (pad && !this.pressed.has('Tab')) this.campFlag = false;
    return key || pad || touch;
  }

  consumeInteraction(): boolean {
    const keyboard = this.pressed.delete('KeyE');
    const pad = this.pressed.delete('Pad5');
    const touch = this.pressed.delete('touch:interact');
    if ((keyboard && this.trialKey === 'harbor') || (pad && this.trialKey === 'orbit')) this.trialKey = null;
    return keyboard || pad || touch;
  }

  consumeForest(): Exploration | null {
    const r = this.forestFlag;
    this.forestFlag = null;
    return r;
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

  /** 選擇副本，副本內任一入口鍵都能暫停。 */
  consumeTrial(): TrialKind | 'pause' | null {
    const r = this.trialKey;
    this.trialKey = null;
    return r;
  }

  /** 選單開著時取代 sample()：讀取選單操作並清除「按下」狀態 */
  sampleMenu(): MenuCmd {
    const cmd: MenuCmd = {
      dx: this.anyPressed(MENU_LEFT) ? -1 : this.anyPressed(MENU_RIGHT) ? 1 : 0,
      dy: this.anyPressed(MENU_UP) ? -1 : this.anyPressed(MENU_DOWN) ? 1 : 0,
      ok: this.anyPressed(MENU_OK),
      back: this.anyPressed(MENU_BACK),
    };
    this.pressed.clear();
    return cmd;
  }

  /** 是否按過「營地」 */
  consumeCamp(): boolean {
    const r = this.campFlag;
    this.campFlag = false;
    return r;
  }

  consumeAppearance(): boolean {
    const r = this.appearanceFlag;
    this.appearanceFlag = false;
    return r;
  }

  consumeWheel(): number {
    const r = this.wheel;
    this.wheel = 0;
    return r;
  }

  /** 是否按過「連線」 */
  consumeLobby(): boolean {
    const r = this.lobbyFlag;
    this.lobbyFlag = false;
    return r;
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
    x += this.padX + this.touchX;
    z += this.padZ + this.touchZ;
    const len = Math.hypot(x, z);
    if (len > 1) {
      x /= len;
      z /= len;
    }

    const lumiIdx = LUMI_FORMS.findIndex((codes) => this.anyPressed(codes));

    const out: PlayerInput = {
      mx: x,
      mz: z,
      attack: this.anyPressed(ATTACK),
      heavy: this.anyPressed(HEAVY),
      heavyDown: HEAVY.some((c) => d.has(c)),
      dodge: this.anyPressed(DODGE),
      link: this.anyPressed(LINK),
      swap: this.anyPressed(SWAP),
      skill1: this.anyPressed(SKILL1),
      skill2: this.anyPressed(SKILL2),
      lumiSelect: lumiIdx >= 0 ? lumiIdx : null,
      lumiCycle: this.anyPressed(LUMI_CYCLE),
      rescue: RESCUE.some((c) => d.has(c)),
    };
    this.pressed.clear();
    return out;
  }
}
