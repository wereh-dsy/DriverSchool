import {CatmullRomCurve3,Vector3} from 'three';
import {newCityMap,type CityMapData,type CityPoint,type CityRoad} from '../src/world/city/CityMapData';
import {polylineLength,sampleAt} from '../src/world/city/geometry';
import type {EditorCommand} from '../src/editor/EditorCommands';
import {regionalTerrainSampler} from '../src/world/regional/RegionalTerrain';

const round=(n:number)=>Math.round(n*1e5)/1e5;
const controls=[
 [0,1800],[-450,1800],[-950,1620],[-1400,1360],[-1500,1050],[-1250,920],[-750,1000],[-300,1080],[-120,950],[-300,780],[-800,670],[-1300,520],[-1530,300],[-1400,80],[-950,30],[-450,80],[0,-80],[150,-330],[-50,-620],[-300,-800],[-450,-1120],[-160,-1450],[300,-1590],[800,-1450],[1100,-1250],[1400,-1180],[1630,-900],[1470,-650],[1640,-350],[1500,0],[1730,350],[1550,680],[1300,800],[1460,1030],[1240,1340],[950,1510],[650,1800],
];
export function mountainRoadRecipe(){
 const curve=new CatmullRomCurve3(controls.map(([x,z])=>new Vector3(x!,0,z!)),true,'centripetal');
 const raw=curve.getSpacedPoints(Math.ceil(curve.getLength()/4));raw.pop();
 // Symmetric Gaussian fairing removes Catmull-Rom curvature jumps, preserving closure.
 const points:CityPoint[]=raw.map((_,i)=>{let x=0,z=0,w=0;for(let k=-18;k<=18;k++){const q=raw[(i+k+raw.length)%raw.length]!,a=Math.exp(-k*k/72);x+=q.x*a;z+=q.z*a;w+=a;}return{x:round(x/w),y:0,z:round(z/w)};});
 points.push({...points[0]!});
 const stations=[0];for(let i=1;i<points.length;i++)stations.push(stations[i-1]!+Math.hypot(points[i]!.x-points[i-1]!.x,points[i]!.z-points[i-1]!.z));
 const length=stations.at(-1)!;
 const summit=points.reduce((best,p,i)=>p.z<points[best]!.z?i:best,0),summitS=stations[summit]!;
 // Flat entrance, mid-slope refuge and summit terraces; integrate a continuous grade.
 const terrace=stations[Math.floor(summit*.51)]!;
 const integral=[0];
 const weight=(s:number)=>{
   const up=s<summitS,t=up?s/summitS:(s-summitS)/(length-summitS);
   const flat=(c:number,r:number)=>{const u=Math.max(0,Math.min(1,(Math.abs(s-c)-r)/r));return u*u*(3-2*u);};
   return Math.sin(Math.PI*t)*flat(0,350)*flat(length,350)*flat(summitS,280)*flat(terrace,280);
 };
 for(let i=1;i<points.length;i++)integral.push(integral[i-1]!+(stations[i]!-stations[i-1]!)*(weight(stations[i]!)+weight(stations[i-1]!))/2);
 const upIntegral=integral[summit]!,downIntegral=integral.at(-1)!-upIntegral;
 points.forEach((p,i)=>{p.y=round(i<=summit?24+276*integral[i]!/upIntegral:300-276*(integral[i]!-upIntegral)/downIntegral);});
 // Smooth superelevation from signed curvature over a 100m window.
 const curvature=points.map((p,i)=>{const n=points.length-1,a=points[(i-1+n)%n]!,b=points[(i+1)%n]!,ux=p.x-a.x,uz=p.z-a.z,vx=b.x-p.x,vz=b.z-p.z;return 2*(ux*vz-uz*vx)/(Math.hypot(ux,uz)*Math.hypot(vx,vz)*Math.hypot(b.x-a.x,b.z-a.z));});
 const banks=points.map((_,i)=>{let sum=0;for(let k=-12;k<=12;k++)sum+=Math.max(-.045,Math.min(.045,-curvature[(i+k+points.length-1)%(points.length-1)]!*7));const s=stations[i]!,flat=Math.max(0,Math.min(1,(Math.abs(s-terrace)-280)/200,(Math.abs(s-summitS)-280)/200,(s-350)/200,(length-s-350)/200));return round(sum/25*flat);});
 const base=newCityMap();base.id='mountain-road';base.name='岚岭山路 · Mountain Road';base.sectorSize=400;base.bounds={minX:-3200,maxX:3400,minZ:-3200,maxZ:3200};base.elevationRange={min:-40,max:650};
 base.environment.districts=[{id:'lanling',name:'岚岭风景公路',description:'架空中国山地双向公共道路'}];
 base.environment.landforms=[
  {id:'main-ridge',center:{x:-380,y:0,z:-850},radiusX:1900,radiusZ:2100,height:330},
  {id:'summit-ridge',center:{x:350,y:0,z:-1660},radiusX:1300,radiusZ:1000,height:150},
  {id:'eastern-spur',center:{x:1550,y:0,z:-350},radiusX:1100,radiusZ:1900,height:130},
  {id:'western-spur',center:{x:-1850,y:0,z:-200},radiusX:950,radiusZ:1700,height:130},
  {id:'southern-foothill',center:{x:-650,y:0,z:700},radiusX:1600,radiusZ:1500,height:65},
  {id:'valley',center:{x:650,y:0,z:100},radiusX:750,radiusZ:1200,height:-40},
  {id:'distant-north',center:{x:-1100,y:0,z:-2900},radiusX:1800,radiusZ:1200,height:220},
  {id:'distant-east',center:{x:3000,y:0,z:-2200},radiusX:1600,radiusZ:1800,height:280},
 ];
 base.regional={version:1,terrainBounds:{...base.bounds},cityBounds:{minX:3200,maxX:3400,minZ:3000,maxZ:3200},terrainProfile:{kind:'authored',baseHeight:24},routes:[],structures:[],exits:[]};
 base.roadNames={'lanling-loop':{primaryText:'岚岭环山公路',secondaryText:'LANLING MOUNTAIN ROAD',kind:'urban',routeNumber:'X028'},'summit':{primaryText:'云海观景台',kind:'destination'},'entrance':{primaryText:'山脚驿站',kind:'destination'},'refuge':{primaryText:'松风休息区',kind:'destination'}};
 const operations:EditorCommand[]=[],roads:CityRoad[]=[];let start=0;
 const breaks=[terrace-650,terrace-180,summitS-1700,summitS-1520,summitS+1550,summitS+1650];
 const cutIndices=new Set<number>();let previous=0;
 for(const boundary of [...breaks,length].sort((a,b)=>a-b)){
  const end=stations.findIndex(s=>s>=boundary),count=Math.ceil((stations[end]!-stations[previous]!)/240);
  for(let k=1;k<=count;k++){const s=stations[previous]!+(stations[end]!-stations[previous]!)*k/count;cutIndices.add(stations.findIndex(d=>d>=s-.0001));}previous=end;
 }
 for(let i=1;i<points.length;i++)if(cutIndices.has(i)){
  const s=stations[start]!,mid=(s+stations[i]!)/2,kind=mid>summitS?'背坡下山':s<1000?'山脚入口':s>summitS-800?'山脊观景':'迎云爬升';
  const cutting=mid>terrace-650&&mid<terrace-180,tunnel=mid>summitS-1700&&mid<summitS-1520,bridge=mid>summitS+1550&&mid<summitS+1650;
  const radius=1/Math.max(...curvature.slice(start,i+1).map(Math.abs));
  const r:CityRoad={id:`regional:mountain-${String(roads.length).padStart(2,'0')}`,roadClass:'local',crossSection:'shouldered',centerline:points.slice(start,i+1),curve:'polyline',pavementSurface:'ribbon',laneCount:2,laneWidth:3.25,travelDirection:'two-way',speedLimit:radius<65?20:radius<110?30:radius<220?40:mid>summitS?50:60,sidewalk:{enabled:false,width:1},shoulders:{left:.25,right:.25},curb:false,streetlights:false,markings:true,elevationMode:'custom',displayName:'岚岭环山公路 · '+kind,roadNameId:'lanling-loop',corridorSection:tunnel?'TUNNEL':bridge?'BRIDGE':'MOUNTAIN',structure:{piersEnabled:bridge,pierSpacing:32,pierStyle:'rectangular',barrierEnabled:true,barrierOffset:.65,barrierStyle:'metal',...(tunnel||cutting?{enclosure:{kind:tunnel?'tunnel' as const:'cutting' as const,clearance:6,wallOffset:1.2}}:{})},crossfall:stations.slice(start,i+1).map((d,k)=>({station:round(d-s),slope:banks[start+k]!}))};
  roads.push(r);operations.push({op:'createRoad',id:r.id,crossing:'none',points:r.centerline,properties:r});start=i;
 }
 roads.forEach((r,i)=>operations.push({op:'connectRoads',from:{roadId:r.id,end:'end'},to:{roadId:roads[(i+1)%roads.length]!.id,end:'start'}}));
 const maxGrade=Math.max(...points.slice(1).map((p,i)=>Math.abs(p.y!-points[i]!.y!)/(stations[i+1]!-stations[i]!)));
 const minRadius=1/Math.max(...curvature.map(Math.abs));
 base.environment.metadata={authoring:'mountain-road-v1',routeLengthMetres:round(length).toString(),summitStation:round(summitS).toString(),refugeStation:round(terrace).toString(),roadWidthMetres:'7',maximumGrade:round(maxGrade).toString(),minimumRadiusMetres:round(minRadius).toString()};
 const spawn=sampleAt(points,30);base.environment.spawnPoints=[{id:'entrance',position:{x:spawn.point.x-spawn.tangent.z*1.625,y:24,z:spawn.point.z+spawn.tangent.x*1.625},rotation:Math.atan2(-spawn.tangent.x,-spawn.tangent.z)}];
 return{base,operations,engineering:{metrics:{lengthMetres:round(length),ascentMetres:round(summitS),descentMetres:round(length-summitS),minElevation:24,maxElevation:300,maxGrade:round(maxGrade),minRadiusMetres:round(minRadius)},hairpins:[{x:-1500,z:1050},{x:-120,z:950},{x:-1530,z:300}],specialStructures:roads.filter(r=>r.structure?.piersEnabled||r.structure?.enclosure).map(r=>({id:r.id,kind:r.structure?.enclosure?.kind??'bridge',lengthMetres:polylineLength(r.centerline)}))}};
}

