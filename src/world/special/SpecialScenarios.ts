import { SPECIAL_ROADS } from './SpecialMapData';
import { addVulnerableTrafficDifficulty, createStreetScenario } from './SpecialStreetScenarios';
import { DIFFICULTIES, type BehaviorPhase, type Difficulty, type ParticipantConfig, type Point3, type SpecialScenario, type SpecialScenarioId, type SpecialSolid } from './SpecialTypes';

export const SPECIAL_SCENARIO_NAMES: Record<SpecialScenarioId,string> = {
  S01:'极窄双向道路会车',S02:'路边停车冲突',S03:'单车道瓶颈',S04:'临时施工',S05:'大型车辆占道',
  S06:'倒车脱困',S07:'盲弯及视线遮挡',S08:'密集横穿与折返',S09:'非机动车交错混行',S10:'无信号路口抢行',S13:'连续混合险情街道',
};
const descriptions:Record<SpecialScenarioId,readonly string[]>={
  S01:['两端同时接近；根据双方与错车位的距离决定通行顺序','自车邻近南错车位，对向已进入窄路','双方已在窄路内，对向可以倒车进入最近错车位'],
  S02:['单侧停车，无对向车辆','绕行停车车辆时有对向来车','两侧交错停车，对向车辆在自车接近后起步'],
  S03:['对向车辆已在桥上','同时接近单车道桥两端','自车进入桥梁后对向才起步'],
  S04:['部分车道施工，可从剩余铺装通行','交错围挡形成精细横向控制通道','窄施工段远端出现对向车辆'],
  S05:['货车静止卸货','货车低速倒车调整','货车低速转向，车尾扫过通行空间'],
  S06:['短距倒车后可进入院落侧出口','院落内空间收紧，长车需要多次调整','侧出口后方有动态行人干扰'],
  S07:['建筑遮挡的盲弯后有对向来车','连续纵坡坡顶背面有停止车辆','大型车辆遮挡其后的两轮交通参与者'],
  S08:['先后两处行人横穿','双侧停车遮挡、跑行与折返交错','多次鬼探头、跑行折返与电动车穿插'],
  S09:['低速自行车与行人横穿叠加','横移电动车、逆行自行车及跑行行人','并行与穿插两轮车、大车遮挡、多点跑行折返'],
  S10:['侧向车辆抢行','侧向车辆与跑行行人争道','双向横车、跑行折返及电动车争道'],
  S13:['多路段混合冲突','重复叠加遮挡与横穿','多波次综合复杂街道'],
};
function car(id:string, route:Point3[],speed=3,options:Partial<ParticipantConfig>={}):ParticipantConfig {
  const a=route[0]!,b=route[1]??a;
  return {id,type:'vehicle',vehicleId:'test-6at-sedan',position:{...a},yaw:Math.atan2(a.x-b.x,a.z-b.z),
    phases:[{route,speed}],safetyGap:2,reactionSeconds:.45,...options};
}
function parked(id:string,x:number,z:number,truck=false,yaw=0):ParticipantConfig {
  return car(id,[{x,y:0,z}],0,{truck,yaw});
}
function crossing(id:string,route:Point3[],speed:number,options:Partial<ParticipantConfig>={}):ParticipantConfig {
  return car(id,route,speed,{type:'pedestrian',vehicleId:undefined,safetyGap:.8,reactionSeconds:.2,...options});
}
function obstacle(id:string,x:number,z:number,width:number,length:number,appearance:SpecialSolid['appearance']='barrier'):SpecialSolid {
  return {id,x,y:0,z,width,length,height:appearance==='cone'?.65:1.05,appearance};
}
export function createSpecialScenario(id:SpecialScenarioId,difficulty:Difficulty,seed=20261124):SpecialScenario {
  if(id==='S10'||id==='S13')return createStreetScenario(id,difficulty,seed);
  const n=DIFFICULTIES.indexOf(difficulty),actors:ParticipantConfig[]=[],obstacles:SpecialSolid[]=[];
  let ego:SpecialScenario['ego']={position:{x:0,y:0,z:78},yaw:0,speed:0};
  let goal:Point3={x:0,y:0,z:-55},area:SpecialScenario['area']='B',roads=['b-street'];
  switch(id) {
    case 'S01': {
      area='A';roads=['a-narrow','a-bay-south','a-bay-north'];
      const road=SPECIAL_ROADS.find(r=>r.id==='a-narrow')!;
      ego={position:n===0?{x:-140,y:0,z:78}:n===1?{x:-140,y:0,z:53}:{x:-145,y:.5,z:13},yaw:0,speed:0};
      const route=n===2?[{x:-144,y:.35,z:-23},{x:-145,y:.5,z:10},{x:-140,y:0,z:35},{x:-140,y:0,z:85}]:[...road.points].reverse();
      const oncoming=car('oncoming',route,2.4,{yaw:Math.PI,yieldOncoming:true,
        passingBays:[{x:-137.4,y:0,z:45},{x:-137,y:0,z:-45}],reactionSeconds:n===0?.4:.8});
      if(n===1)oncoming.position={x:-145,y:.5,z:-15};
      actors.push(oncoming);goal={x:-140,y:0,z:-60};break;
    }
    case 'S02': {
      ego.position.x=1.5;actors.push(parked('parked-east',2.15,26));
      if(n>0)actors.push(car('oncoming',[{x:-1.5,y:0,z:-48},{x:-1.5,y:0,z:82}],3,{yaw:Math.PI,
        phases:[{route:[{x:-1.5,y:0,z:-48},{x:-1.5,y:0,z:82}],speed:3,trigger:n===2?{kind:'ego-distance',point:{x:0,y:0,z:15},distance:16}:undefined}]}));
      if(n===2){actors.push({...parked('parked-west',-2.1,-2),vehicleId:'road-suv-v6-8at'},parked('parked-east-2',2.15,-25));ego.position.z=62;}
      break;
    }
    case 'S03': {
      area='C';roads=['c-approach-s','c-bridge','c-works'];ego.position={x:140,y:0,z:65};goal={x:140,y:0,z:-52};
      actors.push(car('bridge-oncoming',[{x:140,y:n===0?.5:0,z:n===0?8:-42},{x:140,y:.5,z:25},{x:140,y:0,z:75}],2.5,{yaw:Math.PI,yieldOncoming:true,
        passingBays:[{x:142,y:0,z:-28}],phases:[{route:[{x:140,y:n===0?.5:0,z:n===0?8:-42},{x:140,y:.5,z:25},{x:140,y:0,z:75}],speed:2.5,
          trigger:n===2?{kind:'ego-distance',point:{x:140,y:.5,z:20},distance:10}:undefined}]}));break;
    }
    case 'S04': {
      area='C';roads=['c-works'];ego.position={x:141,y:0,z:-19};goal={x:140,y:0,z:-64};
      obstacles.push(obstacle('works-left',138.05,-32,2.5,12));
      for(let i=0;i<5;i++)obstacles.push(obstacle(`cone-${i}`,139.5,-26-i*3,.4,.4,'cone'));
      if(n>0)obstacles.push(obstacle('works-right',142.6,-49,1.3,12));
      if(n===2)actors.push(car('works-oncoming',[{x:140,y:0,z:-65},{x:140,y:0,z:-44},{x:141,y:0,z:-30},{x:140,y:0,z:-18}],1.8,{yaw:Math.PI,yieldOncoming:true}));break;
    }
    case 'S05': {
      ego.position={x:1.6,y:0,z:60};goal={x:1,y:0,z:-28};
      const truck=parked('delivery-truck',-.7,8,true,n===2?-.25:0);
      if(n===1)truck.phases=[{route:[{x:-.7,y:0,z:8},{x:.2,y:0,z:16}],speed:.75,reverse:true,
        trigger:{kind:'ego-distance',point:{x:0,y:0,z:20},distance:25},waitSeconds:2},
        {route:[{x:.2,y:0,z:16},{x:-1,y:0,z:2}],speed:.8}];
      if(n===2)truck.phases=[{route:[{x:-.7,y:0,z:8},{x:0,y:0,z:-2},{x:3.1,y:0,z:-10}],speed:1.1,
        trigger:{kind:'ego-distance',point:{x:0,y:0,z:20},distance:28}}];
      actors.push(truck);obstacles.push(obstacle('unloading',-2.8,9,.7,3));break;
    }
    case 'S06': {
      area='D';roads=['d-alley','d-court','d-escape','d-escape-short'];ego.position={x:-140,y:0,z:n===0?-169:-191};
      goal={x:-164,y:0,z:-225};
      obstacles.push(obstacle('closure',-140,n===0?-178:-198,4.2,.7));
      if(n>0){obstacles.push(obstacle('court-storage',-148,-195,3,3),obstacle('court-corner',-143.5,-185,1.2,2.5));}
      if(n===2)actors.push(crossing('rear-pedestrian',[{x:-153,y:0,z:-167},{x:-153,y:0,z:-180}],1.1,{phases:[{route:[{x:-153,y:0,z:-167},{x:-153,y:0,z:-180}],speed:1.1,
        trigger:{kind:'ego-distance',point:{x:-149,y:0,z:-175},distance:10}}]}));break;
    }
    case 'S07': {
      area='A';roads=['a-blind'];ego.position={x:-173,y:1,z:52};ego.yaw=.28;goal={x:-147,y:.3,z:-57};
      if(n===0)actors.push(car('blind-oncoming',[{x:-170,y:1.4,z:-18},{x:-178,y:4,z:10},{x:-178,y:1.4,z:38},{x:-170,y:0,z:65}],2.3,{yaw:Math.PI,yieldOncoming:true}));
      if(n===1)actors.push({...parked('crest-stopped',-173,-8),position:{x:-173,y:2.33,z:-8}});
      if(n===2){actors.push({...parked('occluding-truck',-177,26,true),position:{x:-177,y:2.51,z:26}});
        actors.push(crossing('hidden-ebike',[{x:-177,y:3.91,z:9},{x:-178,y:1.4,z:38},{x:-170,y:0,z:65}],2.5,{type:'ebike',yaw:Math.PI}));}break;
    }
    case 'S08': {
      ego.position={x:1.5,y:0,z:60};goal={x:1.5,y:0,z:-24};
      const start:Point3={x:n===0?-3:n===1?-3.4:-3.2,y:0,z:8},end:Point3={x:4,y:.13,z:8};
      const phases:BehaviorPhase[]=[{route:[start,n===0?end:{x:-.6,y:0,z:8}],speed:n===2?1.9:1.25,
        trigger:{kind:'ego-distance',point:{x:0,y:0,z:8},distance:n===0?42:n===1?30:23},waitSeconds:n===0?0:1.2}];
      if(n>0)phases.push({route:[{x:-.6,y:0,z:8},n===2?{x:-2.4,y:0,z:9}:end],speed:1.1,waitSeconds:.5});
      if(n===2)phases.push({route:[{x:-2.4,y:0,z:9},end],speed:1.5});
      actors.push(crossing('crossing-pedestrian',[start,end],1.25,{phases}));
      if(n>0){actors.push(parked('occlusion-south',-2.2,13,n===2),parked('occlusion-north',-2.2,1));}break;
    }
    case 'S09': {
      area='E';roads=['e-mixed','e-cross'];ego.position={x:1.5,y:0,z:-95};goal={x:1.5,y:0,z:-225};
      const route=[{x:1.5,y:0,z:-126},{x:1.5,y:0,z:-235}];
      if(n===1)actors.push(crossing('drifting-ebike',route,3,{type:'ebike',lateralVariation:.12,phases:[
        {route:[route[0]!,{x:1.5,y:0,z:-155}],speed:3},
        {route:[{x:1.5,y:0,z:-155},{x:-.4,y:0,z:-173},{x:1,y:0,z:-235}],speed:2.5,trigger:{kind:'ego-distance',point:{x:1.5,y:0,z:-160},distance:28}}]}));
      else actors.push(crossing('slow-bicycle',route,2.2,{type:'bicycle',lateralVariation:n===2?.16:0}));
      if(n===2)actors.push(crossing('parallel-ebike',[{x:-.1,y:0,z:-128},{x:-.1,y:0,z:-235}],2.3,{type:'ebike',lateralVariation:.12}));break;
    }
  }
  if(id==='S08'||id==='S09')addVulnerableTrafficDifficulty(id,n,actors);
  return {id,name:SPECIAL_SCENARIO_NAMES[id],area,difficulty,description:descriptions[id][n]!,seed:seed>>>0,ego,roads,actors,obstacles,
    completion:{position:goal,radius:9,minimumSeconds:4},reset:{timeoutSeconds:240,outsideMap:true}};
}
export const SPECIAL_SCENARIOS = (Object.keys(SPECIAL_SCENARIO_NAMES) as SpecialScenarioId[]).flatMap(id=>DIFFICULTIES.map(d=>createSpecialScenario(id,d)));
