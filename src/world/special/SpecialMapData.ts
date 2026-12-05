import type { Point3, SpecialRoad, SpecialSolid } from './SpecialTypes';
import { specialTerrainHeight } from './SpecialTerrain';

export const SPECIAL_AREAS = [
  { id: 'A', name: '乡村窄路 / 盲弯坡顶', x: -140, z: 20, reserved: 'S11 陡坡会车' },
  { id: 'B', name: '居民街区 / 停车卸货', x: 0, z: 20 },
  { id: 'C', name: '瓶颈桥梁 / 施工通道', x: 140, z: 20 },
  { id: 'D', name: '死胡同 / 倒车脱困', x: -140, z: -180 },
  { id: 'E', name: '混合交通 / 无信号路口', x: 0, z: -170 },
  { id: 'F', name: '门岗 / 地库 / 斜向院门', x: 140, z: -170, reserved: 'S12 狭窄出入口' },
] as const;
export const SPECIAL_ROADS: SpecialRoad[] = [
  { id: 'a-narrow', name: 'A 乡村双向窄路', width: 3.5, points: [
    {x:-140,y:0,z:90},{x:-140,y:0,z:35},{x:-145,y:.5,z:10},{x:-145,y:.5,z:-15},{x:-140,y:0,z:-45},{x:-140,y:0,z:-70}] },
  { id:'a-bay-south',name:'A 南错车位',width:3.6,points:[{x:-140,y:0,z:60},{x:-137.4,y:0,z:50},{x:-137.4,y:0,z:40},{x:-141,y:.1,z:30}] },
  { id:'a-bay-north',name:'A 北错车位',width:3.6,points:[{x:-145,y:.5,z:-15},{x:-138,y:.1,z:-35},{x:-137,y:0,z:-48},{x:-140,y:0,z:-57}] },
  { id:'a-blind',name:'A 盲弯坡顶支路',width:3.8,points:[{x:-140,y:0,z:90},{x:-170,y:0,z:65},{x:-178,y:1.4,z:38},{x:-178,y:4,z:10},{x:-170,y:1.4,z:-18},{x:-140,y:0,z:-70}] },
  { id:'b-street',name:'B 居民街',width:7,markings:true,points:[{x:0,y:0,z:90},{x:0,y:0,z:-70}] },
  { id:'b-cross',name:'B 居民区无信号支路',width:6,points:[{x:-30,y:0,z:-2},{x:30,y:0,z:-2}] },
  { id:'c-approach-s',name:'C 桥南',width:7,markings:true,points:[{x:140,y:0,z:90},{x:140,y:0,z:35}] },
  { id:'c-bridge',name:'C 单车道桥',width:3.2,points:[{x:140,y:0,z:35},{x:140,y:.5,z:25},{x:140,y:.5,z:-5},{x:140,y:0,z:-15}] },
  { id:'c-works',name:'C 施工变宽通道',width:7,points:[{x:140,y:0,z:-15},{x:140,y:0,z:-70}] },
  { id:'d-alley',name:'D 封闭巷道',width:4.2,points:[{x:-140,y:0,z:-70},{x:-140,y:0,z:-198}] },
  { id:'d-court',name:'D 不规则院落',width:8,points:[{x:-140,y:0,z:-178},{x:-146,y:0,z:-190},{x:-140,y:0,z:-198}] },
  { id:'d-escape',name:'D 院落侧出口',width:4.5,points:[{x:-140,y:0,z:-182},{x:-153,y:0,z:-170},{x:-164,y:0,z:-182},{x:-164,y:0,z:-250}] },
  { id:'d-escape-short',name:'D 近端倒车出口',width:4.5,points:[{x:-140,y:0,z:-160},{x:-151,y:0,z:-160},{x:-153,y:0,z:-170}] },
  { id:'e-mixed',name:'E 混合交通路',width:7,markings:true,points:[{x:0,y:0,z:-70},{x:0,y:0,z:-250}] },
  { id:'e-cross',name:'E 无信号横路',width:6,points:[{x:-50,y:0,z:-170},{x:50,y:0,z:-170}] },
  { id:'e-west-return',name:'E 西侧连接路',width:6,points:[{x:-50,y:0,z:-170},{x:-85,y:0,z:-170},{x:-85,y:0,z:-70}] },
  { id:'e-east-return',name:'E 东侧连接路',width:6,points:[{x:50,y:0,z:-170},{x:85,y:0,z:-170},{x:85,y:0,z:-70}] },
  { id:'f-entry',name:'F 狭窄门岗',width:5,points:[{x:140,y:0,z:-70},{x:140,y:0,z:-160},{x:150,y:0,z:-190},{x:140,y:0,z:-250}] },
  { id:'f-garage',name:'F 地库预留坡道',width:4.4,points:[{x:140,y:0,z:-140},{x:165,y:0,z:-160},{x:165,y:-2,z:-195},{x:165,y:-2,z:-215}] },
  ...[90,-70,-250].map(z => ({id:`link-${z}`,name:'测试区联络道',width:7,markings:true,points:[{x:-190,y:0,z},{x:190,y:0,z}]})),
  {id:'west-loop',name:'西侧返回路',width:7,points:[{x:-190,y:0,z:90},{x:-190,y:0,z:-250}]},
  {id:'east-loop',name:'东侧返回路',width:7,points:[{x:190,y:0,z:90},{x:190,y:0,z:-250}]},
];
export const SPECIAL_SOLIDS: SpecialSolid[] = [];
export const SPECIAL_TREES = Array.from({length:12},(_,i)=>({x:-183+(i%3)*.6,z:65-i*9}));
function solid(id: string, position: Point3, width: number, length: number, height: number,
  appearance: SpecialSolid['appearance'], yaw = 0): void {
  SPECIAL_SOLIDS.push({id,...position,width,length,height,appearance,yaw});
}
// Confining walls follow the actual narrow-road bends. The right-hand pockets stay open.
for(const road of SPECIAL_ROADS.filter(r=>r.id==='a-narrow'||r.id==='a-blind'))for(let i=1;i<road.points.length;i++) {
  const a=road.points[i-1]!,b=road.points[i]!,dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz),count=Math.ceil(length/3);
  for(let j=0;j<count;j++)for(const side of [-1,1]) {
    const t=(j+.5)/count,z=a.z+dz*t;
    if(z>77||z<-60)continue;
    if(road.id==='a-narrow'&&side===1&&(z>29&&z<65||z>-61&&z<-12))continue;
    const x=a.x+dx*t-side*dz/length*(road.width/2+.18),wz=z+side*dx/length*(road.width/2+.18);
    solid(`${road.id}:wall:${i}:${j}:${side}`,{x,y:0,z:wz},.35,length/count+.03,road.id==='a-blind'?1.2:1.15,'stone',Math.atan2(dx,dz));
  }
}
solid('a-blind-house',{x:-167,y:.6,z:20},13,23,6,'building');
for (let i=0;i<5;i++) for (const side of [-1,1]) {
  solid(`b-house-${side}-${i}`,{x:side*11,y:0,z:68-i*28},10,19,5+i%2*2,'building');
}
for(const side of [-1,1]) solid(`c-bridge-wall-${side}`,{x:140+side*1.86,y:.5,z:10},.36,30,1.0,'stone');
solid('d-end',{x:-140,y:0,z:-203.2},20,.6,2.4,'stone');
solid('d-east-wall',{x:-137.45,y:0,z:-129.5},.5,91,2,'stone');
solid('d-court-east',{x:-133,y:0,z:-189},.5,27,2,'stone');
solid('d-west-wall',{x:-142.55,y:0,z:-120},.5,72,2,'stone');
solid('d-court-west',{x:-152,y:0,z:-194},.5,16,1.5,'stone');
solid('e-corner-house',{x:10,y:0,z:-158},10,16,6,'building');
solid('e-corner-west',{x:-10,y:0,z:-183},10,15,5,'building');
solid('f-gate-left',{x:137.5,y:0,z:-135},1,3,2.8,'gate');
solid('f-gate-right',{x:142.5,y:0,z:-135},1,3,2.8,'gate');
solid('f-guardhouse',{x:145,y:0,z:-130},4,6,3,'building');
solid('f-angle-gate',{x:154.4,y:0,z:-190},.4,8,1.8,'stone',.165);

// Authoring coordinates and render/physics foundations use the continuous terrain too.
for(const road of SPECIAL_ROADS)for(const point of road.points)point.y=specialTerrainHeight(point.x,point.z);
for(const s of SPECIAL_SOLIDS) {
  const c=Math.cos(s.yaw??0),sn=Math.sin(s.yaw??0);
  let low=Infinity;
  for(const side of [-1,1])for(const end of [-1,1])low=Math.min(low,specialTerrainHeight(s.x+c*s.width*.5*side+sn*s.length*.5*end,s.z-sn*s.width*.5*side+c*s.length*.5*end));
  const middle=specialTerrainHeight(s.x,s.z);
  s.y=low-.025;s.height+=Math.max(0,middle-low);
}
