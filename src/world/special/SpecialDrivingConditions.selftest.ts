import { SpecialDrivingGround } from './SpecialDrivingGround';
import { SPECIAL_AREAS, SPECIAL_ROADS } from './SpecialMapData';
import { SPECIAL_SCENARIOS, createSpecialScenario } from './SpecialScenarios';
import { SpecialTrafficManager } from './SpecialTrafficManager';
import { ArticulatedBody } from './ArticulatedBody';
import { SpecialHumanVisual, SpecialTrafficVisuals } from './SpecialTrafficVisuals';
import { resolveCarBody, resolveCarPair } from './SpecialContacts';
import { SpecialVehicle } from './SpecialVehicle';
import { SpecialBehavior } from './SpecialBehavior';
import { seededRandom, type ParticipantConfig } from './SpecialTypes';
import type { TrafficActorSnapshot } from '../../vehicle/adas/ADASTypes';

export function runSpecialDrivingConditionsSelfTests():{passed:true;assertions:number;scenarios:number;tests:string[]} {
  let assertions=0;const tests:string[]=[];
  const check=(condition:unknown,message:string)=>{assertions++;if(!condition)throw Error(`Special driving conditions: ${message}`);};
  const ground=new SpecialDrivingGround(false),manager=new SpecialTrafficManager(ground),dt=1/120;
  const ego={id:'ego',x:80,z:80,yaw:0,speed:0,vx:0,vz:0,length:4.6,width:1.8};
  check(SPECIAL_AREAS.length===6&&SPECIAL_SCENARIOS.length===33,'six areas and all 33 scenario variants');
  check(new Set(SPECIAL_SCENARIOS.map(s=>`${s.id}:${s.difficulty}`)).size===33,'unique scenario/difficulty pairs');
  const connected=new Set<string>([ground.roadNetwork.segments[0]!.id]);
  let changed=true;while(changed){changed=false;for(const c of ground.roadNetwork.routing!.connections)if(connected.has(c.fromRoadId)&&!connected.has(c.toRoadId)){connected.add(c.toRoadId);changed=true;}}
  check(connected.size===ground.roadNetwork.segments.length,'all six areas and passing pockets share explicit connected topology');
  for(const s of SPECIAL_SCENARIOS) {
    check(s.roads.every(id=>SPECIAL_ROADS.some(r=>r.id===id)),`${s.id}: real authored road references`);
    check(ground.sampleRoadSurface(s.ego.position.x,s.ego.position.z).surfaceType==='asphalt',`${s.id} ${s.difficulty}: spawn on pavement`);
    manager.start(s);check(manager.participants.length===s.actors.length,`${s.id}: complete physical registry`);
    for(let i=0;i<24;i++)manager.step(dt,ego,i*dt);
    const buffer=Array.from({length:16},()=>({} as TrafficActorSnapshot));
    const count=manager.queryNearbyActors(0,0,-80,500,buffer);
    check(count===s.actors.length,`${s.id}: all physical actors visible through provider`);
    for(const a of manager.participants) {
      const p=a.snapshot;
      check([p.x,p.y,p.z,p.width,p.height,p.length,p.vx,p.vz].every(Number.isFinite),`${s.id}: finite physical/perception state`);
      check(!!a.vehicle!==!!a.body,`${s.id}: exactly one physics owner`);
      check(p.kind===(a.config.type==='vehicle'?'vehicle':a.config.type==='pedestrian'?'pedestrian':'cyclist'),`${s.id}: correct classification`);
      if(a.body)for(const n of a.body.nodes) {
        check(n.position.y-n.radius>=ground.getRoadHeightAt(n.position.x,n.position.z)-.001,`${s.id}: no ground penetration`);
        const c=Math.cos(p.yaw),sn=Math.sin(p.yaw),dx=n.position.x-p.x,dz=n.position.z-p.z;
        check(Math.abs(c*dx-sn*dz)+n.radius<=p.width/2+.001&&Math.abs(sn*dx+c*dz)+n.radius<=p.length/2+.001,`${s.id}: perception contains every limb/frame collider`);
      }
    }
  }
  tests.push('33 variants: pavement, real physics ownership, classification and live envelopes');
  const routeConfig:ParticipantConfig={id:'drive',type:'vehicle',vehicleId:'test-6at-sedan',position:{x:1.5,y:0,z:70},yaw:0,
    phases:[{route:[{x:1.5,y:0,z:70},{x:1.5,y:0,z:-50}],speed:3}],safetyGap:2,reactionSeconds:.1};
  const car=new SpecialVehicle(routeConfig,ground,()=>[]);
  for(let i=0;i<720;i++)car.drive(dt,3,0,false);
  check(car.dynamics.z<65,'AI makes progress using existing engine/converter/tyre forces');
  check(car.dynamics.getSnapshot().wheels.frontLeft.normalLoad>0,'AI has physical supported tyres');
  const reverseStart=car.dynamics.z;
  for(let i=0;i<960;i++)car.drive(dt,1.2,0,true);
  check(car.dynamics.z>reverseStart+1,'physical selector/brakes permit a stop and reverse');
  tests.push('real vehicle propulsion, wheel support and reverse');
  const behavior=new SpecialBehavior({...routeConfig,phases:[{...routeConfig.phases[0]!,trigger:{kind:'ego-distance',point:{x:1.5,y:0,z:70},distance:10}}]},seededRandom(1));
  const self={...ego,id:'drive',x:1.5,z:70};
  check(behavior.step(.2,self,ego,[],.2).speed===0,'spatial trigger waits');
  behavior.step(.2,self,{...ego,x:8,z:70},[],.4);
  check(behavior.step(.2,self,ego,[],.6).speed>0,'trigger latches after ego leaves activation region');
  check(new SpecialBehavior(routeConfig,seededRandom(7)).reaction===new SpecialBehavior(routeConfig,seededRandom(7)).reaction,'seeded behavior deterministic');
  tests.push('latched spatial triggers and deterministic randomness');
  manager.start(createSpecialScenario('S01','Hard',7));
  const startEgo={...ego,x:manager.scenario!.ego.position.x,z:manager.scenario!.ego.position.z};
  let reversedIntoBay=false;
  for(let i=0;i<1440;i++) {
    manager.step(dt,startEgo,i*dt);
    const participant=manager.participants[0]!;
    reversedIntoBay ||= participant.behavior.state==='倒车进入错车位'&&participant.snapshot.speed<-.15;
  }
  check(reversedIntoBay,'oncoming AI selects the nearer pocket and physically reverses into it');
  const parkedYield=new SpecialBehavior({...routeConfig,yieldOncoming:true,passingBays:[{x:3,y:0,z:60}]},seededRandom(2));
  const nearerEgo={...ego,x:1.5,z:58,yaw:Math.PI};
  check(parkedYield.step(1,{...self,z:90},nearerEgo,[],1).state!=='进入错车位','AI does not always yield when ego is closer to its pocket');
  tests.push('position-based right of way and physical passing-pocket reverse');
  // Equal-mass moving cars exchange normal momentum instead of treating the other car as an immovable wall.
  const a=new SpecialVehicle({...routeConfig,position:{x:1.5,y:0,z:40}},ground,()=>[]);
  const b=new SpecialVehicle({...routeConfig,position:{x:1.5,y:0,z:36},yaw:Math.PI},ground,()=>[]);
  a.dynamics.setPose(1.5,40,0,3);b.dynamics.setPose(1.5,36,Math.PI,0);
  const contact=resolveCarPair({id:'a',...a},{id:'b',...b});
  check(contact&&Math.abs(b.dynamics.speed)>.5,'finite-mass two-way vehicle impulse');
  check(Math.abs(a.dynamics.speed)<3,'ego also loses momentum');
  tests.push('two-way car collision impulse');
  for(const bike of [false,true]) {
    const body=new ArticulatedBody({x:0,y:0,z:0},0,bike);
    for(let i=0;i<240;i++)body.step(dt,ground,[],0,0,0);
    check(body.center.y>.7&&!body.fallen,`${bike?'bike':'pedestrian'}: upright balance before impact`);
    const hitter=new SpecialVehicle({...routeConfig,position:{x:0,y:0,z:2}},ground,()=>[]);
    hitter.dynamics.setPose(0,2,0,5);
    check(resolveCarBody({id:'hitter',...hitter},body,'vulnerable',dt),'vehicle physically contacts vulnerable participant');
    check(body.fallen,'impact disables balance motors');
    let maxError=0;
    for(let i=0;i<1800;i++){body.step(dt,ground,ground.colliders,0,0,0);maxError=Math.max(maxError,body.constraintError());}
    check(body.nodes.every(n=>Number.isFinite(n.position.length())&&n.position.y-n.radius>=ground.getRoadHeightAt(n.position.x,n.position.z)-.001),'fallen nodes remain finite above ground');
    check(maxError<.15,`bounded articulated constraint error ${maxError}`);
    check(body.center.y<.65,'participant tips and rests below standing pelvis height');
    check(body.velocity.length()<.5,'fallen participant dissipates movement');
    check(body.sleeping,'fallen articulated body enters stable sleep');
    if(bike)check(body.nodes[0]!.position.distanceTo(body.nodes[19]!.position)<.5,'rider remains attached to frame');
  }
  tests.push('pedestrian and bike impact, fall, joint stability, ground friction and retained rider');
  const scenario=createSpecialScenario('S09','Hard',77);manager.start(scenario);
  const first=manager.participants[0]!.body!,firstNodes=first.nodes;
  for(let i=0;i<30;i++){manager.reset();check(manager.participants.length===scenario.actors.length,'reset never duplicates actors');}
  check(firstNodes.length===0&&first.joints.length===0,'reset releases old physics nodes and joints');
  manager.clear();check(manager.participants.length===0&&manager.scenarioColliders.length===0,'clear releases registry and collision state');
  const human=new SpecialHumanVisual();check(human.mesh.isSkinnedMesh&&human.bones.length===16,'visible human has genuine mesh skin/skeleton');
  check(human.mesh.geometry.getAttribute('position').count>1000,'anatomical model exceeds debugger block representation');human.dispose();
  const visual=new SpecialTrafficVisuals();manager.start(createSpecialScenario('S09','Hard'));
  visual.apply(manager.renderPacket());check(visual.root.children.length===scenario.actors.length+1,'worker renders every physical participant and obstacle root');
  visual.apply(null);check(visual.root.children.length===1,'worker clears all actor visuals');visual.dispose();
  const vehicleVisual=new SpecialTrafficVisuals();manager.start(createSpecialScenario('S05','Normal'));
  vehicleVisual.apply(manager.renderPacket());vehicleVisual.frame(.05);check(vehicleVisual.root.children.length===2,'truck is published through worker visual lifecycle');
  manager.start(createSpecialScenario('S02','Hard'));vehicleVisual.apply(manager.renderPacket());vehicleVisual.frame(.05);
  check(vehicleVisual.root.children.length===5,'existing production vehicle exteriors are reused for all four street actors');
  vehicleVisual.dispose();
  tests.push('repeat reset, physics release and worker visual lifecycle');
  manager.dispose();ground.dispose();return{passed:true,assertions,scenarios:33,tests};
}
