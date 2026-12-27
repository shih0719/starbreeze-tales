import { paths, pathCost, spent, talentBudget, talentInfo, maxTalents } from '../progress/talents';
import { T } from '../tuning';
import type { MenuCmd } from '../core/input';
import { CREST_IDS, ENCHANT_IDS, STAT_IDS, attackPreview, crestsOf, loadoutStats, type Loadout } from '../progress/build';
import { attributes, countSet, emptyEquipment, equipmentRules, forgeBudget, forgeUsed, maxForge, sets, slots, type SetId } from '../progress/equipment';
import { PRESET_COUNT, withTreasure, type Profile } from '../progress/profile';
import { CREST_ICON, ENCHANT_ICON, ENCHANT_NAME, STAT_NAME, crestText, enchantText, statText } from '../progress/text';
import { formatTime } from './hud';
import { craft, itemName, itemText, materials, rarities, recipeOdds, types, weaponFor, type Treasure } from '../progress/smith';
import { finishes } from '../view/weaponFinish';
import { WeaponGallery, type PreviewMode } from '../view/weaponGallery';

// 營地：武器裝備、技能樹、附魔與配點。所有變更立刻套用到目前的配置並存檔，不需要確認。
// 畫面由幾列按鈕組成，方向鍵在按鈕間移動、確認鍵執行；滑鼠可以直接點。

interface Cell {
  el: HTMLButtonElement;
  title: string;
  desc: string;
  run: () => void;
}

const $ = (id: string) => document.getElementById(id)!;

function sheet(loadout: Loadout, hand: 0 | 1) {
  const s = loadoutStats(loadout, hand);
  const { light, heavy } = attackPreview(loadout, s, hand);
  const pct = (v: number) => +(v * 100).toFixed(1) + '%';
  return {
    生命: String(s.maxHp), 傷害加成: pct(s.damageMul - 1), 失衡加成: pct(s.staggerMul - 1),
    完美閃避: Math.round(1000 * Math.min(T.dodge.iframes, T.dodge.perfectWindow + s.perfectBonus)) + 'ms',
    共鳴獲取: pct(s.resonanceMul - 1), 武技冷卻縮減: pct(1 - s.cooldownMul),
    滿蓄增傷: pct(s.heavyMul - 1), 完閃回血: String(s.dodgeHeal), 聯攜增傷: pct(s.linkMul - 1),
    普攻首擊: String(light.damage), 滿蓄傷害: String(heavy.damage), 滿蓄失衡: String(+heavy.stagger.toFixed(1)),
  };
}

function statLabel([key, base]: [keyof typeof attributes, number], rank = 0) {
  const [name, unit] = attributes[key];
  return name + (key === 'haste' ? ' −' : ' +') + base * (1 + rank) + unit;
}

export class Camp {
  open = false;
  private page: 'gear' | 'passive' | 'active' | 'equipment' | 'smith' | 'bag' | 'gallery' = 'gear';
  private gallery?: WeaponGallery;
  private previewWeapon = 0;
  private previewTier = 0;
  private previewMode: PreviewMode = 'idle';
  private recipe: number[] = [];
  private latest: Treasure | null = null;
  private bagPage = 0;
  private filter: 'all' | 'weapon' | 'relic' = 'all';
  private hand: 0 | 1 = 0;
  private rows: Cell[][] = [];
  private row = 0;
  private col = 0;
  private onClose: (() => void) | null = null;
  private message = '';

  constructor(
    private readonly profile: Profile,
    /** 配置有變動時呼叫（套用到角色並存檔） */
    private readonly onChange: () => void,
    /** 鍛造只變更庫存，勿重置角色的冷卻和星紋。 */
    private readonly saveInventory: () => boolean,
  ) {
    $('camp-close').addEventListener('click', () => this.close());
  }

