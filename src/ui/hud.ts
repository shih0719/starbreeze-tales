import { GUARD_HALLS } from '../sim/dungeon';
import * as THREE from 'three';
import { trialName, type TrialKind } from '../sim/trial';
import { T } from '../tuning';

// HUD 直接用 HTML/CSS 疊在畫布上。世界座標的元素（傷害數字、頭頂血條）每幀投影到螢幕。

export type NumberKind = 'n' | 'h' | 'b' | 'p' | 'g';
export type BannerKind = 'break' | 'perfect' | 'info' | 'link';

export interface WorldBar {
  readonly anchor: THREE.Vector3;
  set(hp: number, stagger: number, broken: boolean): void;
  dispose(): void;
}

/** 隊友頭上的名牌：名字與血條 */
export interface NameTag {
  readonly anchor: THREE.Vector3;
  set(name: string, hp: number): void;
  dispose(): void;
}

interface FloatNum {
  el: HTMLDivElement;
  pos: THREE.Vector3;
  life: number;
  max: number;
  dx: number;
}

const tmp = new THREE.Vector3();

export function formatTime(s: number): string {
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}

export class Hud {
  private readonly world: HTMLElement;
  private readonly bladeStatus: HTMLElement;
  private readonly hpFill: HTMLElement;
  private readonly hpText: HTMLElement;
  private readonly resFill: HTMLElement;
  private readonly comboEl: HTMLElement;
  private readonly comboNum: HTMLElement;
  private readonly bannerEl: HTMLElement;
  private readonly flashEl: HTMLElement;
  private readonly stateEl: HTMLElement;
  private nums: FloatNum[] = [];
  private bars: { bar: { readonly anchor: THREE.Vector3 }; el: HTMLElement }[] = [];
  private combo = 0;
  private comboT = 0;

  constructor(private readonly camera: THREE.Camera) {
    const $ = (id: string) => document.getElementById(id)!;
    this.world = $('world-ui');
    this.bladeStatus = $('blade-status');
    this.hpFill = $('hp-fill');
    this.hpText = $('hp-text');
    this.resFill = $('res-fill');
    this.comboEl = $('combo');
    this.comboNum = $('combo-num');
    this.bannerEl = $('banner');
    this.flashEl = $('flash');
    this.stateEl = $('state');
  }

  private project(p: THREE.Vector3): { x: number; y: number } | null {
    tmp.copy(p).project(this.camera);
    if (tmp.z > 1) return null;
    return { x: (tmp.x * 0.5 + 0.5) * window.innerWidth, y: (-tmp.y * 0.5 + 0.5) * window.innerHeight };
  }

  setBlade(blade: import('../sim/starblade').Starblade): void {
    const el = this.bladeStatus;
    const buff = [blade.instant && '滿蓄', blade.counterT > 0 && '暴擊', blade.tranceT > 0 && '速', blade.chain && '連' + blade.chain].filter(Boolean);
    const label = buff.join(' ') + ' ' + '◆'.repeat(blade.marks) + '◇'.repeat(3 - blade.marks);
    if (el.textContent === label) return;
    el.textContent = label;
    el.classList.toggle('ready', blade.marks === 3 || blade.instant);
  }

  /** maxRes 超過 100 時，共鳴條分成兩段，每段可以放一次聯攜技 */
  setPlayer(hp: number, max: number, resonance: number, maxRes = 100): void {
    this.hpFill.style.width = `${(hp / max) * 100}%`;
    this.hpText.textContent = `${Math.ceil(hp)} / ${max}`;
    this.resFill.style.width = `${(resonance / maxRes) * 100}%`;
    this.resFill.parentElement!.classList.toggle('two', maxRes > 100);
    this.resFill.classList.toggle('full', resonance >= 100);
  }

  setWeapon(name: string, tag: string, alt: string): void {
    const put = (id: string, text: string) => {
      const el = document.getElementById(id)!;
      if (el.textContent !== text) el.textContent = text;
    };
    put('weapon-name', name);
    put('weapon-tag', `攻速 ${tag}`);
    put('weapon-alt', alt);
  }

