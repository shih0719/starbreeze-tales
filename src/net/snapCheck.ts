import { T } from '../tuning';
import { CREST_IDS } from '../progress/build';
import { MAP_BOSS_STATES, MAX_MARKS, type Mark } from '../sim/bosses/mapBoss';
import type { Act, BossSnap, DummySnap, EnemyCommon, EnemySnap, LumiSnap, MapBossSnap, MobSnap, PickupSnap, PlayerSnap, ShotSnap, TrialSnap, WindSnap, WorldSnap } from '../sim/snap';
import type { TrialResult } from '../sim/trial';
import { also, bool, int, list, nullable, num, obj, oneOf, str, type Check } from './check';

// 狀態快照與動作請求的檢查規則。

const pos = num(-1000, 1000);
const angle = num(-1e6, 1e6);
const secs = num(0, 1e5);
const id = int(0, 1e9);
const who = str(8, 1);
const at = { x: pos, z: pos };

const lumi = obj<LumiSnap>({ form: int(0, 2), ...at, y: pos, ready: bool, mode: oneOf('follow', 'dash', 'return'), linking: bool });

export const playerCheck: Check<PlayerSnap> = obj<PlayerSnap>({
  id: who, ...at, facing: angle, state: oneOf('idle', 'move', 'attack', 'charge', 'heavy', 'dodge', 'hurt', 'link', 'skill', 'rescue', 'down'), t: secs, hp: num(0, 10_000),
  hand: oneOf(0, 1), swing: id, combo: int(0, 4), lightSpeed: num(1, 1.4), chargeLv: int(0, T.heavy.levels.length - 1), chargeT: secs,
  crest: nullable(oneOf(...CREST_IDS)), countered: bool, linkForm: int(0, 2), elev: num(-1, 20), invuln: num(0, 60), perfect: bool, thunder: num(0, 60), lumi,
});

const enemy: { [K in keyof Omit<EnemyCommon, 't'>]: Check<EnemyCommon[K]> } = {
  id, ...at, facing: angle, hp: num(0, 1e6), bar: num(0, 1e5), broken: bool, hitstop: num(0, 10), chill: num(0, 100), target: nullable(who), atk: id,
};
/** 木樁復原倒數可能略小於 0 */
const t = num(-1, 1e5);
const mob = obj<MobSnap>({ ...enemy, t, kind: oneOf('charger', 'shooter', 'brute'), state: oneOf('spawn', 'chase', 'tele', 'attack', 'recover', 'stun', 'broken', 'dead'), stun: num(0, 100) });
const boss = obj<BossSnap>({
  ...enemy, t, kind: oneOf('boss'), boss: oneOf('wind'), state: oneOf('intro', 'stalk', 'tele', 'charge', 'recover', 'vent', 'dizzy', 'broken', 'phase', 'dead'),
  move: oneOf('sweep', 'charge', 'quake', 'gale', 'arrow'), side: oneOf(1, -1), phase: oneOf(1, 2), follow: bool,
});
const mark = obj<Mark>({
  ...at, facing: angle, range: num(0, 100), arcDeg: nullable(num(1, 180)), width: nullable(num(0, 100)), inner: num(0, 100), from: num(0, 60), at: num(0, 60), damage: num(0, 1000),
});
const mapBoss = obj<MapBossSnap>({
  ...enemy, t, kind: oneOf('boss'), boss: oneOf('dungeon', 'orbit', 'harbor'), state: oneOf(...MAP_BOSS_STATES), move: str(20, 1), phase: oneOf(1, 2),
  gauge: num(0, 1000), marks: list(mark, MAX_MARKS),
});
const dummy = obj<DummySnap>({ ...enemy, t, kind: oneOf('dummy'), state: oneOf('wait', 'tele'), respawn: num(-1, 100) });
const anyEnemy: Check<EnemySnap> = (v): v is EnemySnap => mob(v) || boss(v) || mapBoss(v) || dummy(v);

const trial = obj<TrialSnap>({
  winch: nullable(bool),
  orbitMask: nullable(int(0, 7)),
  dungeonSeed: nullable(int(0, 0xffffff)),
  phase: oneOf('off', 'explore', 'fight', 'boss', 'loot', 'down', 'failed', 'result'), stage: int(0, 3), time: secs, retries: id, dust: num(0, 1e6), saved: num(0, 1e6), gears: num(0, 1e4), hub: angle, turning: bool,
  plates: list(bool, 8), flowers: list(bool, 8), lamps: list(obj({ burn: secs, fixed: bool }), 3), lock: nullable(obj({ ...at, r: num(0, 100) })),
});

export const worldCheck: Check<WorldSnap> = obj<WorldSnap>({
  time: num(0, 1e7),
  players: list(playerCheck, 4),
  enemies: list(anyEnemy, 64),
  shots: list(obj<ShotSnap>({ arrow: bool, id, ...at, dx: num(-1.01, 1.01), dz: num(-1.01, 1.01), r: num(0, 10), damage: num(0, 1000) }), 64),
  winds: list(obj<WindSnap>({ id, ...at, t }), 32),
  pickups: list(obj<PickupSnap>({ id, ...at, t, kind: oneOf('dust', 'gear') }), 128),
  trial: also(trial, t => {
    if (t.winch !== null) return t.orbitMask === null && t.dungeonSeed === null && (!t.winch || t.stage >= 2);
    return t.orbitMask === null || (t.dungeonSeed === null &&
      t.stage === [1, 2, 4].filter(bit => t.orbitMask! & bit).length);
  }),
  enemyHp: num(1, 10),
  wave: obj({ phase: oneOf('off', 'rest', 'fight', 'done'), index: int(0, 99) }),
});

const dir = num(-1.01, 1.01);
const ACTS: { [K in Act['k']]: Check<Extract<Act, { k: K }>> } = {
  hit: obj({ k: oneOf('hit'), target: id, damage: num(0, 2000), stagger: num(0, 1000), hitstop: num(0, 1), knockback: num(0, 50), dirX: dir, dirZ: dir, heavy: bool, breakBonus: num(0, 5), breakExtend: num(0, 1) }),
  hold: obj({ k: oneOf('hold'), target: id, secs: num(0, 10) }),
  chill: obj({ k: oneOf('chill'), target: id, secs: num(0, 20) }),
  pull: obj({ k: oneOf('pull'), target: id, ...at, amount: num(0, 5) }),
  launch: obj({ k: oneOf('launch'), target: id, secs: num(0, 5) }),
  met: obj({ k: oneOf('met'), what: oneOf('enemy', 'shot', 'wind'), id, atk: id }),
};
export const actCheck: Check<Act> = (v): v is Act => {
  const k = (v as Act | null)?.k;
  return typeof k === 'string' && Object.hasOwn(ACTS, k) && ACTS[k](v);
};

const stars: Check<TrialResult['stars']> = (v): v is TrialResult['stars'] => Array.isArray(v) && v.length === 3 && v.every(bool);
export const resultCheck: Check<TrialResult> = obj<TrialResult>({ time: secs, retries: id, stars, dust: num(0, 1e6), bonus: num(0, 1e6), gears: num(0, 1e4) });
