import { expect, it } from 'vitest';
import { commitChest, commitKills, commitDiscovery, commitMilestone, loadSave, writeSave } from '../../progress/save';
import { makeAttack } from '../../tuning';
import { dist } from '../../combat/shapes';
import { CHESTS, SITES, CAVE, CAVE_GATES, TREE_COURT, forestExploration } from '../forest';
import { NO_INPUT, SIM_DT, SimWorld } from '../world';
import type { ForestMob } from './forestMob';
import { unlocked, type Difficulty } from './roster';

function hit(m: ForestMob, damage = 10000, stagger = 0) {
  m.receiveHit({spec:makeAttack({name:'test',damage,stagger,hitstop:0,knockback:0}),
    dirX:0,dirZ:1,heavy:false,breakBonus:1,breakExtend:0});
}

function journey(level:Difficulty='normal',open=false) {
  let text:string|null = null;
  let blocked = false;
  const store = () => ({
    getItem:()=>text,
    setItem:(_:string,t:string)=>{ if (blocked) throw Error(); text=t; },
  });
  const data = loadSave(store).data;
  data.caveUnlocked = open;
  if (level !== 'normal') data.forestWins.push('normal/guardian');
  if (level === 'nightmare') data.forestWins.push('hard/guardian');
  const w = new SimWorld(123);
  const p = w.addPlayer('solo');
  const f = w.forest;
  function start(difficulty:Difficulty) {
    w.startTraining();
    f.start([], 'forest',{difficulty,seed:15,caveUnlocked:data.caveUnlocked,
      commitMilestone:(d,id)=>commitMilestone(data,d,id,store)});
  }
  start(level);
  function unlock() {
    for (const m of f.roster.slice(0,19)) hit(m);
    f.update(SIM_DT);
    expect(f.score).toBe(19);
    expect(f.activeBlessings).toEqual([]);
    w.placePlayers(0,-35);
    f.update(SIM_DT);
    expect(f.battle).toBeUndefined();
    f.interact();
    return f.battle!;
  }
  return {w,p,f,start,unlock,data,store,block:(v:boolean)=>blocked=v};
}

it('確認前驗資格與距離，封場移除外部攻擊，勝後保留固定敵人血量',()=>{
  const {w,p,f,unlock} = journey();
  w.placePlayers(0,-35);
  f.update(SIM_DT);
  f.interact();
  expect(f.battle).toBeUndefined();
  const outside = f.roster.find(m=>m.home.id==='gate-g')!;
  hit(outside,10);
  const hp = outside.hp;
  w.addProjectile(0,-34,{x:0,z:-1},10,1,500);
  f.fields.push({kind:'lava',center:{x:0,z:-35},remaining:5,tick:0,radius:3});
  const boss = unlock();
  expect(w.targets).toEqual([boss]);
  expect(w.projectiles).toHaveLength(0);
  expect(f.fields).toHaveLength(0);
  hit(outside);
  expect(outside.hp).toBe(hp);
  p.pos.z = 0;
  w.confine(p.pos);
  expect(dist(p.pos,TREE_COURT)).toBeLessThanOrEqual(TREE_COURT.r);
  hit(boss);
  f.update(SIM_DT);
  expect(f.battle).toBeUndefined();
  expect(w.mode).toBe('forest');
  expect(w.targets).toContain(outside);
  expect(outside.hp).toBe(hp);
  expect(f.score).toBe(19);
  f.interact();
  expect(f.battle).toBeUndefined();
});

it('守護者首勝失敗鎖寫，重試一次結算，跨難度逐級開放',()=>{
  const {f,data,store,block,unlock,start} = journey();
  const boss = unlock();
  block(true);
  hit(boss);
  f.update(SIM_DT);
  expect(f.saveBlocked).toBe(true);
  expect(unlocked(data.forestWins,'hard')).toBe(false);
  block(false);
  expect(writeSave(data,store)).toBe(false);
  f.commitVisit();
  f.commitVisit();
  expect(loadSave(store).data).toMatchObject({experience:400,dust:200,forestWins:['normal/guardian']});
  expect(unlocked(data.forestWins,'hard')).toBe(true);
  expect(unlocked(data.forestWins,'nightmare')).toBe(false);
  for (const d of ['normal','hard','nightmare'] as const) {
    start(d);
    const b=unlock();
    expect(b.affixes.length).toBe({normal:0,hard:1,nightmare:2}[d]);
    hit(b);
    f.update(SIM_DT);
  }
  expect(unlocked(data.forestWins,'nightmare')).toBe(true);
  expect(loadSave(store).data).toMatchObject({experience:1500,dust:600,caveUnlocked:false});
  expect(forestExploration([],data.forestWins)).toBe(15);
});

it('三祝福須同趟主動解封，跨趟保留兩個入口，古樹只移除初始盾',()=>{
  const {w,f,data,store,start,block} = journey();
  for (const m of f.roster) if (m.home.mini) hit(m);
  w.placePlayers(0,0);
  f.update(SIM_DT);
  f.interact();
  expect(data.caveUnlocked).toBe(false);
  hit(f.roster.find(m=>m.home.elite==='sentinel')!);
  f.update(SIM_DT);
  expect(data.caveUnlocked).toBe(false);
  block(true);
  f.interact();
  expect(f.saveBlocked).toBe(true);
  expect(f.caveUnlocked).toBe(false);
  block(false);
  f.commitVisit();
  expect(loadSave(store).data.caveUnlocked).toBe(true);
  w.placePlayers(0,-36);
  f.interact();
  expect(f.battle?.shield).toBe(0);
  expect(f.battle?.armor).toBeGreaterThan(0);
  hit(f.battle!);
  f.update(SIM_DT);
  start('hard');
  expect(f.activeBlessings).toHaveLength(0);
  for (const gate of CAVE_GATES) {
    for(let i=0;i<=12;i++) {
      const point = {x:gate.x+(CAVE.x-gate.x)*i/12,z:gate.z+(CAVE.z-gate.z)*i/12};
      const expected = {...point};
      w.confine(point);
      expect(point).toEqual(expected);
    }
  }
  w.placePlayers(-26,-18);
  f.interact();
  expect(f.battle?.home.major).toBe('fenris');
  hit(f.battle!);
  f.update(SIM_DT);
  expect(loadSave(store).data).toMatchObject({experience:500,forestWins:['normal/guardian','hard/fenris']});
  expect(unlocked(data.forestWins,'nightmare')).toBe(false);
});

