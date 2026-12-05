import { type Difficulty, type ParticipantConfig, type Point3, type SpecialScenario } from './SpecialTypes';

function actor(id:string,type:ParticipantConfig['type'],route:Point3[],speed:number,options:Partial<ParticipantConfig>={}):ParticipantConfig {
  const a=route[0]!,b=route[1]??a;
  return{id,type,vehicleId:type==='vehicle'?'test-6at-sedan':undefined,position:{...a},yaw:Math.atan2(a.x-b.x,a.z-b.z),
    phases:[{route,speed}],safetyGap:type==='vehicle'?1:.6,reactionSeconds:.18,...options};
}
export function streetPark(id:string,x:number,z:number,yaw=0,truck=false):ParticipantConfig {
  return actor(id,'vehicle',[{x,y:0,z}],0,{yaw,truck});
}
export function streetRunner(id:string,z:number,side:number,distance:number,speed:number,foldback:boolean):ParticipantConfig {
  const start={x:side*3.25,y:0,z},middle={x:-side*.8,y:0,z},exit={x:-side*4.4,y:0,z:z-1};
  const back={x:side*1.8,y:0,z:z+1},priority=speed>2.2?'assertive' as const:'yield' as const;
  return actor(id,'pedestrian',[start,exit],speed,{safetyGap:.55,reactionSeconds:.12,phases:[
    {route:[start,foldback?middle:exit],speed,priority,trigger:{kind:'ego-distance',point:{x:0,y:0,z},distance},waitSeconds:foldback?.4:0},
    ...(foldback?[
      {route:[middle,back],speed:speed*.85,priority,waitSeconds:.25},
      {route:[back,exit],speed:speed*.95,priority},
    ]:[]),
  ]});
}
export function streetCycle(id:string,z:number,x:number,type:'bicycle'|'ebike',speed:number,weave=false):ParticipantConfig {
  const start={x,y:0,z},middle={x:x-1.4,y:0,z:z-17},end={x,y:0,z:z-75};
  return actor(id,type,[start,end],speed,{safetyGap:.65,reactionSeconds:.18,bypassCorridor:{minX:-3.5,maxX:3.5},lateralVariation:weave?.15:.04,phases:
    weave?[
      {route:[start,{x,y:0,z:z-8}],speed,trigger:{kind:'ego-distance',point:start,distance:40}},
      {route:[{x,y:0,z:z-8},middle,{x:x+.5,y:0,z:z-30},end],speed:speed*.9,priority:'assertive',trigger:{kind:'ego-distance',point:middle,distance:28}},
    ]:[{route:[start,end],speed,trigger:{kind:'ego-distance',point:start,distance:45}}]});
}

function pullOut(id:string,x:number,z:number,endZ:number):ParticipantConfig {
  const start={x,y:0,z},laneX=endZ<-100?-.2:.2;
  return actor(id,'vehicle',[start,{x:laneX,y:0,z:z-11},{x:laneX,y:0,z:endZ}],2.2,{yaw:0,safetyGap:.8,
    phases:[{route:[start,{x:laneX,y:0,z:z-11},{x:laneX,y:0,z:endZ}],speed:2.2,
      trigger:{kind:'ego-distance',point:start,distance:24},priority:'assertive'}]});
}
function streetOncoming(id:string,bayZ:number,approach=7):ParticipantConfig {
  // These streets have only one usable central corridor between parked cars.
  // Approach within a reserved curb gap, already aligned for a passing driver;
  // never enter the shared bottleneck and then attempt a sideways reverse.
  const start={x:-2.65,y:0,z:bayZ-approach},end={x:-2.65,y:0,z:bayZ};
  return actor(id,'vehicle',[start,end],1.5,{yaw:Math.PI,phases:[
    {route:[start,end],speed:1.5,trigger:{kind:'ego-distance',point:end,distance:32}},
  ]});
}
function streetFlow(id:string,z:number,endZ:number):ParticipantConfig {
  return actor(id,'vehicle',[{x:.2,y:0,z},{x:-.2,y:0,z:endZ}],2.1,{initialSpeed:1.5});
}
function crossingCar(id:string,z:number,side:number,distance:number,speed:number,rolling=false):ParticipantConfig {
  const start={x:side*(rolling?14:6.5),y:0,z},holding={x:side*6.5,y:0,z},end={x:-side*26,y:0,z};
  // Approach visibly before the driver arrives, then contest the junction on proximity.
  // A single immediate crossing at wave spawn would clear the junction too early.
  return actor(id,'vehicle',[start,end],speed,{safetyGap:.6,reactionSeconds:.1,initialSpeed:rolling?2.2:0,phases:[
    ...(rolling?[{route:[start,holding],speed:2.2}]:[]),
    {route:[rolling?holding:start,end],speed,priority:'assertive',trigger:{kind:'ego-distance',point:{x:0,y:0,z},distance}},
  ]});
}

