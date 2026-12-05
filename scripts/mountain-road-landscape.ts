import type {CityMapData, CityObject, CityPoint} from '../src/world/city/CityMapData';
import {placePrefab} from '../src/world/city/MapAPI';
import {polylineLength,sampleAt} from '../src/world/city/geometry';
import {RoadClearance} from '../src/world/city/RoadClearance';
import {regionalTerrainSampler} from '../src/world/regional/RegionalTerrain';

const broadleaf=['#a6b58a','#c4c692','#9ca98d','#c0b893','#aebd9b'];
const conifers=['#9eaeaa','#a4b29e','#849c8e','#adba9f'];
const slate=['#767d7c','#87908b','#959387','#bbb4a0','#a4a5a1'];
const distance=(a:CityPoint,b:CityPoint)=>Math.hypot(a.x-b.x,a.z-b.z);

/** Deterministic scenery, authored through the same prefab and clearance APIs as the map. */
export function detailMountainLandscape(map:CityMapData):void {
  const revision=map.environment.metadata?.landscapeRevision;
  if(revision==='2')return;
  let seed=0x189507;
  const random=()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296;};
  const choose=(palette:string[])=>palette[Math.floor(random()*palette.length)]!;
  const terrain=regionalTerrainSampler(map),clearance=new RoadClearance(map);
  const pads=map.objects.filter(object=>object.prefabId==='parking');
  const occupied=(position:CityPoint,margin:number)=>map.objects.some(object=>object.prefabId!=='parking'&&distance(object.position,position)<margin)
    ||(map.signs??[]).some(sign=>distance(sign.position,position)<margin);
  const roadFree=(position:CityPoint,margin:number)=>!clearance.roadAt(position,margin);
  const inBounds=(p:CityPoint)=>p.x>map.bounds.minX+20&&p.x<map.bounds.maxX-20&&p.z>map.bounds.minZ+20&&p.z<map.bounds.maxZ-20;
  const plant=(object:Omit<CityObject,'id'>,id:string)=>placePrefab(map,{...object,id:`scenic:${id}`});

  const spur=map.regional?.routes.find(route=>route.id==='foothill-view');
  const overlook=pads.find(pad=>pad.id==='parking:foothill-view');
  if(spur&&overlook){
    const {tangent}=sampleAt(spur.centerline,polylineLength(spur.centerline));
    const groundAt=(along:number,side:number)=>{
      const x=overlook.position.x+tangent.x*along-tangent.z*side,z=overlook.position.z+tangent.z*along+tangent.x*side;
      return{x,z,y:terrain.surfaceAt(x,z).height-.15};
    };
    let index=0;
    // Leave the center of the view open and frame it with two uneven groves.
    for(const side of [-1,1]) for(const [along,across] of [[-27,13],[-13,22],[-5,29],[6,20],[13,31],[26,25],[36,34],[43,24],[48,38],[55,30],[60,44],[73,41]] as const){
      const position=groundAt(along+random()*3,side*(across+random()*4));
      const scale=.78+random()*.64,treeKind=random()<.25?'conifer':'broadleaf';
      if(!inBounds(position)||!roadFree(position,5)||occupied(position,4.5))continue;
      plant({prefabId:'tree',position,rotation:random()*Math.PI*2,scale:{x:scale,y:scale*1.07,z:scale},treeKind,
        color:choose(treeKind==='conifer'?conifers:broadleaf)},`overlook-tree-${index++}`);
    }
    index=0;
    for(const [along,side] of [[-16,12],[-12,-14],[-4,15],[-3,-14],[9,14],[14,-11],[21,-19]] as const){
      const position=groundAt(along,side);
      if(!roadFree(position,2.2)||occupied(position,3.1))continue;
      const scale=.65+random()*.68;
      plant({prefabId:'mountain_rock',position,rotation:random()*Math.PI,scale:{x:scale,y:scale*.8,z:scale},color:choose(slate)},`overlook-rock-${index++}`);
    }
  }
  map.environment.metadata={...map.environment.metadata,landscapeRevision:'2'};
  map.version=Math.max(map.version,5);
  if(revision==='1')return;
  for(const tree of map.objects)if(tree.prefabId==='tree'){
    tree.color=choose(tree.treeKind==='conifer'?conifers:broadleaf);
  }

  for(const pad of pads){
    if(pad.id==='parking:entrance')continue;
    const candidates:CityPoint[]=[];
    for(const radius of [14,16,18])for(let i=0;i<16;i++){
      const angle=i*Math.PI/8,x=pad.position.x+radius*Math.cos(angle),z=pad.position.z+radius*Math.sin(angle);
      const ground=terrain.surfaceAt(x,z);
      const p={x,y:ground.height,z};
      if(Math.hypot(ground.gx,ground.gz)<.32&&Math.abs(p.y-pad.position.y!)<2&&roadFree(p,4.25)&&!occupied(p,3.7))candidates.push(p);
    }
    candidates.sort((a,b)=>Math.abs(a.y!-pad.position.y!)-Math.abs(b.y!-pad.position.y!)+.035*(distance(a,pad.position)-distance(b,pad.position)));
    const p=candidates[0];
    if(!p)continue;
    const base=Math.min(p.y!,...[-2.25,2.25].flatMap(dx=>[-1.75,1.75].map(dz=>terrain.surfaceAt(p.x+dx,p.z+dz).height)));
    placePrefab(map,{id:`scenic:pavilion:${pad.id}`,prefabId:'mountain_pavilion',position:{...p,y:base-.05},rotation:0,scale:{x:.84,y:1,z:.84}});
  }

  let rocks=0,trees=0;
  for(const road of map.roads){
    if(road.corridorSection==='BRIDGE'||road.corridorSection==='TUNNEL')continue;
    const length=polylineLength(road.centerline);
    for(let station=24+random()*14;station<length-14;station+=34+random()*35){
      const {point,tangent}=sampleAt(road.centerline,station);
      if(pads.some(pad=>distance(pad.position,point)<33))continue;
      const right=terrain.surfaceAt(point.x-tangent.z*13,point.z+tangent.x*13).height;
      const left=terrain.surfaceAt(point.x+tangent.z*13,point.z-tangent.x*13).height;
      const uphill=right>left?1:-1;
      const rockOffset=uphill*(8+random()*7),x=point.x-tangent.z*rockOffset,z=point.z+tangent.x*rockOffset;
      const ground=terrain.surfaceAt(x,z),size=.52+random()*.93;
      const rock={x,z,y:ground.height-Math.min(.56,.18+Math.hypot(ground.gx,ground.gz)*size*.34)};
      if(inBounds(rock)&&roadFree(rock,2.2*size)&&!occupied(rock,2.8)&&random()<.58){
        plant({prefabId:'mountain_rock',position:rock,rotation:random()*Math.PI,scale:{x:size,y:.65+random()*.65,z:size*.8},color:choose(slate)},`rock-${rocks++}`);
      }
      if(random()>.67)continue;
      const centreOffset=uphill*(32+random()*90);
      for(let i=0;i<4;i++){
        const offset=centreOffset+(random()-.5)*21,along=(random()-.5)*22;
        const tx=point.x-tangent.z*offset+tangent.x*along,tz=point.z+tangent.x*offset+tangent.z*along;
        const soil=terrain.surfaceAt(tx,tz),p={x:tx,z:tz,y:soil.height-.22};
        if(!inBounds(p)||Math.hypot(soil.gx,soil.gz)>1.08||!roadFree(p,5)||occupied(p,6)||pads.some(pad=>distance(pad.position,p)<22))continue;
        const treeKind=p.y>400||random()<.31?'conifer':'broadleaf',scale=.75+random()*.75;
        plant({prefabId:'tree',position:p,rotation:random()*Math.PI*2,treeKind,scale:{x:scale,y:scale*(.9+random()*.35),z:scale},color:choose(treeKind==='conifer'?conifers:broadleaf)},`tree-${trees++}`);
      }
    }
  }
}