it('守護者兩個血量邊界與重擊後反擊窗口，倒下解除封場再挑戰重建',()=>{
  const {w,f,p,unlock}=journey('hard');
  const b = unlock();
  expect(b.shield).toBe(240);
  hit(b,240);
  expect(b.armor).toBe(180);
  expect(b.phase).toBe(1);
  b.hp=b.maxHp*.6;
  expect(b.phase).toBe(2);
  b.hp=b.maxHp*.3;
  expect(b.phase).toBe(3);
  p.pos.set(0,0,-39);
  for(let i=0;i<400 && !b.exposed;i++) b.update(SIM_DT);
  expect(b.exposed).toBe(true);
  b.facing = Math.PI;
  hit(b,10,10);
  expect(b.stagger.value).toBe(20);
  f.fields.push({kind:'vines',center:p.pos,radius:4,tick:1,remaining:5});
  p.hp=0;
  p.state='down';
  f.update(SIM_DT);
  expect(f.battle).toBeUndefined();
  expect(f.fields).toHaveLength(0);
  w.placePlayers(0,-35);
  f.interact();
  expect(f.battle).not.toBe(b);
  expect(f.battle?.affixes).toEqual(b.affixes);
  expect(f.battle?.hp).toBe(b.maxHp);
  expect(f.battle?.phase).toBe(1);
});

it.each([0,.2])('狼王突襲閃避時間 %s，只有本體完閃外露且不直接星碎',t=>{
  const {w,f,p}=journey('nightmare',true);
  w.placePlayers(-26,-19);
  f.interact();
  const b=f.battle!;
  b.hp=b.maxHp*.4;
  expect(b.phase).toBe(1);
  b.hp--;
  expect(b.phase).toBe(2);
  b.hp=b.maxHp*.15;
  expect(b.phase).toBe(3);
  p.state='dodge';
  p.t=t;
  for (let i=0;i<180 && b.state!=='recover';i++) b.update(SIM_DT);
  expect(b.move).toBe('星痕突襲');
  expect(b.exposed).toBe(t===0);
  expect(b.broken).toBe(false);
  expect(f.fields.length).toBeGreaterThan(0);
  expect(p.hp).toBe(p.maxHp);
  w.step(SIM_DT,()=>NO_INPUT);
});
it('交錯殘影能完閃，不觸發本體弱點，勝後延遲攻擊消失',()=>{
  const {w,p,f}=journey('normal',true);
  w.placePlayers(-26,-19);
  f.interact();
  const b=f.battle!;
  let perfect = 0;
  w.bus.on('perfectDodge',()=>perfect++);
  for(let i=0;i<1000 && !b.shadows.length;i++) b.update(SIM_DT);
  expect(b.shadows).toHaveLength(2);
  p.state='dodge';
  p.t=0;
  for(let i=0;i<100;i++) b.update(SIM_DT);
  expect(perfect).toBe(1);
  expect(b.exposed).toBe(false);
  hit(b);
  f.update(SIM_DT);
  expect(f.fields).toHaveLength(0);
  expect(f.battle).toBeUndefined();
  expect(f.score).toBe(0);
});

it('三輪完整路線，先開箱、清場、解封、雙王，重讀不重發探索度',()=>{
  let text:string|null=null;
  const store=()=>({getItem:()=>text,setItem:(_:string,t:string)=>{text=t;}});
  const w=new SimWorld(22),f=w.forest;
  w.addPlayer('solo');
  for(const difficulty of ['normal','hard','nightmare'] as const){
    const data=loadSave(store).data;
    expect(unlocked(data.forestWins,difficulty)).toBe(true);
    f.start(data.forest,'forest',{difficulty,caveUnlocked:data.caveUnlocked,opened:data.opened,
      openChest:id=>commitChest(data,difficulty,id,store),
      commit:(map,id)=>commitDiscovery(data,map,id,store),
      commitKills:(n,wins,bonus)=>commitKills(data,n,store,wins,bonus),
      commitMilestone:(d,id)=>commitMilestone(data,d,id,store)});
    for(const c of CHESTS){
      w.placePlayers(c.x,c.z);
      f.interact('寶箱');
    }
    expect(f.opened.size).toBe(5);
    for(const m of f.roster) if(!m.home.major) hit(m);
    for(const site of Object.values(SITES)){
      w.placePlayers(site.x,site.z);
      f.update(SIM_DT);
    }
    if(!f.caveUnlocked) f.interact('祭壇');
    expect(f.caveUnlocked).toBe(true);
    for(const point of [TREE_COURT,CAVE]){
      w.placePlayers(point.x,point.z);
      f.interact();
      expect(f.battle).toBeDefined();
      hit(f.battle!);
      f.update(SIM_DT);
    }
    w.startTraining();
    const saved=loadSave(store).data;
    expect(forestExploration(saved.forest,saved.forestWins,saved.opened)).toBe(100);
    expect(saved.forestWins.filter(k=>k.startsWith(difficulty+'/'))).toHaveLength(7);
  }
});
