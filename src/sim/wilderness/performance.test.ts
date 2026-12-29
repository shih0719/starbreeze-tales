import {expect,it} from 'vitest';
import {SimWorld,NO_INPUT,SIM_DT} from '../world';
import {CHESTS,TRAILHEAD} from '../forest';

it('同一路線十趟進出，不殘留敵人、事件、領獎或傷害',()=>{
  const w=new SimWorld(22),p=w.addPlayer('solo');
  const opened:string[]=[];
  const memory=()=> (globalThis as {process?:{memoryUsage():{heapUsed:number}}}).process?.memoryUsage().heapUsed;
  for(let n=0;n<10;n++){
    const times:number[]=[];
    let peak=0;
    w.forest.start([],'forest',{seed:1,opened,eventRandom:()=>1,openChest:id=>{
      opened.push('normal/'+id);
      return true;
    }});
    for(const c of [TRAILHEAD,...CHESTS,TRAILHEAD]){
      p.pos.set(c.x,0,c.z);
      w.forest.interact('寶箱');
      for(let i=0;i<60;i++){
        const t=performance.now();
        w.step(SIM_DT,()=>NO_INPUT);
        times.push(performance.now()-t);
        peak=Math.max(peak,w.enemies.length);
      }
    }
    expect(w.forest.active).toBe(true);
    expect(opened).toHaveLength(5);
    w.startTraining();
    expect(w.enemies.map(m=>m.kind)).toEqual(['dummy']);
    expect(w.forest.events).toBeUndefined();
    expect(w.forest.interactionTarget).toBeNull();
    expect(w.forest.fields.length+w.projectiles.length+w.hazards.length+w.zones.length+w.forest.roster.length).toBe(0);
    times.sort((a,b)=>a-b);
    const collect=(globalThis as {gc?:()=>void}).gc;
    collect?.();
    console.info(collect?'forest-gc':'forest-perf',n+1,peak,times[210].toFixed(4),times[399].toFixed(4),memory());
  }
});
