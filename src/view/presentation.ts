import { GUARD_HALLS } from '../sim/dungeon';
import type { BossInfo } from '../sim/bosses/info';
import * as THREE from 'three';
import { T } from '../tuning';
import { trialName } from '../sim/trial';
import type { EventBus } from '../sim/events';
import { LUMI_FORMS } from '../sim/lumi';
import { COLOR, ELEMENT, type Fx } from '../render/fx';
import { LINK_VARIANT } from '../progress/text';
import { finishFor } from './weaponFinish';
import type { CrestId } from '../tuning';
import type { Hud } from '../ui/hud';
import type { Sfx } from '../core/sfx';
import type { TimeCtl } from '../core/time';

// 表現層：把邏輯層的事件轉成特效、音效、HUD、震屏。
// 只有「本地玩家」相關的橫幅、連擊數、全螢幕閃光會顯示；其他玩家的事件只播場景特效。

export interface PresentationDeps {
  bus: EventBus;
  fx: Fx;
  hud: Hud;
  sfx: Sfx;
  time: TimeCtl;
  shake: (amount: number) => void;
  /** 本機操作的玩家 id（加入別人的房間時會改變） */
  localId: () => string;
  /** 以出招者為準，區分角色自己的武器與隊友配置。 */
  weaponTier?: (actor: string) => number | undefined;
  /** 單機時完美閃避會真的放慢邏輯時間；多人時只保留畫面效果 */
  singlePlayer: () => boolean;
  /** 目前這場 Boss 戰的名稱與提示 */
  bossInfo: () => BossInfo;
  /** 鏡頭拉近（1 = 原本距離），持續秒數 */
  cameraZoom: (scale: number, seconds: number) => void;
}

/** 通過房間時的橫幅，依新的進度 */
const ROOM_CLEAR_TEXT = ['', '風向機關啟動了', '', 'Boss 門開啟了'];

const DENIED_TEXT = { empty: '這一格沒有裝紋章', cooldown: '紋章冷卻中', resonance: '共鳴不足', noBreak: '附近沒有星碎中的敵人' };
const CREST_COLOR: Record<CrestId, number> = {
  smash: COLOR.charge1,
  whirl: COLOR.physical,
  dash: COLOR.charge1,
  guard: LUMI_FORMS[0].color,
  starRush: COLOR.star,
  windmill: COLOR.perfect,
  wave: COLOR.perfect,
  leap: COLOR.charge1,
  gather: COLOR.star,
  starfall: COLOR.star,
  swallow: COLOR.physical,
  uppercut: COLOR.charge2,
};

/** 隊友動作音效的音量倍率 */
const MATE_VOLUME = 0.35;

const v = new THREE.Vector3();
const at = (x: number, y: number, z: number) => v.set(x, y, z);