/** Added traffic for the original pedestrian/two-wheel scenes: multiple independent spatial encounters. */
export function addVulnerableTrafficDifficulty(id:'S08'|'S09',n:number,actors:ParticipantConfig[]):void {
  if(id==='S08'){
    actors.push(streetRunner('second-crossing',-10,-1,n===0?30:22,n===0?1.5:2.8,n>0));
    if(n>0)actors.push(streetPark('right-irregular-park',2.7,-4,-.14),{...streetPark('left-suv-screen',-2.5,-7,.08),vehicleId:'road-suv-v6-8at'});
    if(n===2){actors.push(streetRunner('third-ghost-runner',-8,1,17,3.3,true),streetCycle('crossing-ebike',-14,-.3,'ebike',2.7,true));}
  } else {
    actors.push(streetRunner('mixed-runner',-172,1,n===0?32:23,n===0?1.6:3.1,n>0));
    if(n>0){
      actors.push(streetPark('mixed-truck-screen',2.6,-158,-.05,n===2));
      actors.push(actor('contraflow-bicycle','bicycle',[{x:-.8,y:0,z:-214},{x:-.8,y:0,z:-116}],2.6,{yaw:Math.PI,safetyGap:.65,lateralVariation:.08}));
      actors.push(streetPark('mixed-park-east-01',2.7,-114,-.1),streetPark('mixed-park-west-01',-2.7,-143,.08),
        streetPark('mixed-park-east-02',2.7,-188,.12),streetPark('mixed-park-west-02',-2.7,-221,-.1));
    }
    if(n===2)actors.push(streetCycle('overtaking-weaver',-150,2.6,'ebike',3.4,true),streetRunner('second-mixed-runner',-202,-1,21,2.9,true));
  }
  for(const a of actors)if(a.type==='bicycle'||a.type==='ebike')a.bypassCorridor={minX:-3.5,maxX:3.5};
}

