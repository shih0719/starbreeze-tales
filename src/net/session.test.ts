import { defaultHands } from '../progress/build';
import { describe, expect, it } from 'vitest';
import { makeAttack, T } from '../tuning';
import { SimWorld, SIM_DT, NO_INPUT, type PlayerInput } from '../sim/world';
import type { EventMap, EventName } from '../sim/events';
import type { MobSim } from '../sim/mob';
import type { Loadout } from '../progress/build';
import { craft, bossLoot, newWorkshop } from '../progress/smith';
import { mateInput } from '../sim/mate';
import { PORT_ROOMS, WINCH } from '../sim/harbor';
import { STATIONS } from '../sim/orbit';
import { STAGE } from '../sim/trial';
import { PLATES, ROOM_A, ROOM_B, ROOM_BOSS } from '../sim/trialMap';
import { FakeNetwork, type LinkQuality } from './fakeLink';
import { HostSession } from './hostSession';
import { GuestSession } from './guestSession';
import { PROTOCOL, encode, tuningHash } from './protocol';
import type { EndReason } from './session';
import { Timeline } from './timeline';

const BAD: LinkQuality = { latency: 0.075, jitter: 0.03, loss: 0.05 };
const LOADOUT: Loadout = { hands: defaultHands(0), free: ['smash', null, null, null], enchant: 'fire', points: { edge: 0, grit: 0, star: 0 } };
type Hands = (w: SimWorld) => Partial<PlayerInput>;
const idle: Hands = () => ({});

class Machine {
  readonly world: SimWorld;
  readonly log: { name: EventName; e: any; at: number }[] = [];
  hands: Hands = idle;
  ended: EndReason | null = null;
  constructor(seed: number, loadout: Loadout | null) {
    this.world = new SimWorld(seed);
    const p = this.world.addPlayer('p1');
    if (loadout) p.setLoadout(loadout);
    const emit = this.world.bus.emit.bind(this.world.bus);
    this.world.bus.emit = (name, e) => {
      this.log.push({ name, e, at: this.world.time });
      emit(name, e);
    };
    this.world.startTraining();
    this.world.placePlayers(0, 4);
  }
  get me() {
    return this.world.players.find((p) => !p.remote)!;
  }
  events<K extends EventName>(name: K): EventMap[K][] {
    return this.log.filter((l) => l.name === name).map((l) => l.e);
  }
}

function room(quality: Partial<LinkQuality> = {}, loadout: Loadout = LOADOUT, seed = 1) {
  const net = new FakeNetwork(quality, seed);
  const a = new Machine(seed, null);
  const b = new Machine(seed + 100, loadout);
  const host = new HostSession(net.host, a.world, '房主');
  const guest = new GuestSession(net.join('g'), b.world, '訪客', { end: (r) => (b.ended = r) });
  const step = (secs: number, until: () => boolean = () => false) => {
    for (let i = 0; i < secs * 60; i++) {
      if (until()) return true;
      net.advance(SIM_DT);
      for (const [m, s] of [[a, host], [b, guest]] as const) {
        s.beforeStep(SIM_DT);
        m.world.step(SIM_DT, (id) => (id === m.me.id ? { ...NO_INPUT, ...m.hands(m.world) } : NO_INPUT));
        s.afterStep();
      }
    }
    return until();
  };
  step(1);
  return { net, a, b, host, guest, step };
}

/** 清空場地，只留一隻不會動手的苔岩像 */
function target(r: ReturnType<typeof room>, hp = 1e5): MobSim {
  r.a.world.clearEnemies();
  const m = r.a.world.addMob('brute', 0, 0);
  m.update = () => {};
  m.state = 'chase';
  m.hp = hp;
  r.step(0.6);
  r.b.me.pos.set(0, 0, 1.6);
  r.a.me.pos.set(-8, 0, 0);
  r.step(0.6);
  return m;
}

