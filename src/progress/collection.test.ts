import {it,expect} from 'vitest';
import {CHESTS,forestExploration} from '../sim/forest';
import {levels} from '../sim/wilderness/roster';
import {purchase,commitChest,commitKills,commitMilestone,loadSave} from './save';
import {Profile,readSave,newSave} from './profile';
import {weaponFor,previewFixed,makeFixed,validTreasure} from './smith';
import {loadoutCheck} from '../net/protocol';

it('零隨機收益，三難度先開箱，重載後補齊並負擔全強化、鍛造與外觀',()=>{
  let text:string|null=null;
  const store=()=>({getItem:()=>text,setItem:(_:string,t:string)=>{text=t;}});
  let data=loadSave(store).data;
  for(const [i,d] of levels.entries()){
    for(const [n,c] of CHESTS.entries()){
      expect(commitChest(data,d,c.id,store)).toBe(true);
      expect(commitChest(data,d,c.id,store)).toBe(false);
      data=loadSave(store).data;
      expect(Object.values(data.collection).filter(v=>v===10*(i+1))).toHaveLength([2,4,6,7,8][n]);
    }
    const p=new Profile(data);
    for(const j of [0,1]){
      p.selectPreset(j);
      if(!i)p.equip(0,'ember',true);
      expect(p.loadout.equipment?.[0]?.level).toBe((i+1)*10);
      expect(loadoutCheck(p.loadout)).toBe(true);
    }
    for(const k of [0,1,2,3]){
      const r=[k,k,k];
      expect(makeFixed(data,r)).toBeTruthy();
      const before=structuredClone(data);
      expect(makeFixed(data,r)).toBeNull();
      expect(data).toEqual(before);
    }
    expect(commitKills(data,5,store,['silverfang','mother','sentinel','parasol','golem'].map(id=>d+'/'+id))).toBe(true);
    expect(commitMilestone(data,d,'guardian',store)).toBe(true);
  }
  const p=new Profile(data);
  expect(data.experience).toBe(2900);
  expect(p.level).toBe(30);
  expect(forestExploration(['arch','shrine','mushroom','crystal'],data.forestWins,data.opened)).toBe(90);
  expect(forestExploration(['arch','shrine','mushroom','crystal'],[...data.forestWins,'normal/fenris'],data.opened)).toBe(100);
  for(let i=0;i<4;i++) for(let j=0;j<5;j++) expect(p.forge(i,1)).toBe('');
  expect(p.unlockHalo()).toBe('');
  expect(p.unlockHalo()).toBeTruthy();
  expect(data.dust).toBe(60);
  expect(readSave(data)).toEqual(data);
});
it('固定配方無序、驗證效果，v4 強化取合法最高',()=>{
  const data=newSave();
  const t=previewFixed(data,[1,0,1])!;
  expect(t).toEqual(previewFixed(data,[1,1,0]));
  expect(validTreasure(t)).toBe(true);
  expect(validTreasure({...t,base:3})).toBe(false);
  const presets=[1,2,3].map(rank=>({...data.presets[0],equipment:[{set:'sky',rank},null,null,null]}));
  const save=readSave({...data,v:4,presets,pendingDust:100})!;
  expect(save.ranks[0]).toBe(2);
  expect(save.presets[2].equipment).toBeUndefined();
  expect(save.dust).toBe(100);
});

it('交易存檔失敗回滾、重送與過期訂單不扣款',()=>{
  const data=newSave();
  data.dust=100;
  const order={kind:'weapon',recipe:[0,0,0],level:10} as const;
  const buy={...order,recipe:[...order.recipe]};
  expect(purchase(data,0,buy,()=>{throw Error()})).toBeTruthy();
  expect(data.dust).toBe(100);
  let text:string|null=null;
  const store=()=>({getItem:()=>text,setItem:(_:string,t:string)=>{text=t;}});
  expect(purchase(data,0,buy,store)).toBe('');
  expect(purchase(data,0,buy,store)).toBeTruthy();
  expect(purchase(data,0,{kind:'halo'},store)).toBeTruthy();
  expect(loadSave(store).data).toEqual(data);
  expect(data.dust).toBe(60);
});

it('同一掉落重送不回收兩次，真實重複掉落可回收',()=>{
  let text:string|null=null;
  const store=()=>({getItem:()=>text,setItem:(_:string,t:string)=>{text=t;}});
  const data=newSave();
  for(const c of CHESTS) commitChest(data,'normal',c.id,store);
  const drop={level:'normal' as const,seed:1,id:0};
  expect(commitKills(data,50,store,[],0,drop)).toBe(true);
  expect(data.materials).toBeGreaterThan(5);
  const before=structuredClone(data);
  expect(commitKills(data,50,store,[],0,drop)).toBe(false);
  expect(data).toEqual(before);
  expect(commitKills(data,50,store,[],0,{...drop,id:1})).toBe(true);
  expect(data.materials).toBeGreaterThan(before.materials);
});

it('舊成品共存，新武器不強制穿戴，升級同步兩組並沿用 ID',()=>{
  const data=newSave();
  data.dust=120;
  data.workshop.stock[0]=9;
  data.workshop.items.push({kind:'weapon',base:0,tier:0,recipe:[0,0,0],mods:[{key:'hp',roll:1}],id:1});
  const p=new Profile(data);
  const recipe=[0,0,0];
  const first=makeFixed(data,recipe)!;
  expect(p.loadout.hands[0].forged).toBeUndefined();
  for(const b of data.presets.slice(0,2)) b.hands[0]={weapon:0,forged:structuredClone(first)};
  const before=weaponFor(p.loadout.hands[0]).damage;
  data.forestWins.push('normal/guardian');
  expect(makeFixed(data,recipe)?.id).toBe(first.id);
  for(const b of data.presets.slice(0,2)){
    expect(weaponFor(b.hands[0]).damage).toBeGreaterThan(before);
    expect(loadoutCheck(b)).toBe(true);
  }
  expect(data.workshop.items).toHaveLength(2);
  expect(readSave(data)).toEqual(data);
});
