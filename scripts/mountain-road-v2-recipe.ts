import {Vector3} from 'three';
import {newCityMap,type CityMapData,type CityPoint,type CityRoad} from '../src/world/city/CityMapData';
import type {EditorCommand} from '../src/editor/EditorCommands';
import {polylineLength,sampleAt} from '../src/world/city/geometry';
import {mountainReliefHeight} from '../src/world/regional/MountainRelief';
import {regionalTerrainSampler} from '../src/world/regional/RegionalTerrain';
import type {RegionalData} from '../src/world/regional/RegionalData';
import {alignMountainRoad} from './mountain-road-alignment';
export {repairMountainRoadContactData} from './mountain-road-contact-repair';

const round=(n:number)=>Math.round(n*1e5)/1e5;
const point=(x:number,y:number,z:number):CityPoint=>({x,y,z});
const profile:NonNullable<RegionalData['terrainProfile']>={kind:'authored',baseHeight:45,roadCutWidth:16,detailAmplitude:8,
 ridges:[
  {id:'main-divide',width:620,points:[point(-1050,490,250),point(-450,720,-650),point(450,790,-1500),point(1550,650,-1600)]},
  {id:'west-spur',width:390,points:[point(-450,705,-650),point(-1350,610,-1100),point(-2200,470,-1450)]},
  {id:'east-spur',width:400,points:[point(450,770,-1500),point(1400,590,-650),point(2050,460,300)]},
  {id:'southern-spur',width:330,points:[point(-300,325,600),point(600,225,1000),point(1400,125,1500)]},
  {id:'north-background',width:650,points:[point(-2600,680,-2700),point(-800,910,-2900),point(850,740,-3100)]},
  {id:'east-background',width:470,points:[point(2800,840,-2100),point(3100,660,-400),point(3200,470,1700)]},
 ],
 valleys:[
  {id:'west-creek',width:145,depth:95,points:[point(-2050,0,-700),point(-1660,0,50),point(-1000,0,1100),point(-600,0,2000)]},
  {id:'east-creek',width:125,depth:75,points:[point(700,0,-500),point(950,0,180),point(800,0,950),point(650,0,2100)]},
 ],
};
const terrain=(x:number,z:number)=>mountainReliefHeight(profile,x,z);
export function fairPath(controls:CityPoint[],closed:boolean,minRadius=20,maxGrade=.125):CityPoint[]{
 controls=controls.map(p=>({...p}));
 // Survey-grid stair steps are authoring intermediates, never road corners.
 for(let pass=0;pass<5;pass++)for(let i=1;i+1<controls.length;i++){
  const a=controls[i-1]!,b=controls[i]!,c=controls[i+1]!,ux=b.x-a.x,uz=b.z-a.z,vx=c.x-b.x,vz=c.z-b.z,dot=(ux*vx+uz*vz)/(Math.hypot(ux,uz)*Math.hypot(vx,vz));
  if(dot<-.15){controls.splice(i,1);i=Math.max(0,i-2);}
 }
 const length=polylineLength(controls),count=Math.ceil(length/4);
 const raw=Array.from({length:count+(closed?0:1)},(_,i)=>{const p=sampleAt(controls,length*i/count).point;return new Vector3(p.x,p.y??0,p.z);});
 let out=raw.map((p,i)=>{if(!closed&&(i===0||i===raw.length-1))return point(p.x,p.y,p.z);let x=0,y=0,z=0,w=0;for(let k=-18;k<=18;k++){const q=raw[closed?(i+k+raw.length)%raw.length:Math.max(0,Math.min(raw.length-1,i+k))]!,a=Math.exp(-k*k/72);x+=q.x*a;y+=q.y*a;z+=q.z*a;w+=a;}return point(round(x/w),round(y/w),round(z/w));});
 for(let iteration=0;iteration<12;iteration++){
  for(let pass=0;pass<120;pass++){
   const mask=new Uint8Array(out.length);let bad=0;
   for(let i=closed?0:1;i<(closed?out.length:out.length-1);i++){const a=out[(i-1+out.length)%out.length]!,p=out[i]!,b=out[(i+1)%out.length]!,ux=p.x-a.x,uz=p.z-a.z,vx=b.x-p.x,vz=b.z-p.z,den=Math.hypot(ux,uz)*Math.hypot(vx,vz)*Math.hypot(b.x-a.x,b.z-a.z),curvature=den>1e-8?Math.abs(2*(ux*vz-uz*vx)/den):Infinity;
    if(curvature>1/minRadius||ux*vx+uz*vz<0){bad++;for(let k=-5;k<=5;k++){const j=(i+k+out.length)%out.length;if(closed||j>0&&j<out.length-1)mask[j]=1;}}
   }
   if(!bad)break;
   out=out.map((p,i)=>{if(!mask[i])return p;const a=out[(i-1+out.length)%out.length]!,b=out[(i+1)%out.length]!;return point(p.x*.55+(a.x+b.x)*.225,p.y!*.55+(a.y!+b.y!)*.225,p.z*.55+(a.z+b.z)*.225);});
  }
  const path=closed?[...out,out[0]!]:out,total=polylineLength(path),n=Math.ceil(total/4);out=Array.from({length:n+(closed?0:1)},(_,i)=>({...sampleAt(path,total*i/n).point}));
 }
 for(let pass=0;pass<3;pass++)out=out.map((p,i)=>{if(!closed&&(i===0||i===out.length-1))return p;let x=0,y=0,z=0,w=0;for(let k=-8;k<=8;k++){const q=out[closed?(i+k+out.length)%out.length:Math.max(0,Math.min(out.length-1,i+k))]!,a=Math.exp(-k*k/12.5);x+=q.x*a;y+=q.y!*a;z+=q.z*a;w+=a;}return point(x/w,y/w,z/w);});
 if(!closed){out[0]!.y=controls[0]!.y;out.at(-1)!.y=controls.at(-1)!.y;}
 for(let pass=0;pass<8;pass++)for(const direction of [1,-1])for(let k=1;k<out.length;k++){const i=direction===1?k:out.length-1-k,j=i-direction;if(j<0||j>=out.length||!closed&&(i===0||i===out.length-1))continue;const p=out[i]!,q=out[j]!,limit=maxGrade*Math.hypot(p.x-q.x,p.z-q.z);p.y=round(Math.max(q.y!-limit,Math.min(q.y!+limit,p.y!)));}
 if(closed)out.push({...out[0]!});return out;
}
function metrics(points:CityPoint[]){let length=0,maxGrade=0,maxCutFill=0,minRadius=Infinity;const stations=[0];
 for(let i=1;i<points.length;i++){const a=points[i-1]!,b=points[i]!,d=Math.hypot(b.x-a.x,b.z-a.z);length+=d;stations.push(length);maxGrade=Math.max(maxGrade,Math.abs(b.y!-a.y!)/d);}
 for(let i=1;i+1<points.length;i++){const a=points[i-1]!,p=points[i]!,b=points[i+1]!,u=Math.hypot(p.x-a.x,p.z-a.z),v=Math.hypot(b.x-p.x,b.z-p.z),w=Math.hypot(b.x-a.x,b.z-a.z),cross=(p.x-a.x)*(b.z-p.z)-(p.z-a.z)*(b.x-p.x);if(Math.abs(cross)>1e-8)minRadius=Math.min(minRadius,u*v*w/Math.abs(2*cross));}
 for(const p of points)maxCutFill=Math.max(maxCutFill,Math.abs(p.y!-terrain(p.x,p.z)));
 return{length,maxGrade,maxCutFill,minRadius,stations};
}

