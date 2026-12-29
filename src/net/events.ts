import { TRIAL_KINDS } from '../sim/trial';
import { CREST_IDS, ENCHANT_IDS } from '../progress/build';
import type { EventMap, EventName } from '../sim/events';
import { bool, int, num, nullable, obj, oneOf, str, type Check } from './check';

// 每一種戰鬥事件的檢查規則，以及哪些事件可以由訪客送出。

const pos = num(-1000, 1000);
const angle = num(-1e4, 1e4);
const len = num(0, 200);
const secs = num(0, 1e5);
const amount = num(0, 1e5);
const id = int(0, 1e9);
export const actorCheck = str(8, 1);
const form = int(0, 2);
const enchant = nullable(oneOf(...ENCHANT_IDS));
const crest = oneOf(...CREST_IDS);
const mobKind = oneOf('charger', 'shooter', 'brute');
const enemyKind = oneOf('dummy', 'boss', 'charger', 'shooter', 'brute');
const at = { x: pos, z: pos };
const actor = { actor: actorCheck };
const owner = { owner: actorCheck };
const enemy = { enemy: id };

export const EVENT_CHECKS: { [K in EventName]: Check<EventMap[K]> } = {
  swing: obj({ ...actor, ...at, facing: angle, swing: oneOf('hR', 'hL', 'v'), range: len, arcDeg: num(0, 360), shape: oneOf('sector', 'circle'), offset: num(-50, 50), heavy: bool, speed: num(0.05, 20), active: num(0, 10), enchant }),
  hit: obj({ source: oneOf('player', 'lumi', 'effect'), attacker: actorCheck, target: id, ...at, dirX: num(-1.01, 1.01), dirZ: num(-1.01, 1.01), damage: amount, broke: bool, wasBroken: bool, heavy: bool, crit: bool, shake: num(0, 10), knockback: num(0, 100) }),
  break: obj({ target: id, kind: enemyKind, ...at }),
  kill: obj({ target: id, kind: enemyKind, ...at }),
  chargeLevel: obj({ ...actor, ...at, level: int(1, 2) }),
  dodge: obj(actor),
  perfectDodge: obj({ ...actor, ...at }),
  hurt: obj({ ...actor, ...at, damage: amount, down: bool, revived: bool }),
  rescued: obj({ ...actor, mate: actorCheck, ...at }),
  blocked: obj({ ...actor, ...at }),
  heal: obj({ ...actor, ...at, amount }),
  lumiForm: obj({ ...owner, form, ...at, y: pos }),
  lumiSwitchDenied: obj({ ...owner, remaining: secs }),
  lumiHit: obj({ ...owner, ...at, y: pos, facing: angle, broke: bool }),
  blockReady: obj({ ...owner, ...at }),
  linkStart: obj({ ...actor, form, enchant, name: str(20), ...at, duration: num(0, 20) }),
  linkHit: obj({ ...actor, form, enchant, ...at, radius: len, final: bool }),
  linkEnd: obj({ ...actor, form }),
  linkDenied: obj({ ...actor, reason: oneOf('resonance', 'noBreak') }),
  crestStart: obj({ ...actor, enchant, crest, ...at, facing: angle, duration: num(0, 20) }),
  crestHit: obj({ ...actor, enchant, crest, ...at, radius: len, final: bool }),
  crestGuard: obj({ ...actor, ...at }),
  crestDenied: obj({ ...actor, slot: int(0, 1), reason: oneOf('empty', 'cooldown', 'resonance', 'noBreak') }),
  ignite: obj({ ...actor, ...at, radius: len }),
  chilled: obj({ ...actor, target: id, ...at }),
  lightning: obj({ ...actor, ...at, radius: len }),
  thunderReady: obj({ ...actor, ...at }),
  mirror: obj({ ...actor, ...at, radius: len, facing: angle }),
  shock: obj({ ...actor, ...at, radius: len }),
  telegraph: obj({ ...enemy, ...at, radius: len }),
  enemyStrike: obj({ ...enemy, ...at, radius: len }),
  enemyAttack: obj({ ...at, facing: angle, range: len, arcDeg: nullable(num(0, 360)), width: nullable(len), inner: len, damage: num(0, 1000), fromX: pos, fromZ: pos }),
  mobSpawn: obj({ ...enemy, kind: mobKind, ...at }),
  enemyDizzy: obj({ ...enemy, ...at }),
  mobDash: obj({ ...enemy, ...at, facing: angle }),
  mobShoot: obj({ ...enemy, ...at, facing: angle }),
  projectileHit: obj({ ...at, arrow: bool }),
  bossIntro: obj({ ...enemy, ...at }),
  bossPhase: obj({ ...enemy, ...at }),
  bossSweep: obj({ ...enemy, ...at, facing: angle, range: len, side: oneOf(1, -1) }),
  coreOpen: obj({ ...enemy, ...at }),
  coreHit: obj({ ...enemy, ...at, open: bool }),
  gale: obj({ ...enemy, ...at }),
  whirlwindEnd: obj(at),
  waveStart: obj({ index: int(0, 99), total: int(0, 99) }),
  waveClear: obj({ index: int(0, 99), total: int(0, 99), last: bool }),
  warp: obj(at),
  // 野外只能單機探索，不接受任何網路送來的發現事件。
  forestRecovery: (_): _ is EventMap['forestRecovery'] => false,
  forestProgress: (_): _ is EventMap['forestProgress'] => false,
  forestAltar: (_): _ is EventMap['forestAltar'] => false,
  forestDiscovery: (_): _ is EventMap['forestDiscovery'] => false,
  trialStart: obj({ kind: oneOf(...TRIAL_KINDS) }),
  roomLock: obj({ ...at, r: len }),
  roomClear: obj({ stage: int(0, 3), kind: oneOf(...TRIAL_KINDS) }),
  portWinch: obj(at),
  windPlate: obj({ index: int(0, 9), ...at }),
  lampLit: obj({ index: int(0, 2), ...at }),
  lampOut: obj({ index: int(0, 2), ...at }),
  lampsDone: obj({ ...at, r: len }),
  pickup: obj({ kind: oneOf('dust', 'gear'), amount, ...at }),
  trialBank: obj({ dust: int(0, 1e5), gears: int(0, 100) }),
  trainingLoot: obj(enemy),
  trialFail: obj({ stage: int(0, 3) }),
  trialClear: obj({ time: secs, stars: int(0, 3) }),
};

