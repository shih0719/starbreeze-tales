import type { Input, TouchAction, TouchCommand } from '../core/input';
import { MAPS } from '../sim/forest';
import { trialName, TRIAL_KINDS } from '../sim/trial';
import type { SimWorld } from '../sim/world';
import './touch.css';

export function useTouch(): boolean {
  const mode = new URLSearchParams(location.search).get('touch');
  if (mode === '1' || mode === '0') return mode === '1';
  return matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints > 0 && matchMedia('(hover: none)').matches);
}

/** 拇指偏離中心一小段才開始移動，斜向與直向的最高速度相同。 */
export function stickVector(dx: number, dy: number, radius: number) {
  const distance = Math.hypot(dx, dy);
  const dead = radius * 0.12;
  if (distance <= dead || radius <= 0) return { x: 0, z: 0 };
  const scale = Math.min(1, (distance - dead) / (radius - dead)) / distance;
  return { x: dx * scale, z: dy * scale };
}

const el = (id: string) => document.getElementById(id)!;

export class TouchControls {
  private readonly root = el('touch');
  private readonly menu = el('touch-menu');
  private readonly travel = el('travel') as HTMLDialogElement;
  private readonly stick = el('stick');
  private readonly knob = this.stick.querySelector('i')!;
  private readonly potion = el('touch-potion');
  private readonly interact = el('touch-interact');
  private readonly rescue = el('touch-rescue');
  private readonly held = new Map<HTMLElement, number>();
  private readonly fingers = new Map<number, PointerEvent>();

  constructor(private input: Input, private world: SimWorld, canvas: HTMLElement,
              unlock: () => void, zoom: (pixels: number) => void) {
    document.body.classList.add('mobile');
    this.root.hidden = false;
    // 沿用 HUD 更新的武技冷卻、露米型態和附魔，直接在狀態欄上操作。
    el('touch-lumi').append(el('lumi-panel'));
    el('touch-swap').append(el('weapon-alt'));
    el('actions').append(el('skills'));
    el('player-panel').append(el('enchant'));
    for (const action of ['attack', 'heavy', 'dodge', 'link', 'swap', 'lumi', 'rescue', 'interact', 'potion'] as const) {
      this.bindButton(el('touch-' + action), action);
    }
    el('skills').querySelectorAll<HTMLElement>('.slot').forEach((slot, i) => {
      slot.setAttribute('role', 'button');
      slot.setAttribute('aria-label', '武技 ' + (i + 1));
      this.bindButton(slot, i ? 'skill2' : 'skill1');
    });
    this.bindStick();
    this.bindZoom(canvas, zoom);
    this.bindTravel();
    this.root.oncontextmenu = e => e.preventDefault();
    // 部分行動瀏覽器要到手指離開才允許播放音效。
    this.root.addEventListener('pointerdown', unlock);
    this.root.addEventListener('pointerup', unlock);
    window.addEventListener('blur', () => this.clear());
    window.addEventListener('resize', () => this.clear());
    document.addEventListener('visibilitychange', () => this.clear());
  }

  get open(): boolean { return this.travel.open; }
  close(): void { this.travel.close(); }

  private clear(): void {
    for (const target of this.held.keys()) target.classList.remove('held');
    this.held.clear();
    this.knob.style.transform = '';
    this.fingers.clear();
    this.input.clearTouch();
  }

  /** 各控制項只跟隨第一根按下的手指，滑出按鈕仍可持續蓄力。 */
  private capture(target: HTMLElement, start: (e: PointerEvent) => void, end: () => void): void {
    target.onpointerdown = e => {
      if (e.button !== 0 || this.held.has(target)) return;
      e.preventDefault();
      target.setPointerCapture(e.pointerId);
      this.held.set(target, e.pointerId);
      target.classList.add('held');
      start(e);
    };
    const release = (e: PointerEvent) => {
      if (this.held.get(target) !== e.pointerId) return;
      this.held.delete(target);
      target.classList.remove('held');
      end();
    };
    target.onpointerup = target.onpointercancel = target.onlostpointercapture = release;
  }

