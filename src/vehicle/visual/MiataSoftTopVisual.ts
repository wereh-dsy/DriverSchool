import * as T from 'three';
import { box, tube, surface } from './Miata2026Geometry';
import { MIATA_ROOF_ANGLES, MIATA_ROOF_LENGTHS, miataClosedRoofPoint, miataRoofLocal } from './Miata2026Canopy';
import type { InstrumentTelemetry } from './InstrumentCluster';

const smooth=(v:number)=>{const x=T.MathUtils.clamp(v,0,1);return x*x*(3-2*x);};
/** Three articulated roof spans and bow frames. Fabric remains present throughout.
 * This is a kinematic manual Z-fold approximation, not a cloth or actuator simulation.
 * All geometry/materials are instance-owned, created only during vehicle initialization. */
export class MiataSoftTopVisual {
  public readonly root=new T.Group();
  private readonly panels=[new T.Group(),new T.Group(),new T.Group()];
  private readonly latch:T.Mesh;
  private readonly quarterFlaps:T.Group[]=[];
  private readonly rainPositions=new T.BufferAttribute(new Float32Array(72*6),3);
  private readonly rainMaterial=new T.LineBasicMaterial({color:0xcbdde9,transparent:true,opacity:0,depthWrite:false});
  private readonly rain:T.LineSegments;
  private readonly rainRoot=new T.Group();
  private time=0;
  private fraction=0;
  private readonly lengths=MIATA_ROOF_LENGTHS;
  private readonly fabricPanels:T.Group[]=[];
  public constructor() {
    this.root.name='ND articulated manual fabric soft top';
    const fabric=new T.MeshStandardMaterial({color:0x141417,roughness:1,side:T.DoubleSide});
    const frame=new T.MeshStandardMaterial({color:0x292b30,roughness:.45,metalness:.6});
    const glass=new T.MeshStandardMaterial({color:0x718a93,transparent:true,opacity:.25,roughness:.1,side:T.DoubleSide,depthWrite:false});
    for(let i=0;i<3;i++) {
      const p=this.panels[i]!, len=this.lengths[i]!;
      p.name=['Rear window folding bow','Middle articulated roof bow','Front header folding bow'][i]!;
      if(i===0)this.root.add(p);else {this.panels[i-1]!.add(p);p.position.z=-this.lengths[i-1]!;}
      const cloth=new T.Group();cloth.name='ND shaped fabric span';p.add(cloth);this.fabricPanels.push(cloth);
      const point=(q:number,t:number)=>miataRoofLocal(i,miataClosedRoofPoint(i,q,t));
      const tuple=(v:T.Vector3):[number,number,number]=>[v.x,v.y,v.z];
      if(i===0){
        for(const side of [-1,1])surface(cloth,'ND tapered rear window fabric surround',4,8,(u,v)=>tuple(point(side*(.72+u*.28),v)),fabric);
        surface(cloth,'ND rear window lower fabric hem',12,2,(u,v)=>tuple(point((u*2-1)*.72,v*.10)),fabric);
        surface(cloth,'ND rear window upper fabric hem',12,2,(u,v)=>tuple(point((u*2-1)*.72,.87+v*.13)),fabric);
        surface(cloth,'Soft top heated rear glass',12,6,(u,v)=>tuple(point((u*2-1)*.72,.10+v*.77)),glass);
        for(let j=1;j<6;j++){
          const a=point(-.69,.12+j*.12),b=point(.69,.12+j*.12);
          tube(cloth,'Rear glass demister',tuple(a),tuple(b),.00065,frame);
        }
      }else surface(cloth,'Black woven fabric roof panel',16,8,(u,v)=>tuple(point(u*2-1,v)),fabric);
      for(const side of [-1,1]){
        if(i>0)surface(cloth,'ND curved fabric side seal',2,8,(u,v)=>{
          const world=miataClosedRoofPoint(i,side,v);world.x+=side*.018*u;world.y-=.034*u;
          return tuple(miataRoofLocal(i,world));
        },fabric);
        tube(p,'Folding side linkage',[side*.595,-.018,0],[side*.595,-.018,-len],.007,frame);
        const joint=new T.Mesh(new T.SphereGeometry(.011,8,6),frame);joint.name='Roof pivot joint';joint.position.set(side*.595,-.018,0);p.add(joint);
      }
      tube(p,'Transverse roof support bow',[-.595,-.018,-len],[.595,-.018,-len],.008,frame);
    }
    for(const side of [-1,1]){
      const flap=new T.Group();flap.position.x=side*.605;this.panels[0]!.add(flap);this.quarterFlaps.push(flap);flap.userData.foldSide=side;
      surface(flap,'ND tapered rear quarter fabric',6,8,(u,v)=>{
        const top=miataClosedRoofPoint(0,side,v),hem=new T.Vector3(side*(.690+.018*v),.758+.020*v,1.060-.310*v);
        const local=miataRoofLocal(0,top.lerp(hem,u));return [local.x-side*.605,local.y,local.z];
      },fabric);
    }
    this.latch=box(this.panels[2]!,'Manual front header latch',[.10,.018,.04],[0,-.026,-this.lengths[2]!+.045],frame);
    const geometry=new T.BufferGeometry();geometry.setAttribute('position',this.rainPositions);
    this.rain=new T.LineSegments(geometry,this.rainMaterial);this.rain.name='Bounded open cabin rain streaks';
    this.rain.frustumCulled=false;this.rainRoot.add(this.rain);
    this.setFraction(0);
  }
  /** Rain belongs to the cabin layer; roof belongs to exterior and is reflected normally. */
  public attachRain(parent:T.Object3D):void { parent.add(this.rainRoot); }
  public dispose():void { this.rain.geometry.dispose(); this.rainMaterial.dispose(); }
  public setFraction(f:number):void {
    this.fraction=T.MathUtils.clamp(f,0,1);
    const release=smooth(f/.16),fold=smooth((f-.12)/.62),stow=smooth((f-.63)/.37);
    this.root.position.set(0,.815+.13*Math.sin(fold*Math.PI)-.075*stow,.940+.38*fold);
    this.panels[0]!.rotation.x=MIATA_ROOF_ANGLES[0]!+.52*Math.sin(fold*Math.PI)-MIATA_ROOF_ANGLES[0]!*stow;
    const mid=MIATA_ROOF_ANGLES[1]!-MIATA_ROOF_ANGLES[0]!;
    this.panels[1]!.rotation.x=mid+(Math.PI-mid)*fold;
    const front=MIATA_ROOF_ANGLES[2]!-MIATA_ROOF_ANGLES[1]!;
    this.panels[2]!.rotation.x=front+(-Math.PI-front)*fold;
    for(const panel of this.fabricPanels)panel.scale.y=1-.72*fold;
    this.latch.rotation.x=release*1.1;
    for(const flap of this.quarterFlaps)flap.rotation.z=-(flap.userData.foldSide as number)*Math.PI*.5*fold;
  }
  public update(t:InstrumentTelemetry,dt:number):void {
    if(!t.softTop)return;
    const target=t.softTop.fraction;
    const next=T.MathUtils.damp(this.fraction,target,28,dt);
    this.setFraction(Math.abs(next-target)<.0005?target:next);
    this.time+=Math.min(.1,dt);
    const rain=t.softTop.rain*this.fraction;
    this.rain.visible=rain>.01;this.rainMaterial.opacity=rain*.48;
    if(!this.rain.visible)return;
    const wind=t.softTop.wind* .22, wx=Math.cos(t.softTop.windYaw)*wind, wz=Math.sin(t.softTop.windYaw)*wind;
    const speed=(t.speedKmh??0)/3.6;
    // Fixed budget: 72 line segments, deterministic seeds, no particles or collision queries.
    for(let i=0;i<72;i++) {
      const y=.32+((i*.618+this.time*3.8)%1)*.88;
      const x=((i*.754877)%1-.5)*1.25, z=-.21+((i*.56984)%1)*.93;
      this.rainPositions.setXYZ(i*2,x,y,z);
      this.rainPositions.setXYZ(i*2+1,x-wx*.2,y+.075,z-wz*.2-speed*.001);
    }
    this.rainPositions.needsUpdate=true;
  }
}