export function mountainRoadDetails(map:CityMapData):[string,EditorCommand[]][]{
 const vegetation:EditorCommand[]=[],signs:EditorCommand[]=[],parking:EditorCommand[]=[];
 let total=0;const meta=map.environment.metadata!,summit=+meta.summitStation!,refuge=+meta.refugeStation!;
 for(const r of map.roads){
  const length=polylineLength(r.centerline),mid=total+length/2;
  // Forest stands follow shaded slopes; valley-facing outer edges stay open.
  if(!r.structure?.enclosure&&!r.structure?.piersEnabled)for(const side of ['left','right'] as const){
   const dense=mid>summit||side==='right',near=dense?14:55;
   vegetation.push({op:'brushObjects',brush:{mode:'LINE',type:'tree',roadId:r.id,stationStart:15,stationEnd:length-15,spacing:dense?28:65,side,lateralOffset:near,heightMode:'GROUND',orientation:'ABSOLUTE',randomPositionJitter:6,randomRotationJitter:3.14,randomScaleJitter:.32,scale:mid>summit?1.6:1.35,seed:713+Math.round(total)+(side==='left'?1:0),autoAdjust:'SKIP',minDistanceToObject:6,minDistanceToIntersection:15,limit:100}});
   vegetation.push({op:'brushObjects',brush:{mode:'LINE',type:'tree',roadId:r.id,stationStart:25,stationEnd:length-25,spacing:dense?38:90,side,lateralOffset:dense?48:85,heightMode:'GROUND',orientation:'ABSOLUTE',randomPositionJitter:14,randomRotationJitter:3.14,randomScaleJitter:.4,scale:1.8,seed:971+Math.round(total),autoAdjust:'SKIP',minDistanceToObject:7,limit:100}});
  }
  if(r.structure?.enclosure?.kind!=='tunnel')for(const direction of ['forward','reverse'] as const){const station=direction==='forward'?30:length-30;
   signs.push({op:'createSign',id:r.id+':speed:'+direction,roadId:r.id,station,direction,offset:direction==='forward'?6.2:-6.2,properties:{type:'SPEED_LIMIT',template:'speed-limit',size:'small',speedLimitKmh:r.speedLimit,destinations:[]}});
  }
  const a=sampleAt(r.centerline,length*.15),b=sampleAt(r.centerline,length*.85),turn=a.tangent.x*b.tangent.z-a.tangent.z*b.tangent.x;
  if(Math.abs(turn)>.32&&!r.structure?.enclosure)for(const direction of ['forward','reverse'] as const)for(const f of [.35,.65])signs.push({op:'createSign',id:r.id+':bend:'+direction+':'+f,roadId:r.id,station:length*f,direction,offset:direction==='forward'?6.4:-6.4,properties:{type:'CHEVRON',template:'chevron',size:'small',chevronDirection:(turn>0)===(direction==='forward')?'right':'left',destinations:[]}});
  total+=length;
 }
 // Three level, physically supported lay-bys directly adjoining the shoulder.
 const targets=[{s:90,name:'entrance',label:'山脚驿站',side:1},{s:refuge,name:'refuge',label:'松风休息区',side:-1},{s:summit,name:'summit',label:'云海观景台',side:1}];
 const full=map.roads.flatMap((r,i)=>i?r.centerline.slice(1):r.centerline);
 for(const t of targets){
  const q=sampleAt(full,t.s),offset=t.side*20.7,p={x:q.point.x-q.tangent.z*offset,y:q.point.y!,z:q.point.z+q.tangent.x*offset},yaw=Math.atan2(q.tangent.x,q.tangent.z);
  parking.push({op:'placeObject',properties:{id:'parking:'+t.name,prefabId:'parking',position:p,rotation:yaw,scale:{x:1.15,y:1,z:1.65},label:t.label}});
  // An ordinary two-way access loop opens the main road's rail through the
  // existing pavement-clearance system. Main road sections retain equal rails.
  let s=0;const terraceRoads=map.roads.filter(r=>{const before=s;s+=polylineLength(r.centerline);return Math.abs((before+s)/2-t.s)<150;});
  let station=0;const served=map.roads.find(r=>{station+=polylineLength(r.centerline);return station>=t.s;})!;
  const start=served.centerline[0]!,end=served.centerline.at(-1)!;
  const path=new CatmullRomCurve3([new Vector3(start.x,start.y!,start.z),new Vector3(p.x-q.tangent.x*32,p.y,p.z-q.tangent.z*32),new Vector3(p.x,p.y,p.z),new Vector3(p.x+q.tangent.x*32,p.y,p.z+q.tangent.z*32),new Vector3(end.x,end.y!,end.z)],false,'centripetal').getSpacedPoints(60).map(v=>({x:round(v.x),y:round(v.y),z:round(v.z)}));
  path[0]={...start};path[path.length-1]={...end};
  for(const [index,points] of [path.slice(0,31),path.slice(30)] .entries()){
   const id=`regional:layby-${t.name}-${index}`;
   parking.push({op:'createRoad',id,points,crossing:'none',properties:{roadClass:'local',crossSection:'shouldered',laneCount:2,laneWidth:3,shoulders:{left:.25,right:.25},speedLimit:10,travelDirection:'two-way',elevationMode:'custom',curve:'polyline',pavementSurface:'ribbon',sidewalk:{enabled:false,width:1},markings:false,curb:false,streetlights:false,structure:{barrierEnabled:false,piersEnabled:false},displayName:t.label+'连接路'}});
  }
  const servedIndex=map.roads.indexOf(served),previous=map.roads[(servedIndex-1+map.roads.length)%map.roads.length]!,next=map.roads[(servedIndex+1)%map.roads.length]!;
  parking.push({op:'connectRoads',from:{roadId:previous.id,end:'end'},to:{roadId:`regional:layby-${t.name}-0`,end:'start'}},{op:'connectRoads',from:{roadId:`regional:layby-${t.name}-0`,end:'end'},to:{roadId:`regional:layby-${t.name}-1`,end:'start'}},{op:'connectRoads',from:{roadId:`regional:layby-${t.name}-1`,end:'end'},to:{roadId:next.id,end:'start'}});
  if(t.name==='entrance'){
   parking.push({op:'modifyMap',properties:{},spawn:{position:p,rotation:Math.atan2(-q.tangent.x,-q.tangent.z)}});
   parking.push({op:'placeObject',properties:{id:'entrance:lodge',prefabId:'garage',position:{x:p.x-q.tangent.z*t.side*29,y:p.y,z:p.z+q.tangent.x*t.side*29},rotation:yaw,scale:{x:.55,y:.8,z:.6},color:'#c6b99b'}});
  }
  parking.push({op:'createSign',id:'guide:'+t.name,roadId:served.id,station:65,direction:'forward',offset:6.2,properties:{type:'URBAN_DIRECTION',template:'single-post',size:'small',destinations:[{roadNameId:t.name,arrow:t.side>0?'right':'left'}]}});
 }
 return[['02-terraces-and-guidance',parking],['03-safety-signs',signs],['04-slope-forest',vegetation]];
}

