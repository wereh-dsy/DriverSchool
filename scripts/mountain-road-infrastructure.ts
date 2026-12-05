import type {CityMapData, CityPoint, CityRoad} from '../src/world/city/CityMapData';
import {createRoad, connectRoads, placePrefab} from '../src/world/city/MapAPI';
import {polylineLength, sampleAt} from '../src/world/city/geometry';
import {roadCrossfallAt} from '../src/world/city/RoadCrossfall';
import {mountainReliefHeight} from '../src/world/regional/MountainRelief';
import {regionalTerrainSampler} from '../src/world/regional/RegionalTerrain';
import {RoadClearance} from '../src/world/city/RoadClearance';
import {alignMountainRoad} from './mountain-road-alignment';
import {fairPath} from './mountain-road-v2-recipe';

const routes = [
  {id:'creek-link', name:'溪谷碎石联络道', from:5, to:66, via:{x:-1340,z:1100}, surface:'compact-gravel'},
  {id:'south-slope', name:'南坡水泥便道', from:56, to:70, via:{x:-200,z:1340}, surface:'concrete'},
  {id:'foothill-view', name:'山脚观景支线', from:2, to:undefined, via:{x:-1240,z:1570}, terminus:{x:-1420,z:1635}, surface:'compact-gravel'},
] as const;

export function extendMountainRoad(map:CityMapData):void {
  if(map.environment.metadata?.infrastructureRevision==='1'){
    removeMountainTrackBarriers(map);
    return;
  }
  const profile=map.regional!.terrainProfile!;
  const terrain=(x:number,z:number)=>mountainReliefHeight(profile,x,z);
  const main=map.roads.filter(road=>road.id.startsWith('regional:mountain-'));
  for(const spec of routes){
    const start=main[spec.from]!,end=spec.to===undefined?undefined:main[spec.to]!,previous=main[(spec.from+main.length-1)%main.length]!;
    const a=start.centerline[0]!;
    const target='terminus' in spec?spec.terminus:end!.centerline[0]!;
    const b=end?end.centerline[0]!:{...target,y:terrain(target.x,target.z)};
    const raw=alignMountainRoad(terrain,[a,spec.via,b],.155,map.roads.flatMap(road=>road.centerline));
    raw[0]={...a};raw[raw.length-1]={...b};
    const points=fairPath(raw,false,18,.155);
    points[0]={...a};points[points.length-1]={...b};
    fitMouth(points,start,false);
    if(end)fitMouth(points,end,true);
    else{
      let remaining=0;
      for(let i=points.length-2;i>=0;i--){
        const p=points[i]!,next=points[i+1]!;
        remaining+=Math.hypot(p.x-next.x,p.z-next.z);
        if(remaining>=36)break;
        const weight=Math.max(0,(remaining-10)/26);
        p.y=b.y!+(p.y!-b.y!)*weight*weight*(3-2*weight);
      }
    }
    limitGrades(points);
    const length=polylineLength(points),count=Math.ceil(length/145),parts:CityRoad[]=[];
    (map.roadNames??={})[spec.id]={primaryText:spec.name,kind:'urban'};
    for(let i=0;i<count;i++){
      const first=Math.round(i*(points.length-1)/count),last=Math.round((i+1)*(points.length-1)/count);
      const road=createRoad(map,{id:`regional:${spec.id}-${String(i).padStart(2,'0')}`,styleId:'urban_local_2',type:'urban_2lane',
        centerline:points.slice(first,last+1),groupId:spec.id,roadClass:'local',roadNameId:spec.id,displayName:spec.name,
        crossSection:'shouldered',curve:'polyline',pavementSurface:'ribbon',surfaceMaterial:spec.surface,laneCount:2,laneWidth:2.15,
        shoulders:{left:.15,right:.15},speedLimit:20,travelDirection:'two-way',elevationMode:'custom',sidewalk:{enabled:false,width:1},
        curb:false,markings:false,streetlights:false,corridorSection:'MOUNTAIN',structure:{piersEnabled:false,barrierEnabled:true,barrierSides:'both',barrierOffset:.4}});
      if(i)connectRoads(map,{roadId:parts[i-1]!.id,end:'end'},{roadId:road.id,end:'start'});
      parts.push(road);
    }
    connectRoads(map,{roadId:previous.id,end:'end'},{roadId:parts[0]!.id,end:'start'});
    if(end)connectRoads(map,{roadId:parts.at(-1)!.id,end:'end'},{roadId:end.id,end:'start'});
    else{
      const {tangent}=sampleAt(points,length),position={x:b.x+tangent.x*6,y:b.y,z:b.z+tangent.z*6};
      const parking=placePrefab(map,{id:'parking:foothill-view',prefabId:'parking',position,
        rotation:Math.atan2(tangent.x,tangent.z),scale:{x:.65,y:1,z:.75},label:'青石坡观景点'});
      (map.environment.landmarks??=[]).push({id:parking.id,name:parking.label!,position,roadIds:[parts.at(-1)!.id]});
    }
    map.regional!.routes.push({id:spec.id,name:spec.name,lanes:2,speed:20,terrain:'mountain-track',roadIds:parts.map(road=>road.id),centerline:points,connectedRoutes:['X028']});
    map.regional!.routes.find(route=>route.id==='X028')!.connectedRoutes.push(spec.id);
  }
  for(const road of map.roads){
    const structure=road.structure;
    if(!structure?.barrierEnabled||!road.shoulders)continue;
    // Keep the authored rail line. Extend support beneath the gap on both sides
    // so different guardrail assignments cannot break the linked road ribbon.
    const reserve=structure.barrierOffset??0;
    const extension=Math.max(0,reserve-.14);
    road.shoulders={left:road.shoulders.left+extension,right:road.shoulders.right+extension};
    structure.barrierOffset=reserve-extension;
    if(structure.enclosure){
      const width=(structure.enclosure.wallOffset??reserve)-extension;
      structure.enclosure.wallOffset=structure.enclosure.kind==='cutting'?Math.max(3,width):Math.max(.2,width);
    }
  }
  map.environment.metadata={...map.environment.metadata,infrastructureRevision:'1',
    totalRoadLengthMetres:String(map.roads.reduce((sum,road)=>sum+polylineLength(road.centerline),0))};
  map.version=Math.max(4,map.version);
  const clearance=new RoadClearance(map),sampler=regionalTerrainSampler(map);
  const groups=new Set<string>(routes.map(route=>route.id));
  const addedRoads=new Set(map.roads.filter(road=>groups.has(road.groupId??'')).map(road=>road.id));
  const parking=map.objects.find(object=>object.id==='parking:foothill-view')!;
  const {x:padX,z:padZ}=parking.position;
  map.objects=map.objects.filter(object=>{
    if(object.prefabId!=='tree')return true;
    const {x,z}=object.position;
    if(Math.hypot(x-padX,z-padZ)<14||clearance.roadAt(object.position,.55,-Infinity,Infinity,undefined,id=>addedRoads.has(id)))return false;
    object.position.y=sampler.surfaceAt(x,z).height-.12;
    return true;
  });
  removeMountainTrackBarriers(map);
}

