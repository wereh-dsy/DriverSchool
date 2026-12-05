import type {CityMapData,CityPoint,CityRoad} from '../src/world/city/CityMapData';
import {sampleAt} from '../src/world/city/geometry';
import {roadCrossfallAt} from '../src/world/city/RoadCrossfall';
import {invalidateRoadEdgeChains,roadEdgeChains} from '../src/world/city/RoadEdgeChain';

const ease=(x:number)=>{x=Math.max(0,Math.min(1,x));return x*x*x*(10+x*(-15+6*x));};
const key=(p:CityPoint)=>`${p.x},${p.z}`;
function path(roads:CityRoad[]){return roads.flatMap((r,i)=>i?r.centerline.slice(1):r.centerline);}
function stations(points:CityPoint[]){const result=[0];for(let i=1;i<points.length;i++)result.push(result[i-1]!+Math.hypot(points[i]!.x-points[i-1]!.x,points[i]!.z-points[i-1]!.z));return result;}
function smoothHeight(points:CityPoint[],closed:boolean):number[]{
 const along=stations(points),length=along.at(-1)!,sigma=20;
 const value=(s:number)=>{
  if(closed)s=(s%length+length)%length;
  if(s<0)return points[0]!.y!+s*(points[1]!.y!-points[0]!.y!)/(along[1]!||1);
  if(s>length)return points.at(-1)!.y!+(s-length)*(points.at(-1)!.y!-points.at(-2)!.y!)/(length-along.at(-2)!);
  let lo=1,hi=points.length-1;while(lo<hi){const mid=(lo+hi)>>1;if(along[mid]!<s)lo=mid+1;else hi=mid;}
  const t=(s-along[lo-1]!)/(along[lo]!-along[lo-1]!);return points[lo-1]!.y!+(points[lo]!.y!-points[lo-1]!.y!)*t;
 };
 const result=along.map(s=>{let sum=0,weight=0;for(let k=-40;k<=40;k++){const d=k*2,w=Math.exp(-d*d/(2*sigma*sigma));sum+=value(s+d)*w;weight+=w;}return sum/weight;});
 if(closed)result[result.length-1]=result[0]!;
 return result;
}
function write(roads:CityRoad[],heights:number[]){let start=0;for(const road of roads){road.centerline.forEach((p,i)=>p.y=heights[start+i]!);start+=road.centerline.length-1;}}