export function finalizeMountainRoad(map:CityMapData):void {
 const main=map.roads.filter(r=>r.id.startsWith('regional:mountain-')),full=main.flatMap((r,i)=>i?r.centerline.slice(1):r.centerline),length=polylineLength(full),metadata=map.environment.metadata!;
 const stations=[90,+metadata.refugeStation!,+metadata.summitStation!,length*.81];
 const names=['山脚驿站','松风休息区','云海观景台','背坡溪谷'];
 map.environment.landmarks=stations.map((s,i)=>{const p=sampleAt(full,s).point;let d=0;const road=main.find(r=>{d+=polylineLength(r.centerline);return d>=s;})!;return{id:['entrance','refuge','summit','back-valley'][i]!,name:names[i]!,position:p,roadIds:[road.id]};});
 map.regional!.routes=[{id:'X028',number:'X028',name:'岚岭环山公路',lanes:2,speed:40,terrain:'mountain',roadIds:main.map(r=>r.id),centerline:full,connectedRoutes:[]}];
 map.regional!.structures=map.roads.filter(r=>r.structure?.enclosure||r.structure?.piersEnabled).map(r=>({id:'structure:'+r.id,name:r.structure?.enclosure?.kind==='tunnel'?'迎云隧道':r.structure?.enclosure?'叠翠挡墙':'清涧桥',kind:r.structure?.enclosure?.kind==='tunnel'?'tunnel':r.structure?.piersEnabled?'bridge':'service',center:sampleAt(r.centerline,polylineLength(r.centerline)/2).point,roadIds:[r.id],radius:45,routes:['X028'],form:r.structure?.enclosure?.kind??'bridge',reference:'mountain-road-v1'}));
 // Explicit directed travel pairs within the undirected endpoint clusters.
 // Avoid redundant same-heading start/start pairs at the parking forks.
 map.roadLinks=main.map((r,i)=>({id:`join:main-${i}`,from:{roadId:r.id,end:'end' as const},to:{roadId:main[(i+1)%main.length]!.id,end:'start' as const}}));
 for(const name of ['entrance','refuge','summit']){
  const entry=map.roads.find(r=>r.id===`regional:layby-${name}-0`)!,exit=map.roads.find(r=>r.id===`regional:layby-${name}-1`)!;
  const same=(a:CityPoint,b:CityPoint)=>Math.hypot(a.x-b.x,a.z-b.z,(a.y??0)-(b.y??0))<.001;
  const previous=main.find(r=>same(r.centerline.at(-1)!,entry.centerline[0]!))!,next=main.find(r=>same(r.centerline[0]!,exit.centerline.at(-1)!))!;
  map.roadLinks.push({id:`join:${name}:entry`,from:{roadId:previous.id,end:'end'},to:{roadId:entry.id,end:'start'}},{id:`join:${name}:middle`,from:{roadId:entry.id,end:'end'},to:{roadId:exit.id,end:'start'}},{id:`join:${name}:exit`,from:{roadId:exit.id,end:'end'},to:{roadId:next.id,end:'start'}});
 }
 map.version=1;
}

