import { original, parts, saveAppearance, type Appearance, type Part } from '../progress/appearance';
import type { AvatarColors } from '../render/appearance';
import { AppearancePreview } from '../view/appearancePreview';
import './appearance.css';

const palette = {
  hair: ['髮色', '#733a4b', '#302938', '#84523e', '#cb684a', '#efc276', '#e18da2', '#9685dd', '#539ab1', '#dce4f3'],
  eyes: ['瞳色', '#553464', '#764029', '#db4361', '#f19d30', '#56ad73', '#1da6a8', '#3785dc', '#8f56dd', '#ed73af'],
  ears: ['獸耳', '#252525', '#353047', '#985e3f', '#df793f', '#f6d99b', '#de8b9e', '#9983db', '#588bb6', '#d3e1ee'],
};

const panel = `
  <section class="look-stage" aria-label="角色預覽">
    <div class="look-ring"></div>
    <div class="look-model"></div>
    <div class="look-zoom">
      <button data-view="portrait" aria-pressed="true">近看</button>
      <button data-view="full" aria-pressed="false">全身</button>
    </div>
    <div class="look-turn">
      <span>↔　拖曳旋轉</span><button data-front>回正</button>
    </div>
  </section>
  <section class="look-tools">
    <header><h2 id="look-heading">角色外觀</h2><button data-cancel aria-label="關閉">✕</button></header>
    <div class="look-actions">
      <button data-random><svg viewBox="0 0 24 24"><path d="M3 6h3q2 0 4 3m4 6q2 3 4 3h3m-3-3 3 3-3 3M3 18h3c5 0 7-12 12-12h3m-3-3 3 3-3 3"/></svg>隨機配色</button>
      <button data-reset>還原原色</button>
    </div>
    <div class="look-parts"></div>
    <footer><button data-cancel>取消</button><button data-save>儲存外觀</button></footer>
  </section>`;

export class AppearanceEditor {
  private readonly dialog = document.createElement('dialog');
  private readonly entries = document.querySelectorAll<HTMLButtonElement>('.open-look');
  private readonly rows = new Map<Part, HTMLElement>();
  private preview?: AppearancePreview;
  private avatar?: AvatarColors;
  private draft: Appearance = { ...original };

  constructor(private current: () => AvatarColors | undefined, private notify: (text: string) => void) {
    const d = this.dialog;
    d.id = 'look';
    d.setAttribute('aria-labelledby', 'look-heading');
    d.innerHTML = panel;
    document.body.append(d);
    for (const button of this.entries) button.onclick = () => this.show();
    d.onkeydown = e => e.stopPropagation();
    d.oncancel = e => { e.preventDefault(); this.close(); };
    for (const btn of d.querySelectorAll<HTMLButtonElement>('[data-cancel]')) btn.onclick = () => this.close();
    d.querySelector<HTMLButtonElement>('[data-save]')!.onclick = () => this.save();
    d.querySelector<HTMLButtonElement>('[data-front]')!.onclick = () => this.preview?.faceFront();
    d.querySelector<HTMLButtonElement>('[data-reset]')!.onclick = () => this.change({ ...original });
    d.querySelector<HTMLButtonElement>('[data-random]')!.onclick = () => {
      const colors = { ...original };
      for (const part of parts) {
        const choices = palette[part].slice(2).filter(c => c !== this.draft[part]);
        colors[part] = choices[Math.floor(Math.random() * choices.length)];
      }
      this.change(colors);
    };
    for (const btn of d.querySelectorAll<HTMLButtonElement>('[data-view]')) {
      btn.onclick = () => this.setView(btn.dataset.view === 'full');
    }
    for (const part of parts) this.addRow(part);
  }

  private addRow(part: Part) {
    const [label, , ...colors] = palette[part];
    const row = document.createElement('section');
    row.dataset.part = part;
    row.innerHTML = `
      <div class="look-label"><h3>${label}</h3>
        <label title="自訂${label}"><input type="color" aria-label="自訂${label}"><span></span>
          <svg viewBox="0 0 24 24"><path d="m15 6 3 3M4 20l4-1L20 7a2.83 2.83 0 0 0-4-4L4 15z"/></svg>
        </label>
      </div>
      <div class="look-swatches" role="group" aria-label="${label}">
        <button data-color="" aria-label="原始${label}" title="原始${label}">原</button>
        ${colors.map(c => `<button data-color="${c}" style="--tone:${c}" aria-label="${label} ${c}" title="${c}"></button>`).join('')}
      </div>`;
    row.querySelector('input')!.oninput = e => {
      this.change({ ...this.draft, [part]: (e.target as HTMLInputElement).value });
    };
    for (const btn of row.querySelectorAll<HTMLButtonElement>('[data-color]')) {
      btn.onclick = () => this.change({ ...this.draft, [part]: btn.dataset.color || null });
    }
    this.dialog.querySelector('.look-parts')!.append(row);
    this.rows.set(part, row);
  }

  private setView(full: boolean) {
    this.preview?.setFull(full);
    for (const btn of this.dialog.querySelectorAll<HTMLButtonElement>('[data-view]')) {
      btn.setAttribute('aria-pressed', String((btn.dataset.view === 'full') === full));
    }
  }

  private change(colors: Appearance) {
    this.draft = colors;
    this.avatar?.apply(colors);
    for (const [part, row] of this.rows) {
      const hex = colors[part];
      row.querySelector('input')!.value = hex ?? palette[part][1];
      row.querySelector('label span')!.textContent = hex?.toUpperCase() ?? '自訂';
      for (const button of row.querySelectorAll<HTMLButtonElement>('[data-color]')) {
        button.setAttribute('aria-pressed', String(button.dataset.color === (hex ?? '')));
      }
    }
  }

  get open() { return this.dialog.open; }

  show() {
    const avatar = this.current();
    if (!avatar || this.open) return;
    this.avatar = avatar;
    this.dialog.showModal();
    this.preview ??= new AppearancePreview(this.dialog.querySelector('.look-model')!);
    this.change({ ...avatar.saved });
    this.setView(false);
    this.preview.show(avatar);
  }

  private save() {
    if (!this.avatar) return;
    const ok = saveAppearance(this.draft);
    this.avatar.saved = { ...this.draft };
    this.close();
    this.notify(ok ? '角色外觀已儲存' : '無法寫入瀏覽器，外觀僅本次有效');
  }

  close() {
    if (!this.open) return;
    this.preview?.hide();
    if (this.avatar) this.avatar.apply(this.avatar.saved);
    this.avatar = undefined;
    this.dialog.close();
    (document.activeElement as HTMLElement | null)?.blur();
  }

  update(dt: number) {
    const active = this.current();
    for (const button of this.entries) {
      if (button.hidden !== !active) button.hidden = !active;
    }
    if (!this.open) return;
    if (active !== this.avatar) return this.close();
    this.preview?.draw(dt);
  }
}
