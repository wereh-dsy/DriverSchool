import { SpecialDrivingGround } from './SpecialDrivingGround';
import { SpecialTrafficManager } from './SpecialTrafficManager';
import { createSpecialScenario } from './SpecialScenarios';
import { streetCycle, streetPark } from './SpecialStreetScenarios';

export function runSpecialCycleBypassSelfTests(){
  let assertions=0;const check=(ok:unknown,message:string)=>{assertions++;if(!ok)throw Error(`Cycle bypass: ${message}`);};
  const ground=new SpecialDrivingGround(false),manager=new SpecialTrafficManager(ground),dt=1/120;
  const ego={id:'ego',x:80,z:80,yaw:0,speed:0,vx:0,vz:0,width:1.85,length:4.6};
  const results:{direction:number;z:number;maxLateral:number;fallen:boolean}[]=[];
  for(const direction of [-1,1]){
    const scenario=createSpecialScenario('S09','Hard',3),side=direction<0?1:-1,startZ=-124-direction*17,endZ=-124+direction*20;
    const bicycle=streetCycle('bypass-bike',startZ,side*2.5,'bicycle',2.3);
    bicycle.yaw=direction<0?0:Math.PI;bicycle.phases=[{route:[bicycle.position,{x:side*2.5,y:0,z:endZ}],speed:2.3}];
    scenario.actors=[streetPark('blocking-truck',side*2.55,-124,.05,true),bicycle];scenario.waves=[];
    manager.start(scenario);let bypassObserved=false,maxLateral=0;
    for(let i=0;i<4200;i++){
      manager.step(dt,ego,i*dt);const bike=manager.participants[1]!;
      bypassObserved ||= bike.behavior.state==='绕行慢车 / 停车';maxLateral=Math.max(maxLateral,Math.abs(bike.snapshot.x-side*2.5));
    }
    const bike=manager.participants[1]!;
    check(bypassObserved,'bike must choose a real detour around the truck');
    check((bike.snapshot.z+124)*direction>9,`bike passes truck instead of remaining stuck: ${direction}, z=${bike.snapshot.z}, x=${bike.snapshot.x}`);
    check(!bike.body!.fallen,'bypass avoids impacts and rider falls');
    check(maxLateral>1,'bypass uses lateral motion through ordinary physical controls');
    results.push({direction,z:bike.snapshot.z,maxLateral,fallen:bike.body!.fallen});
  }
  // A blocked corridor must wait, then recover when the opposing traffic clears.
  const scenario=createSpecialScenario('S09','Hard',9),bike=streetCycle('gap-bike',-112,2.5,'ebike',2.2);
  bike.phases=[{route:[bike.position,{x:2.5,y:0,z:-148}],speed:2.2}];
  scenario.actors=[streetPark('gap-truck',2.55,-124,0,true),bike];scenario.waves=[];manager.start(scenario);
  const gapEgo={...ego,x:.3,z:-119,yaw:Math.PI};
  for(let i=0;i<1200;i++)manager.step(dt,gapEgo,i*dt);
  check(manager.participants[1]!.snapshot.z>-119,'occupied overtaking gap does not force a collision');
  check(!manager.participants[1]!.body!.fallen,'rider remains balanced while waiting for the gap');
  for(let i=0;i<4200;i++)manager.step(dt,ego,10+i*dt);
  check(manager.participants[1]!.snapshot.z<-134,'bypass retries and resumes after the gap becomes free');
  check(!manager.participants[1]!.body!.fallen,'gap recovery preserves physical rider');
  const staged=createSpecialScenario('S09','Hard',4),weaver=streetCycle('staged-weaver',-112,2.5,'ebike',2.2,true);
  weaver.phases=[{route:[weaver.position,{x:2.5,y:0,z:-124}],speed:2.2},
    {route:[{x:2.5,y:0,z:-124},{x:.5,y:0,z:-145}],speed:2.2}];
  staged.actors=[streetPark('staged-truck',2.55,-124,0,true),weaver];staged.waves=[];manager.start(staged);
  for(let i=0;i<4200;i++)manager.step(dt,ego,i*dt);
  check(manager.participants[1]!.snapshot.z<-137,'intermediate route point inside truck cannot trap a staged cyclist');
  check(!manager.participants[1]!.body!.fallen,'staged bypass preserves rider and physical clearance');
  manager.dispose();ground.dispose();return{passed:true,assertions,results};
}