export function mountainRoadRecipe(){
 const base=newCityMap();base.id='mountain-road';base.name='岚岭山路 · 山脊与溪谷';base.version=2;base.sectorSize=400;base.elevationRange={min:0,max:1300};base.bounds={minX:-3600,maxX:3800,minZ:-3600,maxZ:3000};
 base.environment.districts=[{id:'lanling',name:'岚岭山地',description:'先有山脊、支脉与沟谷，公路沿山体展线'}];
 base.regional={version:1,terrainBounds:{...base.bounds},cityBounds:{minX:3600,maxX:3800,minZ:2800,maxZ:3000},terrainProfile:profile,routes:[],structures:[],exits:[]};
 base.roadNames={'lanling-loop':{primaryText:'岚岭盘山公路',kind:'urban',routeNumber:'X028'},entrance:{primaryText:'溪口驿站',kind:'destination'},refuge:{primaryText:'茶岭休息区',kind:'destination'},summit:{primaryText:'分水岭观景台',kind:'destination'},'old-pass':{primaryText:'旧岭水泥路',kind:'urban'},'forest-track':{primaryText:'林场碎石道',kind:'urban'}};
 const raw=alignMountainRoad(terrain,[{x:-850,z:1500},{x:-1800,z:650},{x:-1750,z:-1000},{x:-1100,z:-450},{x:-400,z:350},{x:300,z:1000},{x:-850,z:1500}]);
 const points=fairPath(raw,true),m=metrics(points);
 const summit=points.reduce((best,p,i)=>p.y!>points[best]!.y!?i:best,0),summitS=m.stations[summit]!,terrace=summitS*.51;
 const operations:EditorCommand[]=[],roads:CityRoad[]=[];let start=0;
 const count=Math.ceil(m.length/180),cuts=new Set(Array.from({length:count},(_,i)=>m.stations.findIndex(d=>d>=m.length*(i+1)/count-.0001)));
 const slopes=points.map((p,i)=>{const a=points[Math.max(0,i-2)]!,b=points[Math.min(points.length-1,i+2)]!,dx=p.x-a.x,dz=p.z-a.z,ex=b.x-p.x,ez=b.z-p.z,den=Math.hypot(dx,dz)*Math.hypot(ex,ez)*Math.hypot(b.x-a.x,b.z-a.z);return den>0?Math.max(-.05,Math.min(.05,-2*(dx*ez-dz*ex)/den*5)):0;});
 for(let pass=0;pass<3;pass++)for(const direction of [1,-1]){slopes[0]=0;slopes[slopes.length-1]=0;for(let k=1;k<slopes.length;k++){const i=direction===1?k:slopes.length-1-k,j=i-direction;if(j<0||j>=slopes.length)continue;const limit=.00055*Math.abs(m.stations[i]!-m.stations[j]!);slopes[i]=Math.max(slopes[j]!-limit,Math.min(slopes[j]!+limit,slopes[i]!));}}slopes[0]=0;slopes[slopes.length-1]=0;
 for(let i=1;i<points.length;i++)if(cuts.has(i)){
  const path=points.slice(start,i+1),local=metrics(path),mid=sampleAt(path,local.length/2),right=terrain(mid.point.x-mid.tangent.z*14,mid.point.z+mid.tangent.x*14),left=terrain(mid.point.x+mid.tangent.z*14,mid.point.z-mid.tangent.x*14);
  const r:CityRoad={id:`regional:mountain-${String(roads.length).padStart(2,'0')}`,roadClass:'local',roadNameId:'lanling-loop',displayName:'岚岭盘山公路 · '+(m.stations[start]!<summitS?'迎云坡':'溪谷背坡'),crossSection:'shouldered',centerline:path,curve:'polyline',pavementSurface:'ribbon',laneCount:2,laneWidth:3.05,shoulders:{left:.2,right:.2},speedLimit:local.minRadius<35?20:local.minRadius<75?30:40,travelDirection:'two-way',elevationMode:'custom',surfaceMaterial:'asphalt',sidewalk:{enabled:false,width:1},curb:false,markings:true,streetlights:false,corridorSection:'MOUNTAIN',structure:{barrierEnabled:true,barrierSides:right<left?'right':'left',barrierOffset:.4,piersEnabled:false},crossfall:local.stations.map((d,k)=>({station:round(d),slope:slopes[start+k]!}))};
  const cover=path.map(p=>terrain(p.x,p.z)-p.y!),centreCover=terrain(mid.point.x,mid.point.z)-mid.point.y!;
  if(centreCover>8){r.corridorSection='TUNNEL';r.structure!.barrierSides='both';r.structure!.enclosure={kind:'tunnel',clearance:6,wallOffset:.9};}
  else if(centreCover < -6){r.corridorSection='BRIDGE';r.structure!.piersEnabled=true;r.structure!.pierSpacing=28;r.structure!.barrierSides='both';}
  else if(Math.max(...cover)>4){r.structure!.enclosure={kind:'cutting',clearance:6,wallHeight:Math.min(7,Math.max(3,Math.max(...cover))),wallOffset:.9,wallSides:right>left?'right':'left'};r.drainage=true;}
  if(local.minRadius<18)r.speedLimit=10;
  roads.push(r);operations.push({op:'createRoad',id:r.id,crossing:'none',points:path,properties:r});start=i;
 }
 roads.forEach((r,i)=>operations.push({op:'connectRoads',from:{roadId:r.id,end:'end'},to:{roadId:roads[(i+1)%roads.length]!.id,end:'start'}}));
 const spawn=sampleAt(points,25);base.environment.spawnPoints=[{id:'entrance',position:spawn.point,rotation:Math.atan2(-spawn.tangent.x,-spawn.tangent.z)}];
 base.environment.metadata={authoring:'mountain-road-v2-terrain-first',routeLengthMetres:String(round(m.length)),summitStation:String(round(summitS)),refugeStation:String(round(terrace)),roadWidthMetres:'6.5',maximumGrade:String(round(m.maxGrade)),minimumRadiusMetres:String(round(m.minRadius))};
 return{base,operations,engineering:{metrics:{lengthMetres:round(m.length),ascentMetres:round(summitS),descentMetres:round(m.length-summitS),minElevation:Math.min(...points.map(p=>p.y!)),maxElevation:Math.max(...points.map(p=>p.y!)),maxGrade:m.maxGrade,minRadiusMetres:m.minRadius,maxCutFillMetres:m.maxCutFill},terrain:profile,controlPoints:raw.filter((_,i)=>i%20===0),specialStructures:roads.filter(r=>r.structure?.enclosure||r.structure?.piersEnabled).map(r=>({id:r.id,kind:r.structure?.enclosure?.kind??'bridge',lengthMetres:polylineLength(r.centerline)}))}};
}

