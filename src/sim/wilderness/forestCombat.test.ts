import { describe, expect, it } from 'vitest';
import { dist } from '../../combat/shapes';
import { commitKills, loadSave, writeSave } from '../../progress/save';
import { makeAttack } from '../../tuning';
import { forestExploration, confineForest, TRAILHEAD } from '../forest';
import { NO_INPUT, SIM_DT, SimWorld, type PlayerInput } from '../world';
import { ROSTER, roll, threshold, total } from './roster';
import { ForestMob } from './forestMob';

function start(commit?: (n: number) => boolean) {
  const world = new SimWorld(5);
  const player = world.addPlayer('solo');
  world.forest.start([], 'forest', { commitKills: commit });
  const mob = (id: string) => world.forest.roster.find(m => m.home.id === id)!;
  const steps = (count: number, input: Partial<PlayerInput> = {}) => {
    for (let i = 0; i < count; i++) world.step(SIM_DT, () => ({ ...NO_INPUT, ...input }));
  };
  return { world, player, mob, steps };
}

function hit(mob: ForestMob, damage: number) {
  mob.receiveHit({ spec: makeAttack({ name:'test', damage, stagger:0, hitstop:0, knockback:0 }),
    dirX: 0, dirZ: 1, heavy: false, breakBonus: 1, breakExtend: 0 });
}