describe('加入與離開', () => {
  it('任一方換手後，另一端看到同一把武器與紋章', () => {
    const r = room();
    const once = () => {
      let done = false;
      return () => ({ swap: !done && (done = true) });
    };
    r.a.hands = once();
    r.b.hands = once();
    r.step(1);
    for (const m of [r.a, r.b]) {
      const remote = m.world.players.find(p => p.remote)!;
      expect(remote.hand).toBe(1);
      expect(remote.weaponIndex).toBe(1);
      expect(remote.crests[0]).toBe('smash');
    }
  });

  it('訪客進入房主的世界，雙方看到同樣的人與敵人', () => {
    const r = room(BAD);
    r.step(1);
    expect(r.guest.playing).toBe(true);
    expect(r.b.me.id).toBe('p2');
    expect(r.a.world.players.map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(r.b.world.players.map((p) => p.id).sort()).toEqual(['p1', 'p2']);
    expect(r.b.world.enemies.map((e) => e.id)).toEqual(r.a.world.enemies.map((e) => e.id));
    expect(r.a.world.players[1].loadout).toEqual(LOADOUT);
    expect(r.guest.members.map((m) => m.name)).toEqual(['房主', '訪客']);
  });

  it('雙方武器跟隨營地配置，後續動作快照不覆蓋裝備', () => {
    const r = room({}, { ...LOADOUT, hands: defaultHands(3) });
    const remoteWeapon = (m: Machine) => m.world.players.find(p => p.remote)?.weaponIndex;
    expect(remoteWeapon(r.a)).toBe(3);
    r.a.me.setLoadout({ ...LOADOUT, hands: defaultHands(2) });
    r.host.setLoadout(r.a.me.loadout);
    r.b.me.setLoadout({ ...LOADOUT, hands: defaultHands(1) });
    r.guest.setLoadout(r.b.me.loadout);
    r.step(1);
    expect(remoteWeapon(r.b)).toBe(2);
    expect(remoteWeapon(r.a)).toBe(1);
  });

  it('加入和換裝後，雙方的套裝與強化數值一致', () => {
    const r = room(BAD, { ...LOADOUT, equipment: [0, 2, 0, 0].map(rank => ({ set: 'grove', rank })) });
    const remote = (m: Machine) => m.world.players.find(p => p.remote)!;
    expect(remote(r.a).maxHp).toBe(133);
    expect(remote(r.a).stats.dodgeHeal).toBe(8);
    r.a.me.setLoadout({ ...LOADOUT, equipment: [0, 0, 1, 0].map(rank => ({ set: 'sky', rank })) });
    r.host.setLoadout(r.a.me.loadout);
    r.b.me.setLoadout(LOADOUT);
    r.guest.setLoadout(r.b.me.loadout);
    r.step(2);
    expect(remote(r.a).stats).toEqual(r.b.me.stats);
    expect(remote(r.b).stats).toEqual(r.a.me.stats);
    expect(remote(r.b).stats.linkMul).toBe(1.25);
  });

  it('鍛造主屬性及遺物跟隨訪客配置，卸下後還原', () => {
    const shop = newWorkshop();
    const forged = craft(shop, [0, 0, 0], () => 0.999)!;
    const relic = bossLoot(shop, true, () => 0.999).relic!;
    const r = room(BAD, { ...LOADOUT, hands: [{ weapon: forged.base, forged }, { weapon: forged.base === 0 ? 1 : 0 }], relic });
    const remote = r.a.world.players.find(p => p.remote)!;
    expect(remote.loadout).toEqual(r.b.me.loadout);
    expect(remote.weapon.damage).toBeCloseTo(T.weapons[3].damage * 1.08);
    expect(remote.stats.linkMul).toBeCloseTo(1.14);
    r.b.me.setLoadout(LOADOUT);
    r.guest.setLoadout(LOADOUT);
    r.step(1);
    expect(remote.weapon).toEqual(T.weapons[0]);
    expect(remote.stats).toEqual(r.b.me.stats);
  });

  it('訓練場卡隆倒下，兩端各收到一次素材通知', () => {
    const r = room(BAD);
    const b = r.a.world.startBoss();
    r.step(0.5);
    b.receiveHit({ spec: { ...T.light[0], damage: 99999 }, dirX: 0, dirZ: 1, heavy: false, breakBonus: 1, breakExtend: 0 });
    r.step(4);
    for (const machine of [r.a, r.b]) {
      expect(machine.events('trainingLoot')).toEqual([{ enemy: b.id }]);
      expect(machine.events('trialBank')).toHaveLength(0);
    }
  });

  it('訪客離開後，雙方都恢復成一個人', () => {
    const r = room();
    r.guest.leave();
    r.step(0.5);
    expect(r.a.world.players).toHaveLength(1);
    expect(r.host.playing).toBe(false);
    expect(r.b.ended).toBe('left');
    expect(r.b.world.role).toBe('solo');
    expect(r.b.world.players.map((p) => p.id)).toEqual(['p1']);
    expect(r.b.world.enemies).toHaveLength(1);
  });

  it('房主離開時，訪客收到原因並回到訓練場', () => {
    const r = room();
    r.a.world.trial.start();
    r.step(1);
    expect(r.b.world.trial.active).toBe(true);
    r.host.leave();
    r.step(0.5);
    expect(r.b.ended).toBe('closed');
    expect(r.b.world.trial.active).toBe(false);
    expect(r.a.world.players).toHaveLength(1);
  });

  it('房間已滿、版本不同、數值不同、試煉中都會說明原因', () => {
    const tryJoin = (r: ReturnType<typeof room>, id: string) => {
      const m = new Machine(9, null);
      const s = new GuestSession(r.net.join(id), m.world, '第三人', { end: (x) => (m.ended = x) });
      for (let i = 0; i < 60 && !m.ended; i++) {
        r.step(1 / 60);
        s.beforeStep(SIM_DT);
      }
      return m.ended;
    };
    const r = room();
    expect(tryJoin(r, 'x')).toBe('full');
    r.guest.leave();
    r.step(0.2);
    r.a.world.trial.start();
    expect(tryJoin(r, 'y')).toBe('busy');

    for (const [bad, reason] of [[{ protocol: PROTOCOL + 1 }, 'version'], [{ tuning: 'zzz' }, 'tuning']] as const) {
      const got: string[] = [];
      const id = `raw-${reason}`;
      const end = r.net.join(id);
      end.listen({ open: () => {}, message: (_p, d) => got.push(d), close: () => {} });
      end.send('host', 'reliable', encode({ t: 'hello', protocol: PROTOCOL, tuning: tuningHash(), name: '某人', loadout: LOADOUT, ...bad }));
      r.step(2);
      expect(JSON.parse(got[0])).toEqual({ t: 'reject', reason });
      expect(end.peers).toEqual([]);
    }
  });

  it('房主沒有回應時會結束，不會一直停在連線中', () => {
    const net = new FakeNetwork();
    const m = new Machine(1, null);
    net.host.listen({ open: () => {}, message: () => {}, close: () => {} });
    const s = new GuestSession(net.join('g'), m.world, '訪客', { end: (x) => (m.ended = x) });
    for (let i = 0; i < 60 * 11; i++) s.beforeStep(SIM_DT);
    expect(m.ended).toBe('noReply');
    expect(m.world.role).toBe('solo');
  });

  it('太久沒收到訊息會斷線', () => {
    const r = room();
    r.net.quality = { latency: 999, jitter: 0, loss: 0 };
    r.step(5);
    expect(r.guest.quiet).toBe(true);
    r.step(30);
    expect(r.b.ended).not.toBeNull();
    expect(r.a.world.players).toHaveLength(1);
  });

  it('格式錯誤與冒充別人的訊息不影響房主', () => {
    const r = room();
    const ep = 1;
    const g = (d: string) => (r.guest as any).transport.send('host', 'reliable', d);
    const hp = r.a.me.hp;
    g('{{{');
    g(JSON.stringify({ t: 'acts', ep, list: [{ k: 'hit', target: 1, damage: 1e9 }] }));
    g(encode({ t: 'ev', at: 0, ep, list: [['hurt', { actor: 'p1', x: 0, z: 0, damage: 99, down: true, revived: false }], ['trialBank', { dust: 999, gears: 9 }]] }));
    g(encode({ t: 'ev', at: 0, ep, list: [['trainingLoot', { enemy: 1 }]] }));
    g(encode({ t: 'state', at: 1e6, ep, me: { ...r.a.me.snap(), hp: 0 } }));
    r.step(1);
    expect(r.a.me.hp).toBe(hp);
    expect(r.a.events('hurt')).toEqual([]);
    expect(r.a.events('trialBank')).toEqual([]);
    expect(r.a.events('trainingLoot')).toEqual([]);
    expect(r.host.playing).toBe(true);
  });
});

describe('狀態同步（150 ms 來回、抖動、5% 掉包）', () => {
  it('敵人與隊友停下來後，雙方位置與血量一致', () => {
    const r = room(BAD);
    r.a.world.clearEnemies();
    for (const [k, x] of [['charger', -4], ['shooter', 4], ['brute', 0]] as const) r.a.world.addMob(k, x, -6);
    r.a.hands = (w) => mateInput(w, 'p1');
    r.b.hands = (w) => mateInput(w, 'p2');
    r.step(8);
    r.a.hands = r.b.hands = idle;
    for (const e of r.a.world.enemies) e.update = () => {};
    // 等燃燒地帶熄滅、露米也停止追擊
    r.step(T.enchants.fire.life + T.player.combatWindow + 1);
    expect(r.b.world.enemies.map((e) => e.id).sort()).toEqual(r.a.world.enemies.map((e) => e.id).sort());
    for (const e of r.a.world.enemies) {
      const o = r.b.world.enemies.find((x) => x.id === e.id)!;
      expect(o.pos.distanceTo(e.pos)).toBeLessThan(0.02);
      expect(o.hp).toBeCloseTo(e.hp, 2);
      expect(o.stagger.value).toBeCloseTo(e.stagger.value, 2);
    }
    const seen = (m: Machine, id: string) => m.world.players.find((p) => p.id === id)!;
    for (const id of ['p1', 'p2']) {
      expect(seen(r.a, id).pos.distanceTo(seen(r.b, id).pos)).toBeLessThan(0.02);
      expect(seen(r.a, id).hp).toBe(seen(r.b, id).hp);
      expect(seen(r.a, id).state).toBe(seen(r.b, id).state);
    }
  });

  it('隊友移動時畫面平順，不會忽快忽慢或倒退', () => {
    const r = room(BAD);
    r.a.world.clearEnemies();
    r.a.me.pos.set(-8, 0, 2);
    r.step(2);
    r.a.hands = () => ({ mx: 1 });
    r.step(0.6);
    const mate = r.b.world.players.find((p) => p.id === 'p1')!;
    const steps: number[] = [];
    let x = mate.pos.x;
    for (let i = 0; i < 60; i++) {
      r.step(1 / 60);
      steps.push(mate.pos.x - x);
      x = mate.pos.x;
    }
    const ideal = T.moveSpeed / 60;
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(0);
    // 連續掉兩份時無法避免跳一下，但不能常發生
    expect(steps.filter((v) => v < ideal * 0.5 || v > ideal * 1.6).length).toBeLessThanOrEqual(4);
    expect(steps.reduce((s, v) => s + v, 0)).toBeGreaterThan(ideal * 60 * 0.85);
  });

  it('整場雜兵戰與 Boss 戰結束後，訪客端沒有殘留物件', () => {
    const r = room(BAD);
    r.a.world.startBoss();
    r.a.hands = (w) => mateInput(w, 'p1');
    r.b.hands = (w) => mateInput(w, 'p2');
    r.step(20);
    expect(r.b.world.boss?.id).toBe(r.a.world.boss?.id);
    r.a.world.waves.start();
    r.step(25);
    r.a.world.startTraining();
    r.a.hands = r.b.hands = idle;
    r.step(3);
    expect(r.b.world.enemies.map((e) => e.id)).toEqual(r.a.world.enemies.map((e) => e.id));
    expect(r.b.world.projectiles).toHaveLength(0);
    expect(r.b.world.hazards).toHaveLength(0);
    expect(r.b.world.boss).toBeNull();
    expect(r.b.world.waves.phase).toBe('off');
    expect(r.b.ended).toBeNull();
  });

  it('流量在可接受的範圍', () => {
    const r = room();
    r.a.world.startBoss();
    const before = r.net.stats.chars;
    r.step(10);
    expect((r.net.stats.chars - before) / 10).toBeLessThan(60_000);
  });
});

describe('訪客攻擊敵人', () => {
  const CASES: [string, Loadout, (r: ReturnType<typeof room>, m: MobSim) => Hands][] = [
    ['普攻', LOADOUT, () => (w) => ({ attack: Math.round(w.time * 60) % 20 === 0 })],
    ['蓄力重擊與燃燒', LOADOUT, () => (w) => ({ heavy: Math.round(w.time * 60) % 120 === 0, heavyDown: Math.round(w.time * 60) % 120 < 80 })],
    ['崩山', LOADOUT, () => (w) => ({ skill2: Math.round(w.time * 60) % 60 === 0 })],
    ['迴風旋', LOADOUT, () => (w) => ({ skill1: Math.round(w.time * 60) % 60 === 0 })],
    ['疾踏', { ...LOADOUT, free: ['dash', null, null, null] }, () => (w) => ({ mz: -0.01, skill2: Math.round(w.time * 60) % 60 === 0 })],
    ['落雷', { ...LOADOUT, enchant: 'thunder' }, (r) => (w) => {
      r.b.me.thunderT = 5;
      return { attack: Math.round(w.time * 60) % 30 === 0 };
    }],
    ['衝擊波', { ...LOADOUT, points: { edge: 10, grit: 0, star: 0 } }, () => (w) => ({ heavy: Math.round(w.time * 60) % 120 === 0, heavyDown: Math.round(w.time * 60) % 120 < 80 })],
  ];
  it.each(CASES)('%s：房主扣的血等於訪客看到的傷害', (_n, loadout, make) => {
    const r = room(BAD, loadout);
    const m = target(r);
    const before = m.hp;
    r.b.hands = make(r, m);
    r.step(3);
    r.b.hands = idle;
    r.step(6);
    const seen = r.b.events('hit').filter((h) => h.attacker === 'p2');
    expect(seen.length).toBeGreaterThan(0);
    const dealt = before - m.hp;
    // 破防前後那幾下的預測可能差一個倍率，其餘必須完全一致
    const sum = seen.reduce((s, h) => s + h.damage, 0);
    if (r.a.events('break').length === 0) expect(sum).toBeCloseTo(dealt, 0);
    else expect(Math.abs(sum - dealt) / dealt).toBeLessThan(0.35);
    expect(r.b.world.enemies.find((e) => e.id === m.id)!.hp).toBeCloseTo(m.hp, 2);
    // 房主也看得到同樣次數的命中
    expect(r.a.events('hit').filter((h) => h.attacker === 'p2')).toHaveLength(seen.length);
  });

  it('命中當下就有頓幀，不等網路', () => {
    const r = room({ latency: 0.3, jitter: 0, loss: 0 });
    target(r);
    r.b.hands = () => ({ attack: true });
    expect(r.step(1, () => r.b.events('hit').length > 0)).toBe(true);
    expect(r.b.me.hitstop).toBeGreaterThan(0);
    expect(r.b.world.enemies[0].hitstop).toBeGreaterThan(0);
    expect(r.a.events('hit')).toHaveLength(0);
  });

  it('露米追擊與聯攜技都由房主結算', () => {
    const r = room(BAD);
    const m = target(r);
    m.stagger.add(1e4);
    m.stagger.hold(60);
    r.step(1);
    expect(r.b.world.enemies[0].broken).toBe(true);
    const before = m.hp;
    r.b.me.resonance = 100;
    r.b.hands = (w) => ({ link: Math.round(w.time * 60) % 60 === 0 });
    r.step(4);
    r.b.hands = idle;
    r.step(4);
    const hits = r.b.events('hit').filter((h) => h.attacker === 'p2');
    expect(r.b.events('linkStart')).toHaveLength(1);
    expect(r.a.events('linkStart')).toHaveLength(1);
    expect(hits.some((h) => h.source === 'lumi')).toBe(true);
    expect(before - m.hp).toBeCloseTo(hits.reduce((s, h) => s + h.damage, 0), 0);
  });

  it('迴風旋會把房主世界的雜兵拉過來', () => {
    const r = room(BAD);
    const m = target(r);
    r.a.world.clearEnemies();
    const c = r.a.world.addMob('charger', 4, 1.6);
    c.update = () => {};
    c.state = 'chase';
    r.step(0.5);
    r.b.hands = (w) => ({ skill1: Math.round(w.time * 60) % 60 === 0 });
    r.step(3);
    expect(m).toBeDefined();
    expect(c.pos.distanceTo(r.b.me.pos)).toBeLessThan(3);
  });

  it('擊破只由房主宣布，而且雙方各一次', () => {
    const r = room(BAD);
    const m = target(r, 30);
    m.update = () => {
      if (m.state === 'dead') m.removed = true;
    };
    r.b.hands = (w) => ({ attack: Math.round(w.time * 60) % 20 === 0 });
    r.step(4);
    expect(r.a.events('kill')).toHaveLength(1);
    expect(r.b.events('kill')).toHaveLength(1);
    expect(r.b.world.enemies).toHaveLength(0);
  });
});

describe('敵人攻擊由被打的人判定', () => {
  /** 房主遠離，訓練木樁對訪客放地面攻擊 */
  function slam(hands: (r: ReturnType<typeof room>) => Hands, form = 1, quality: Partial<LinkQuality> = BAD) {
    const r = room(quality);
    r.b.world.lumiOf(r.b.me).setForm(form, true);
    r.b.me.pos.set(0, 0, 0);
    r.a.me.pos.set(-12, 0, 3);
    r.step(0.2);
    r.b.hands = hands(r);
    r.step(6, () => r.b.log.some((l) => ['hurt', 'blocked', 'perfectDodge'].includes(l.name)));
    r.b.hands = idle;
    r.step(0.8);
    return r;
  }

  it('站在範圍內會受傷一次，房主也看到同樣的血量', () => {
    const r = slam(() => idle);
    const hurt = r.b.events('hurt');
    expect(hurt).toHaveLength(1);
    expect(r.a.events('hurt')).toEqual(hurt.map((h) => ({ ...h, x: expect.any(Number), z: expect.any(Number) })));
    expect(r.a.world.players[1].hp).toBe(r.b.me.hp);
    expect(r.a.me.hp).toBe(r.a.me.maxHp);
  });

  it('照自己畫面上的時機閃避，就是完美閃避', () => {
    const r = slam((x) => (w) => {
      const d = w.enemies[0];
      // 畫面上的預警快結束時按下閃避
      return { dodge: x.b.me.state === 'idle' && d.snap().state === 'tele' && d.snap().t > T.dummy.telegraph - 0.1 };
    });
    expect(r.b.events('perfectDodge')).toHaveLength(1);
    expect(r.b.events('hurt')).toHaveLength(0);
    expect(r.a.events('perfectDodge')).toHaveLength(1);
  });

  it('露米的盾擋下攻擊，不扣血', () => {
    const r = slam(() => idle, 0);
    expect(r.b.events('blocked')).toHaveLength(1);
    expect(r.b.events('hurt')).toHaveLength(0);
    expect(r.b.me.hp).toBe(r.b.me.maxHp);
  });

  it('訪客用盾擋下衝撞，滾滾蒲在房主端也會暈眩', () => {
    const r = room(BAD);
    r.b.world.lumiOf(r.b.me).setForm(0, true);
    r.a.world.clearEnemies();
    r.a.me.pos.set(-12, 0, 3);
    r.b.me.pos.set(0, 0, 3);
    const m = r.a.world.addMob('charger', 0, -1);
    expect(r.step(12, () => r.a.events('enemyDizzy').length > 0)).toBe(true);
    expect(m.dizzy).toBe(true);
    r.step(0.5);
    expect(r.b.events('enemyDizzy')).toHaveLength(1);
    expect(r.b.events('hurt')).toHaveLength(0);
  });

  it('孢子打中訪客只傷一次，兩邊的孢子都消失', () => {
    const r = room(BAD);
    r.a.world.clearEnemies();
    r.a.me.pos.set(-12, 0, 3);
    r.b.me.pos.set(0, 0, 3);
    r.step(0.5);
    r.a.world.addProjectile(0, -4, { x: 0, z: 1 }, 6, 0.3, 10);
    r.step(3);
    expect(r.b.events('hurt')).toHaveLength(1);
    expect(r.b.world.projectiles).toHaveLength(0);
    expect(r.a.world.projectiles).toHaveLength(0);
    expect(r.a.events('projectileHit')).toHaveLength(1);
  });

  it('Boss 戰中每一次受傷只發生在一台電腦上', () => {
    const r = room(BAD);
    r.a.world.startBoss();
    r.a.hands = (w) => mateInput(w, 'p1');
    r.b.hands = (w) => mateInput(w, 'p2');
    r.step(40);
    const count = (m: Machine, id: string) => m.events('hurt').filter((h) => h.actor === id).length;
    expect(count(r.a, 'p1') + count(r.b, 'p2')).toBeGreaterThan(0);
    r.a.hands = r.b.hands = idle;
    // 停手後把還在路上的事件送完再比對
    r.a.world.clearEnemies();
    r.step(1);
    expect(count(r.a, 'p1')).toBe(count(r.b, 'p1'));
    expect(count(r.a, 'p2')).toBe(count(r.b, 'p2'));
  });
});

describe('試煉（流程在房主端）', () => {
  it('赤帆斷港訪客啟動絞盤，房主在貨場等候，重試保留共同進度', () => {
    const r = room(BAD);
    const trial = r.a.world.trial;
    const guest = r.b.world.trial;
    trial.start('harbor');
    r.step(0.7);
    expect(guest.kind).toBe('harbor');
    expect(guest.winch).toBe(false);
    trial.stage = 2;
    r.step(0.7);
    const yard = PORT_ROOMS[2];
    r.a.me.pos.set(yard.x, 0, yard.z);
    r.b.me.pos.set(WINCH.x, 0, WINCH.z);
    r.step(0.8);
    expect(guest.winch).toBe(true);
    expect(r.b.events('portWinch')).toHaveLength(1);
    expect(trial.phase).toBe('explore');
    expect(guest.gateOpen).toBe(false);
    r.b.me.pos.set(yard.x, 0, yard.z);
    r.step(0.7);
    expect(guest.phase).toBe('fight');
    trial.retry();
    r.step(0.7);
    expect(guest.winch).toBe(true);
    expect(guest.phase).toBe('explore');
    trial.start('orbit');
    r.step(0.7);
    expect(guest.winch).toBeNull();
    expect(guest.kind).toBe('orbit');
    expect(r.b.ended).toBeNull();
  });

  it('天文台同一星台會合才開戰，重試同步已開星橋，換圖清除星台狀態', () => {
    const r = room(BAD);
    const trial = r.a.world.trial;
    const guest = r.b.world.trial;
    trial.start('orbit');
    r.step(0.7);
    expect(guest.kind).toBe('orbit');
    expect(r.b.events('trialStart')).toEqual([{ kind: 'orbit' }]);
    r.a.me.pos.set(STATIONS[2].x, 0, 0);
    r.b.me.pos.set(STATIONS[0].x, 0, 0);
    r.step(0.7);
    expect(trial.phase).toBe('explore');
    r.b.me.pos.set(STATIONS[2].x, 0, 0);
    r.step(2);
    expect(guest.phase).toBe('fight');
    expect(guest.lock).toMatchObject({ x: STATIONS[2].x, z: 0 });
    r.a.world.clearEnemies();
    r.step(0.7);
    expect(guest.orbitMask).toBe(4);
    expect(guest.flowerReady(0)).toBe(false);
    expect(guest.flowerReady(1)).toBe(true);
    trial.retry();
    r.step(0.7);
    expect(guest.orbitMask).toBe(4);
    expect(r.b.me.pos.x).toBeCloseTo(STATIONS[2].x + 1);
    trial.start('wind');
    r.step(0.7);
    expect(guest.orbitMask).toBeNull();
    expect(r.b.ended).toBeNull();
  });

  it('地宮伏兵要兩人都進廣場才開戰，清完後訪客同步', () => {
    const r = room(BAD);
    const trial = r.a.world.trial;
    trial.start('dungeon');
    r.step(0.7);
    const map = trial.dungeon!;
    const plaza = map.ambushes[0][0];
    for (const machine of [r.a, r.b]) {
      const path = map.forks[0].paths[0];
      let next = 0;
      machine.hands = () => {
        if (next === path.length) return {};
        const to = path[next];
        const dx = to.x - machine.me.pos.x, dz = to.z - machine.me.pos.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.12) { next++; return {}; }
        return { mx: dx / d, mz: dz / d };
      };
    }
    expect(r.step(40, () => trial.phase === 'fight')).toBe(true);
    r.a.hands = r.b.hands = idle;
    r.step(0.6);
    expect(trial.lock).toEqual(plaza);
    expect(r.b.world.trial.lock).toEqual(plaza);
    expect(r.b.world.trial.inAmbush).toBe(true);
    r.step(1.2);
    const spec = makeAttack({ name: 'test', damage: 99999, stagger: 0, hitstop: 0 });
    for (const e of r.a.world.enemies) e.receiveHit({ spec, dirX: 0, dirZ: 1, heavy: false, breakBonus: 1, breakExtend: 0 });
    r.step(0.7);
    expect(trial.ambushCleared).toBe(true);
    expect(r.b.world.trial.ambushCleared).toBe(true);
    expect(r.b.events('ambushClear')).toEqual([{ stage: 0 }]);
  });

  it('地宮同步地形，兩人可分走東西岔路，會合才開戰，重試共用門外的起點', () => {
    const r = room(BAD);
    const trial = r.a.world.trial;
    trial.start('dungeon');
    r.step(0.7);
    const map = trial.dungeon!;
    trial.ambushCleared = true;
    expect(r.b.world.trial.dungeon).toEqual(map);
    expect(r.b.events('trialStart')).toEqual([{ kind: 'dungeon' }]);
    for (const [side, machine] of [r.a, r.b].entries()) {
      const path = [...map.forks[0].paths[side], map.rooms[0]];
      let next = 0;
      machine.me.hp = 50;
      machine.hands = () => {
        if (next === path.length) return {};
        const to = path[next];
        const dx = to.x - machine.me.pos.x, dz = to.z - machine.me.pos.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.12) { next++; return {}; }
        return { mx: dx / d, mz: dz / d };
      };
    }
    const near = (m: Machine) => Math.hypot(m.me.pos.x - map.rooms[0].x, m.me.pos.z - map.rooms[0].z) < 6;
    expect(r.step(32, () => near(r.a) || near(r.b))).toBe(true);
    expect(trial.phase).toBe('explore');
    expect(r.step(10, () => trial.phase === 'fight')).toBe(true);
    r.a.hands = r.b.hands = idle;
    r.step(0.6);
    expect(r.b.world.trial.lock).toEqual(map.rooms[0]);
    expect(r.b.world.trial.flowerUsed).toEqual([true, false, false, false, false]);
    trial.retry();
    r.step(0.7);
    expect(r.b.world.trial.dungeon).toEqual(map);
    expect(r.b.world.trial.phase).toBe('explore');
    expect(r.b.me.pos.z).toBeCloseTo(r.a.me.pos.z);
    expect(r.b.me.pos.z).toBeLessThan(map.forks[0].join.z);
    r.a.world.startTraining();
    r.step(0.7);
    expect(r.b.world.trial.dungeon).toBeNull();
    expect(r.b.ended).toBeNull();
  });

  it('開始時兩人一起移動，訪客不會自己推進流程', () => {
    const r = room(BAD);
    r.a.world.trial.start();
    r.step(1);
    expect(r.b.events('warp').length).toBeGreaterThan(1);
    expect(r.b.world.trial.phase).toBe('explore');
    expect(r.b.me.pos.distanceTo(r.a.world.players[1].pos)).toBeLessThan(0.05);
    // 只有訪客進房間：不會開始
    r.b.me.pos.set(ROOM_A.x, 0, ROOM_A.z);
    r.step(1);
    expect(r.a.world.trial.phase).toBe('explore');
    r.a.me.pos.set(ROOM_A.x + 1, 0, ROOM_A.z);
    r.step(4);
    expect(r.a.world.trial.phase).toBe('fight');
    expect(r.b.world.trial.phase).toBe('fight');
    expect(r.b.world.enemies.length).toBe(r.a.world.enemies.length);
    expect(r.b.world.enemies.length).toBeGreaterThan(0);
  });

  it('訪客點得亮星燈，重試時兩人回到起點並補滿血', () => {
    const r = room(BAD);
    r.a.world.trial.start();
    r.a.world.trial.stage = STAGE.lamps;
    r.a.world.trial.phase = 'fight';
    const [lamp] = r.a.world.trial.lamps;
    r.step(0.5);
    r.b.me.pos.set(lamp.pos.x, 0, lamp.pos.z + 1.3);
    r.b.hands = (w) => ({ attack: Math.round(w.time * 60) % 20 === 0 });
    expect(r.step(2, () => lamp.lit)).toBe(true);
    r.step(0.5);
    expect(r.b.events('lampLit').length).toBeGreaterThan(0);
    r.b.hands = idle;
    r.b.me.hp = 5;
    r.step(0.5);
    r.a.world.trial.retry();
    r.step(1);
    expect(r.b.me.hp).toBe(r.b.me.maxHp);
    expect(r.a.world.players[1].hp).toBe(r.b.me.maxHp);
    expect(r.b.me.pos.distanceTo(r.a.world.players[1].pos)).toBeLessThan(0.05);
  });

  it('通關與帶回獎勵的通知都會送到訪客', () => {
    const r = room(BAD);
    r.a.world.trial.start();
    r.step(0.5);
    (r.a.world.trial as any).savedDust = 30;
    (r.a.world.trial as any).finish();
    r.a.world.bus.emit('trialBank', { dust: 7, gears: 0 });
    // 緊接著換場景，獎勵也不能遺失
    r.a.world.startTraining();
    r.step(1);
    expect(r.b.events('trialBank').map((e) => e.dust)).toEqual(r.a.events('trialBank').map((e) => e.dust));
    expect(r.b.world.trial.result).not.toBeNull();
    expect(r.b.world.trial.active).toBe(false);
  });
});