export function mountainRoadFinishDetails(map:CityMapData):EditorCommand[]{
 const operations:EditorCommand[]=[];
 const terrain=regionalTerrainSampler(map);
 for(const o of map.objects.filter(o=>o.prefabId==='tree')){
  const height=terrain.heightAt(o.position.x,o.position.z);
  if(Math.abs((o.position.y??0)-height)>.001)operations.push({op:'modifyObject',id:o.id,properties:{position:{...o.position,y:height}}});
 }
 const main=map.roads.filter(r=>r.id.startsWith('regional:mountain-'));
 for(const [index,r] of main.entries()){
  const length=polylineLength(r.centerline);
  const a=sampleAt(r.centerline,length*.15),b=sampleAt(r.centerline,length*.85),turn=a.tangent.x*b.tangent.z-a.tangent.z*b.tangent.x;
  for(const sign of map.signs?.filter(s=>s.type==='CHEVRON'&&s.roadId===r.id)??[]){const direction=(turn>0)===(sign.laneDirection==='forward')?'right':'left';if(sign.chevronDirection!==direction)operations.push({op:'modifySign',id:sign.id,properties:{chevronDirection:direction}});}
  if(r.structure?.enclosure?.kind==='cutting')operations.push({op:'modifyRoad',id:r.id,properties:{drainage:true}});
  if(r.structure?.enclosure?.kind==='tunnel')continue;
  for(const direction of ['forward','reverse'] as const){
   const sign=(type:'NO_OVERTAKING'|'CURVES_WARNING',station:number)=>operations.push({op:'createSign',id:r.id+':'+type+':'+direction,roadId:r.id,station,direction,offset:direction==='forward'?6.2:-6.2,properties:{type,template:type==='NO_OVERTAKING'?'speed-limit':'warning',size:'small',destinations:[]}});
   if(index%8===0||r.speedLimit<=30)sign('NO_OVERTAKING',direction==='forward'?90:length-90);
   if(r.speedLimit<=30)sign('CURVES_WARNING',direction==='forward'?50:length-50);
  }
 }
 if(!map.objects.some(o=>o.id.startsWith('brush:tree:area:')))for(const x of [-2300,-1300,-300,700,2100])for(const z of [-2300,-1300,-300,900]){
  const y=terrain.heightAt(x,z),slope=Math.hypot(terrain.heightAt(x+10,z)-terrain.heightAt(x-10,z),terrain.heightAt(x,z+10)-terrain.heightAt(x,z-10))/20;
  if(y<35||y>420||slope>.8)continue;
  operations.push({op:'brushObjects',brush:{mode:'AREA',type:'tree',bbox:{minX:x-120,maxX:x+120,minZ:z-100,maxZ:z+100},density:.0009,seed:1812+x*11-z,heightMode:'GROUND',orientation:'ABSOLUTE',randomRotationJitter:3.14,randomScaleJitter:.4,scale:y>240?1.3:1.7,autoAdjust:'SKIP',minDistanceToObject:7,limit:100}});
 }
 return operations.filter(op=>op.op!=='createSign'||!map.signs?.some(s=>s.id===op.id));
}
