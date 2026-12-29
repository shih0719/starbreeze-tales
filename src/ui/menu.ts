import type { MenuCmd } from '../core/input';

// 置中的選單（暫停、重試、結算），滑鼠、鍵盤、手把都能操作。

export interface MenuItem {
  label: string;
  run: () => void;
}

export interface MenuDef {
  title: string;
  back?: boolean;
  /** 選單內文（HTML，只放程式自己產生的內容） */
  body?: string;
  items: MenuItem[];
}

/** 剛跳出來時忽略確認鍵的秒數，避免戰鬥中連按直接選下去 */
const GUARD = 0.5;

export class Menu {
  private readonly root = document.getElementById('menu')!;
  private items: MenuItem[] = [];
  private buttons: HTMLButtonElement[] = [];
  private index = 0;
  private allowBack = false;
  private t = 0;
  open = false;

  show(def: MenuDef): void {
    document.getElementById('menu-title')!.textContent = def.title;
    document.getElementById('menu-body')!.innerHTML = def.body ?? '';
    this.items = def.items;
    this.allowBack = !!def.back;
    this.buttons = def.items.map((it, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.tabIndex = -1; // 鍵盤操作由 update 統一處理，避免 Space / Enter 觸發兩次
      b.textContent = it.label;
      b.addEventListener('mouseenter', () => this.select(i));
      b.addEventListener('click', () => this.choose(i));
      return b;
    });
    document.getElementById('menu-buttons')!.replaceChildren(...this.buttons);
    this.select(0);
    this.t = 0;
    this.open = true;
    this.root.classList.add('show');
  }

  close(): void {
    this.open = false;
    this.root.classList.remove('show');
  }

  private select(i: number): void {
    this.index = (i + this.items.length) % this.items.length;
    this.buttons.forEach((b, k) => b.classList.toggle('on', k === this.index));
  }

  private choose(i: number): void {
    if (!this.open || this.t < GUARD) return;
    this.close();
    (document.activeElement as HTMLElement | null)?.blur();
    this.items[i].run();
  }

  update(dt: number, cmd: MenuCmd): void {
    if (!this.open) return;
    this.t += dt;
    if (cmd.back && this.allowBack) return this.close();
    const move = cmd.dy || cmd.dx;
    if (move) this.select(this.index + move);
    if (cmd.ok) this.choose(this.index);
  }
}