describe('倒地與救援', () => {
  /** 進入第一戰；敵人不動，方便控制誰倒下 */
  function fight(quality: Partial<LinkQuality> = BAD) {
    const r = room(quality);
    r.a.world.trial.start();
    r.step(0.5);
    r.a.me.pos.set(ROOM_A.x, 0, ROOM_A.z);
    r.b.me.pos.set(ROOM_A.x + 1, 0, ROOM_A.z);
    r.step(3);
    expect(r.a.world.trial.phase).toBe('fight');
    for (const e of r.a.world.enemies) e.update = () => {};
    return r;
  }
  const fall = (m: Machine) => {
    m.world.lumiOf(m.me).setForm(1, true);
    m.me.hurtInvulnT = 0;
    m.me.receiveEnemyHit(9999, { x: 0, z: 0 });
    expect(m.me.state).toBe('down');
  };
  const near = (m: Machine, o: Machine) => m.me.pos.set(o.me.pos.x + 1, 0, o.me.pos.z);

  it.each([['訪客扶房主', 'a', 'b'], ['房主扶訪客', 'b', 'a']] as const)('%s：按住 3 秒後恢復 40%% 血量，不算重試', (_n, down, up) => {
    const r = fight();
    fall(r[down]);
    r.step(1);
    expect(r[up].world.players.find((p) => p.remote)!.state).toBe('down');
    near(r[up], r[down]);
    r[up].hands = () => ({ rescue: true });
    r.step(T.coop.rescueTime - 0.3);
    expect(r[down].me.alive).toBe(false);
    r.step(1.2);
    expect(r[down].me.hp).toBe(Math.round(r[down].me.maxHp * T.coop.rescueHp));
    expect(r[up].world.players.find((p) => p.remote)!.hp).toBe(r[down].me.hp);
    expect(r[down].events('rescued')).toHaveLength(1);
    expect(r[up].events('rescued')).toHaveLength(1);
    expect(r.a.world.trial.phase).toBe('fight');
    expect(r.a.world.trial.retries).toBe(0);
  });

  it('太遠、放開按鍵或受傷都救不起來', () => {
    const r = fight();
    fall(r.a);
    r.step(1);
    r.b.hands = () => ({ rescue: true });
    r.b.me.pos.set(r.a.me.pos.x + 4, 0, r.a.me.pos.z);
    r.step(1);
    expect(r.b.me.state).toBe('idle');
    near(r.b, r.a);
    r.step(2);
    expect(r.b.me.state).toBe('rescue');
    r.b.hands = idle;
    r.step(0.1);
    expect(r.b.me.state).toBe('idle');
    r.b.hands = () => ({ rescue: true });
    r.step(2);
    r.b.world.lumiOf(r.b.me).setForm(1, true);
    r.b.me.receiveEnemyHit(5, { x: 0, z: 0 });
    expect(r.b.me.state).toBe('hurt');
    near(r.b, r.a);
    r.step(2);
    expect(r.a.me.alive).toBe(false);
  });

  it('兩人都倒下才算失敗，重試後兩人都站起來', () => {
    const r = fight();
    fall(r.b);
    r.step(3);
    expect(r.a.world.trial.phase).toBe('fight');
    fall(r.a);
    r.step(3);
    expect(r.a.world.trial.phase).toBe('failed');
    expect(r.b.events('trialFail')).toHaveLength(1);
    r.a.world.trial.retry();
    r.step(1);
    for (const m of [r.a, r.b]) for (const p of m.world.players) expect(p.hp).toBe(p.maxHp);
    expect(r.b.world.trial.retries).toBe(1);
  });

  it('隊友倒在外面時，不能丟下他開始下一間', () => {
    const r = fight();
    r.a.world.clearEnemies();
    (r.a.world.trial as any).advance(STAGE.boss);
    r.step(0.3);
    fall(r.b);
    r.step(1);
    r.a.me.pos.set(ROOM_BOSS.x, 0, ROOM_BOSS.z);
    r.step(1);
    expect(r.a.world.boss).toBeNull();
  });
});