/** Offline correction of the authored map; no suspension or per-frame filter. */
export function repairMountainRoadContactData(map:CityMapData):void{
 if(map.environment.metadata?.contactSurfaceRevision==='1')return;
 const main=map.roads.filter(r=>r.id.startsWith('regional:mountain-'));
 const oldPaths=new Map(map.roads.map(r=>[r.id,r.centerline.map(p=>({...p}))]));
 const oldMain=path(main).map(p=>({...p})),mainPoints=path(main),heights=smoothHeight(mainPoints,true);
 const mainAlong=stations(mainPoints),mainLength=mainAlong.at(-1)!;
 const parkingStations=map.objects.filter(o=>o.prefabId==='parking').map(o=>nearestStation(oldMain,o.position));
 const banks=mainPoints.map((_,i)=>{let start=0;for(const road of main){const length=road.centerline.length-1;if(i<=start+length)return roadCrossfallAt(road,mainAlong[i]!-mainAlong[start]!);start+=length;}return 0;});
 for(const station of parkingStations){
  const level=sampleAt(mainPoints.map((p,i)=>({...p,y:heights[i]!})),station).point.y!;
  for(let i=0;i<heights.length;i++){const d=Math.abs(mainAlong[i]!-station),distance=Math.min(d,mainLength-d),w=1-ease((distance-12)/100);heights[i]=heights[i]!+(level-heights[i]!)*w;banks[i]=banks[i]!*(1-w);}
 }
 for(let pass=0;pass<3;pass++)for(const direction of [1,-1])for(let k=1;k<banks.length;k++){const i=direction===1?k:banks.length-1-k,j=i-direction,limit=.0007*Math.abs(mainAlong[i]!-mainAlong[j]!);banks[i]=Math.max(banks[j]!-limit,Math.min(banks[j]!+limit,banks[i]!));}
 let mainStart=0;for(const road of main){road.crossfall=road.centerline.map((_,i)=>({station:mainAlong[mainStart+i]!-mainAlong[mainStart]!,slope:banks[mainStart+i]!}));mainStart+=road.centerline.length-1;}
 write(main,heights);invalidateRoadEdgeChains(map);
 const joins=new Map<string,CityPoint>();for(const road of main)for(const p of [road.centerline[0]!,road.centerline.at(-1)!])joins.set(key(p),p);
 const chain=roadEdgeChains(map);
 const hostPlane=(p:CityPoint)=>{
  const host=main.find(r=>key(r.centerline[0]!)===key(p))!,centre=chain.edge(host,0),right=chain.edge(host,1),a=centre[0]!,b=centre[1]!,dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz),grade=(b.y!-a.y!)/length,bank=roadCrossfallAt(host,0);
  return{y:joins.get(key(p))!.y!,x:p.x,z:p.z,gx:grade*dx/length+bank*(right[0]!.x-a.x),gz:grade*dz/length+bank*(right[0]!.z-a.z)};
 };
 for(const group of ['old-pass','forest-track']){
  const roads=map.roads.filter(r=>r.groupId===group),points=path(roads),along=stations(points),length=along.at(-1)!,smooth=smoothHeight(points,false),a=hostPlane(points[0]!),b=hostPlane(points.at(-1)!);
  const startDelta=a.y-smooth[0]!,endDelta=b.y-smooth.at(-1)!;
  const banks:number[]=[];
  for(let i=0;i<points.length;i++){
   const s=along[i]!,u=s/length;smooth[i]=smooth[i]!+startDelta*(1-u)+endDelta*u;
   const prev=points[Math.max(0,i-1)]!,next=points[Math.min(points.length-1,i+1)]!,dx=next.x-prev.x,dz=next.z-prev.z,l=Math.hypot(dx,dz);
   banks.push(Math.max(-.06,Math.min(.06,(-a.gx*dz+a.gz*dx)/l*(1-ease(s/150))+(-b.gx*dz+b.gz*dx)/l*(1-ease((length-s)/150)))));
  }
  // Blend slopes at mouths, then integrate. Blending absolute elevations can
  // overshoot the grade even when both input profiles are individually safe.
  const grades:number[]=[],weights:number[]=[];
  for(let i=1;i<points.length;i++){
   const p=points[i-1]!,q=points[i]!,d=along[i]!-along[i-1]!,s=(along[i]!+along[i-1]!)/2,wa=1-ease((s-8)/100),wb=1-ease((length-s-8)/100),g=(smooth[i]!-smooth[i-1]!)/d;
   grades.push(g*(1-wa-wb)+(a.gx*(q.x-p.x)+a.gz*(q.z-p.z))/d*wa+(b.gx*(q.x-p.x)+b.gz*(q.z-p.z))/d*wb);weights.push((1-wa)*(1-wb));
  }
  const grade=(i:number,offset:number)=>Math.max(-.18,Math.min(.18,grades[i]!+offset*weights[i]!));
  let low=-1,high=1;for(let pass=0;pass<48;pass++){const offset=(low+high)/2,total=grades.reduce((sum,_,i)=>sum+grade(i,offset)*(along[i+1]!-along[i]!),0);if(total<b.y-a.y)low=offset;else high=offset;}
  smooth[0]=a.y;for(let i=1;i<points.length;i++)smooth[i]=smooth[i-1]!+grade(i-1,(low+high)/2)*(along[i]!-along[i-1]!);smooth[smooth.length-1]=b.y;write(roads,smooth);
  for(let pass=0;pass<3;pass++)for(const direction of [1,-1])for(let k=1;k<banks.length;k++){const i=direction===1?k:banks.length-1-k,j=i-direction,limit=.0007*Math.abs(along[i]!-along[j]!);banks[i]=Math.max(banks[j]!-limit,Math.min(banks[j]!+limit,banks[i]!));}
  let start=0;
  for(const road of roads){road.crossfall=road.centerline.map((_,i)=>({station:along[start+i]!-along[start]!,slope:banks[start+i]!}));start+=road.centerline.length-1;}
 }
 invalidateRoadEdgeChains(map);
 // Re-anchor only authored items whose supporting road changed height.
 for(const sign of map.signs??[]){const road=map.roads.find(r=>r.id===sign.roadId)!,old=oldPaths.get(road.id)!;const s=sign.stationMetres??nearestStation(old,sign.position);sign.position.y=(sign.position.y??0)+sampleAt(road.centerline,s).point.y!-sampleAt(old,s).point.y!;}
 for(const object of map.objects)if(object.prefabId==='parking'){
  const s=nearestStation(oldMain,object.position),before=sampleAt(oldMain,s).point.y!,after=sampleAt(path(main),s).point.y!;object.position.y=(object.position.y??0)+after-before;
 }
 const spawn=map.environment.spawnPoints[0]!,parking=map.objects.find(o=>o.id==='parking:entrance');if(parking)spawn.position.y=parking.position.y;
 map.environment.metadata={...map.environment.metadata,contactSurfaceRevision:'1'};
 map.version=Math.max(map.version,3);
}
function nearestStation(points:CityPoint[],p:CityPoint):number{let along=0,best=Infinity,result=0;for(let i=1;i<points.length;i++){const a=points[i-1]!,b=points[i]!,dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz),t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.z-a.z)*dz)/(length*length))),d=Math.hypot(p.x-a.x-t*dx,p.z-a.z-t*dz);if(d<best){best=d;result=along+t*length;}along+=length;}return result;}