export function attachPresentation(d: PresentationDeps): () => void {
  const { bus, fx, hud, sfx } = d;
  const local = (id: string) => id === d.localId();
  /** 某位玩家造成的震屏：隊友的動作不震動自己的鏡頭 */
  const shakeBy = (id: string, amount: number) => {
    if (local(id)) d.shake(amount);
  };
  /** 某位玩家造成的音效：隊友的比較小聲 */
  const soundBy = (id: string, play: () => void) => sfx.at(local(id) ? 1 : MATE_VOLUME, play);

  const unsubs = [
    // 刀光由 PlayerView 跟著武器軌跡畫
    bus.on('swing', (e) => {
      soundBy(e.actor, () => sfx.swing(e.heavy, e.speed));
      const fxv = { x: Math.sin(e.facing), z: Math.cos(e.facing) };
      if (e.shape === 'circle') {
        const c = { x: e.x + fxv.x * e.offset, z: e.z + fxv.z * e.offset };
        const finish = finishFor(d.weaponTier?.(e.actor));
        fx.shockwave(c, e.range, finish?.glow ?? COLOR.charge2, 0.4);
        fx.shockwave(c, e.range * 0.6, finish?.trail ?? COLOR.charge1, 0.3);
        shakeBy(e.actor, 0.25);
        if (T.debug.showHitboxes) fx.debugCircle(c, e.range, e.active);
      } else {
        if (T.debug.showHitboxes) fx.debugSector(e, e.facing, e.range, e.arcDeg, e.active);
      }
    }),

    bus.on('hit', (e) => {
      hud.popNumber(at(e.x, 2.3, e.z), e.crit ? `${e.damage}！` : String(e.damage), e.wasBroken ? 'b' : e.heavy ? 'h' : 'n');
      if (local(e.attacker) && e.source !== 'effect') hud.registerHit();
      if (e.source === 'player') {
        soundBy(e.attacker, () => sfx.hit(Math.min(1, e.damage / 50)));
        shakeBy(e.attacker, e.shake);
        const tier = d.weaponTier?.(e.attacker);
        if (tier !== undefined) fx.forgedImpact(at(e.x, 1.1, e.z), tier, e.heavy, e.wasBroken);
        else fx.spark(at(e.x, 1.1, e.z), e.wasBroken ? COLOR.star : COLOR.physical, e.heavy ? 14 : 8, e.heavy ? 9 : 7);
      }
    }),

    bus.on('break', (e) => {
      // 小型雜兵常被破防，只播小特效，不用橫幅與全螢幕閃光
      if (e.kind === 'charger' || e.kind === 'shooter') {
        sfx.breakSfx();
        fx.shockwave(e, 2, COLOR.star, 0.4);
        fx.spark(at(e.x, 1.0, e.z), COLOR.star, 14, 7);
        return;
      }
      hud.banner('星碎！', 'break');
      hud.flash('break');
      sfx.breakSfx();
      fx.shockwave(e, 3.5, COLOR.star, 0.5);
      fx.shockwave(e, 2.2, 0xffffff, 0.35);
      fx.spark(at(e.x, 1.6, e.z), COLOR.star, 22, 9);
    }),

    bus.on('kill', (e) => {
      if (e.kind === 'boss') {
        hud.banner(`${d.bossInfo().name} 擊破！`, 'link');
        hud.flash('link');
        sfx.linkFinal();
        sfx.mobDown(true);
        for (const r of [3, 5, 8]) fx.shockwave(e, r, COLOR.charge1, 0.4 + r * 0.06);
        fx.spark(at(e.x, 1.8, e.z), COLOR.charge1, 50, 13);
        d.shake(1);
        if (d.singlePlayer()) d.time.addSlowmo(0.9, 0.25);
        return;
      }
      if (e.kind !== 'dummy') {
        const big = e.kind === 'brute';
        sfx.mobDown(big);
        fx.shockwave(e, big ? 3 : 1.6, COLOR.physical, 0.4);
        fx.spark(at(e.x, 0.8, e.z), COLOR.charge1, big ? 28 : 16, big ? 9 : 6);
        return;
      }
      hud.banner('擊破！', 'break');
      fx.shockwave(e, 3, COLOR.physical, 0.5);
    }),

    bus.on('chargeLevel', (e) => {
      const style = finishFor(d.weaponTier?.(e.actor));
      const c = e.level === 2 ? style?.glow ?? COLOR.charge2 : style?.trail ?? COLOR.charge1;
      if (local(e.actor)) sfx.charge(e.level);
      fx.shockwave(e, e.level === 2 ? 2.2 : 1.5, c, 0.25);
      fx.spark(at(e.x, 1.2, e.z), c, 10, 4);
    }),

    bus.on('dodge', (e) => {
      if (local(e.actor)) sfx.dodge();
    }),

    bus.on('perfectDodge', (e) => {
      fx.shockwave(e, 2.6, COLOR.perfect, 0.45);
      if (!local(e.actor)) return;
      hud.banner(d.singlePlayer() ? '完美閃避' : '完美閃避・傷害提升', 'perfect');
      hud.flash('perfect');
      sfx.perfect();
    }),

    bus.on('hurt', (e) => {
      hud.popNumber(at(e.x, 1.9, e.z), `-${e.damage}`, 'p');
      if (!local(e.actor)) {
        if (e.down && !e.revived) hud.banner('隊友倒下了！', 'info');
        return;
      }
      hud.flash('hurt');
      hud.resetCombo();
      sfx.hurt();
      d.shake(0.3);
      if (e.down) hud.banner(e.revived ? '倒下了…已自動復原' : '倒下了…', 'info');
    }),

    bus.on('rescued', (e) => {
      fx.shockwave(e, 2.4, LUMI_FORMS[1].color, 0.5);
      fx.spark(at(e.x, 0.8, e.z), LUMI_FORMS[1].color, 20, 6);
      sfx.heal();
      hud.banner(local(e.mate) ? '站起來了！' : '隊友站起來了', 'info');
    }),

    bus.on('blocked', (e) => {
      const c = LUMI_FORMS[0].color;
      hud.popNumber(at(e.x, 1.9, e.z), '格擋', 'g');
      fx.shockwave(e, 1.8, c, 0.35);
      fx.spark(at(e.x, 1.0, e.z), c, 16, 6);
      soundBy(e.actor, () => sfx.block());
      shakeBy(e.actor, 0.12);
    }),

    bus.on('heal', (e) => {
      const c = LUMI_FORMS[1].color;
      hud.popNumber(at(e.x, 1.9, e.z), `+${e.amount}`, 'g');
      fx.spark(at(e.x, 0.6, e.z), c, 8, 2.5);
      fx.shockwave(e, 1.1, c, 0.4);
      if (local(e.actor)) sfx.heal();
    }),

    bus.on('lumiForm', (e) => {
      const f = LUMI_FORMS[e.form];
      fx.shockwave(e, 1.6, f.color, 0.35);
      fx.spark(at(e.x, e.y, e.z), f.color, 12, 4);
      if (!local(e.owner)) return;
      hud.banner(`露米・${f.name}`, 'info');
      sfx.lumiSwitch(e.form);
    }),

    bus.on('lumiSwitchDenied', (e) => {
      if (local(e.owner)) hud.banner(`露米切換冷卻中 ${e.remaining.toFixed(1)}s`, 'info');
    }),

    bus.on('lumiHit', (e) => {
      const c = LUMI_FORMS[2].color;
      fx.spark(at(e.x, e.y, e.z), c, e.broke ? 18 : 7, 5);
      fx.slash(e, e.facing, 'hL', 1.0, c, 0.14);
      soundBy(e.owner, () => sfx.lumiHit());
    }),

    bus.on('blockReady', (e) => {
      fx.shockwave(e, 1.2, LUMI_FORMS[0].color, 0.3);
      if (local(e.owner)) sfx.charge(1);
    }),

    bus.on('linkStart', (e) => {
      const f = LUMI_FORMS[e.form];
      fx.shockwave(e, 1.8, f.color, 0.25, 'skill');
      soundBy(e.actor, () => sfx.linkStart(e.form));
      if (!local(e.actor)) return;
      hud.banner(e.enchant ? `${e.name}・${LINK_VARIANT[e.enchant][e.form]}` : e.name, 'link');
      d.cameraZoom(0.72, e.duration);
    }),

    bus.on('linkHit', (e) => {
      const f = LUMI_FORMS[e.form];
      fx.shockwave(e, e.radius, f.color, e.final ? 0.32 : 0.16, 'skill');
      const sparkColor = e.enchant ? ELEMENT[e.enchant] : f.color;
      fx.spark(at(e.x, 0.8, e.z), sparkColor, e.final ? 9 : 3, e.final ? 5 : 3);
      if (e.final) {
        soundBy(e.actor, () => sfx.linkFinal());
        shakeBy(e.actor, 0.8);
      } else {
        soundBy(e.actor, () => sfx.hit(0.4));
        shakeBy(e.actor, 0.15);
      }
    }),

    bus.on('linkDenied', (e) => {
      if (!local(e.actor)) return;
      hud.banner(e.reason === 'resonance' ? '共鳴不足' : '附近沒有星碎中的敵人', 'info');
    }),

    bus.on('telegraph', () => sfx.teleWarn()),

    bus.on('enemyStrike', (e) => {
      fx.shockwave(e, e.radius, COLOR.danger, 0.3);
      sfx.enemyStrike();
      d.shake(0.15);
    }),
  ];

  unsubs.push(
    bus.on('mobSpawn', (e) => {
      fx.shockwave(e, 1.4, COLOR.star, 0.45);
      fx.spark(at(e.x, 0.6, e.z), COLOR.star, 8, 4);
    }),
    bus.on('enemyDizzy', (e) => {
      hud.popNumber(at(e.x, 1.6, e.z), '暈眩', 'b');
      fx.spark(at(e.x, 1.0, e.z), LUMI_FORMS[0].color, 14, 7);
    }),
    bus.on('mobDash', (e) => {
      sfx.mobDash();
      fx.shockwave(e, 1.2, COLOR.danger, 0.25);
    }),
    bus.on('mobShoot', (e) => {
      sfx.mobShoot();
      fx.spark(at(e.x, 0.85, e.z), COLOR.danger, 6, 3);
    }),
    bus.on('projectileHit', (e) => e.arrow ? fx.arrowImpact(at(e.x, 0.85, e.z)) : fx.spark(at(e.x, 0.85, e.z), COLOR.danger, 10, 5)),
    bus.on('bossIntro', (e) => {
      hud.banner(d.bossInfo().name, 'break');
      sfx.bossRoar();
      fx.shockwave(e, 4, COLOR.charge1, 0.8);
      d.shake(0.5);
    }),
    bus.on('bossPhase', (e) => {
      hud.banner(d.bossInfo().phaseText, 'break');
      hud.flash('hurt');
      sfx.bossRoar();
      for (const r of [3, 5, 7]) fx.shockwave(e, r, COLOR.danger, 0.3 + r * 0.08);
      d.shake(0.8);
    }),
    bus.on('bossSweep', (e) => {
      sfx.swing(true, 0.7);
      sfx.enemyStrike();
      fx.slash(e, e.facing, e.side === 1 ? 'hR' : 'hL', e.range, COLOR.danger, 0.28);
      d.shake(0.2);
    }),
    bus.on('coreOpen', (e) => {
      hud.banner(d.bossInfo().openText, 'info');
      sfx.coreOpen();
      fx.shockwave(e, 2.5, COLOR.perfect, 0.5);
      fx.spark(at(e.x, 1.9, e.z), COLOR.perfect, 18, 5);
    }),
    bus.on('coreHit', (e) => {
      fx.spark(at(e.x, 1.9, e.z), COLOR.perfect, e.open ? 12 : 4, e.open ? 8 : 4);
      if (e.open) sfx.coreHit();
    }),
    bus.on('gale', (e) => {
      sfx.gale();
      fx.shockwave(e, 4, COLOR.danger, 0.6);
    }),
    bus.on('whirlwindEnd', (e) => {
      fx.shockwave(e, 1.8, LUMI_FORMS[0].color, 0.4);
      fx.spark(at(e.x, 1.2, e.z), 0xd8fff4, 20, 6);
    }),
    bus.on('waveStart', (e) => {
      hud.banner(`第 ${e.index + 1} 波`, 'break');
      sfx.charge(2);
    }),
    bus.on('waveClear', (e) => {
      hud.banner(e.last ? '全數擊破！' : `第 ${e.index + 1} 波完成`, e.last ? 'perfect' : 'info');
      sfx.perfect();
    }),
  );

  unsubs.push(
    bus.on('forestRecovery', ({kind,remaining}) => {
      hud.banner(kind === 'supply' ? '石碑已啟動・生命與藥水已補滿' : '已復活・剩餘 ' + remaining + ' 次', 'link');
      if (kind === 'revive') sfx.heal();
    }),
    bus.on('forestProgress', ({ awakened, gained, victory, caveReady }) => {
      const messages = [];
      if (victory) messages.push('擊敗' + victory + '・戰績已保存');
      if (awakened) messages.push('遠古樹庭已標記');
      if (caveReady) messages.push('三種祝福已集齊・回中央祭壇互動，解封狼王洞穴');
      else if (gained.length) messages.push(gained.join('、') + '祝福・回祭壇查看');
      hud.banner(messages.join('　'), 'link');
      sfx.linkStart(1);
    }),
    bus.on('forestAltar', ({ missing }) => {
      hud.banner(missing.length ? '缺少祝福・擊敗' + missing.join('、') : '隱藏 Boss 已解鎖・前往西北洞穴挑戰芬里斯', 'info');
    }),
    bus.on('forestDiscovery', ({ dust, site }) => {
      const complete = dust > 0;
      hud.banner(complete ? `祭壇甦醒・星塵 ＋${dust}` : `發現・${site.name}`, complete ? 'link' : 'perfect');
      fx.shockwave(site, complete ? 6 : 3, COLOR.perfect, 0.7);
      fx.spark(at(site.x, 1, site.z), COLOR.charge1, 24, 5);
      if (complete) sfx.linkStart(1);
      else sfx.perfect();
    }),
    bus.on('trialStart', ({ kind }) => {
      hud.banner(trialName(kind), 'link');
      sfx.linkStart(1);
    }),
    bus.on('roomLock', (e) => {
      fx.shockwave(e, e.r, COLOR.perfect, 0.6);
      sfx.gale();
    }),
    bus.on('roomClear', (e) => {
      if (e.kind === 'harbor') {
        hud.banner(['', '鹽灘解圍・登上赤帆號', '船艙安全・前往北岸', '貨場守衛已擊退'][e.stage], 'perfect');
      } else if (e.kind === 'orbit') {
        hud.banner(e.stage === 3 ? '三星歸位・回到中央星盤' : `星台點亮 ${e.stage} / 3・沿星環前進`, 'perfect');
      } else {
        const text = e.kind !== 'dungeon' ? ROOM_CLEAR_TEXT[e.stage] : e.stage < GUARD_HALLS ? '守衛已擊退・北門開啟' : 'Boss 門開啟了';
        hud.banner(text ?? '', 'perfect');
      }
      sfx.perfect();
    }),
    bus.on('portWinch', (e) => {
      hud.banner('絞盤已啟動', 'perfect');
      fx.shockwave(e, 4, COLOR.perfect, 0.6);
      sfx.perfect();
    }),
    bus.on('windPlate', (e) => {
      fx.shockwave(e, 2.2, COLOR.perfect, 0.45);
      sfx.gale();
      sfx.charge(1);
      d.shake(0.12);
    }),
    bus.on('lampLit', (e) => {
      fx.shockwave(e, 2.2, COLOR.charge1, 0.4);
      fx.spark(at(e.x, 1.9, e.z), COLOR.charge1, 16, 6);
      sfx.lamp(e.index);
    }),
    bus.on('lampOut', () => sfx.lampOut()),
    bus.on('lampsDone', (e) => {
      hud.banner('星光震盪！', 'link');
      hud.flash('link');
      for (const k of [0.4, 0.7, 1]) fx.shockwave(e, e.r * k, COLOR.star, 0.4 + k * 0.4);
      sfx.linkFinal();
      d.shake(0.5);
    }),
    bus.on('pickup', (e) => {
      fx.spark(at(e.x, 1.0, e.z), e.kind === 'gear' ? COLOR.perfect : COLOR.charge1, e.kind === 'gear' ? 16 : 5, 4);
      sfx.pickup(e.kind === 'gear');
      if (e.kind === 'gear') hud.banner('獲得 卡隆的齒輪核心', 'perfect');
    }),
    bus.on('trialClear', () => sfx.linkStart(2)),
  );

  unsubs.push(
    bus.on('crestStart', (e) => {
      // 星核位置在出招時就決定了，先圈出爆開的範圍
      if (e.crest === 'gather') {
        const c = { x: e.x + Math.sin(e.facing) * T.crests.gather.dist, z: e.z + Math.cos(e.facing) * T.crests.gather.dist };
        fx.shockwave(c, T.crests.gather.hits[0].radius, e.enchant ? ELEMENT[e.enchant] : CREST_COLOR.gather, T.crests.gather.hits[0].at, 'skill');
      }
      // 疾踏沿路判定，不會發出 crestHit，起步時留下一小撮火花。
      if (e.crest === 'dash') fx.spark(at(e.x, 0.25, e.z), CREST_COLOR.dash, 4, 3);
      soundBy(e.actor, () => sfx.crest(e.crest === 'smash' || e.crest === 'guard'));
      if (local(e.actor)) hud.banner(T.crests[e.crest].name, 'info');
    }),
    bus.on('crestHit', (e) => {
      // 有附魔時用元素色，一眼看得出搭配
      const c = e.enchant && T.crests[e.crest].enchanted ? ELEMENT[e.enchant] : CREST_COLOR[e.crest];
      fx.shockwave(e, e.radius, c, e.final ? 0.26 : 0.14, 'skill');
      if (e.crest === 'starfall') {
        // 落星散在範圍內，不蓋住整片地面
        for (let i = 0; i < 4; i++) {
          const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * e.radius;
          fx.spark(at(e.x + Math.cos(a) * r, 0.3, e.z + Math.sin(a) * r), c, 5, 4);
        }
        soundBy(e.actor, () => sfx.swing(e.final, 1.4));
        shakeBy(e.actor, 0.15);
      } else if (e.crest === 'wave' || e.crest === 'swallow') {
        fx.spark(at(e.x, 0.8, e.z), c, 6, 4);
        soundBy(e.actor, () => sfx.swing(e.final, 1.2));
      } else if (e.crest === 'whirl' || e.crest === 'windmill') {
        soundBy(e.actor, () => sfx.swing(e.final, 1.2));
      } else {
        fx.spark(at(e.x, 0.6, e.z), c, e.final ? 6 : 3, 4);
        soundBy(e.actor, () => sfx.enemyStrike());
        shakeBy(e.actor, 0.3);
      }
    }),
    bus.on('crestGuard', (e) => {
      hud.popNumber(at(e.x, 1.9, e.z), '擋下', 'g');
      fx.shockwave(e, 1.4, CREST_COLOR.guard, 0.22, 'skill');
      fx.spark(at(e.x, 1.1, e.z), CREST_COLOR.guard, 6, 4);
      soundBy(e.actor, () => sfx.guard());
      shakeBy(e.actor, 0.25);
    }),
    bus.on('crestDenied', (e) => {
      if (!local(e.actor)) return;
      hud.banner(DENIED_TEXT[e.reason], 'info');
      sfx.denied();
    }),
    bus.on('ignite', (e) => soundBy(e.actor, () => sfx.fire())),
    bus.on('chilled', (e) => soundBy(e.actor, () => sfx.ice())),
    bus.on('lightning', (e) => {
      soundBy(e.actor, () => sfx.thunder());
      shakeBy(e.actor, 0.3);
    }),
    bus.on('mirror', (e) => {
      fx.afterimage(at(e.x - Math.sin(e.facing), 0, e.z - Math.cos(e.facing)), e.facing);
      fx.shockwave(e, e.radius, COLOR.perfect, 0.28);
    }),
    bus.on('shock', (e) => fx.shockwave(e, e.radius, COLOR.charge2, 0.45)),
  );

  return () => unsubs.forEach((u) => u());
}