describe('人數與獎勵', () => {
  it('兩人時敵人血量提高，隊友離開後依比例降回', () => {
    const r = room();
    r.a.world.clearEnemies();
    const m = r.a.world.addMob('brute', 0, -5);
    m.update = () => {};
    expect(m.maxHp).toBe(T.mobs.brute.maxHp * T.coop.enemyHp);
    expect(m.hp).toBe(m.maxHp);
    m.hp = m.maxHp / 2;
    r.step(0.5);
    const seen = r.b.world.enemies[0];
    expect(seen.hp / seen.maxHp).toBeCloseTo(0.5);
    r.guest.leave();
    r.step(0.2);
    expect(m.maxHp).toBe(T.mobs.brute.maxHp);
    expect(m.hp).toBeCloseTo(m.maxHp / 2);
    expect(r.b.world.enemyHp).toBe(1);
  });

  it('房主離開時，訪客帶回已通過區域的星塵，而且只有一次', () => {
    const r = room(BAD);
    r.a.world.trial.start();
    r.a.world.trial.dust = 12;
    (r.a.world.trial as any).advance(STAGE.wind);
    r.step(1);
    r.host.leave();
    r.step(0.5);
    expect(r.b.events('trialBank')).toEqual([{ dust: 12, gears: 0 }]);
  });

  it('通關後才斷線，不會重複領獎', () => {
    const r = room(BAD);
    r.a.world.trial.start();
    (r.a.world.trial as any).savedDust = 30;
    r.step(0.5);
    (r.a.world.trial as any).finish();
    r.step(0.5);
    r.host.leave();
    r.step(0.5);
    expect(r.b.events('trialBank')).toHaveLength(1);
  });

  it('連線時完美閃避改為短時間提高傷害', () => {
    const r = room();
    const base = r.b.me.powered(T.light[0]).damage;
    r.b.me.state = 'dodge';
    r.b.me.t = 0;
    expect(r.b.me.receiveEnemyHit(10, { x: 0, z: 0 })).toBe('perfect');
    expect(r.b.me.powered(T.light[0]).damage).toBe(Math.round(T.light[0].damage * T.coop.dodgeDamage));
    r.step(T.coop.dodgeTime + 0.1);
    expect(r.b.me.powered(T.light[0]).damage).toBe(base);
  });
});