  /** 露米面板：目前型態、切換冷卻比例（0 = 可切換）、狀態文字 */
  setLumi(formIndex: number, cdRatio: number, status: string): void {
    const chips = document.querySelectorAll<HTMLElement>('#lumi-panel .chip');
    chips.forEach((c, i) => c.classList.toggle('on', i === formIndex));
    const cd = document.getElementById('lumi-cd')!;
    cd.style.width = `${(1 - cdRatio) * 100}%`;
    cd.classList.toggle('ready', cdRatio <= 0);
    document.getElementById('lumi-status')!.textContent = status;
  }

  /** 兩個紋章格與附魔 */
  setSkills(slots: { icon: string; name: string; cd: number; ratio: number; usable: boolean }[], enchant: { icon: string; name: string; id: string; chargeLeft: number } | null): void {
    const put = (el: HTMLElement, s: string) => {
      if (el.textContent !== s) el.textContent = s;
    };
    document.querySelectorAll<HTMLElement>('#skills .slot').forEach((el, i) => {
      const s = slots[i];
      put(el.querySelector('.icon')!, s.icon);
      put(el.querySelector('.label')!, s.name);
      put(el.querySelector('.cd')!, s.cd > 0 ? (s.cd >= 1 ? String(Math.ceil(s.cd)) : s.cd.toFixed(1)) : '');
      (el.querySelector('.mask') as HTMLElement).style.height = `${s.ratio * 100}%`;
      el.classList.toggle('off', !s.usable);
    });
    const en = document.getElementById('enchant')!;
    put(en.querySelector('.icon')!, enchant?.icon ?? '—');
    const left = enchant?.chargeLeft ?? 0;
    put(en.querySelector('.label')!, left > 0 ? `落雷 ${Math.ceil(left * 10) / 10}s` : enchant ? `${enchant.name}附魔` : '無附魔');
    en.className = `${enchant?.id ?? ''}${left > 0 ? ' charged' : ''}`;
  }

  /** 上方的波次資訊；空字串 = 隱藏 */
  setWave(text: string): void {
    const el = document.getElementById('wave')!;
    if (el.textContent !== text) el.textContent = text;
    el.classList.toggle('show', text !== '');
  }

  /** 上方的 Boss 血條；null = 隱藏 */
  setBoss(b: { name: string; hp: number; stagger: number; broken: boolean; coreOpen: boolean; hint: string } | null): void {
    const el = document.getElementById('boss')!;
    el.classList.toggle('show', b !== null);
    if (!b) return;
    el.classList.toggle('broken', b.broken);
    el.classList.toggle('open', b.coreOpen && !b.broken);
    document.getElementById('boss-name')!.textContent = b.name;
    document.getElementById('boss-hp')!.style.width = `${b.hp * 100}%`;
    document.getElementById('boss-st')!.style.width = `${b.stagger * 100}%`;
    document.getElementById('boss-hint')!.textContent = b.broken ? '星碎！全力輸出' : b.hint;
  }

  /** 右下角的試煉資訊；null = 隱藏 */
  setTrial(t: { goal: string; time: number; dust: number; kind: TrialKind; stage: number; exploring: boolean } | null): void {
    const el = document.getElementById('trial')!;
    el.classList.toggle('show', t !== null);
    el.classList.toggle('dungeon', !!t && t.kind !== 'wind');
    el.classList.toggle('exploring', !!t?.exploring);
    if (!t) return;
    const put = (id: string, s: string) => {
      const n = document.getElementById(id)!;
      if (n.textContent !== s) n.textContent = s;
    };
    put('trial-name', t.kind === 'wind' ? '試煉・' + T.trial.name : trialName(t.kind));
    const sections = t.kind === 'dungeon' ? GUARD_HALLS : 3;
    put('trial-stage', t.kind === 'orbit' ? `星台 ${t.stage}/3` : t.stage === sections ? 'Boss 房' : `第 ${t.stage + 1} / ${sections} 區`);
    put('trial-goal', t.goal);
    put('trial-time', formatTime(t.time));
    put('trial-dust', String(t.dust));
  }

  setDebugState(text: string): void {
    this.stateEl.textContent = text;
  }

  popNumber(pos: THREE.Vector3, text: string, kind: NumberKind): void {
    const el = document.createElement('div');
    el.className = `dmg dmg-${kind}`;
    el.textContent = text;
    this.world.appendChild(el);
    this.nums.push({ el, pos: pos.clone(), life: 0, max: kind === 'b' ? 1.0 : 0.8, dx: (Math.random() - 0.5) * 40 });
  }

