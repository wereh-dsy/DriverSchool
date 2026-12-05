import type { RoadIntersectionData, RoadNetworkData, RoadSegmentData } from '../navigation/RoadNetwork';
import type { Point3 } from './SpecialTypes';
import { SPECIAL_AREAS, SPECIAL_ROADS } from './SpecialMapData';
import { specialTerrainHeight } from './SpecialTerrain';

interface AuthoredJunction {position:Point3; roads:string[]}
const junctions:AuthoredJunction[]=[];
for(const z of [90,-70,-250])for(const x of [-190,-140,0,140,190]) {
  const column=x===-190?'west-loop':x===190?'east-loop':x===0?(z===90?'b-street':z===-250?'e-mixed':'b-street'):
    x===140?(z===90?'c-approach-s':z===-250?'f-entry':'c-works'):(z===90?'a-narrow':z===-250?'d-escape':'a-narrow');
  const roads=[`link-${z}`,column];
  if(z===-70&&x===-140)roads.push('a-blind','d-alley');
  if(z===90&&x===-140)roads.push('a-blind');
  if(z===-70&&x===0)roads.push('e-mixed');
  if(z===-70&&x===140)roads.push('f-entry');
  junctions.push({position:{x,y:0,z},roads});
}
junctions.push({position:{x:0,y:0,z:-170},roads:['e-mixed','e-cross']},
  {position:{x:0,y:0,z:-2},roads:['b-street','b-cross']},
  {position:{x:-85,y:0,z:-70},roads:['e-west-return','link--70']},
  {position:{x:85,y:0,z:-70},roads:['e-east-return','link--70']},
  {position:{x:-140,y:0,z:60},roads:['a-narrow','a-bay-south']},
  {position:{x:-141,y:.1,z:30},roads:['a-narrow','a-bay-south']},
  {position:{x:-145,y:.5,z:-15},roads:['a-narrow','a-bay-north']},
  {position:{x:-140,y:0,z:-57},roads:['a-narrow','a-bay-north']},
  {position:{x:-140,y:0,z:-178},roads:['d-alley','d-court']},
  {position:{x:-140,y:0,z:-198},roads:['d-alley','d-court']},
  {position:{x:-164,y:0,z:-250},roads:['d-escape','link--250']},
  {position:{x:-140,y:0,z:-182},roads:['d-alley','d-escape']},
  {position:{x:-140,y:0,z:-160},roads:['d-alley','d-escape-short']},
  {position:{x:-153,y:0,z:-170},roads:['d-escape','d-escape-short']},
  {position:{x:140,y:0,z:-140},roads:['f-entry','f-garage']});

/** Explicit junction membership splits logical roads; projected crossings alone never link layers. */
export function createSpecialRoadNetwork():RoadNetworkData {
  const segments:RoadSegmentData[]=[];
  for(const road of SPECIAL_ROADS) {
    const distances=[0];for(let i=1;i<road.points.length;i++)distances.push(distances[i-1]!+Math.hypot(road.points[i]!.x-road.points[i-1]!.x,road.points[i]!.z-road.points[i-1]!.z));
    const length=distances[distances.length-1]!,cuts=[0,length];
    for(const junction of junctions)if(junction.roads.includes(road.id)) {
      for(let i=1;i<road.points.length;i++) {
        const a=road.points[i-1]!,b=road.points[i]!,dx=b.x-a.x,dz=b.z-a.z,span=distances[i]!-distances[i-1]!;
        const t=Math.max(0,Math.min(1,((junction.position.x-a.x)*dx+(junction.position.z-a.z)*dz)/(span*span)));
        if(Math.hypot(a.x+dx*t-junction.position.x,a.z+dz*t-junction.position.z)<.05)cuts.push(distances[i-1]!+span*t);
      }
    }
    cuts.sort((a,b)=>a-b);const unique=cuts.filter((v,i)=>i===0||v-cuts[i-1]!>.05);
    const at=(distance:number):Point3=>{
      for(let i=1;i<distances.length;i++)if(distance<=distances[i]!+.001){const a=road.points[i-1]!,b=road.points[i]!,t=(distance-distances[i-1]!)/(distances[i]!-distances[i-1]!);return{x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t};}
      return road.points[road.points.length-1]!;
    };
    for(let i=1;i<unique.length;i++) {
      const start=unique[i-1]!,end=unique[i]!;
      const authored=[at(start),...road.points.filter((_,j)=>distances[j]!>start+.01&&distances[j]!<end-.01),at(end)];
      const centerline:Point3[]=[];
      for(let j=1;j<authored.length;j++){
        const a=authored[j-1]!,b=authored[j]!,steps=Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)/2);
        for(let k=0;k<steps;k++){const t=k/steps,x=a.x+(b.x-a.x)*t,z=a.z+(b.z-a.z)*t;centerline.push({x,y:specialTerrainHeight(x,z),z});}
      }
      const last=authored[authored.length-1]!;centerline.push({...last,y:specialTerrainHeight(last.x,last.z)});
      segments.push({id:unique.length===2?road.id:`${road.id}:${i-1}`,name:road.name,centerline,width:road.width,length:end-start,
        laneCountPerDirection:1,laneWidth:road.width<5.5?road.width:road.width/2,sharedCarriageway:road.width<5.5,
        travelDirection:'two-way',speedLimit:30,roadType:'urban',markingsAvailable:road.markings??false});
    }
  }
  const intersections:RoadIntersectionData[]=[],connections:NonNullable<RoadNetworkData['routing']>['connections'][number][]=[];
  const endpoints=new Map<string,{segment:RoadSegmentData;end:'start'|'end';point:Point3;neighbor:Point3}[]>();
  for(const segment of segments)for(const end of ['start','end'] as const) {
    const points=segment.centerline,point=points[end==='start'?0:points.length-1]! as Point3,neighbor=points[end==='start'?1:points.length-2]! as Point3;
    const key=`${point.x.toFixed(2)}:${point.y.toFixed(2)}:${point.z.toFixed(2)}`,group=endpoints.get(key)??[];
    group.push({segment,end,point,neighbor});endpoints.set(key,group);
  }
  for(const [key,group]of endpoints)if(group.length>1) {
    const center=group[0]!.point;
    intersections.push({id:`special-junction:${key}`,center,halfExtentX:4,halfExtentZ:4,arms:group.map(e=>{
      const dx=e.neighbor.x-center.x,dz=e.neighbor.z-center.z,length=Math.hypot(dx,dz);
      return{segmentId:e.segment.id,outward:{x:dx/length,z:dz/length},approachYawRadians:Math.atan2(dx,dz),approachLaneCount:1};
    })});
    for(const from of group)for(const to of group)if(from!==to)connections.push({fromRoadId:from.segment.id,fromEnd:from.end,toRoadId:to.segment.id,toEnd:to.end});
  }
  return{mapId:'special-driving-conditions',bounds:{minimumX:-215,maximumX:215,minimumZ:-270,maximumZ:110},segments,intersections,
    routing:{connections,places:SPECIAL_AREAS.map(a=>({id:a.id,name:`${a.id} ${a.name}`,position:{x:a.x,y:0,z:a.z},roadIds:segments.filter(s=>s.id.startsWith(a.id.toLowerCase()+'-')).map(s=>s.id),kind:'landmark'}))},
    mapAnnotations:SPECIAL_AREAS.map(a=>({id:a.id,kind:'direction',position:{x:a.x,z:a.z},label:`${a.id} ${a.name}`}))};
}