describe('從入口打到結算', () => {
  it.each([3, 11])('兩人在不穩定的網路下完整通關（種子 %i）', (seed) => {
    const r = room(BAD, LOADOUT, seed);
    const tr = r.a.world.trial;
    tr.start();
    r.step(0.5);
    const both = (x: number, z: number) => {
      r.a.me.pos.set(x, 0, z);
      r.b.me.pos.set(x + 1, 0, z);
    };
    // 兩邊都由程式操作；血量保持全滿，只檢查流程
    const fightOn = (m: Machine, id: string): Hands => (w) => {
      m.me.hp = m.me.maxHp;
      return mateInput(w, id);
    };
    const go = () => {
      r.a.hands = fightOn(r.a, 'p1');
      r.b.hands = fightOn(r.b, 'p2');
    };
    const stop = () => (r.a.hands = r.b.hands = idle);

    both(ROOM_A.x, ROOM_A.z);
    go();
    expect(r.step(120, () => tr.stage === STAGE.wind)).toBe(true);
    stop();
    // 訪客踩機關，浮橋在兩邊都要轉到同一個角度
    r.b.me.pos.set(PLATES[0].x, 0, PLATES[0].z);
    r.step(T.trial.turnTime + 1.5);
    expect(tr.hubAngle).not.toBeCloseTo(0, 1);
    expect(r.b.world.trial.hubAngle).toBeCloseTo(tr.hubAngle, 2);

    both(ROOM_B.x, ROOM_B.z + 2);
    r.step(0.5, () => tr.phase === 'fight');
    // 一座由訪客親手點，兩座由房主點
    const [l0, l1, l2] = tr.lamps;
    r.b.me.pos.set(l0.pos.x, 0, l0.pos.z + 1.2);
    r.b.hands = (w) => ({ attack: Math.round(w.time * 60) % 20 === 0 });
    expect(r.step(6, () => l0.lit)).toBe(true);
    const spec = { ...T.light[0] };
    for (const l of [l1, l2]) l.receiveHit({ spec, dirX: 0, dirZ: 1, heavy: false, breakBonus: 1, breakExtend: 0 });
    r.step(0.5);
    expect(r.b.world.trial.lamps.every((l) => l.fixed)).toBe(true);
    go();
    expect(r.step(180, () => tr.stage === STAGE.boss)).toBe(true);
    // 等訪客端的門也打開
    stop();
    r.step(0.5);
    // 招式進行中瞬移會被收招位置蓋掉
    expect(r.step(5, () => [r.a.me, r.b.me].every(p => p.state === 'idle'))).toBe(true);
    both(ROOM_BOSS.x, ROOM_BOSS.z);
    go();
    expect(r.step(400, () => tr.phase === 'result')).toBe(true);
    r.step(1);
    expect(r.b.events('trialClear')).toHaveLength(1);
    expect(r.b.events('trialBank')).toEqual(r.a.events('trialBank'));
    expect(r.b.events('trialBank').map(e => e.gears)).toEqual([1]);
    expect(r.b.events('trainingLoot')).toHaveLength(0);
    expect(r.b.world.trial.result).toEqual({ ...tr.result, time: expect.closeTo(tr.result!.time, 2) });
    expect(r.b.world.trial.phase).toBe('result');
    expect(r.b.world.enemies).toHaveLength(0);
    expect(r.b.world.trial.pickups).toHaveLength(0);
    expect(r.b.ended).toBeNull();
  });
});