/** 只給操作者自己看的提示，不傳出去 */
const PRIVATE: ReadonlySet<EventName> = new Set(['lumiSwitchDenied', 'linkDenied', 'crestDenied', 'forestDiscovery', 'forestAltar', 'forestProgress', 'forestRecovery']);

/** 訪客可以送出的事件：只限自己的角色造成的。敵人、星碎、擊破與試煉一律由房主宣布 */
const FROM_GUEST: ReadonlySet<EventName> = new Set([
  'swing', 'hit', 'chargeLevel', 'dodge', 'perfectDodge', 'hurt', 'rescued', 'blocked', 'heal', 'lumiForm', 'lumiHit', 'blockReady',
  'linkStart', 'linkHit', 'linkEnd', 'crestStart', 'crestHit', 'crestGuard', 'ignite', 'chilled', 'lightning', 'thunderReady', 'shock', 'mirror',
  'projectileHit', 'whirlwindEnd',
]);

export type NetEvent = { [K in EventName]: [K, EventMap[K]] }[EventName];

export const isShared = (name: EventName): boolean => !PRIVATE.has(name);

export const eventCheck: Check<NetEvent> = (v): v is NetEvent =>
  Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && Object.hasOwn(EVENT_CHECKS, v[0]) && EVENT_CHECKS[v[0] as EventName](v[1]);

/** 事件屬於哪位玩家；敵人與場地的事件回傳 null */
export function eventOwner([, e]: NetEvent): string | null {
  if ('actor' in e) return e.actor;
  if ('owner' in e) return e.owner;
  if ('attacker' in e) return e.attacker;
  return null;
}

/** 這位訪客是否有資格送出這個事件（不能冒充別人） */
export function guestMaySend(player: string, ev: NetEvent): boolean {
  const who = eventOwner(ev);
  return isShared(ev[0]) && FROM_GUEST.has(ev[0]) && (who === null || who === player);
}