  show(onClose: (() => void) | null = null): void {
    this.onClose = onClose;
    this.open = true;
    this.page = 'gear';
    this.recipe = [];
    this.latest = null;
    this.bagPage = 0;
    this.filter = 'all';
    this.hand = 0;
    this.previewEquipped();
    this.previewMode = 'idle';
    this.row = 0;
    this.col = this.profile.data.active;
    this.message = '';
    this.render();
    $('camp').classList.add('show');
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    this.gallery?.hide();
    (document.activeElement as HTMLElement | null)?.blur();
    $('camp').classList.remove('show');
    const cb = this.onClose;
    this.onClose = null;
    cb?.();
  }

  private previewEquipped(): void {
    const { weapon, forged } = this.profile.loadout.hands[this.hand];
    this.previewWeapon = weapon;
    this.previewTier = forged?.tier ?? 0;
  }

  update(cmd: MenuCmd, dt: number): void {
    if (!this.open) return;
    if (this.page === 'gallery' && dt > 0) this.gallery?.update(dt);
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
      (data.best ? `<span>風車最佳 ${'★'.repeat(data.best.stars)} ${formatTime(data.best.time)}</span>` : '') +
      (data.harborBest ? `<span>斷港最佳 ${'★'.repeat(data.harborBest.stars)} ${formatTime(data.harborBest.time)}</span>` : '') +
      (data.orbitBest ? `<span>天文台最佳 ${'★'.repeat(data.orbitBest.stars)} ${formatTime(data.orbitBest.time)}</span>` : '') +
      (data.dungeonBest ? `<span>地宮最佳 ${'★'.repeat(data.dungeonBest.stars)} ${formatTime(data.dungeonBest.time)}</span>` : '');

    $('camp-presets').replaceChildren(
      ...Array.from({ length: PRESET_COUNT }, (_, i) => {
        const l = data.presets[i];
        const parts = [...crestsOf(l, 0).map((c) => (c ? CREST_ICON[c] : '—')), l.enchant ? ENCHANT_ICON[l.enchant] : '—'].join(' ');
        const pts = STAT_IDS.map((s) => l.points[s]).join('/');
        const weapon = l.hands.map((h) => weaponFor(h).name).join('／');
        const summary = this.page === 'gallery' ? weapon : `${weapon}・${parts}・${pts}`;
        return this.cell(0, `配置 ${i + 1}<small>${summary}</small>`, i === data.active ? 'on' : '', `配置 ${i + 1}`,
          '三組配置各自記住武器、裝備、強化、技能樹、附魔與配點。選取後立刻換上。', this.act(() => {
            profile.selectPreset(i);
            this.previewEquipped();
          }));
      }),
    );

    const skills = this.page !== 'gear';
    $('camp-gear').hidden = skills;
    $('camp-tree').hidden = this.page !== 'passive';
    $('camp-active').hidden = this.page !== 'active';
    $('camp-equipment').hidden = this.page !== 'equipment';
    $('camp-actions').classList.toggle('five', !skills);
    const workshop = this.page === 'smith' || this.page === 'bag' || this.page === 'gallery';
    $('camp-workshop').hidden = !workshop;
    $('atelier').hidden = this.page !== 'smith';
    $('vault').hidden = this.page !== 'bag';
    $('armory').hidden = this.page !== 'gallery';
    $('camp-title').textContent = skills ? '星紋劍士 · 技能樹' : '營地';
    const tabs = $('tree-tabs');
    tabs.classList.toggle('workshop-tabs', workshop);
    tabs.replaceChildren();
    if (workshop) {
      tabs.style.display = 'grid';
      $('camp-title').textContent = '星火工坊';
      tabs.append(
        this.cell(1, '三材鍛造', this.page === 'smith' ? 'on' : '', '三材鍛造', '三份素材可重複。確認鍛造時才扣除，成品會收入收藏。', () => this.switchPage('smith')),
        this.cell(1, '裝備收藏 · ' + data.workshop.items.length, this.page === 'bag' ? 'on' : '', '裝備收藏', '選取鍛造武器或卡隆遺物，確認裝備，再按一次卸下。', () => this.switchPage('bag')),
        this.cell(1, '武器圖鑑', this.page === 'gallery' ? 'on' : '', '武器圖鑑', '選擇武器和稀有度，拖曳旋轉，預覽蓄力與揮擊。未取得的外觀也可以查看。', () => this.switchPage('gallery')),
      );
      if (this.page === 'gallery') return this.renderGallery();
      return this.page === 'smith' ? this.renderSmith() : this.renderBag();
    }
    if (this.page === 'equipment') {
      tabs.style.display = 'none';
      $('camp-title').textContent = '裝備與能力';
      return this.renderEquipment();
    }
    tabs.style.display = skills ? 'grid' : 'none';
    if (skills) {
      tabs.append(
        this.cell(1, '被動天賦', this.page === 'passive' ? 'on' : '', '被動天賦', '分配破軍、疾風與劍心的技能點。', () => this.switchPage('passive')),
        this.cell(1, '武技紋章', this.page === 'active' ? 'on' : '', '武技紋章', '解鎖武技，指定 U 和 I 的施放欄位。', () => this.switchPage('active')),
      );
      return this.page === 'passive' ? this.renderTree() : this.renderCrests();
    }

    const held = loadout.hands[this.hand];
    $('current-weapon').textContent = '選擇中 · ' + weaponFor(held).name + (held.forged ? ' #' + held.forged.id : '');
    $('camp-hands').replaceChildren(
      ...([0, 1] as const).map(i => {
        const title = i ? '副手' : '主手';
        return this.cell(1, title + '<small>' + weaponFor(loadout.hands[i]).name + '</small>', this.hand === i ? 'on' : '', title,
          '選擇要更換的手。出戰時拿主手，按 Q 或 LB 互換。', () => {
            this.hand = i;
            this.message = '';
            this.previewEquipped();
            this.render();
          });
      }),
    );
    $('camp-weapons').replaceChildren(
      ...T.weapons.map((w, i) => {
        const equipped = !held.forged && held.weapon === i;
        const label = w.name + '<small>' + (equipped ? '✓ 已裝備' : '攻速 ' + w.tag) + '</small>';
        const desc = '專屬武技：' + T.crests[w.crest].name + '<br>攻速 ×' + w.speed + '　傷害 ×' + w.damage + '　失衡 ×' + w.stagger + '　範圍 ×' + w.range
          + '<br>蓄力時間 ×' + w.charge + '　星碎傷害 ×' + w.breakBonus + '　星碎延長 ' + w.breakExtend + ' 秒';
        return this.cell(2, label, equipped ? 'on' : '', w.name, desc + (held.forged ? '<br>換回基礎武器，鍛造武器會留在收藏。' : ''), this.act(() => {
          profile.equipWeapon(this.hand, i);
          this.previewEquipped();
        }));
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
      this.cell(7, '裝備與能力', '', '裝備與能力', '查看能力數值、混搭套裝，使用強化點提升個別部位。', () => this.switchPage('equipment')),
      this.cell(7, '鍛造與收藏', 'smith-entry', '鍛造與收藏', '投入三份素材打造武器，管理鍛造武器與卡隆專屬遺物。', () => this.switchPage('smith')),
      this.cell(7, '技能樹', '', '技能樹', '分配被動天賦，解鎖並配置兩個武技紋章。', () => this.switchPage('passive')),
      this.cell(7, '重置配點', '', '重置配點', '收回這組配置的所有點數，免費，隨時可以重配。', this.act(() => profile.resetPoints())),
      this.cell(7, '完成', '', '完成', '變更已經自動儲存。', () => this.close()),
    );
    this.focus();
  }

  private switchPage(page: Camp['page']): void {
    if (this.page === 'gallery' && page !== 'gallery') this.gallery?.hide();
    this.page = page;
    this.row = page === 'gear' ? 7 : 1;
    this.col = page === 'gallery' ? 2 : page === 'active' || page === 'bag' ? 1 : 0;
    this.message = '';
    this.render();
    this.rows[this.row][this.col].el.scrollIntoView({ block: 'nearest' });
  }

  private workshopActions(row: number, first: HTMLButtonElement): void {
    $('camp-actions').replaceChildren(first,
      this.cell(row, '返回營地', '', '返回營地', '回到配置選單，尚未鍛造的素材不會扣除。', () => this.switchPage('gear')),
      this.cell(row, '完成', '', '完成', '關閉營地。', () => this.close()));
    this.focus();
  }

  private renderGallery(): void {
    const { previewWeapon: base, previewTier: tier, previewMode: mode } = this;
    const style = finishes[tier];
    const id = T.weapons[base].id;
    const owned = this.profile.data.workshop.items.filter(t => t.kind === 'weapon' && t.tier === tier && t.base === base).length;
    const update = () => { this.message = ''; this.render(); };
    $('display-weapons').replaceChildren(...types.map((name, i) =>
      this.cell(2, name, base === i ? 'on' : '', '星鍛' + name, '切換預覽種類。圖鑑不會變更目前裝備或消耗素材。', () => { this.previewWeapon = i; update(); })));
    $('display-tiers').replaceChildren(...rarities.map((name, i) =>
      this.cell(3, name + ' · ' + finishes[i].name, 'tier-' + i + (i === tier ? ' on' : ''), name + ' · ' + finishes[i].name,
        finishes[i].detail, () => { this.previewTier = i; update(); })));
    const names = { idle: '觀賞', charge: '蓄力', swing: '試揮' };
    const hints = {
      idle: '拖曳模型可以旋轉，按「觀賞」回到正面。',
      charge: `滿蓄時會亮起${style.seal}，流光加速。`,
      swing: '自動重複試揮，僅供觀賞，不會觸發戰鬥。',
    };
    $('display-modes').replaceChildren(...(['idle', 'charge', 'swing'] as const).map(m =>
      this.cell(4, names[m], mode === m ? 'on' : '', names[m], style.detail + '<br>' + hints[m], () => { this.previewMode = m; update(); })));
    $('armory').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.classList.contains('on'))));
    $('weapon-stage').style.setProperty('--shine', '#' + style.glow.toString(16).padStart(6, '0'));
    $('weapon-stage').classList.toggle('charging', mode === 'charge');
    $('display-name').textContent = rarities[tier] + ' · 星鍛' + types[base];
    $('display-count').textContent = owned ? '收藏 ' + owned + ' 件' : '尚未取得';
    const canvas = $('forge-model') as HTMLCanvasElement;
    canvas.setAttribute('aria-label', [rarities[tier], style.name, types[base], names[mode], style.detail].join('，'));
    this.gallery ??= new WeaponGallery(canvas);
    this.gallery.show(id, tier, mode);
    this.workshopActions(5, this.cell(5, '裝備收藏', '', '裝備收藏', '查看入手的武器，選取後可以裝備。', () => this.switchPage('bag')));
  }

  private renderSmith(): void {
    const shop = this.profile.data.workshop;
    const recipe = this.recipe;
    const odds = recipeOdds(recipe);
    const enough = odds && odds.counts.every((n, i) => n <= shop.stock[i]);
    $('ingredients').replaceChildren(...materials.map((mat, i) => {
      const used = recipe.filter(n => n === i).length;
      return this.cell(2, `${mat} ×${shop.stock[i]}<small>偏向${types[i]}${used ? ' · 投入 ' + used : ''}</small>`,
        used > shop.stock[i] ? 'locked' : used ? 'on' : '', mat + ' · 偏向' + types[i],
        '每份增加此武器 20 個百分點。可重複選取，庫存不足仍可試算。<br>擊破訓練場卡隆取得 1 份，試煉通關取得 3 份。', () => {
          this.message = recipe.length === 3 ? '已放滿，請先取回素材' : '';
          if (!this.message) recipe.push(i);
          this.render();
        });
    }));
    $('recipe').innerHTML = [0, 1, 2].map(i => `<b>${materials[recipe[i]] ?? '選材'}</b>`).join('<span>＋</span>');
    const list = (labels: readonly string[], values: number[]) => labels.map((label, i) => `<div>${label} <b>${values[i]}%</b></div>`).join('');
    $('smith-odds').innerHTML = odds ? list(types, odds.weapons) + list(rarities, odds.quality)
      : '<p>武器機率 = 10% ＋ 對應素材份數 × 20%<br>混用 1／2／3 種素材，傳說率為 1／4／7%。</p>';
    const last = shop.items.find(t => t.kind === 'weapon');
    $('smith-controls').replaceChildren(
      this.cell(3, '取回一份', '', '取回一份', '移除最後選取的素材。', () => { recipe.pop(); this.message = ''; this.render(); }),
      last && !recipe.length
        ? this.cell(3, '沿用配方', '', '沿用上次配方', '放入上次使用的三份素材，只預覽機率，結果會重新抽取。', () => {
          this.recipe = [...last.recipe]; this.message = ''; this.render();
        })
        : this.cell(3, '清空', '', '清空', '清除預選的配方，庫存不變。', () => { this.recipe = []; this.message = ''; this.render(); }),
      this.cell(3, !odds ? '選材 ' + recipe.length + '/3' : enough ? '鍛造武器' : '素材不足', enough ? 'smith-go' : 'locked',
        '鍛造武器', '消耗上方三份素材，隨機生成一把武器。精製至傳說依序附帶 1～4 條不同副詞綴。', () => {
          const t = craft(shop, recipe);
          if (!t) this.message = odds ? '素材不足，未扣除' : '請放入三份素材';
          else {
            this.latest = t;
            this.previewWeapon = t.base;
            this.previewTier = t.tier;
            this.recipe = [];
            this.filter = 'all';
            this.bagPage = 0;
            this.message = this.saveInventory() ? '' : '無法存檔，成品只保留到關閉遊戲';
          }
          this.render();
        }),
    );
    const t = this.latest;
    $('smith-result').innerHTML = t ? `<b class="tier-${t.tier}">${recipe.length ? '上次成品' : '鍛造完成'} · ${itemName(t)} #${t.id}</b><br>${itemText(t)}<br>配方　${t.recipe.map(i => materials[i]).join(' ＋ ')}`
      : '<b>卡隆的寶藏</b><br>試煉通關必得稀有以上遺物。訓練場擊破有 25% 機率取得遺物。';
    this.workshopActions(4, this.cell(4, t ? '查看成品' : '開啟收藏', '', '開啟收藏', '新成品排在最前面，選取後可裝備。', () => {
      this.bagPage = 0;
      this.filter = 'all';
      this.switchPage('bag');
    }));
  }

  private renderBag(): void {
    const { loadout, data } = this.profile;
    const all = data.workshop.items;
    const items = all.filter(t => this.filter === 'all' || t.kind === this.filter);
    const size = 4;
    const pages = Math.max(1, Math.ceil(items.length / size));
    const move = (delta: number) => {
      this.bagPage = (this.bagPage + delta + pages) % pages;
      this.row = 3 + Math.min(size, items.length - this.bagPage * size);
      this.col = delta > 0 ? 1 : 0;
      this.message = '';
      this.render();
    };
    $('worn').innerHTML = loadout.hands.map((h, i) => (i ? '副手　' : '主手　') + weaponFor(h).name + (h.forged ? ' #' + h.forged.id : '')).join('<br>')
      + '<br>遺物　' + (loadout.relic ? itemName(loadout.relic) + ' #' + loadout.relic.id : '未裝備');
    $('bag-filter').replaceChildren(...(['all', 'weapon', 'relic'] as const).map((kind, i) =>
      this.cell(2, ['全部', '鍛造武器', '卡隆遺物'][i], this.filter === kind ? 'on' : '', '篩選收藏', '最新取得的物品排在最前，同件可用於三組配置。', () => {
        this.filter = kind;
        this.bagPage = 0;
        this.message = '';
        this.render();
      })));
    const slice = items.slice(this.bagPage * size, (this.bagPage + 1) * size);
    const grid = $('bag-items');
    grid.replaceChildren(...slice.map((t, i) => {
      const worn = t.kind === 'weapon' ? loadout.hands.some(h => h.forged?.id === t.id) : loadout.relic?.id === t.id;
      const origin = t.kind === 'weapon' ? '配方　' + t.recipe.map(n => materials[n]).join(' ＋ ') : '卡隆專屬 · 佔用獨立遺物欄';
      const { next, hand } = withTreasure(loadout, t, this.hand);
      const a = sheet(loadout, hand), b = sheet(next, hand);
      const diff = (Object.keys(a) as (keyof typeof a)[]).filter(k => a[k] !== b[k]).map(k => `<span>${k} ${a[k]} → ${b[k]}</span>`).join('');
      return this.cell(3 + i, `<b class="tier-${t.tier}">${worn ? '✓ ' : ''}${itemName(t)} #${t.id}</b><small>${itemText(t)}</small>`,
        worn ? 'on' : '', (worn ? '卸下' : '裝備') + itemName(t), origin + '<br>' + (diff || '面板數值不變'),
        this.act(() => {
          this.profile.toggleTreasure(t.id, this.hand);
          if (t.kind === 'weapon') { this.previewWeapon = t.base; this.previewTier = t.tier; }
        }));
    }));
    if (!slice.length) grid.textContent = '尚無藏品。可在三材鍛造打造武器，或擊敗卡隆取得遺物。';
    const row = 3 + slice.length;
    $('bag-pages').replaceChildren(
      this.cell(row, '‹ 上一頁', '', '上一頁', '切換收藏頁面。', () => move(-1)),
      Object.assign(document.createElement('b'), { textContent: `${this.bagPage + 1} / ${pages}` }),
      this.cell(row, '下一頁 ›', '', '下一頁', '切換收藏頁面。', () => move(1)));
    this.workshopActions(row + 1, this.cell(row + 1, '三材鍛造', '', '三材鍛造', '選擇三份素材。', () => this.switchPage('smith')));
  }

  private renderEquipment(): void {
    const { profile } = this;
    const { loadout, data } = profile;
    const gear = loadout.equipment ?? emptyEquipment();
    const stats = sheet(loadout, this.hand);
    const budget = forgeBudget(data.dust);
    const step = equipmentRules.dustPerRank;
    $('forge-budget').textContent = `強化點 ${budget - forgeUsed(gear)} / ${budget} · ` +
      (budget === maxForge ? '已全數解鎖' : `再 ${step - data.dust % step} 星塵得 1 點`);
    $('ability-sheet').innerHTML = Object.entries(stats).map(([name, value]) =>
      `<div>${name}<b>${value}</b></div>`).join('');
    const fullText = { ember: '滿蓄傷害 +', grove: '完閃回血 +', sky: '聯攜傷害 +' };
    $('set-list').innerHTML = sets.map(id => {
      const n = countSet(gear, id);
      const rule = equipmentRules.sets[id];
      return `<div class="${id}"><b>${rule.name} · ${n}/4</b><span class="${n >= 2 ? 'lit' : ''}">② ${statLabel(rule.pair)}</span><span class="${n === 4 ? 'lit' : ''}">④ ${fullText[id]}${rule.full}${id === 'grove' ? '' : '%'}</span></div>`;
    }).join('');
    $('equipment-grid').replaceChildren(...slots.map((slot, i) => {
      const current = gear[i];
      const rank = current?.rank ?? 0;
      const row = document.createElement('div');
      const label = document.createElement('b');
      label.innerHTML = slot + '<small>' + (current ? '+' + rank : '空') + '</small>';
      row.append(label);
      const preview = (set: SetId | null, level: number) => {
        const next = gear.slice();
        next[i] = set && { set, rank: level };
        const after = sheet({ ...loadout, equipment: next }, this.hand);
        return (Object.keys(stats) as (keyof typeof stats)[]).filter(k => stats[k] !== after[k])
          .map(k => `<span>${k} ${stats[k]} → ${after[k]}</span>`).join('') || '面板數值不變';
      };
      for (const id of sets) {
        const rule = equipmentRules.sets[id];
        const selected = current?.set === id;
        const target = selected ? null : id;
        const name = rule.name + slot;
        row.append(this.cell(i + 1, (selected ? '✓ ' : '') + rule.name + '<small>' + statLabel(rule.pieces[i], rank) + '</small>',
          id + (selected ? ' on' : ''), (selected ? '卸下' : '穿戴') + name,
          preview(target, rank) + '<br>' + (selected ? '卸下會退回此部位的強化點。' : '直接換裝保留部位強化。可混搭兩組兩件套。'),
          this.act(() => profile.equip(i, target))));
      }
      for (const d of [-1, 1] as const) {
        const available = !!current && (d < 0 ? rank > 0 : rank < equipmentRules.maxRank && forgeUsed(gear) < budget);
        const info = !current ? '請先穿戴裝備' : rank + d < 0 ? '已是基礎等級' : rank + d > equipmentRules.maxRank ? '此部位已滿級' :
          preview(current.set, rank + d) + '<br>每級花費 1 點，降級全額退回。每個部位最多 +3。';
        row.append(this.cell(i + 1, d < 0 ? '−' : '＋', available ? 'forge' : 'forge locked',
          (d < 0 ? '降級' : '強化') + slot, info, this.act(() => profile.forge(i, d))));
      }
      return row;
    }));
    $('camp-actions').replaceChildren(
      this.cell(5, '重置強化', '', '重置強化', '保留裝備，退回本配置全部強化點。', this.act(() => profile.resetForge())),
      this.cell(5, '返回營地', '', '返回營地', '變更已經自動儲存。', () => this.switchPage('gear')),
      this.cell(5, '完成', '', '完成', '關閉營地，帶著新裝備出發。', () => this.close()),
    );
    this.focus();
  }

  private renderCrests(): void {
    const { profile } = this;
    const { loadout } = profile;
    $('crest-slots').replaceChildren(...([0, 1] as const).map(i => {
      const [own, free] = crestsOf(loadout, i);
      const title = (i ? '副手 · ' : '主手 · ') + weaponFor(loadout.hands[i]).name;
      const label = title + '<small>U ' + T.crests[own].name + '　I ' + (free ? T.crests[free].name : '未裝備') + '</small>';
      return this.cell(2, label, this.hand === i ? 'on' : '', title, 'U 是武器的專屬武技，不能更換。選擇一把武器後，點下方武技裝到它的 I 欄。', () => {
        this.hand = i;
        this.message = '';
        this.previewEquipped();
        this.render();
      });
    }));
    const weapon = loadout.hands[this.hand].weapon;
    const [own, free] = crestsOf(loadout, this.hand);
    $('camp-crests').replaceChildren(...CREST_IDS.map((id, i) => {
      const open = profile.unlocked(id);
      const need = T.growth.gearsPerCrest;
      const status = !open ? '⚙ ' + need + ' 解鎖' : id === own ? '專屬 · U' : id === free ? '已裝備 · I' : '可裝備';
      const hint = id === own ? '這把武器的專屬武技，固定在 U。'
        : open ? '點選裝備至 I 欄。' : '擊敗卡隆取得齒輪核心。點選消耗 ' + need + ' 個解鎖，再點一次裝備。';
      const label = CREST_ICON[id] + ' ' + T.crests[id].name + '<small>' + status + '</small>';
      return this.cell(3 + Math.floor(i / 3), label, id === own || id === free ? 'on' : open ? '' : 'locked',
        T.crests[id].name, crestText(id) + '<br>' + hint, this.act(() => {
          if (id === own) return '專屬武技固定在 U';
          if (open) profile.equipFree(weapon, id);
          else if (!profile.unlockCrest(id)) return '齒輪核心不足';
        }));
    }));
    this.treeActions(3 + Math.ceil(CREST_IDS.length / 3));
  }

  private treeActions(row: number): void {
    const middle = this.page === 'passive'
      ? this.cell(row, '重置被動', '', '重置被動', '免費退回本配置的被動技能點，不影響武技紋章或三維配點。', this.act(() => { delete this.profile.loadout.talents; }))
      : this.cell(row, '清空 I 欄', '', '清空 I 欄', '卸下目前選擇武器的 I 欄武技。',
          this.act(() => { this.profile.equipFree(this.profile.loadout.hands[this.hand].weapon, null); }));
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
