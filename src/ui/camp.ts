import { T } from '../tuning';
import type { MenuCmd } from '../core/input';
import { CREST_IDS, ENCHANT_IDS, STAT_IDS } from '../progress/build';
import { PRESET_COUNT, type Profile } from '../progress/profile';
import { CREST_ICON, ENCHANT_ICON, ENCHANT_NAME, STAT_NAME, crestText, enchantText, statText } from '../progress/text';
import { formatTime } from './hud';

// 營地：更換紋章、附魔與配點。所有變更立刻套用到目前的配置並存檔，不需要確認。
// 畫面由幾列按鈕組成，方向鍵在按鈕間移動、確認鍵執行；滑鼠可以直接點。

interface Cell {
  el: HTMLButtonElement;
  title: string;
  desc: string;
  run: () => void;
}

const $ = (id: string) => document.getElementById(id)!;

export class Camp {
  open = false;
  private rows: Cell[][] = [];
  private row = 0;
  private col = 0;
  private onClose: (() => void) | null = null;
  private message = '';

  constructor(
    private readonly profile: Profile,
    /** 配置有變動時呼叫（套用到角色並存檔） */
    private readonly onChange: () => void,
  ) {
    $('camp-close').addEventListener('click', () => this.close());
  }

  show(onClose: (() => void) | null = null): void {
    this.onClose = onClose;
    this.open = true;
    this.row = 0;
    this.col = this.profile.data.active;
    this.message = '';
    this.render();
    $('camp').classList.add('show');
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    (document.activeElement as HTMLElement | null)?.blur();
    $('camp').classList.remove('show');
    const cb = this.onClose;
    this.onClose = null;
    cb?.();
  }

  update(cmd: MenuCmd): void {
    if (!this.open) return;
    if (cmd.back) return this.close();
    if (cmd.dy) {
      const from = this.rows[this.row];
      this.row = (this.row + cmd.dy + this.rows.length) % this.rows.length;
      // 各列按鈕數不同，依相對位置對齊
      this.col = Math.round((this.col / Math.max(1, from.length - 1)) * (this.rows[this.row].length - 1));
      this.focus();
    }
    if (cmd.dx) {
      const n = this.rows[this.row].length;
      this.col = (this.col + cmd.dx + n) % n;
      this.focus();
    }
    if (cmd.ok) this.rows[this.row][this.col].run();
  }

  /** 執行一個動作後重畫；回傳文字代表沒有成功的原因 */
  private act(fn: () => string | void): () => void {
    return () => {
      this.message = fn() ?? '';
      if (!this.message) this.onChange();
      this.render();
    };
  }

  private cell(row: number, html: string, cls: string, title: string, desc: string, run: () => void): HTMLButtonElement {
    const el = document.createElement('button');
    el.type = 'button';
    el.tabIndex = -1; // 鍵盤操作由 update 統一處理
    el.className = cls;
    el.innerHTML = html;
    const cells = (this.rows[row] ??= []);
    const col = cells.length;
    cells.push({ el, title, desc, run });
    el.addEventListener('mouseenter', () => {
      if (this.row === row && this.col === col) return;
      this.row = row;
      this.col = col;
      this.message = '';
      this.focus();
    });
    el.addEventListener('click', run);
    return el;
  }

  private focus(): void {
    this.rows.forEach((r, i) => r.forEach((c, k) => c.el.classList.toggle('focus', i === this.row && k === this.col)));
    const c = this.rows[this.row][this.col];
    $('camp-desc').innerHTML = `<b>${c.title}</b>${this.message ? `<em>${this.message}</em>` : ''}<p>${c.desc}</p>`;
  }

