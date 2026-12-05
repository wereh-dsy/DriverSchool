import { Vector3 } from 'three';
import type { DrivingGround } from '../DrivingGround';
import type { StaticCollider } from '../../vehicle/physics/CollisionSystem';
import type { Point3 } from './SpecialTypes';

export const HUMAN_BIND:readonly (readonly [number,number,number])[]=[
  [0,.98,0],[0,1.34,0],[0,1.51,0],[0,1.65,0],
  [-.21,1.39,0],[-.29,1.12,0],[-.30,.88,-.03],
  [.21,1.39,0],[.29,1.12,0],[.30,.88,-.03],
  [-.105,.94,0],[-.105,.52,-.025],[-.105,.095,0],
  [.105,.94,0],[.105,.52,-.025],[.105,.095,0],
];
export const HUMAN_BONES:readonly (readonly [number,number])[]=[
  [0,1],[1,2],[2,3],[1,4],[4,5],[5,6],[1,7],[7,8],[8,9],
  [0,10],[10,11],[11,12],[0,13],[13,14],[14,15],
];
export interface BodyNode {
  position:Vector3; previous:Vector3; velocity:Vector3; rest:Vector3;
  mass:number; radius:number; grounded:boolean;
}
interface Joint { a:number; b:number; min:number; max:number }
const masses=[14,22,2,5,1,2,1,1,2,1,6,4,1,6,4,1];

/** Mass-weighted position based articulated dynamics, local to this small test map.
 * Bone lengths, torso bracing and bounded joint extension replace an external rigid-body dependency.
 * Walking/balance motors disengage on impact; all limb colliders remain physical afterward. */
