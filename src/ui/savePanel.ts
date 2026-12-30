import type { MenuCmd } from '../core/input';
import type { SaveData } from '../progress/profile';
import { levelFor } from '../progress/talents';
import { forestExploration } from '../sim/forest';
import { manualBackup, MAX_SAVE_BYTES, parseBackup, restoreBackup, saveHistory, type LoadStatus } from '../progress/save';

const el = (id: string) => document.getElementById('save-' + id)!;

function summary(data: SaveData) {
  const percent = forestExploration(data.forest, data.forestWins, data.opened);
  return `Lv.${levelFor(data.experience)}　星塵 ${data.dust}　森林探索 ${percent}%`;
}

export class SavePanel {
  readonly dialog = document.querySelector<HTMLDialogElement>('#saves')!;
  private candidate = '';
  private request = 0;

  constructor(private data: SaveData, private status: LoadStatus, private canRestore: () => boolean) {
    const file = el('file') as HTMLInputElement;
    this.dialog.onkeydown = e => e.stopPropagation();
    this.dialog.onclose = () => { this.request++; };
    el('close').onclick = () => this.dialog.close();
    el('cancel').onclick = () => { this.home(); el('close').focus(); };
    el('import').onclick = () => { file.value = ''; file.click(); };
    file.onchange = async () => {
      const selected = file.files?.[0];
      if (!selected) return;
      const id = ++this.request;
      try {
        if (selected.size > MAX_SAVE_BYTES) throw Error('檔案超過 1 MiB');
        const text = await selected.text();
        if (id === this.request) this.preview(text);
      } catch (e) { if (id === this.request) this.error(e); }
    };
    el('copy').onclick = () => {
      try {
        manualBackup(data);
        this.home();
        el('message').textContent = '已備份目前進度';
      } catch (e) { this.error(e); }
    };
    el('export').onclick = () => {
      const blob = new Blob([JSON.stringify(data)], { type:'application/json' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'starbreeze-' + new Date().toISOString().replace(/[:.]/g,'-') + '.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    };
    el('restore').onclick = () => {
      try {
        if (!canRestore()) throw Error('請先退出連線與戰鬥，回單人訓練場復原');
        restoreBackup(data, this.candidate);
        location.reload();
      } catch (e) { this.error(e); }
    };
  }

  show() {
    this.home();
    this.dialog.showModal();
    this.dialog.scrollTop = 0;
  }

  update(cmd: MenuCmd) {
    if (cmd.back) return this.dialog.close();
    const buttons = Array.from(this.dialog.querySelectorAll('button')).filter(b => b.offsetWidth > 0);
    const index = buttons.findIndex(b => b === document.activeElement);
    const delta = cmd.dy || cmd.dx;
    if (delta) buttons[(index + delta + buttons.length) % buttons.length]?.focus();
    else if (cmd.ok) buttons[index]?.click();
  }

  private error(e: unknown) {
    el('message').textContent = e instanceof Error && !(e instanceof DOMException) && !(e instanceof SyntaxError)
      ? e.message : '讀寫失敗，請檢查檔案、瀏覽器權限及儲存空間';
  }

  private preview(text: string) {
    this.request++;
    try {
      if (!this.canRestore()) throw Error('請先退出連線與戰鬥，回單人訓練場復原');
      const candidate = parseBackup(text);
      this.candidate = text;
      el('next').textContent = summary(candidate);
      el('message').textContent = '';
      el('home').hidden = true;
      el('preview').hidden = false;
      el('cancel').focus();
    } catch (e) { this.error(e); }
  }

  private home() {
    this.request++;
    this.candidate = '';
    const locked = this.status !== 'ok' && this.status !== 'new';
    el('current').textContent = locked ? '主檔讀取異常，已暫停寫入' : '目前　' + summary(this.data);
    el('copy').hidden = el('export').hidden = locked;
    el('message').textContent = '';
    el('home').hidden = false;
    el('preview').hidden = true;
    const list = el('list');
    list.replaceChildren();
    try {
      for (const entry of saveHistory()) {
        const button = document.createElement('button');
        const detail = document.createElement('small');
        button.textContent = new Date(entry.at).toLocaleString('zh-TW') + ' · ' + entry.reason;
        try { detail.textContent = summary(parseBackup(entry.text)); }
        catch { detail.textContent = '這份紀錄無法讀取'; button.disabled = true; }
        button.append(detail);
        button.onclick = () => this.preview(entry.text);
        list.append(button);
      }
      if (!list.childElementCount) list.textContent = '尚無備份';
    } catch (e) { this.error(e); }
  }
}
