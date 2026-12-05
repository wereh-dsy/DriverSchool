import * as T from 'three';
import type { DrivingGround } from '../DrivingGround';
import { createStaticOBBCollider, type StaticCollider } from '../../vehicle/physics/CollisionSystem';
import { SURFACE_MATERIALS, surfaceResponseAliases, type RoadSurfaceSample } from '../SurfaceMaterial';
import type { RoadNetworkData } from '../navigation/RoadNetwork';
import { SPECIAL_AREAS, SPECIAL_ROADS, SPECIAL_SOLIDS, SPECIAL_TREES } from './SpecialMapData';
import type { Point3, SpecialSolid } from './SpecialTypes';
import { createSpecialRoadNetwork } from './SpecialRoadNetwork';
import { specialTerrainHeight, specialSidewalkAt, specialSidewalkHeight } from './SpecialTerrain';

export function specialCollider(s: SpecialSolid): StaticCollider {
  return createStaticOBBCollider({id:s.id,x:s.x,z:s.z,yaw:s.yaw,width:s.width,length:s.length,
    minHeight:s.y,maxHeight:s.y+s.height,type:s.appearance==='building'?'building':s.appearance==='stone'||s.appearance==='gate'?'wall':'obstacle'});
}
export function disposeSpecialVisual(root: T.Object3D): void {
  const geometries = new Set<T.BufferGeometry>(), materials = new Set<T.Material>();
  root.traverse(o => { if(o instanceof T.Mesh) { geometries.add(o.geometry);
    for(const m of Array.isArray(o.material)?o.material:[o.material]) materials.add(m); } });
  for(const m of materials) { for(const v of Object.values(m)) if(v instanceof T.Texture) v.dispose(); m.dispose(); }
  for(const g of geometries) g.dispose(); root.removeFromParent(); root.clear();
}
export function buildSpecialSolids(solids: readonly SpecialSolid[]): T.Group {
  const root = new T.Group();
  const materials = new Map<string,T.MeshStandardMaterial>();
  for(const s of solids) {
    let material = materials.get(s.appearance);
    if(!material) {material=new T.MeshStandardMaterial({color:({stone:0x898477,building:0xc4b6a0,barrier:0xe2a132,cone:0xed682a,gate:0x536b71})[s.appearance],roughness:.88});materials.set(s.appearance,material);}
    const mesh = new T.Mesh(s.appearance==='cone'?new T.ConeGeometry(s.width/2,s.height,16):new T.BoxGeometry(s.width,s.height,s.length),material);
    mesh.name=s.id;mesh.position.set(s.x,s.y+s.height/2,s.z);mesh.rotation.y=s.yaw??0;
    mesh.castShadow=true;mesh.receiveShadow=true;root.add(mesh);
    if(s.appearance==='building') {
      const roof = new T.Mesh(new T.BoxGeometry(s.width+.3,.25,s.length+.3),material);
      roof.position.set(s.x,s.y+s.height,s.z);roof.rotation.y=mesh.rotation.y;root.add(roof);
      const windowMat = new T.MeshStandardMaterial({color:0x41535a,roughness:.3});
      for(let floor=1;floor<s.height-1;floor+=2) for(let z=-s.length/2+2;z<s.length/2;z+=3) {
        const window = new T.Mesh(new T.BoxGeometry(s.width+.03,.9,1.1),windowMat);
        window.position.set(s.x,s.y+floor,s.z+z);root.add(window);
      }
    }
    if(s.appearance==='barrier') {
      const stripe=new T.Mesh(new T.BoxGeometry(s.width+.01,s.height*.22,s.length+.01),new T.MeshStandardMaterial({color:0xf5f0de}));
      stripe.position.copy(mesh.position);stripe.rotation.copy(mesh.rotation);root.add(stripe);
    }
  }
  return root;
}