describe('蕨光之森狩獵', () => {
  it('固定 64 個不同身分，出生在可走位置，入口不引怪', () => {
    const { world, player, steps } = start();
    const roster = world.forest.roster;
    expect(new Set(roster.map(m => m.home.id)).size).toBe(64);
    for (const [key, count] of Object.entries({ slime:15, wolf:12, cap:12, sprite:10, tree:8 })) {
      expect(roster.filter(m => !m.home.major && !m.home.elite && !m.home.mini && m.species === key)).toHaveLength(count);
    }
    for (const m of roster) {
      const p = { x: m.home.x, z: m.home.z };
      confineForest(p, !!m.home.major);
      expect(dist(m.home, p), m.home.id).toBeLessThan(.001);
    }
    const homes = roster.map(m => m.home);
    steps(600);
    expect(player.hp).toBe(player.maxHp);
    expect(world.enemies.length).toBeLessThan(10);
    expect(world.enemies.every(m => !m.targetId)).toBe(true);
    world.startTraining();
    world.forest.start([]);
    expect(world.forest.roster.map(m => m.home)).toEqual(homes);
  });

  it('從步道出發以普攻擊殺，回入口再接近不會重生', () => {
    const { world, player, steps } = start();
    steps(113, { mz: -1 });
    for (let i = 0; i < 360 && !world.forest.kills; i++) {
      steps(1, { attack: i % 12 === 0, mz: i < 15 ? -1 : 0 });
    }
    expect(world.forest.kills).toBeGreaterThan(0);
    const victim = world.forest.roster.find(m => !m.alive)!;
    steps(160, { mz: 1 });
    expect(player.pos.z).toBeGreaterThan(TRAILHEAD.z - 2);
    steps(150, { mz: -1 });
    expect(world.enemies).not.toContain(victim);
    expect(world.forest.roster.filter(m => m.home.id === victim.home.id && m.alive)).toHaveLength(0);
    world.startTraining();
    world.forest.start([]);
    expect(world.forest.kills).toBe(0);
    expect(world.forest.roster.every(m => m.alive)).toBe(true);
  });

  it('巡邏、追擊、返回、休眠，再喚醒時保留血量', () => {
    const { world, mob, steps } = start();
    const m = mob('trail-a');
    steps(40);
    expect(dist(m.pos, m.home)).toBeGreaterThan(.1);
    world.placePlayers(2, 39);
    steps(10);
    expect(m.intent).toBe('pursue');
    hit(m, 8);
    const hp = m.hp;
    world.placePlayers(26, -24);
    steps(1);
    expect(m.intent).toBe('return');
    for (let i = 0; i < 420 && world.enemies.includes(m); i++) steps(1);
    expect(world.enemies).not.toContain(m);
    world.placePlayers(2, 39);
    steps(1);
    expect(world.enemies).toContain(m);
    expect(m.hp).toBe(hp);
  });

  it('史萊姆預告後跳向鎖定的位置，玩家可移出落點', () => {
    const { world, mob, steps } = start();
    const m = mob('trail-a');
    world.placePlayers(2, 38);
    steps(45);
    expect(m.state).toBe('tele');
    const aim = { ...m.aim };
    world.placePlayers(2, 41);
    steps(65);
    expect(m.jumping).toBe(true);
    steps(24);
    expect(dist(m.pos, aim)).toBeLessThan(.2);
  });

  it('狼群從兩側接近，鄰近同伴不會同時突襲', () => {
    const { world, steps } = start();
    world.placePlayers(-26, 28);
    const attacks = new Set<number>();
    world.bus.on('mobDash', e => attacks.add(e.enemy));
    for (let i = 0; i < 300; i++) {
      steps(1);
      expect(world.forest.roster.filter(m => m.species === 'wolf' && m.attacking).length).toBeLessThanOrEqual(1);
    }
    expect(attacks.size).toBeGreaterThanOrEqual(2);
  });

  it('菇精毒霧持續傷害，撤退清除，樹人藤蔓減速後接重擊', () => {
    const { world, player, steps } = start();
    world.lumiOf(player).setForm(1, true);
    world.placePlayers(-24, 4);
    steps(160);
    expect(world.forest.fields.some(f => f.kind === 'poison')).toBe(true);
    expect(player.hp).toBeLessThan(player.maxHp);
    world.startTraining();
    expect(world.forest.fields).toHaveLength(0);
    world.forest.start([]);
    world.placePlayers(2, -10);
    steps(125);
    expect(world.forest.moveMultiplier).toBe(.5);
    const strikes: number[] = [];
    world.bus.on('enemyStrike', e => strikes.push(e.enemy));
    steps(240);
    expect(strikes.length).toBeGreaterThan(0);
  });

  it('精靈保護同伴並在訓練場半徑之外射出魔法，倒下復活後可主動撤退', () => {
    const { world, player, steps } = start();
    world.placePlayers(25, -21);
    steps(5);
    const ally = world.forest.roster.find(m => m.shield > 0)!;
    expect(ally).toBeDefined();
    hit(ally, 5);
    expect(ally.hp).toBe(ally.maxHp);
    expect(ally.shield).toBe(13);
    steps(108);
    expect(world.projectiles.length).toBeGreaterThan(0);
    world.placePlayers(25, -21);
    world.lumiOf(player).setForm(1, true);
    expect(player.receiveEnemyHit(9999, {x: 20,z: -24})).toBe('hit');
    steps(1);
    expect(world.mode).toBe('forest');
    expect(world.forest.revives).toBe(2);
    expect(dist(player.pos,TRAILHEAD)).toBe(0);
    world.returnToTraining();
    expect(world.mode).toBe('training');
    expect(world.projectiles).toHaveLength(0);
    expect(world.forest.roster).toHaveLength(0);
    expect(player.hp).toBe(player.maxHp);
    expect(world.enemies.map(e => e.kind)).toEqual(['dummy']);
  });

  it('同一步多殺每隻給 2 經驗，失敗重試不多領', () => {
    let text: string | null = null;
    let blocked = true;
    const store = () => ({
      getItem: () => text,
      setItem: (_key: string, value: string) => { if (blocked) throw Error(); text = value; },
    });
    const { data } = loadSave(store);
    const { world, mob, steps } = start(n => commitKills(data, n, store));
    hit(mob('trail-a'), 1000);
    hit(mob('meadow-e'), 1000);
    steps(1);
    expect(world.forest.saveBlocked).toBe(true);
    expect(data.experience).toBe(0);
    blocked = false;
    expect(writeSave(data, store)).toBe(false);
    world.forest.commitVisit();
    world.forest.commitVisit();
    steps(60);
    expect(world.forest.kills).toBe(2);
    expect(loadSave(store).data.experience).toBe(4);
  });
  it('三據點與三精英各有領地，守衛破盾時預警反擊', () => {
    const { world, mob, steps } = start();
    const roster = world.forest.roster;
    expect(new Set(roster.flatMap(m => m.home.post ?? []))).toEqual(new Set(['遺跡營地','礦窟','月傘菇林']));
    const elites = roster.filter(m => m.home.elite);
    expect(elites).toHaveLength(3);
    for (const m of elites) {
      m.pos.x += 18;
      m.clampToArena();
      expect(dist(m.pos,m.home)).toBeLessThanOrEqual(m.territory + .001);
    }
    expect(mob('mother').def.attackRadius).toBeGreaterThan(mob('fungi-a').def.attackRadius);
    const guard = mob('sentinel');
    hit(guard, 45);
    expect(guard.hp).toBe(guard.maxHp);
    expect(world.forest.fields[0].kind).toBe('blast');
    steps(70);
    expect(world.forest.fields).toHaveLength(0);
  });

  it('三難度依個體重現，抽選不重複且互斥', () => {
    const seen = new Set<string>();
    for (const difficulty of ['normal','hard','nightmare'] as const) {
      const tier = {normal:1,hard:2,nightmare:3}[difficulty];
      for (let seed = 0; seed < 32; seed++) {
        const first = ROSTER.map(home => roll(seed, difficulty, home));
        expect([...ROSTER].reverse().map(home => roll(seed,difficulty,home)).reverse()).toEqual(first);
        first.forEach((list,i) => {
          if (ROSTER[i].elite || ROSTER[i].mini) expect(list.length).toBe(tier);
          else expect(list.length).toBeLessThan(tier);
          if (!list.length) return;
          list.forEach(a => seen.add(a));
          expect(new Set(list).size).toBe(list.length);
          if (list.includes('分裂')) expect(list.some(a => a === '召喚' || a === '自爆')).toBe(false);
          if (list.includes('瞬移')) expect(list).not.toContain('熔岩');
        });
      }
    }
    expect(seen.size).toBe(10);
  });

  it('衍生物有上限、無詞綴、不能增殖、不計擊殺且到期清除', () => {
    const { world, mob, steps } = start();
    const children = () => world.enemies.filter((m): m is ForestMob => m instanceof ForestMob && !!m.home.source);
    world.forest.spawn(mob('silverfang'), 'summon');
    world.forest.spawn(children()[0], 'split');
    expect(children()).toHaveLength(2);
    for (let i=0;i<10;i++) world.forest.spawn(mob('mother'), 'split');
    expect(children()).toHaveLength(8);
    expect(children().every(m => !m.affixes.length && !m.home.elite)).toBe(true);
    hit(children()[0],1000);
    steps(970);
    expect(children()).toHaveLength(0);
    expect(world.forest.kills).toBe(0);
    expect(world.forest.roster).toHaveLength(64);
    expect(world.forest.score).toBe(0);
  });

  it('雷鳴延遲命中才吸血與緩速，熔岩只在移動後留下', () => {
    const {world, player, mob} = start();
    const enemy = new ForestMob(world,mob('trail-a').home,['雷鳴','冰霜','吸血']);
    enemy.hp = 20;
    world.placePlayers(2,36);
    enemy.intent = 'pursue';
    for (let i=0;i<121;i++) enemy.update(SIM_DT);
    expect(world.forest.fields[0].kind).toBe('blast');
    world.forest.update(.9);
    expect(player.hp).toBe(player.maxHp);
    world.forest.update(.3);
    expect(player.hp).toBeLessThan(player.maxHp);
    expect(enemy.hp).toBe(26);
    expect(world.forest.moveMultiplier).toBe(.5);
    const lava = new ForestMob(world,mob('trail-a').home,['熔岩','狂暴']);
    lava.intent = 'pursue';
    lava.hp = 1;
    lava.update(SIM_DT);
    expect(lava.def.moveSpeed).toBeGreaterThan(mob('trail-a').def.moveSpeed);
    expect(world.forest.fields).toHaveLength(0);
    lava.pos.x += 2;
    lava.update(SIM_DT);
    expect(world.forest.fields[0].kind).toBe('lava');
  });

  it.each([false,true])('18／19／20 只甦醒一次，混合路線 %s', mixed => {
    const {world, mob} = start();
    const forest = world.forest;
    const notices: boolean[] = [];
    world.bus.on('forestProgress', e => { if (e.awakened) notices.push(true); });
    expect(total).toBe(92);
    expect(threshold).toBe(19);
    const normal = forest.roster.filter(m => !m.home.major && !m.home.elite && !m.home.mini);
    if (mixed) {
      hit(mob('parasol'), 2000);
      hit(mob('silverfang'), 2000);
    }
    for (let i=0; i<(mixed ? 3 : 18); i++) hit(normal.shift()!, 2000);
    forest.update(SIM_DT);
    expect(forest.score).toBe(18);
    expect(notices).toHaveLength(0);
    for (const score of [19,20]) {
      hit(normal.shift()!, 2000);
      forest.update(SIM_DT);
      forest.update(SIM_DT);
      expect(forest.score).toBe(score);
      expect(notices).toHaveLength(1);
    }
    world.startTraining();
    forest.start([]);
    expect(forest.score).toBe(0);
    expect(forest.awakened).toBe(false);
  });

  it('祝福由擊殺取得，單趟有效，祭壇重驗距離', () => {
    const {world, mob, player} = start();
    const forest = world.forest;
    const messages: string[][] = [];
    let notices = 0;
    world.bus.on('forestProgress', e => { if (e.caveReady) notices++; });
    world.bus.on('forestAltar', e => messages.push(e.missing));
    forest.interact();
    expect(messages).toHaveLength(0);
    world.placePlayers(0,0);
    forest.update(SIM_DT);
    forest.interact();
    expect(messages[0]).toHaveLength(3);
    expect(forest.activeBlessings).toEqual([]);
    expect(forest.guardianShield(80)).toBe(80);
    hit(mob('sentinel'),2000);
    forest.update(SIM_DT);
    expect(forest.guardianShield(80)).toBe(0);
    expect(forest.staggerMultiplier).toBe(1);
    hit(mob('parasol'),2000);
    forest.update(SIM_DT);
    const hp = player.hp;
    forest.fields.push({kind:'poison', center:{x:0,z:0}, tick:0, remaining:3, radius:2});
    forest.update(SIM_DT);
    expect(player.hp).toBe(hp);
    forest.fields.push({kind:'lava', center:{x:0,z:0}, tick:0, remaining:3, radius:2});
    forest.update(SIM_DT);
    expect(player.hp).toBeLessThan(hp);
    const g = mob('golem');
    expect(g.arms).toBe(2);
    hit(g,180);
    expect(g.arms).toBe(1);
    hit(g,180);
    expect(g.arms).toBe(0);
    expect(notices).toBe(0);
    hit(g,2000);
    forest.update(SIM_DT);
    forest.update(SIM_DT);
    expect(notices).toBe(1);
    const tree = mob('gate-a');
    tree.receiveHit({spec:makeAttack({name:'test',damage:1,stagger:10,hitstop:0,knockback:0}),
      dirX:0,dirZ:1,heavy:false,breakBonus:1,breakExtend:0});
    expect(tree.stagger.value).toBeCloseTo(12);
    forest.interact();
    expect(messages[1]).toEqual([]);
    expect(forest.activeBlessings).toHaveLength(3);
    world.startTraining();
    forest.start([]);
    expect(forest.activeBlessings).toEqual([]);
    expect(forest.guardianShield(80)).toBe(80);
    expect(forest.staggerMultiplier).toBe(1);
  });

  it.each(['parasol','golem'])('%s 完整預警後才造成範圍攻擊', id => {
    const {world,mob} = start();
    const boss = mob(id);
    const hits: number[] = [];
    world.bus.on('enemyAttack', e => hits.push(e.damage));
    world.placePlayers(boss.pos.x, boss.pos.z + 2);
    for (let i=0; i<150 && boss.state !== 'tele'; i++) boss.update(SIM_DT);
    expect(boss.state).toBe('tele');
    for (let i=0; i<70; i++) boss.update(SIM_DT);
    expect(hits).toHaveLength(0);
    for (let i=0; i<12; i++) boss.update(SIM_DT);
    expect(hits).toEqual([id === 'golem' ? 26 : 18]);
    if (id === 'parasol') {
      for (let i=0; i<180; i++) boss.update(SIM_DT);
      expect(world.enemies.some(e => e instanceof ForestMob && e.home.source === 'summon' && e.species === 'cap')).toBe(true);
    }
  });

  it('兩名小 Boss 同步結算，保存失敗不提前發祝福或甦醒，下一趟只得基本收益', () => {
    let text: string | null = null;
    let blocked = true;
    const store = () => ({getItem: () => text, setItem: (_: string, v: string) => {
      if (blocked) throw Error();
      text = v;
    }});
    const {data} = loadSave(store);
    const world = new SimWorld(9);
    world.addPlayer('solo');
    const forest = world.forest;
    const earned: string[][] = [];
    world.bus.on('forestProgress', e => earned.push(e.gained));
    function hunt() {
      forest.start([], 'forest', {commitKills:(n,w,b) => commitKills(data,n,store,w,b)});
      for (const m of forest.roster) if (m.home.mini) hit(m,2000);
      forest.update(SIM_DT);
    }
    hunt();
    expect(forest.saveBlocked).toBe(true);
    expect(earned).toHaveLength(0);
    expect(forest.score).toBe(0);
    blocked = false;
    forest.commitVisit();
    forest.commitVisit();
    expect(earned).toEqual([['月傘','晶簇']]);
    expect(forest.score).toBe(20);
    expect(loadSave(store).data).toMatchObject({experience:150,dust:82,materials:8});
    world.startTraining();
    hunt();
    const saved = loadSave(store).data;
    expect(saved).toMatchObject({experience:210,dust:84,materials:8});
    expect(forestExploration([],saved.forestWins)).toBe(10);
  });

  it('精英首勝與保底同寫，失敗重試與跨趟、跨難度分別結算', () => {
    let text: string | null = null;
    let blocked = true;
    const store = () => ({getItem: () => text, setItem: (_: string, value: string) => {
      if (blocked) throw Error();
      text = value;
    }});
    const {data} = loadSave(store);
    function defeat(difficulty: 'normal' | 'hard') {
      const world = new SimWorld(8);
      world.addPlayer('solo');
      world.forest.start([], 'forest', {difficulty, commitKills:(n,w,b) => commitKills(data,n,store,w,b)});
      for (const m of world.forest.roster) if (m.home.elite) hit(m,1000);
      world.forest.update(SIM_DT);
      return world.forest;
    }
    const run = defeat('normal');
    expect(run.saveBlocked).toBe(true);
    expect(data.forestWins).toEqual([]);
    blocked = false;
    run.commitVisit();
    run.commitVisit();
    expect(loadSave(store).data).toMatchObject({experience:150,dust:123,materials:12});
    defeat('normal');
    expect(data).toMatchObject({experience:195,dust:126,materials:12});
    defeat('hard');
    expect(loadSave(store).data).toMatchObject({experience:345,dust:252,materials:24});
    expect(data.forestWins).toHaveLength(6);
    expect(forestExploration([],data.forestWins)).toBe(15);
  });
});
