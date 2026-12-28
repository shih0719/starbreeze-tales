import { T } from '../tuning';
import { DummySim, type PracticeMode } from '../sim/dummy';
import { PATTERNS, type Pattern } from '../sim/enemyAttack';
import type { SimWorld } from '../sim/world';

const names: Record<PracticeMode, string> = {
  cross: '十字', spin: '旋風', dash: '衝撞', throw: '投擲',
  fan: '扇形', bolt: '落雷', wave: '震波', leap: '跳砸',
  cycle: '八招輪播', off: '停止攻擊', normal: '一般木樁',
};
const hints: Record<Pattern, string> = {
  cross: '往斜角移動，避開兩條紅線',
  spin: '拉開距離，等旋風消散再靠近',
  dash: '往側面閃開衝撞路線',
  throw: '看準拋物線，離開紅圈',
  fan: '靠近木樁，繞到背後',
  bolt: '紅圈鎖定後移出落雷範圍',
  wave: '迎著紅色波前閃避，穿過震波',
  leap: '木樁起跳時離開落點',
};

export function trainingDummy(world: SimWorld): DummySim | undefined {
  const d = world.enemies[0];
  if (world.role === 'solo' && d instanceof DummySim && d.attacker) return d;
}

export class PracticePanel {
  private readonly panel = document.getElementById('practice')!;
  private readonly status = this.panel.querySelector('output')!;
  private readonly hint = this.panel.querySelector('small')!;
  private dummy?: DummySim;
  private selected?: PracticeMode;

  constructor(unlockAudio: () => void) {
    const grid = this.panel.querySelector('.moves')!;
    for (const mode of [...PATTERNS, 'cycle', 'off'] as const) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.mode = mode;
      b.textContent = names[mode];
      b.addEventListener('click', () => {
        b.blur();
        unlockAudio();
        this.dummy?.practice(mode);
      });
      grid.append(b);
    }
  }

  update(d?: DummySim): void {
    this.dummy = d;
    this.panel.hidden = !d;
    if (!d) return;
    if (this.selected !== d.mode) {
      this.selected = d.mode;
      for (const b of this.panel.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.mode === d.mode));
    }
    const a = d.cast;
    const status = !T.dummy.attackEnabled ? '攻擊已關閉' : !d.alive ? '復原中' : d.broken ? '星碎中'
      : a ? names[a.kind] + (a.warning ? ' · 預警' : a.active < 1 ? ' · 出招' : ' · 歸位')
      : d.mode === 'off' || d.mode === 'normal' ? names[d.mode]
      : !d.targetId ? '請靠近木樁' : names[d.mode] + ' · 準備';
    const hint = a ? hints[a.kind] : '點選單招可重複練習，重置場地可恢復一般木樁';
    if (this.status.textContent !== status) this.status.textContent = status;
    if (this.hint.textContent !== hint) this.hint.textContent = hint;
  }
}
