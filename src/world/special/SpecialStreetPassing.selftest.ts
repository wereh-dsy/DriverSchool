import { createSpecialScenario } from './SpecialScenarios';
import { SpecialDrivingGround } from './SpecialDrivingGround';
import { SpecialTrafficManager } from './SpecialTrafficManager';
import { SpecialVehicle } from './SpecialVehicle';

/** Physical ego drives past each oncoming car amid its actual surrounding parking. */
export function runSpecialStreetPassingSelfTests(){
  let assertions=0;const check=(ok:unknown,message:string)=>{assertions++;if(!ok)throw Error(`Street passing: ${message}`);};
  const ground=new SpecialDrivingGround(false),manager=new SpecialTrafficManager(ground),dt=1/120;
  const full=createSpecialScenario('S13','Hard',71),definitions=[...full.actors,...full.waves!.flatMap(w=>w.actors)],results=[];
  for(const config of definitions.filter(a=>a.id.endsWith('oncoming')))for(const wait of [0,6]){
    const bay=config.phases[0]!.route.at(-1)!,scenario=structuredClone(full);
    scenario.waves=[];scenario.actors=definitions.filter(a=>a===config||a.type==='vehicle'&&a.phases.every(p=>p.speed===0)&&Math.abs(a.position.z-bay.z)<27);
    manager.start(scenario);
    const ego=new SpecialVehicle({id:'physical-ego',type:'vehicle',vehicleId:'test-6at-sedan',position:{x:0,y:0,z:bay.z+20},yaw:0,
      phases:[{route:[{x:0,y:0,z:bay.z-25}],speed:2.5}],safetyGap:1,reactionSeconds:.1},ground,()=>[]);
    const sample={id:'ego',x:ego.dynamics.x,z:ego.dynamics.z,yaw:0,speed:0,vx:0,vz:0,width:ego.dimensions.width,length:ego.dimensions.length};
    let contacts=0,rightEdge=-Infinity,moved=0;
    for(let i=0;i<45/dt;i++){
      ego.drive(dt,i*dt<wait?0:2.5,0,false);
      const d=ego.dynamics;Object.assign(sample,{x:d.x,z:d.z,yaw:d.yaw,speed:d.speed,vx:-Math.sin(d.yaw)*d.speed,vz:-Math.cos(d.yaw)*d.speed});
      manager.step(dt,sample,i*dt);manager.resolveEgo({id:'ego',dynamics:d,dimensions:ego.dimensions},dt);contacts+=manager.collisionContacts.length;
      const a=manager.participants.find(p=>p.config.id===config.id)!;
      rightEdge=Math.max(rightEdge,a.snapshot.x+(Math.abs(Math.cos(a.snapshot.yaw))*a.snapshot.width+Math.abs(Math.sin(a.snapshot.yaw))*a.snapshot.length)/2);
      moved=Math.max(moved,a.snapshot.z-config.position.z);
      if(d.z<bay.z-15)break;
    }
    check(ego.dynamics.z<bay.z-15,`${config.id}, wait=${wait}: real ego exits encounter`);
    check(contacts===0,`${config.id}, wait=${wait}: no ego contact with oncoming car or surrounding parking (${contacts})`);
    check(rightEdge<-1.4,`${config.id}: whole oncoming body stays outside the central driving corridor (${rightEdge})`);
    check(moved>3,`${config.id}: oncoming still actually approaches instead of becoming a static substitute`);
    results.push({id:config.id,wait,egoEndZ:ego.dynamics.z,oncomingTravel:moved,rightEdge,contacts});
    ego.contacts.reset();
  }
  manager.dispose();ground.dispose();return{passed:true,assertions,results};
}