  createBar(): WorldBar {
    const el = document.createElement('div');
    el.className = 'wbar';
    el.innerHTML = '<div class="wbar-hp"><i></i></div><div class="wbar-st"><i></i></div>';
    this.world.appendChild(el);
    const hpI = el.querySelector('.wbar-hp i') as HTMLElement;
    const stI = el.querySelector('.wbar-st i') as HTMLElement;
    const bar: WorldBar = {
      anchor: new THREE.Vector3(),
      set: (hp, st, broken) => {
        hpI.style.width = `${hp * 100}%`;
        stI.style.width = `${st * 100}%`;
        el.classList.toggle('broken', broken);
      },
      dispose: () => {
        el.remove();
        this.bars = this.bars.filter((b) => b.bar !== bar);
      },
    };
    this.bars.push({ bar, el });
    return bar;
  }

  createTag(color: number): NameTag {
    const el = document.createElement('div');
    el.className = 'tag';
    const name = document.createElement('span');
    const hp = document.createElement('i');
    const bar = document.createElement('div');
    bar.append(hp);
    el.append(name, bar);
    el.style.setProperty('--slot', `#${color.toString(16).padStart(6, '0')}`);
    this.world.appendChild(el);
    const tag: NameTag = {
      anchor: new THREE.Vector3(),
      // 名字來自其他玩家，只能用 textContent
      set: (text, ratio) => {
        if (name.textContent !== text) name.textContent = text;
        hp.style.width = `${ratio * 100}%`;
      },
      dispose: () => {
        el.remove();
        this.bars = this.bars.filter((b) => b.bar !== tag);
      },
    };
    this.bars.push({ bar: tag, el });
    return tag;
  }

  /** 下方的提示；ratio 為 null 時不顯示進度條。text 可能含隊友名字，只用 textContent */
  setPrompt(text: string, ratio: number | null = null): void {
    const el = document.getElementById('prompt')!;
    el.classList.toggle('show', text !== '');
    el.querySelector('span')!.textContent = text;
    el.classList.toggle('timed', ratio !== null);
    el.querySelector('i')!.style.width = `${(ratio ?? 0) * 100}%`;
  }

  banner(text: string, kind: BannerKind): void {
    const el = this.bannerEl;
    el.textContent = text;
    el.className = '';
    void el.offsetWidth; // 重新觸發 CSS 動畫
    el.className = `show ${kind}`;
  }

  flash(kind: 'perfect' | 'break' | 'hurt' | 'link'): void {
    const el = this.flashEl;
    el.className = '';
    void el.offsetWidth;
    el.className = `on ${kind}`;
  }

  registerHit(): void {
    this.combo++;
    this.comboT = 2.0;
    this.comboNum.textContent = String(this.combo);
    this.comboEl.classList.add('show');
    this.comboEl.classList.remove('bump');
    void this.comboEl.offsetWidth;
    this.comboEl.classList.add('bump');
  }

  resetCombo(): void {
    this.combo = 0;
    this.comboT = 0;
    this.comboEl.classList.remove('show');
  }

  update(realDt: number): void {
    if (this.comboT > 0) {
      this.comboT -= realDt;
      if (this.comboT <= 0) this.resetCombo();
    }

    for (let i = this.nums.length - 1; i >= 0; i--) {
      const n = this.nums[i];
      n.life += realDt;
      const u = n.life / n.max;
      if (u >= 1) {
        n.el.remove();
        this.nums.splice(i, 1);
        continue;
      }
      const s = this.project(n.pos);
      if (!s) continue;
      const rise = 50 * (1 - Math.pow(1 - u, 2));
      const pop = u < 0.12 ? 1 + (1 - u / 0.12) * 0.6 : 1;
      n.el.style.transform = `translate(${s.x + n.dx}px, ${s.y - rise}px) translate(-50%, -50%) scale(${pop})`;
      n.el.style.opacity = String(u > 0.6 ? 1 - (u - 0.6) / 0.4 : 1);
    }

    for (const { bar, el } of this.bars) {
      const s = this.project(bar.anchor);
      if (!s) continue;
      el.style.transform = `translate(${s.x}px, ${s.y}px) translate(-50%, -100%)`;
    }
  }
}
