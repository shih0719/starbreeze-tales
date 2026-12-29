import type { SimWorld } from '../world';
import { ForestMob } from './forestMob';
import { SAFE_TRAIL_Z,stream } from './roster';

const encounters = [
  {name:'魔物暴走',x:-20,z:18,count:3},
  {name:'黃金魔物',x:19,z:12,count:1},
  {name:'精英入侵',x:20,z:-12,count:1},
];
export class ForestEvents {
  private elapsed=0;
  private count=0;
  private random;
  current?:typeof encounters[number] & {remaining:number; enemies:ForestMob[]};
  constructor(private world:SimWorld,private seed:number,private reward:()=>boolean,
    random=stream(seed,'events')) { this.random=random; }

  clear(){
    for(const enemy of this.current?.enemies??[]) this.world.removeEnemy(enemy);
    this.current=undefined;
  }

  update(dt:number){
    const p=this.world.players[0];
    if(!p.alive||p.pos.z>SAFE_TRAIL_Z||this.world.forest.battle) return;
    this.elapsed+=dt;
    if(this.elapsed>=60){
      this.elapsed%=60;
      if(!this.current&&this.count<2&&this.random()<.3){
        this.current={...encounters[Math.floor(this.random()*3)],remaining:50,enemies:[]};
        this.count++;
        return;
      }
    }
    const e=this.current;
    if(!e) return;
    if(e.enemies.length && e.enemies.every(m=>!m.alive)){
      if(this.reward()) this.clear();
      return;
    }
    e.remaining-=dt;
    if(e.remaining<=0) return this.clear();
    if(e.remaining>45||e.enemies.length) return;
    for(let i=0;i<e.count;i++){
      const point={x:e.x+i*1.5,z:e.z};
      this.world.confine(point);
      const mob=new ForestMob(this.world,{...point,id:'event/'+this.count+'/'+i,
        species:e.name==='黃金魔物'?'slime':'wolf',side:i%2?1:-1,
        ...(e.name==='精英入侵'&&{elite:'silverfang'})},[],this.seed);
      mob.def.name=e.name;
      e.enemies.push(mob);
      this.world.enemies.push(mob);
    }
  }
}