describe('Timeline', () => {
  it('延後時間隨抖動增加，但有上限', () => {
    const feed = (jitter: (i: number) => number) => {
      const t = new Timeline<number>();
      let clock = 0;
      const mail: { at: number; due: number }[] = [];
      for (let i = 0; i < 600; i++) {
        clock += SIM_DT;
        if (i % 3 === 0) mail.push({ at: clock, due: clock + 0.05 + jitter(i) });
        t.advance(SIM_DT);
        for (const m of mail.filter((x) => x.due <= clock)) {
          t.push(m.at, m.at);
          mail.splice(mail.indexOf(m), 1);
        }
      }
      return t.delay;
    };
    expect(feed(() => 0)).toBeLessThan(0.1);
    const rough = feed((i) => ((i * 7) % 11) / 100);
    expect(rough).toBeGreaterThan(0.12);
    expect(feed((i) => ((i * 7) % 11) / 5)).toBeLessThanOrEqual(0.3);
  });

  it('另一端停住一陣子再回來，很快就接上', () => {
    const t = new Timeline<number>();
    for (let i = 0; i < 120; i++) {
      t.advance(SIM_DT);
      if (i % 3 === 0) t.push(i * SIM_DT, i);
    }
    for (let i = 0; i < 600; i++) t.advance(SIM_DT);
    let at = 120 * SIM_DT;
    for (let i = 0; i < 30; i++) {
      t.advance(SIM_DT);
      at += SIM_DT;
      if (i % 3 === 0) t.push(at, i);
    }
    expect(Math.abs(at - t.play!)).toBeLessThan(0.3);
  });
});