function mainRoads(map:CityMapData){return map.roads.filter(r=>r.id.startsWith('regional:mountain-'));}
function equal(a:CityPoint,b:CityPoint){return Math.hypot(a.x-b.x,a.z-b.z,(a.y??0)-(b.y??0))<.001;}
function branchRoads(map:CityMapData,name:string){return map.roads.filter(r=>r.groupId===name);}
export function mountainRoadDetails(map:CityMapData):[string,EditorCommand[]][]{
 const main=mainRoads(map),aux:EditorCommand[]=[],landscape:EditorCommand[]=[],parking:EditorCommand[]=[];
 const nearest=(x:number,z:number)=>main.reduce((a,b)=>{const score=(r:CityRoad)=>{const p=r.centerline[0]!;return Math.hypot(p.x-x,p.z-z)+Math.abs(terrain(p.x,p.z)-p.y!)*15;};return score(a)<score(b)?a:b;});
 for(const spec of [
  {id:'old-pass',name:'旧岭水泥路',from:[-1346,-815],via:[-1470,-1100],to:[-1191,-136],width:2.35,surface:'concrete' as const},
  {id:'forest-track',name:'林场碎石道',from:[-1810,630],via:[-2150,180],to:[-1809,281],width:2.05,surface:'compact-gravel' as const},
 ]){
  const start=nearest(spec.from[0]!,spec.from[1]!),end=nearest(spec.to[0]!,spec.to[1]!),a=start.centerline[0]!,b=end.centerline[0]!;
  const raw=alignMountainRoad(terrain,[a,{x:spec.via[0]!,z:spec.via[1]!},b],.175,main.flatMap(r=>r.centerline));
  raw[0]={...a};raw[raw.length-1]={...b};
  const path=fairPath(raw,false,14,.18);path[0]={...a};path[path.length-1]={...b};const m=metrics(path),count=Math.ceil(m.length/150);let first=0;
  for(let j=0;j<count;j++){const last=j===count-1?path.length-1:m.stations.findIndex(d=>d>=m.length*(j+1)/count),points=path.slice(first,last+1),id=`regional:${spec.id}-${String(j).padStart(2,'0')}`;
   aux.push({op:'createRoad',id,points,crossing:'none',properties:{groupId:spec.id,roadClass:'local',roadNameId:spec.id,displayName:spec.name,crossSection:'shouldered',curve:'polyline',pavementSurface:'ribbon',surfaceMaterial:spec.surface,laneCount:2,laneWidth:spec.width,shoulders:{left:.1,right:.1},speedLimit:15,travelDirection:'two-way',elevationMode:'custom',sidewalk:{enabled:false,width:1},curb:false,markings:false,streetlights:false,corridorSection:'MOUNTAIN',structure:{piersEnabled:false,barrierEnabled:true,barrierSides:'right',barrierOffset:.45}}});
   if(j)aux.push({op:'connectRoads',from:{roadId:`regional:${spec.id}-${String(j-1).padStart(2,'0')}`,end:'end'},to:{roadId:id,end:'start'}});first=last;
  }
  const before=main[(main.indexOf(start)-1+main.length)%main.length]!;
  aux.push({op:'connectRoads',from:{roadId:before.id,end:'end'},to:{roadId:`regional:${spec.id}-00`,end:'start'}},{op:'connectRoads',from:{roadId:`regional:${spec.id}-${String(count-1).padStart(2,'0')}`,end:'end'},to:{roadId:end.id,end:'start'}});
 }
 const full=main.flatMap((r,i)=>i?r.centerline.slice(1):r.centerline),total=polylineLength(full);
 for(const target of [{id:'entrance',name:'溪口驿站',s:65},{id:'summit',name:'分水岭观景台',s:+map.environment.metadata!.summitStation!},{id:'refuge',name:'茶岭休息区',s:total*.72}]){
  let station=0,score=Infinity,best:ReturnType<typeof sampleAt>|undefined,bestRoad=main[0]!,bestSide=1;
  for(const r of main){const length=polylineLength(r.centerline);if(Math.abs(station+length/2-target.s)<600&&!r.structure?.enclosure&&!r.structure?.piersEnabled){const q=sampleAt(r.centerline,length/2),a=sampleAt(r.centerline,Math.max(0,length/2-12)).point,b=sampleAt(r.centerline,Math.min(length,length/2+12)).point,grade=Math.abs((b.y??0)-(a.y??0))/24;
    const side=r.structure?.barrierSides==='right'?-1:1,x=q.point.x-q.tangent.z*12.2*side,z=q.point.z+q.tangent.x*12.2*side,cost=grade*180+Math.abs(terrain(x,z)-(q.point.y??0))*3+Math.abs(station+length/2-target.s)*.008;
    if(cost<score){score=cost;best=q;bestRoad=r;bestSide=side;}}
   station+=length;
  }
  const q=best??sampleAt(full,target.s),p={x:q.point.x-q.tangent.z*12.2*bestSide,y:q.point.y!,z:q.point.z+q.tangent.x*12.2*bestSide},yaw=Math.atan2(q.tangent.x,q.tangent.z);
  parking.push({op:'placeObject',properties:{id:'parking:'+target.id,prefabId:'parking',position:p,rotation:yaw,scale:{x:.6,y:1,z:.75},label:target.name}});
  parking.push({op:'createSign',id:'guide:'+target.id,roadId:bestRoad.id,station:25,direction:'forward',offset:5.1,properties:{type:'URBAN_DIRECTION',template:'single-post',size:'small',destinations:[{roadNameId:target.id,arrow:bestSide>0?'right':'left'}]}});
  if(target.id==='entrance'){parking.push({op:'modifyMap',properties:{},spawn:{position:p,rotation:Math.atan2(-q.tangent.x,-q.tangent.z)}});const x=p.x-q.tangent.z*bestSide*18,z=p.z+q.tangent.x*bestSide*18;parking.push({op:'placeObject',properties:{id:'entrance:lodge',prefabId:'garage',position:{x,y:terrain(x,z),z},rotation:yaw,scale:{x:.45,y:.7,z:.5},color:'#b6ad8b'}});}
 }
 for(const [i,r] of main.entries()){
  const length=polylineLength(r.centerline);
  if(r.corridorSection==='TUNNEL')continue;
  if(i%2===0)for(const direction of ['forward','reverse'] as const)landscape.push({op:'createSign',id:r.id+':speed:'+direction,roadId:r.id,station:direction==='forward'?28:length-28,direction,offset:direction==='forward'?5.4:-5.4,properties:{type:'SPEED_LIMIT',template:'speed-limit',size:'small',speedLimitKmh:r.speedLimit,destinations:[]}});
  const a=sampleAt(r.centerline,length*.15),b=sampleAt(r.centerline,length*.85),turn=a.tangent.x*b.tangent.z-a.tangent.z*b.tangent.x;
  if(Math.abs(turn)>.45)for(const direction of ['forward','reverse'] as const){landscape.push({op:'createSign',id:r.id+':bend:'+direction,roadId:r.id,station:length*.6,direction,offset:direction==='forward'?5.5:-5.5,properties:{type:'CHEVRON',template:'chevron',size:'small',chevronDirection:(turn>0)===(direction==='forward')?'right':'left',destinations:[]}});}
 }
 for(const r of main){const length=polylineLength(r.centerline);if(r.corridorSection==='TUNNEL'||r.corridorSection==='BRIDGE')continue;
  for(const side of ['left','right'] as const)for(const row of [0,1])landscape.push({op:'brushObjects',brush:{mode:'LINE',type:'tree',roadId:r.id,stationStart:15,stationEnd:length-15,spacing:row?21:15,side,lateralOffset:row?26:8,heightMode:'GROUND',orientation:'ABSOLUTE',scale:1.2,seed:1013+r.id.length+main.indexOf(r)*71+row*19+(side==='left'?1:0),randomPositionJitter:row?9:3,randomRotationJitter:3.1,randomScaleJitter:.35,autoAdjust:'SKIP',minDistanceToObject:5,limit:100}});
 }
 for(const x of [-2200,-1400,-600,300,1200,2100])for(const z of [-1800,-1000,-200,600]){const y=terrain(x,z);if(y<90||y>850)continue;landscape.push({op:'brushObjects',brush:{mode:'AREA',type:'tree',bbox:{minX:x-150,maxX:x+150,minZ:z-120,maxZ:z+120},density:.0008,seed:914+x*9-z,heightMode:'GROUND',orientation:'ABSOLUTE',scale:1.5,randomScaleJitter:.3,randomRotationJitter:3.1,autoAdjust:'SKIP',minDistanceToObject:6,limit:100}});}
 return[['02-old-roads-and-forest-tracks',aux],['03-natural-terraces',parking],['04-mixed-mountain-forest',landscape]];
}
export function mountainRoadFinishDetails(map:CityMapData):EditorCommand[]{
 const sampler=regionalTerrainSampler(map),operations:EditorCommand[]=[];
 const treeBase=(x:number,z:number)=>sampler.surfaceAt(x,z).height-.12;
 for(const o of map.objects)if(o.prefabId==='tree'){
  let hash=0;for(const c of o.id)hash=(Math.imul(hash,31)+c.charCodeAt(0))>>>0;
  const y=treeBase(o.position.x,o.position.z),kind=y>620&&hash%3!==0?'conifer':hash%5?'broadleaf':'conifer';
  operations.push({op:'modifyObject',id:o.id,properties:{position:{...o.position,y},treeKind:kind,color:['#a4b28f','#91a17e','#b9ba94','#acb09a','#8b9d78'][hash%5]}});
 }
 return operations;
}
export function finalizeMountainRoad(map:CityMapData):void{
 if(map.environment.metadata?.infrastructureRevision==='1')return;
 const main=mainRoads(map),full=main.flatMap((r,i)=>i?r.centerline.slice(1):r.centerline);
 map.roadLinks=main.map((r,i)=>({id:`join:main-${i}`,from:{roadId:r.id,end:'end'},to:{roadId:main[(i+1)%main.length]!.id,end:'start'}}));
 for(const id of ['old-pass','forest-track']){const roads=branchRoads(map,id);for(let i=1;i<roads.length;i++)map.roadLinks.push({id:`join:${id}:${i}`,from:{roadId:roads[i-1]!.id,end:'end'},to:{roadId:roads[i]!.id,end:'start'}});
  const first=roads[0]!,last=roads.at(-1)!,previous=main.find(r=>equal(r.centerline.at(-1)!,first.centerline[0]!))!,next=main.find(r=>equal(r.centerline[0]!,last.centerline.at(-1)!))!;
  map.roadLinks.push({id:`join:${id}:entry`,from:{roadId:previous.id,end:'end'},to:{roadId:first.id,end:'start'}},{id:`join:${id}:exit`,from:{roadId:last.id,end:'end'},to:{roadId:next.id,end:'start'}});
 }
 map.environment.landmarks=map.objects.filter(o=>o.prefabId==='parking').map(o=>{const nearest=main.reduce((a,b)=>{const d=(r:CityRoad)=>Math.min(...r.centerline.map(p=>Math.hypot(p.x-o.position.x,p.z-o.position.z)));return d(a)<d(b)?a:b;});return{id:o.id,name:o.label!,position:o.position,roadIds:[nearest.id]};});
 map.regional!.routes=[{id:'X028',number:'X028',name:'岚岭盘山公路',lanes:2,speed:30,terrain:'mountain',roadIds:main.map(r=>r.id),centerline:full,connectedRoutes:['old-pass','forest-track']},...['old-pass','forest-track'].map(id=>{const roads=branchRoads(map,id);return{id,name:map.roadNames![id]!.primaryText,lanes:2,speed:15,terrain:'mountain-track',roadIds:roads.map(r=>r.id),centerline:roads.flatMap((r,i)=>i?r.centerline.slice(1):r.centerline),connectedRoutes:['X028']};})];
 map.regional!.structures=main.filter(r=>r.structure?.piersEnabled||r.structure?.enclosure?.kind==='tunnel').map(r=>({id:'structure:'+r.id,name:r.structure?.piersEnabled?'溪沟桥':'山脊短隧',kind:r.structure?.piersEnabled?'bridge':'tunnel',center:sampleAt(r.centerline,polylineLength(r.centerline)/2).point,roadIds:[r.id],radius:30,routes:['X028'],form:r.corridorSection!,reference:'terrain-first-v2'}));
 const paths=map.roads.flatMap(r=>r.centerline);map.environment.metadata!.totalRoadLengthMetres=String(map.roads.reduce((d,r)=>d+polylineLength(r.centerline),0));map.environment.metadata!.maximumGrade=String(Math.max(...map.roads.map(r=>metrics(r.centerline).maxGrade)));map.environment.metadata!.minimumElevation=String(Math.min(...paths.map(p=>p.y!)));map.environment.metadata!.maximumElevation=String(Math.max(...paths.map(p=>p.y!)));map.version=Math.max(2,map.version);
}