interface RoadSection { a:Point3; b:Point3; width:number; dx:number; dz:number; length:number; id:string }
/** Independent analytic ground: shared road sections drive surface support and visible pavement. */
export class SpecialDrivingGround implements DrivingGround {
  readonly root = new T.Group();
  readonly metadata = {id:'special-driving-conditions',version:3,displayName:'复杂路况专项测试地图',description:'六区连通；S01–S10 / S13 三档难度，含无信号抢行与连续混合险情街道。'};
  readonly worldBounds = {minX:-215,maxX:215,minZ:-270,maxZ:110};
  readonly spawnPose = {position:new T.Vector3(1.65,.04,79),yawRadians:0};
  readonly colliders = SPECIAL_SOLIDS.map(specialCollider);
  readonly roadNetwork: RoadNetworkData;
  private readonly sections:RoadSection[]=[];
  constructor(visuals=true) {
    this.root.name='Special Driving Conditions Test Map';
    this.roadNetwork=createSpecialRoadNetwork();
    for(const r of SPECIAL_ROADS) for(let i=1;i<r.points.length;i++) {
      const pa=r.points[i-1]!,pb=r.points[i]!;
      const a={x:pa.x,y:pa.y??0,z:pa.z},b={x:pb.x,y:pb.y??0,z:pb.z},dx=b.x-a.x,dz=b.z-a.z;
      this.sections.push({a,b,dx,dz,width:r.width,length:Math.hypot(dx,dz),id:r.id});
    }
    SPECIAL_TREES.forEach((p,i)=>this.colliders.push(createStaticOBBCollider({id:`special-tree-${i}`,x:p.x,z:p.z,width:.5,length:.5,
      minHeight:this.getRoadHeightAt(p.x,p.z),maxHeight:this.getRoadHeightAt(p.x,p.z)+3,type:'obstacle'})));
    if(visuals)this.build();
  }
  private roadAt(x:number,z:number):{section:RoadSection;t:number;distance:number}|undefined {
    let best:ReturnType<SpecialDrivingGround['roadAt']>,score=Infinity;
    for(const s of this.sections) {
      const t=T.MathUtils.clamp(((x-s.a.x)*s.dx+(z-s.a.z)*s.dz)/(s.length*s.length),0,1);
      const distance=Math.hypot(x-s.a.x-s.dx*t,z-s.a.z-s.dz*t),candidate=Math.max(0,distance-s.width/2)+distance*.001;
      if(candidate<score){score=candidate;best={section:s,t,distance};}
    }
    return best;
  }
  getRoadHeightAt(x:number,z:number):number {
    return specialTerrainHeight(x,z)+specialSidewalkHeight(x,z);
  }
  sampleRoadSurface(x:number,z:number,direction:T.Vector2Like={x:0,y:-1}):RoadSurfaceSample {
    const hit=this.roadAt(x,z),paved=!!hit&&hit.distance<=hit.section.width/2+.001;
    const sidewalk=!paved&&specialSidewalkAt(x,z),epsilon=.025;
    const gx=(this.getRoadHeightAt(x+epsilon,z)-this.getRoadHeightAt(x-epsilon,z))/(2*epsilon),
      gz=(this.getRoadHeightAt(x,z+epsilon)-this.getRoadHeightAt(x,z-epsilon))/(2*epsilon);
    return {...surfaceResponseAliases(SURFACE_MATERIALS[sidewalk?(Math.abs(x)<3.7?'curb':'concrete'):paved?'asphalt':'grass']),
      height:this.getRoadHeightAt(x,z),gradient:new T.Vector2(gx,gz),normal:new T.Vector3(-gx,1,-gz).normalize(),
      grade:(gx*direction.x+gz*direction.y)/Math.max(.001,Math.hypot(direction.x,direction.y)),
      reference:hit?{surfaceId:hit.section.id,kind:'road'}:undefined};
  }
  getRoadPitchAt(x:number,z:number,yaw:number):number {return Math.atan(this.sampleRoadSurface(x,z,{x:-Math.sin(yaw),y:-Math.cos(yaw)}).grade);}
  private build():void {
    // Dense continuous terrain is always BELOW the road skin. No shoulder sheets cross other roads.
    const terrain=new T.PlaneGeometry(430,380,430,380);terrain.rotateX(-Math.PI/2);terrain.translate(0,0,-80);
    const vertices=terrain.getAttribute('position');
    for(let i=0;i<vertices.count;i++)vertices.setY(i,specialTerrainHeight(vertices.getX(i),vertices.getZ(i))-.05);
    terrain.computeVertexNormals();
    const grass=new T.Mesh(terrain,new T.MeshStandardMaterial({color:0x71835b,roughness:1}));
    grass.name='Special continuous terrain';grass.receiveShadow=true;this.root.add(grass);
    const asphalt=new T.MeshStandardMaterial({color:0x41484c,roughness:.93});
    const white=new T.MeshStandardMaterial({color:0xf1ebd7,roughness:.85});
    const yellow=new T.MeshStandardMaterial({color:0xe3bd58,roughness:.85});
    type Batch={positions:number[];indices:number[]};
    const pavement:Batch={positions:[],indices:[]},edges:Batch={positions:[],indices:[]},centers:Batch={positions:[],indices:[]};
    const ribbon=(s:RoadSection,left:number,right:number,from:number,to:number,batch:Batch,offset:number)=>{
      const rows=Math.max(1,Math.ceil(s.length*(to-from))),columns=Math.max(1,Math.ceil((right-left)/.5));
      const base=batch.positions.length/3,rx=-s.dz/s.length,rz=s.dx/s.length;
      for(let row=0;row<=rows;row++)for(let column=0;column<=columns;column++){
        const t=from+(to-from)*row/rows,side=left+(right-left)*column/columns;
        const x=s.a.x+s.dx*t+rx*side,z=s.a.z+s.dz*t+rz*side;
        batch.positions.push(x,specialTerrainHeight(x,z)+offset,z);
      }
      for(let row=0;row<rows;row++)for(let column=0;column<columns;column++){
        const a=base+row*(columns+1)+column,b=a+columns+1;
        batch.indices.push(a,a+1,b,a+1,b+1,b);
      }
    };
    for(const s of this.sections){
      ribbon(s,-s.width/2,s.width/2,0,1,pavement,.012);
      // Trim edge markings at all authored road mouths, including mid-segment junctions.
      const steps=Math.ceil(s.length/2);
      for(let i=0;i<steps;i++){
        const t=(i+.5)/steps,x=s.a.x+s.dx*t,z=s.a.z+s.dz*t;
        if(this.roadNetwork.intersections.some(j=>Math.hypot(j.center.x-x,j.center.z-z)<Math.max(4,s.width*.8)))continue;
        ribbon(s,-s.width/2+.13,-s.width/2+.24,i/steps,(i+1)/steps,edges,.018);
        ribbon(s,s.width/2-.24,s.width/2-.13,i/steps,(i+1)/steps,edges,.018);
        if(SPECIAL_ROADS.find(r=>r.id===s.id)?.markings&&i%3!==2)ribbon(s,-.045,.045,i/steps,(i+1)/steps,centers,.019);
      }
    }
    const addBatch=(data:Batch,material:T.Material,name:string)=>{
      const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(data.positions,3));geometry.setIndex(data.indices);geometry.computeVertexNormals();
      const mesh=new T.Mesh(geometry,material);mesh.name=name;mesh.receiveShadow=true;this.root.add(mesh);
    };
    addBatch(pavement,asphalt,'Special connected pavement');addBatch(edges,white,'Special road edge markings');addBatch(centers,yellow,'Special center markings');
    // Rounded pavement caps close every turn and road mouth using the SAME height field.
    const caps=new T.Group();caps.name='Special corner pavement';
    for(const road of SPECIAL_ROADS)for(const point of road.points){
      const geometry=new T.RingGeometry(0,road.width/2,32,Math.ceil(road.width));geometry.rotateX(-Math.PI/2);geometry.translate(point.x,0,point.z);
      const position=geometry.getAttribute('position');
      for(let i=0;i<position.count;i++)position.setY(i,specialTerrainHeight(position.getX(i),position.getZ(i))+.013);
      geometry.computeVertexNormals();const mesh=new T.Mesh(geometry,asphalt);mesh.receiveShadow=true;caps.add(mesh);
    }
    this.root.add(caps);
    const paving=new T.MeshStandardMaterial({color:0xb5afa1,roughness:.95});
    for(const side of [-1,1]){
      const geometry=new T.PlaneGeometry(1.8,150,30,600);geometry.rotateX(-Math.PI/2);geometry.translate(side*4.4,0,10);
      const positions=geometry.getAttribute('position');
      for(let i=0;i<positions.count;i++)positions.setY(i,this.getRoadHeightAt(positions.getX(i),positions.getZ(i))+.008);
      geometry.computeVertexNormals();const sidewalk=new T.Mesh(geometry,paving);sidewalk.name='Special raised sidewalk';sidewalk.receiveShadow=true;this.root.add(sidewalk);
    }
    this.root.add(buildSpecialSolids(SPECIAL_SOLIDS));
    const bark=new T.MeshStandardMaterial({color:0x66513d}),leaves=new T.MeshStandardMaterial({color:0x405e37,roughness:1});
    for(const {x,z}of SPECIAL_TREES){
      const y=this.getRoadHeightAt(x,z),trunk=new T.Mesh(new T.CylinderGeometry(.18,.25,3,8),bark),crown=new T.Mesh(new T.IcosahedronGeometry(2.5,1),leaves);
      trunk.position.set(x,y+1.5,z);crown.position.set(x,y+4,z);trunk.castShadow=crown.castShadow=true;this.root.add(trunk,crown);
    }
    this.buildWayfinding();
  }
  private buildWayfinding():void {
    if(typeof document==='undefined')return;
    const postMaterial=new T.MeshStandardMaterial({color:0x899193,metalness:.5,roughness:.5});
    const signs=[
      {x:-133,z:65,title:'A 乡村窄路 / 盲弯',detail:'S01 / S07 · 前方单车道会车'},
      {x:7,z:55,title:'B 居民街区',detail:'S02 / S05 / S08 · 停车与横穿'},
      {x:147,z:55,title:'C 瓶颈 / 施工区',detail:'S03 / S04 · 单车道桥梁'},
      {x:-147,z:-85,title:'D 倒车脱困试验区',detail:'S06 · 巷道尽头封闭 / 侧出口'},
      {x:7,z:-91,title:'E 混合交通区',detail:'S09 / S10 · 无信号路口及返回联络路'},
      {x:147,z:-92,title:'F 门岗 / 地库',detail:'S12 预留 · 地库尽头请返回'},
      {x:-96,z:-62,title:'← A / D      B / E →',detail:'中部联络道 · 全场限速 30 km/h'},
      {x:98,z:-62,title:'← B / E      C / F →',detail:'中部联络道 · 外侧道路可环行'},
      {x:8,z:92,title:'复杂路况专项试验场',detail:'A / D ←   B / E ↑   C / F → · 30 km/h'},
      {x:-140,z:-202.75,title:'道路封闭 · 请倒车调整',detail:'S06 · 院落侧出口位于左后方'},
    ];
    for(const s of signs){
      const canvas=document.createElement('canvas');canvas.width=768;canvas.height=240;const ctx=canvas.getContext('2d');if(!ctx)continue;
      ctx.fillStyle='#163d50';ctx.fillRect(0,0,768,240);ctx.strokeStyle='#edf0d8';ctx.lineWidth=8;ctx.strokeRect(10,10,748,220);
      ctx.textAlign='center';ctx.fillStyle='#fff9d9';ctx.font='bold 42px Microsoft YaHei, sans-serif';ctx.fillText(s.title,384,90,720);
      ctx.font='26px Microsoft YaHei, sans-serif';ctx.fillStyle='#d0e4e7';ctx.fillText(s.detail,384,168,720);
      const texture=new T.CanvasTexture(canvas),panel=new T.Mesh(new T.PlaneGeometry(5.6,1.75),new T.MeshStandardMaterial({map:texture,roughness:.75,side:T.DoubleSide}));
      const y=this.getRoadHeightAt(s.x,s.z);panel.name=s.title;panel.position.set(s.x,y+3,s.z);this.root.add(panel);
      for(const side of [-1,1]){const post=new T.Mesh(new T.CylinderGeometry(.045,.045,2.5,8),postMaterial);post.position.set(s.x+side*2,y+1.25,s.z);this.root.add(post);}
    }
    this.root.userData.specialAreas=SPECIAL_AREAS;
  }
  dispose():void {disposeSpecialVisual(this.root);}
}