/** Remove track barriers after the support-width migration, preserving pavement. */
export function removeMountainTrackBarriers(map:CityMapData):void {
  const groups=new Set<string>(['old-pass','forest-track',...routes.map(route=>route.id)]);
  for(const road of map.roads){
    if(groups.has(road.groupId??''))road.structure={...road.structure,barrierEnabled:false};
  }
  map.version=Math.max(6,map.version);
}

/** Carry the host grade and bank into the first metres of the fork. */
function fitMouth(points:CityPoint[],host:CityRoad,reverse:boolean):void {
  const a=host.centerline[0]!,t=sampleAt(host.centerline,.1).tangent,bank=roadCrossfallAt(host,0);
  const ordered=reverse?[...points].reverse():points;
  let distance=0;
  for(let i=1;i<ordered.length;i++){
    const p=ordered[i]!,previous=ordered[i-1]!;
    distance+=Math.hypot(p.x-previous.x,p.z-previous.z);
    if(distance>=45)break;
    const u=Math.max(0,(distance-5)/40),weight=1-u*u*(3-2*u);
    const dx=p.x-a.x,dz=p.z-a.z;
    const level=a.y!+(dx*t.x+dz*t.z)*(t.y??0)+(-dx*t.z+dz*t.x)*bank;
    p.y=p.y!+(level-p.y!)*weight;
  }
}

/** Bound the grade after fitting the mouths, while preserving both endpoint datums. */
function limitGrades(points:CityPoint[]):void {
  const lengths=points.slice(1).map((p,i)=>Math.hypot(p.x-points[i]!.x,p.z-points[i]!.z));
  const slopes=lengths.map((length,i)=>(points[i+1]!.y!-points[i]!.y!)/length);
  const rise=points.at(-1)!.y!-points[0]!.y!;
  const grade=(slope:number,offset:number)=>Math.max(-.18,Math.min(.18,slope+offset));
  let low=-1,high=1;
  for(let i=0;i<48;i++){
    const mid=(low+high)/2;
    const total=slopes.reduce((sum,slope,index)=>sum+lengths[index]!*grade(slope,mid),0);
    if(total>rise)high=mid;else low=mid;
  }
  const offset=(low+high)/2;
  for(let i=1;i<points.length-1;i++)points[i]!.y=points[i-1]!.y!+lengths[i-1]!*grade(slopes[i-1]!,offset);
}