export function createStreetScenario(id:'S10'|'S13',difficulty:Difficulty,seed:number):SpecialScenario {
  const n=['Easy','Normal','Hard'].indexOf(difficulty),actors:ParticipantConfig[]=[],waves:NonNullable<SpecialScenario['waves']>=[];
  if(id==='S10'){
    actors.push(crossingCar('priority-eastbound',-168.6,-1,n===0?38:n===1?30:24,3.3));
    if(n>0){actors.push({...streetPark('junction-suv-screen',3.1,-162,.10),vehicleId:'road-suv-v6-8at'},streetRunner('junction-rushing-pedestrian',-168,1,n===1?28:20,3,n===2));}
    if(n===2)actors.push(crossingCar('priority-westbound',-171.4,1,21,3.8),streetCycle('junction-cutting-ebike',-159,-.5,'ebike',3.2,true));
    return{id,name:'无信号路口抢行',area:'E',difficulty,seed:seed>>>0,
      description:['侧向车辆小间隙抢行，判断先后顺序','SUV 遮挡、侧向车与跑行行人交错争道','双向横车、跑行折返和电动自行车同时争道'][n]!,
      ego:{position:{x:1.5,y:0,z:-122},yaw:0,speed:0},roads:['e-mixed','e-cross'],actors,obstacles:[],
      completion:{position:{x:1.5,y:0,z:-217},radius:8,minimumSeconds:5},reset:{timeoutSeconds:300,outsideMap:true}};
  }
  // Persistent, irregular parking on BOTH sides. Trucks screen subsequent crossing actors.
  actors.push(streetPark('street-park-01',2.5,64,-.13),streetPark('street-park-02',-2.7,38,.09),
    streetPark('street-truck-01',-2.5,18,.07,true),streetPark('street-park-03',2.65,14,.19),
    {...streetPark('street-park-04',2.8,-24,-.18),vehicleId:'road-suv-v6-8at'},streetPark('street-park-05',-2.6,-96,.12),
    streetPark('street-truck-02',2.55,-124,-.07,true),{...streetPark('street-park-06',-2.5,-149,.08),vehicleId:'road-suv-v6-8at'},
    streetPark('street-park-07',2.75,-179,-.11),streetPark('street-park-08',-2.6,-211,-.18));
  const addWave=(name:string,z:number,list:ParticipantConfig[],distance=55)=>waves.push({id:name,trigger:{kind:'ego-distance',point:{x:0,y:0,z},distance},actors:list});
  addWave('居民街南段',53,[
    streetPark('south-park-01',-2.75,76,.07),streetPark('south-park-02',2.7,46,-.09),
    streetPark('south-park-03',-2.75,56,.08),streetPark('south-park-04',2.7,30,-.07),
    pullOut('south-curb-pullout',2.7,77,-48),streetOncoming('south-oncoming',-16),
    streetRunner('south-ghost',59,1,20,2.6,n>0),streetCycle('south-bicycle',49,1.3,'bicycle',2.2),
    streetCycle('south-weaver',34,.1,'ebike',3.2,true),
    ...(n>0?[streetRunner('south-returning-runner',31,-1,22,3.1,true)]:[]),
  ],70);
  addWave('居民区遮挡路口',-2,[
    streetPark('residential-park-01',-2.75,-9,.07),streetPark('residential-park-02',2.7,-42,-.09),
    streetPark('residential-park-03',-2.75,-31,.08),streetPark('residential-park-04',2.7,-56,-.07),
    pullOut('residential-curb-pullout',-2.7,-50,-133),streetFlow('residential-moving-car',-12,-110),
    crossingCar('residential-priority-car',-.6,-1,24,3.6,true),streetRunner('truck-screened-runner',10,-1,19,3.2,true),
    streetCycle('residential-weaver',-13,1.4,'ebike',3.1,true),
    ...(n>0?[streetRunner('residential-side-runner',-8,1,20,2.8,true)]:[]),
    ...(n===2?[crossingCar('residential-opposing-crosscar',-3.4,1,23,3.3,true)]:[]),
  ],48);
  addWave('联络道北段混行',-99,[
    streetPark('north-park-01',2.75,-84,-.08),streetPark('north-park-02',-2.7,-110,.07),
    streetPark('north-park-03',-2.75,-136,.09),streetPark('north-park-04',2.75,-141,-.08),
    pullOut('north-curb-pullout',2.7,-94,-172),streetOncoming('north-oncoming',-119),
    streetCycle('north-parallel-bike',-100,.7,'bicycle',2.4),streetCycle('north-parallel-ebike',-102,2,'ebike',2.5,true),
    streetRunner('north-ghost',-102,-1,22,3,n>0),
    ...(n>0?[streetRunner('north-second-crossing',-117,1,18,3.2,true)]:[]),
  ]);
  addWave('无信号路口多方争道',-170,[
    streetPark('junction-park-01',2.75,-156,-.07),streetPark('junction-park-02',-2.7,-184,.09),
    streetPark('junction-park-03',2.75,-194,-.08),streetPark('junction-park-04',-2.75,-164,.07),
    pullOut('junction-curb-pullout',-2.7,-194,-252),
    crossingCar('mixed-priority-crosscar',-168.6,-1,24,4,true),streetRunner('mixed-junction-runner',-166,1,19,3.3,true),
    streetCycle('mixed-junction-ebike',-169,.7,'ebike',3.4,true),
    ...(n>0?[streetRunner('mixed-junction-returner',-180,-1,21,2.9,true)]:[]),
    ...(n===2?[crossingCar('mixed-second-crosscar',-171.4,1,22,3.6,true)]:[]),
  ],48);
  addWave('街道末段再遇横穿',-218,[
    streetPark('last-park-01',2.75,-206,-.08),streetPark('last-park-02',2.7,-231,.09),
    streetPark('last-park-03',-2.75,-224,.08),streetPark('last-park-04',-2.75,-241,.07),
    streetOncoming('last-oncoming',-230,5.7),streetFlow('last-moving-car',-225,-260),
    streetRunner('last-hidden-runner',-215,-1,20,3.1,true),streetCycle('last-cutting-ebike',-220,1.8,'ebike',3.2,true),
    streetRunner('last-returning-runner',-228,1,18,2.8,n>0),
  ]);
  return{id,name:'连续混合险情街道',area:'B',difficulty,seed:seed>>>0,
    description:`连续约 320 米街道，${waves.length} 组险情交错出现：30 辆双侧违停、路边起步并入、对向与同向车流、货车遮挡、混行折返和无信号抢行`,
    ego:{position:{x:1.4,y:0,z:84},yaw:0,speed:0},roads:['b-street','b-cross','e-mixed','e-cross'],actors,waves,obstacles:[],
    completion:{position:{x:1.4,y:0,z:-239},radius:8,minimumSeconds:15},reset:{timeoutSeconds:600,outsideMap:true}};
}