  private bindButton(target: HTMLElement, action: TouchAction): void {
    this.capture(target, () => this.input.touchButton(action, true), () => this.input.touchButton(action, false));
  }

  private bindStick(): void {
    let rect: DOMRect;
    const move = (e: PointerEvent) => {
      if (this.held.get(this.stick) !== e.pointerId) return;
      const radius = rect.width * 0.32;
      const { x, z } = stickVector(e.clientX - rect.left - rect.width / 2, e.clientY - rect.top - rect.height / 2, radius);
      this.input.touchMove(x, z);
      this.knob.style.transform = `translate(${x * radius}px,${z * radius}px)`;
    };
    this.capture(this.stick, e => {
      rect = this.stick.getBoundingClientRect();
      move(e);
    }, () => {
      this.input.touchMove(0, 0);
      this.knob.style.transform = '';
    });
    this.stick.onpointermove = move;
  }

  private bindZoom(canvas: HTMLElement, zoom: (pixels: number) => void): void {
    const fingers = this.fingers;
    const distance = () => {
      const [a, b] = fingers.values();
      return Math.max(10, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
    };
    canvas.onpointerdown = e => {
      if (e.pointerType !== 'touch') return;
      e.preventDefault(); // 捏合時不能觸發滑鼠普攻
      if (this.root.hidden) return;
      canvas.setPointerCapture(e.pointerId);
      fingers.set(e.pointerId, e);
    };
    canvas.onpointermove = e => {
      if (!fingers.has(e.pointerId)) return;
      const before = fingers.size === 2 ? distance() : 0;
      fingers.set(e.pointerId, e);
      if (before) zoom(1000 * Math.log(before / distance()));
    };
    canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = e => {
      fingers.delete(e.pointerId);
    };
  }

  private bindTravel(): void {
    const [base, explore, trials, training] = this.travel.querySelectorAll('nav');
    const add = (parent: HTMLElement, cmd: TouchCommand, text: string) => {
      const button = document.createElement('button');
      button.textContent = text;
      button.onclick = () => {
        this.close();
        this.input.touchCommand(cmd);
      };
      parent.append(button);
      return button;
    };
    add(base, 'camp', '營地');
    const net = el('net');
    net.addEventListener('click', () => this.close(), true);
    base.append(net);
    for (const kind of ['forest', 'frost'] as const) add(explore, kind, MAPS[kind].name);
    for (const kind of TRIAL_KINDS) add(trials, kind, trialName(kind));
    const waves = add(training, 'waves', '雜兵戰');
    const boss = add(training, 'boss', '隨機 Boss');
    add(training, 'reset', '重置');
    const practice = el('practice');
    this.travel.querySelector('footer')!.before(practice);
    practice.querySelector('.moves')!.addEventListener('click', e => {
      if (e.target instanceof HTMLButtonElement) this.close();
    });
    this.travel.querySelector('header button')!.addEventListener('click', () => this.close());
    this.travel.onkeydown = e => e.stopPropagation();
    this.menu.onclick = () => {
      this.clear();
      if (this.world.trial.active || this.world.forest.active) {
        this.input.touchCommand('pause');
        return;
      }
      waves.textContent = this.world.waves.active ? '結束雜兵戰' : '雜兵戰';
      boss.textContent = this.world.boss ? '結束 Boss' : '隨機 Boss';
      this.travel.showModal();
      this.travel.scrollTop = 0;
    };
  }

  update(blocked: boolean, canRescue: boolean): void {
    if (blocked && this.open) this.close();
    const hide = blocked || this.open;
    if (hide !== this.root.hidden) {
      this.root.hidden = hide;
      if (hide) this.clear();
    }
    const label = this.world.trial.active || this.world.forest.active ? '暫停' : '選單';
    if (this.menu.textContent !== label) this.menu.textContent = label;
    this.potion.hidden = this.world.mode !== 'forest';
    const count = '藥水 ' + this.world.forest.potions;
    if (this.potion.textContent !== count) this.potion.textContent = count;
    this.interact.hidden = !this.world.forest.interactionTarget;
    if (this.rescue.hidden === canRescue) this.rescue.hidden = !canRescue;
  }
}
