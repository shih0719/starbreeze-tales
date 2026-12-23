import { paths, pathCost, spent, talentBudget, talentInfo, maxTalents } from '../progress/talents';
import { T } from '../tuning';
import type { MenuCmd } from '../core/input';
import { CREST_IDS, ENCHANT_IDS, STAT_IDS } from '../progress/build';
import { PRESET_COUNT, type Profile } from '../progress/profile';
import { CREST_ICON, ENCHANT_ICON, ENCHANT_NAME, STAT_NAME, crestText, enchantText, statText } from '../progress/text';
import { formatTime } from './hud';

// 營地：武器裝備、技能樹、附魔與配點。所有變更立刻套用到目前的配置並存檔，不需要確認。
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
  private page: 'gear' | 'passive' | 'active' = 'gear';
  private slot: 0 | 1 = 0;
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
    this.page = 'gear';
    this.slot = 0;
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
    if (cmd.back) return this.page === 'gear' ? this.close() : this.switchPage('gear');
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
    if (cmd.dx || cmd.dy) this.rows[this.row][this.col].el.scrollIntoView({ block: 'nearest' });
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
    el.setAttribute('aria-label', title);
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
        return this.cell(0, `配置 ${i + 1}<small>${T.weapons[l.weapon].name}・${parts}・${pts}</small>`, i === data.active ? 'on' : '', `配置 ${i + 1}`,
          '三組配置各自記住武器、技能樹、附魔與配點。選取後立刻換上。', this.act(() => profile.selectPreset(i)));
      }),
    );

    const skills = this.page !== 'gear';
    $('camp-gear').hidden = skills;
    $('camp-tree').hidden = this.page !== 'passive';
    $('camp-active').hidden = this.page !== 'active';
    $('camp-title').textContent = skills ? '星紋劍士 · 技能樹' : '營地';
    const tabs = $('tree-tabs');
    tabs.replaceChildren();
    tabs.style.display = skills ? 'grid' : 'none';
    if (skills) {
      tabs.append(
        this.cell(1, '被動天賦', this.page === 'passive' ? 'on' : '', '被動天賦', '分配破軍、疾風與劍心的技能點。', () => this.switchPage('passive')),
        this.cell(1, '武技紋章', this.page === 'active' ? 'on' : '', '武技紋章', '解鎖武技，指定 U 和 I 的施放欄位。', () => this.switchPage('active')),
      );
      return this.page === 'passive' ? this.renderTree() : this.renderCrests();
    }

    $('camp-weapons').replaceChildren(
      ...T.weapons.map((w, i) => {
        const equipped = loadout.weapon === i;
        const label = w.name + '<small>' + (equipped ? '✓ 已裝備' : '攻速 ' + w.tag) + '</small>';
        const desc = '攻速 ×' + w.speed + '　傷害 ×' + w.damage + '　失衡 ×' + w.stagger + '　範圍 ×' + w.range
          + '<br>蓄力時間 ×' + w.charge + '　星碎傷害 ×' + w.breakBonus + '　星碎延長 ' + w.breakExtend + ' 秒';
        return this.cell(1, label, equipped ? 'on' : '', w.name, desc, this.act(() => { profile.equipWeapon(i); }));
      }),
    );

    $('camp-enchants').replaceChildren(
      ...[null, ...ENCHANT_IDS].map((id) =>
        this.cell(2, id ? `<span>${ENCHANT_ICON[id]}</span>${ENCHANT_NAME[id]}` : '無', `${id ?? ''}${loadout.enchant === id ? ' on' : ''}`,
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
        line.append(name, this.cell(3 + i, '−', 'step', STAT_NAME[id], desc, change(-1)), bar, num, this.cell(3 + i, '＋', 'step', STAT_NAME[id], desc, change(1)));
        return line;
      }),
    );

    $('camp-actions').replaceChildren(
      this.cell(6, '技能樹', '', '技能樹', '分配被動天賦，解鎖並配置兩個武技紋章。', () => this.switchPage('passive')),
      this.cell(6, '重置配點', '', '重置配點', '收回這組配置的所有點數，免費，隨時可以重配。', this.act(() => profile.resetPoints())),
      this.cell(6, '完成', '', '完成', '變更已經自動儲存。', () => this.close()),
    );
    this.focus();
  }

  private switchPage(page: Camp['page']): void {
    this.page = page;
    this.row = page === 'gear' ? 6 : 1;
    this.col = page === 'active' ? 1 : 0;
    this.message = '';
    this.render();
    this.rows[this.row][this.col].el.scrollIntoView({ block: 'nearest' });
  }

  private renderCrests(): void {
    const { profile, slot } = this;
    const equipped = profile.loadout.crests;
    $('crest-slots').replaceChildren(...([0, 1] as const).map(i => {
      const id = equipped[i];
      const key = i ? 'I' : 'U';
      const label = key + ' · ' + (id ? T.crests[id].name : '未裝備');
      return this.cell(2, label, slot === i ? 'on' : '', label, '選擇此欄後，點下方武技裝備。若武技已裝在另一欄，兩欄會對調。', () => {
        this.slot = i;
        this.message = '';
        this.render();
      });
    }));
    $('camp-crests').replaceChildren(...CREST_IDS.map((id, i) => {
      const index = equipped.indexOf(id);
      const open = profile.unlocked(id);
      const need = T.growth.gearsPerCrest;
      const key = slot ? 'I' : 'U';
      const status = !open ? '⚙ ' + need + ' 解鎖' : index < 0 ? '可裝備' : '已裝備 · ' + (index ? 'I' : 'U');
      const hint = open ? '點選裝備至 ' + key + ' 欄。' : '擊敗卡隆取得齒輪核心。點選消耗 ' + need + ' 個解鎖，再點一次裝備。';
      const label = CREST_ICON[id] + ' ' + T.crests[id].name + '<small>' + status + '</small>';
      return this.cell(i < 3 ? 3 : 4, label, index >= 0 ? 'on' : open ? '' : 'locked',
        T.crests[id].name, crestText(id) + '<br>' + hint, this.act(() => {
          if (open) profile.equipCrest(slot, id);
          else if (!profile.unlockCrest(id)) return '齒輪核心不足';
        }));
    }));
    this.treeActions(5);
  }

  private treeActions(row: number): void {
    const middle = this.page === 'passive'
      ? this.cell(row, '重置被動', '', '重置被動', '免費退回本配置的被動技能點，不影響武技紋章或三維配點。', this.act(() => { delete this.profile.loadout.talents; }))
      : this.cell(row, '對調欄位', '', '對調欄位', '對調 U 和 I 的武技。', this.act(() => { this.profile.loadout.crests.reverse(); }));
    const back = this.cell(row, '返回營地', '', '返回營地', '保留技能樹，返回裝備與三維配點。', () => this.switchPage('gear'));
    const done = this.cell(row, '完成', '', '完成', '變更已自動儲存。', () => this.close());
    $('camp-actions').replaceChildren(middle, back, done);
    this.focus();
  }

  private renderTree(): void {
    const { loadout, data } = this.profile;
    const tree = loadout.talents ?? {};
    const total = talentBudget(data.dust);
    const next = T.growth.dustPerPoint - data.dust % T.growth.dustPerPoint;
    $('tree-points').textContent = '技能點 ' + (total - spent(tree)) + ' / ' + total + (total < maxTalents ? '　再 ' + next + ' 星塵得 1 點' : '　已滿');
    const grid = $('tree-grid');
    grid.replaceChildren();
    for (const path of paths) {
      const header = document.createElement('b');
      header.textContent = path.name + ' · ' + pathCost(tree, path.nodes);
      grid.append(header);
    }
    for (let i = 0; i < 6; i++) {
      for (const { nodes } of paths) {
        const id = nodes[i];
        const [name, text] = talentInfo[id];
        const rank = tree[id] ?? 0;
        const core = i === 5;
        const max = core ? 1 : 3;
        const locked = (i > 0 && !tree[nodes[i - 1]]) || (core && pathCost(tree, nodes) < 10);
        const hint = core ? '需學會前五項且分支投入 10 點。只能啟用一個核心。'
          : i ? '前置技能「' + talentInfo[nodes[i - 1]][0] + '」至少 1 點。' : '點選技能升級，按「−」免費退點。';
        const desc = text + '<br>' + hint;
        const box = document.createElement('div');
        box.className = 'talent' + (rank ? ' learned' : '') + (core ? ' core' : '');
        const label = (core ? '◆ ' : '') + name + '<small>' + rank + ' / ' + max + (locked ? ' 未解鎖' : rank === max ? ' 已滿' : ' ＋') + '</small>';
        box.append(
          this.cell(i + 2, '−', '', '退點 · ' + name, desc, this.act(() => this.profile.changeTalent(id, -1))),
          this.cell(i + 2, label, rank ? 'on' : locked ? 'locked' : '', name, desc, this.act(() => this.profile.changeTalent(id, 1))),
        );
        grid.append(box);
      }
    }
    this.treeActions(8);
  }
}
