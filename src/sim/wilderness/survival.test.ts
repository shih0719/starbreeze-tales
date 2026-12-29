import { expect, it } from 'vitest';
import { dist } from '../../combat/shapes';
import { makeAttack } from '../../tuning';
import { CHECKPOINT, TRAILHEAD } from '../forest';
import { NO_INPUT, SIM_DT, SimWorld } from '../world';
import type { ForestMob } from './forestMob';

function defeat(m: ForestMob) {
  m.receiveHit({spec:makeAttack({name:'test',damage:10000,stagger:0,hitstop:0,knockback:0}),
    dirX:0,dirZ:1,heavy:false,breakBonus:1,breakExtend:0});
}

function setup() {
  const w = new SimWorld(25);
  const p = w.addPlayer('solo');
  const f = w.forest;
  f.start([], 'forest',{seed:22});
  const step = () => w.step(SIM_DT,()=>NO_INPUT);
  function down() {
    p.hurtInvulnT=0;
    p.receiveEnemyHit(99999,{x:1,z:0});
    expect(p.alive).toBe(false);
    expect(f.drink()).toBe(false);
    step();
  }
  return {w,p,f,step,down};
}

it('三瓶藥水每瓶 40%，滿血與無存量不消耗，第四次倒下撤退',()=>{
  const {w,p,f,down} = setup();
  expect(f.drink()).toBe(false);
  expect(f.potions).toBe(3);
  p.hp=p.maxHp*.3;
  expect(f.drink()).toBe(true);
  expect(p.hp).toBeCloseTo(p.maxHp*.7);
  expect(f.drink()).toBe(true);
  expect(p.hp).toBe(p.maxHp);
  p.hp--;
  f.drink();
  p.hp--;
  expect(f.drink()).toBe(false);
  expect(f.potions).toBe(0);
  for (const remaining of [2,1,0]) {
    down();
    expect(w.mode).toBe('forest');
    expect(f.revives).toBe(remaining);
    expect(p.hp).toBe(p.maxHp);
    expect(dist(p.pos,TRAILHEAD)).toBe(0);
    expect(f.potions).toBe(0);
  }
  down();
  expect(w.mode).toBe('training');
  expect(p.hp).toBe(p.maxHp);
  expect(f.roster).toHaveLength(0);
  expect(f.drink()).toBe(false);
  f.start([]);
  expect(f.potions).toBe(3);
  expect(f.revives).toBe(3);
});

it('石碑必須互動且只補給一次，保留擊殺、祝福、藥水與復活次數',()=>{
  const {w,p,f,step,down}=setup();
  defeat(f.roster.find(m=>m.home.mini==='golem')!);
  step();
  down();
  p.pos.set(CHECKPOINT.x,0,CHECKPOINT.z);
  p.hp=1;
  f.drink();
  step();
  expect(f.checkpoint).toBe(false);
  expect(f.interactionTarget).toBe('石碑');
  f.interact();
  expect(f.checkpoint).toBe(true);
  expect(f.revives).toBe(2);
  expect(f.potions).toBe(3);
  expect(p.hp).toBe(p.maxHp);
  p.hp=1;
  f.drink();
  f.interact('石碑');
  expect(p.hp).toBeLessThan(p.maxHp);
  p.pos.set(15,0,10);
  down();
  expect(dist(p.pos,CHECKPOINT)).toBe(0);
  expect(f.revives).toBe(1);
  expect(f.potions).toBe(2);
  expect(f.score).toBe(10);
  expect(f.activeBlessings).toEqual(['晶簇']);
  expect(f.roster.find(m=>m.home.mini==='golem')!.alive).toBe(false);
  w.returnToTraining();
  f.start([]);
  expect(f.checkpoint).toBe(false);
  expect(f.activeBlessings).toEqual([]);
  expect(f.roster.every(m=>m.alive)).toBe(true);
});

it('回血球獨立掉落，滿血保留，靠近恢復 10%，撤退不保留',()=>{
  const {w,p,f}=setup();
  for (const m of f.roster.slice(0,30)) defeat(m);
  f.update(SIM_DT);
  const count=f.orbs.length;
  expect(count).toBeGreaterThan(1);
  const [one,two]=f.orbs;
  p.pos.set(one.x,0,one.z);
  f.update(SIM_DT);
  expect(f.orbs.length).toBe(count);
  p.hp=p.maxHp*.5;
  f.update(SIM_DT);
  expect(p.hp).toBeCloseTo(p.maxHp*.6);
  expect(f.orbs.length).toBe(count-1);
  p.pos.set(two.x,0,two.z);
  p.hp=p.maxHp-1;
  f.update(SIM_DT);
  expect(p.hp).toBe(p.maxHp);
  w.returnToTraining();
  expect(f.orbs).toHaveLength(0);
});

it('同一步守護者與玩家倒下，寫入失敗時暫停，重試後只扣一次復活',()=>{
  const {w,p,f,step,down}=setup();
  w.returnToTraining();
  let saves=0;
  f.start([], 'forest',{commitMilestone:()=>++saves>1});
  for (const m of f.roster.slice(0,19)) defeat(m);
  step();
  p.pos.set(0,0,-35);
  f.interact();
  defeat(f.battle!);
  down();
  expect(f.saveBlocked).toBe(true);
  expect(f.revives).toBe(3);
  f.commitVisit();
  f.commitVisit();
  step();
  expect(saves).toBe(2);
  expect(f.revives).toBe(2);
  expect(f.score).toBe(19);
  expect(f.battle).toBeUndefined();
  p.pos.set(0,0,-35);
  expect(f.interactionTarget).toBeNull();
});

it('活著的 Boss 留下的攻擊在倒下時清空，須再次確認，重試不補藥',()=>{
  const {p,f,down}=setup();
  for (const m of f.roster.slice(0,19)) defeat(m);
  f.update(SIM_DT);
  p.pos.set(0,0,-35);
  f.interact();
  p.hp--;
  f.drink();
  const boss=f.battle!;
  boss.hp=1;
  f.fields.push({kind:'poison',center:p.pos,radius:3,remaining:4,tick:1});
  down();
  expect(f.battle).toBeUndefined();
  expect(f.fields).toHaveLength(0);
  expect(f.potions).toBe(2);
  expect(f.awakened).toBe(true);
  p.pos.set(0,0,-35);
  f.interact();
  expect(f.attempt).toBe(2);
  expect(f.battle?.hp).toBe(boss.maxHp);
  expect(f.battle?.phase).toBe(1);
  expect(f.battle?.affixes).toEqual(boss.affixes);
});
it('先補給再共鳴，解封與復活互不重置',()=>{
  const {f,p,step,down}=setup();
  p.pos.set(CHECKPOINT.x,0,CHECKPOINT.z);
  f.interact();
  for (const m of f.roster) if (m.home.mini || m.home.elite==='sentinel') defeat(m);
  step();
  expect(f.caveUnlocked).toBe(false);
  p.pos.set(0,0,0);
  expect(f.interactionTarget).toBe('祭壇');
  f.interact();
  expect(f.caveUnlocked).toBe(true);
  down();
  expect(f.caveUnlocked).toBe(true);
  expect(dist(p.pos,CHECKPOINT)).toBe(0);
  expect(f.activeBlessings).toHaveLength(3);
});