export class ArticulatedBody {
  readonly nodes:BodyNode[]=[];
  readonly joints:Joint[]=[];
  fallen=false;
  sleeping=false;
  private quietSeconds=0;
  private phase=0;
  private readonly target=new Vector3();
  private readonly delta=new Vector3();
  private readonly origin=new Vector3();
  readonly hasBike:boolean;
  constructor(position:Point3,yaw:number,bike=false) {
    this.hasBike=bike;
    const rest=HUMAN_BIND.map(p=>new Vector3(...p));
    if(bike) {
      rest[0]!.set(0,1.10,.24);rest[1]!.set(0,1.43,.02);rest[2]!.set(0,1.58,-.04);rest[3]!.set(0,1.72,-.05);
      for(const side of [-1,1]) {
        const arm=side<0?4:7,leg=side<0?10:13;
        rest[arm]!.set(side*.21,1.46,.02);rest[arm+1]!.set(side*.27,1.22,-.22);rest[arm+2]!.set(side*.27,1.08,-.48);
        rest[leg]!.set(side*.11,1.06,.24);rest[leg+1]!.set(side*.19,.67,-.10);rest[leg+2]!.set(side*.16,.35,.14);
      }
      rest.push(new Vector3(0,.34,-.64),new Vector3(0,.34,.64),new Vector3(0,1.08,-.48),new Vector3(0,.96,.27),new Vector3(0,.37,.12));
    }
    const sin=Math.sin(yaw),cos=Math.cos(yaw);
    rest.forEach((r,i)=>{
      const p=new Vector3(position.x+cos*r.x+sin*r.z,position.y+r.y,position.z-sin*r.x+cos*r.z);
      this.nodes.push({position:p,previous:p.clone(),velocity:new Vector3(),rest:r,mass:masses[i]??(i<18?2:4),
        radius:i===3?.125:i===0?.15:i===1?.18:i===16||i===17?.34:i===12||i===15?.075:.065,grounded:false});
    });
    const link=(a:number,b:number,minScale=1,maxScale=1)=>{
      const length=rest[a]!.distanceTo(rest[b]!);this.joints.push({a,b,min:length*minScale,max:length*maxScale});
    };
    for(const [a,b]of HUMAN_BONES)link(a,b);
    // A rigid pelvis/shoulder girdle and flexible elbows/knees with bounded extension.
    for(const [a,b]of [[4,7],[10,13],[0,4],[0,7],[1,10],[1,13],[4,10],[7,13]] as const)link(a,b);
    for(const [a,b]of [[4,6],[7,9],[10,12],[13,15]] as const)link(a,b,.40,1.03);
    link(0,3,.90,1.04);
    if(bike) {
      for(let a=16;a<21;a++)for(let b=a+1;b<21;b++)link(a,b);
      // Rider remains linked to saddle, handlebars and pedals after losing balance.
      link(0,19,.85,1.15);link(6,18,.85,1.12);link(9,18,.85,1.12);link(12,20,.65,1.2);link(15,20,.65,1.2);
    }
  }
  get mass():number {return this.nodes.reduce((n,p)=>n+p.mass,0);}
  get center():Vector3 {return this.nodes[0]!.position;}
  get velocity():Vector3 {return this.nodes[0]!.velocity;}
  /** Applied impulse is localized, so shoulders/legs can rotate around the weighted skeleton. */
  impulse(index:number,ix:number,iy:number,iz:number):void {
    const node=this.nodes[index]!;
    if(Math.hypot(ix,iy,iz)>.5){this.fallen=true;this.sleeping=false;this.quietSeconds=0;}
    node.velocity.x+=ix/node.mass;node.velocity.y+=iy/node.mass;node.velocity.z+=iz/node.mass;
  }
  step(dt:number,ground:DrivingGround,solids:readonly StaticCollider[],vx:number,vz:number,yaw:number):void {
    if(this.sleeping)return;
    this.phase+=dt*Math.hypot(vx,vz)*4.8;
    const sin=Math.sin(yaw),cos=Math.cos(yaw),root=this.center;
    const pelvisRest=this.nodes[0]!.rest;
    this.origin.set(root.x-cos*pelvisRest.x-sin*pelvisRest.z,ground.getRoadHeightAt(root.x,root.z),root.z+sin*pelvisRest.x-cos*pelvisRest.z);
    const substeps=this.fallen?2:1,h=dt/substeps;
    for(let sub=0;sub<substeps;sub++) {
      for(let i=0;i<this.nodes.length;i++) {
        const p=this.nodes[i]!;p.previous.copy(p.position);p.grounded=false;
        p.velocity.y-=9.81*h;
        if(!this.fallen) {
          const r=p.rest;
          const pedal=this.hasBike&&(i===12||i===15),pedalPhase=this.phase+(i===15?Math.PI:0);
          const gait=pedal?Math.cos(pedalPhase)*.09:!this.hasBike&&(i===11||i===12||i===14||i===15)?Math.sin(this.phase+(i>12?Math.PI:0))*.13:0;
          this.target.set(this.origin.x+cos*r.x+sin*(r.z+gait),this.origin.y+r.y+(pedal?Math.sin(pedalPhase)*.09:i===12||i===15?Math.max(0,gait)*.25:0),this.origin.z-sin*r.x+cos*(r.z+gait));
          // Finite support and balance forces, never pose assignment during simulation.
          const k=this.hasBike?160:130,damping=22;
          p.velocity.x+=Math.max(-35,Math.min(35,(this.target.x-p.position.x)*k+(vx-p.velocity.x)*damping))*h;
          p.velocity.z+=Math.max(-35,Math.min(35,(this.target.z-p.position.z)*k+(vz-p.velocity.z)*damping))*h;
          p.velocity.y+=Math.max(-30,Math.min(30,(this.target.y-p.position.y)*k-p.velocity.y*damping+9.81))*h;
        }
        p.velocity.multiplyScalar(Math.exp(-h*(this.fallen ? .22 : .5)));
        p.position.addScaledVector(p.velocity,h);
      }
      for(let iter=0;iter<(this.fallen?10:4);iter++) {
        for(const j of this.joints) {
          const a=this.nodes[j.a]!,b=this.nodes[j.b]!;this.delta.subVectors(b.position,a.position);
          const length=this.delta.length();if(length<1e-8)continue;
          const desired=Math.max(j.min,Math.min(j.max,length));
          const correction=(length-desired)/length/(1/a.mass+1/b.mass);
          a.position.addScaledVector(this.delta,correction/a.mass);b.position.addScaledVector(this.delta,-correction/b.mass);
        }
        for(const p of this.nodes)this.contacts(p,ground,solids);
      }
      for(const p of this.nodes) {
        p.velocity.subVectors(p.position,p.previous).multiplyScalar(1/h);
        if(p.grounded) {
          p.velocity.y=Math.max(0,p.velocity.y);
          const speed=Math.hypot(p.velocity.x,p.velocity.z),friction=this.hasBike&&!this.fallen ? .025 : .65;
          const factor=Math.max(0,1-friction*9.81*h/Math.max(.001,speed));p.velocity.x*=factor;p.velocity.z*=factor;
        }
      }
    }
    if(this.fallen) {
      const energy=this.nodes.reduce((n,p)=>n+p.velocity.lengthSq()*p.mass,0)/this.mass;
      this.quietSeconds=energy<.05?this.quietSeconds+dt:0;
      if(this.quietSeconds>1.2){this.sleeping=true;for(const p of this.nodes)p.velocity.set(0,0,0);}
    }
  }
  private contacts(p:BodyNode,ground:DrivingGround,solids:readonly StaticCollider[]):void {
    const floor=ground.getRoadHeightAt(p.position.x,p.position.z)+p.radius;
    if(p.position.y<=floor){p.position.y=floor;p.grounded=true;}
    for(const s of solids) {
      if(p.position.y+p.radius<s.minHeight||p.position.y-p.radius>s.maxHeight)continue;
      const dx=p.position.x-s.center.x,dz=p.position.z-s.center.z,bound=s.halfWidth+s.halfLength+p.radius;
      if(Math.abs(dx)>bound||Math.abs(dz)>bound)continue;
      const c=Math.cos(s.yaw),sn=Math.sin(s.yaw);
      const x=c*dx-sn*dz,z=sn*dx+c*dz;
      const px=s.halfWidth+p.radius-Math.abs(x),pz=s.halfLength+p.radius-Math.abs(z);
      if(px<=0||pz<=0)continue;
      // Contacts on top of low barriers remain vertical rather than ejecting a prone limb.
      const top=s.maxHeight+p.radius-p.position.y;
      if(top<Math.min(px,pz)&&p.previous.y>=s.maxHeight){p.position.y=s.maxHeight+p.radius;p.grounded=true;continue;}
      if(px<pz){p.position.x+=c*Math.sign(x||1)*px;p.position.z-=sn*Math.sign(x||1)*px;}
      else {p.position.x+=sn*Math.sign(z||1)*pz;p.position.z+=c*Math.sign(z||1)*pz;}
    }
  }
  packed():number[] {const values:number[]=[];for(const p of this.nodes)values.push(p.position.x,p.position.y,p.position.z);return values;}
  constraintError():number {
    let error=0;for(const j of this.joints){const d=this.nodes[j.a]!.position.distanceTo(this.nodes[j.b]!.position);error=Math.max(error,j.min-d,d-j.max);}return error;
  }
}