  private render(): void {
    const { profile } = this;
    const { data, loadout } = profile;
    this.rows = [];
    const toNext = profile.dustToNext;
    $('camp-owned').innerHTML =
      `<span>✦ 星塵 ${data.dust}${toNext ? `（再 ${toNext} 得 1 點）` : '（配點已滿）'}</span><span>⚙ 齒輪核心 ${data.gears}</span>` +
      (data.best ? `<span>最佳成績 ${'★'.repeat(data.best.stars)} ${formatTime(data.best.time)}</span>` : '');

    $('camp-presets').replaceChildren(
      ...Array.from({ length: PRESET_COUNT }, (_, i) => {
        const l = data.presets[i];
        const parts = [...l.crests.map((c) => (c ? CREST_ICON[c] : '—')), l.enchant ? ENCHANT_ICON[l.enchant] : '—'].join(' ');
        const pts = STAT_IDS.map((s) => l.points[s]).join('/');
        return this.cell(0, `配置 ${i + 1}<small>${parts}・${pts}</small>`, i === data.active ? 'on' : '', `配置 ${i + 1}`,
          '三組配置各自記住紋章、附魔與配點。選取後立刻換上。', this.act(() => profile.selectPreset(i)));
      }),
    );

    $('camp-crests').replaceChildren(
      ...CREST_IDS.map((id, i) => {
        const slot = loadout.crests.indexOf(id);
        const open = profile.unlocked(id);
        const need = T.growth.gearsPerCrest;
        const badge = !open ? `<i class="lock">⚙${need}</i>` : slot >= 0 ? `<i>${slot === 0 ? 'U' : 'I'}</i>` : '';
        const hint = open ? '' : `<br>尚未解鎖，需要 ${need} 個齒輪核心（擊敗卡隆取得）。`;
        return this.cell(i < 3 ? 1 : 2, `<span>${CREST_ICON[id]}</span>${T.crests[id].name}${badge}`, `${slot >= 0 ? 'on' : ''}${open ? '' : ' locked'}`,
          T.crests[id].name, crestText(id) + hint, this.act(() => this.pickCrest(id)));
      }),
    );

    $('camp-enchants').replaceChildren(
      ...[null, ...ENCHANT_IDS].map((id) =>
        this.cell(3, id ? `<span>${ENCHANT_ICON[id]}</span>${ENCHANT_NAME[id]}` : '無', `${id ?? ''}${loadout.enchant === id ? ' on' : ''}`,
          id ? `${ENCHANT_NAME[id]}附魔` : '無附魔', enchantText(id), this.act(() => profile.setEnchant(id))),
      ),
    );

    $('camp-points').textContent = `可用 ${profile.pointsLeft} / ${profile.points}`;
    $('camp-stats').replaceChildren(
      ...STAT_IDS.map((id, i) => {
        const v = loadout.points[id];
        const { each, tiers } = statText(id);
        const desc = `${each}<br>${tiers.map((t, k) => `${v >= T.growth.tiers[k] ? '✓' : '・'} ${T.growth.tiers[k]} 點：${t}`).join('<br>')}`;
        const line = document.createElement('div');
        line.className = 'stat';
        const name = document.createElement('b');
        name.textContent = STAT_NAME[id];
        const bar = document.createElement('div');
        bar.className = `pips ${id}`;
        bar.innerHTML = Array.from({ length: T.growth.statMax }, (_, k) =>
          `<i class="${k < v ? 'on' : ''}${T.growth.tiers.includes(k + 1) ? ' tier' : ''}"></i>`).join('');
        const num = document.createElement('span');
        num.textContent = String(v);
        const change = (d: 1 | -1) => this.act(() => {
          if (profile.addPoint(id, d)) return;
          if (d < 0) return '已經是 0 點';
          return v >= T.growth.statMax ? `最多 ${T.growth.statMax} 點` : '沒有可用的配點了，先從其他項目收回';
        });
        line.append(name, this.cell(4 + i, '−', 'step', STAT_NAME[id], desc, change(-1)), bar, num, this.cell(4 + i, '＋', 'step', STAT_NAME[id], desc, change(1)));
        return line;
      }),
    );

    $('camp-actions').replaceChildren(
      this.cell(7, '重置配點', '', '重置配點', '收回這組配置的所有點數，免費，隨時可以重配。', this.act(() => profile.resetPoints())),
      this.cell(7, '完成', '', '完成', '變更已經自動儲存。', () => this.close()),
    );
    this.focus();
  }

  /** 未解鎖 → 用核心解鎖；已裝備 → 兩格對調；其他 → 裝到第一格，原本第一格移到第二格 */
  private pickCrest(id: (typeof CREST_IDS)[number]): string | void {
    const { profile } = this;
    if (!profile.unlocked(id)) {
      if (!profile.unlockCrest(id)) return '齒輪核心不足';
      return;
    }
    const [a, b] = profile.loadout.crests;
    if (a === null || a === id) {
      if (a === id && b === null) return;
      profile.equipCrest(a === id ? 1 : 0, id);
    } else if (b === null || b === id) {
      profile.equipCrest(b === id ? 0 : 1, id);
    } else {
      profile.equipCrest(1, a);
      profile.equipCrest(0, id);
    }
  }
}
