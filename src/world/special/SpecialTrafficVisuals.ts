import * as T from 'three';
import { getVehicleDescriptor } from '../../vehicle/VehicleCatalog';
import { VehicleAssetRegistry } from '../../vehicle/visual/VehicleAssetRegistry';
import { buildVehicleStaticExterior, buildVehicleStaticWheels } from '../../vehicle/visual/VehicleStaticAssets';
import { HUMAN_BIND, HUMAN_BONES } from './ArticulatedBody';
import { buildSpecialSolids, disposeSpecialVisual } from './SpecialDrivingGround';
import { DELIVERY_TRUCK } from './SpecialVehicle';
import type { ParticipantRenderState, SpecialRenderPacket } from './SpecialTypes';

const up=new T.Vector3(0,1,0);
interface VisualActor {root:T.Group;apply:(state:ParticipantRenderState)=>void;dispose:()=>void}

/** One smooth, vertex-coloured skinned garment/body mesh with an actual skeleton.
 * Render bones follow the same physical joint centers; collider primitives are never shown. */
export class SpecialHumanVisual {
  readonly root=new T.Group();
  readonly mesh:T.SkinnedMesh;
  readonly bones:T.Bone[]=[];
  private readonly ends:number[]=[];
  private readonly bindDirections:T.Quaternion[]=[];
  private readonly length:number[]=[];
  private readonly direction=new T.Vector3();
  private readonly rotation=new T.Quaternion();
  private readonly parentPosition=new T.Vector3();
  constructor() {
    const positions:number[]=[],colors:number[]=[],indices:number[]=[],weights:number[]=[],triangles:number[]=[];
    const joints=HUMAN_BIND.map(p=>new T.Vector3(...p));
    const connections=new Map<number,number>(HUMAN_BONES.map(([a,b])=>[b,a]));
    for(let i=0;i<16;i++) {
      const end=i===0?1:i===1?2:i===2?3:i===3?3:i===6?6:i===9?9:i===12?12:i===15?15:i+1;
      this.ends.push(end);
      const bone=new T.Bone();bone.name=`human-joint-${i}`;
      bone.position.copy(joints[i]!);
      const direction=joints[end]!.clone().sub(joints[i]!);if(direction.lengthSq()<.001)direction.set(0,1,0);
      const quaternion=new T.Quaternion().setFromUnitVectors(up,direction.normalize());bone.quaternion.copy(quaternion);
      this.bindDirections.push(quaternion);this.length.push(joints[i]!.distanceTo(joints[end]!));
      this.bones.push(bone);this.root.add(bone);
    }
    const loft=(boneId:number,start:number,end:number,rings:readonly (readonly [number,number,number])[],color:number)=>{
      const a=joints[start]!,b=joints[end]!,q=this.bindDirections[boneId]!,len=a.distanceTo(b),offset=positions.length/3,c=new T.Color(color);
      const radial=16;
      for(const [t,rx,rz]of rings)for(let j=0;j<=radial;j++) {
        const angle=j/radial*Math.PI*2,v=new T.Vector3(Math.cos(angle)*rx,t*len,Math.sin(angle)*rz).applyQuaternion(q).add(a);
        positions.push(v.x,v.y,v.z);colors.push(c.r,c.g,c.b);indices.push(boneId,0,0,0);weights.push(1,0,0,0);
      }
      for(let i=1;i<rings.length;i++)for(let j=0;j<radial;j++) {
        const a=offset+(i-1)*(radial+1)+j,b=a+radial+1;triangles.push(a,b,a+1,b,b+1,a+1);
      }
    };
    // Shaped jacket with shoulders, waist and hem; separate colours form natural clothing.
    loft(0,0,1,[[-.15,.13,.10],[0,.16,.105],[.25,.165,.12],[.65,.20,.135],[1.06,.235,.13],[1.13,.08,.075]],0x496780);
    loft(1,1,2,[[0,.11,.095],[.6,.07,.065],[1,.065,.06]],0xb78a69);
    // Ellipsoidal skull with a jaw, ears and a dark hair cap, no visible capsule geometry.
    loft(3,3,2,[[-.82,.006,.008],[-.65,.075,.09],[-.2,.117,.125],[.45,.115,.12],[.75,.08,.09],[.86,.008,.008]],0xc39878);
    for(const start of [4,7]) {
      loft(start,start,start+1,[[-.12,.035,.04],[0,.09,.085],[.5,.074,.07],[1.05,.06,.06]],0x496780);
      loft(start+1,start+1,start+2,[[-.08,.058,.06],[.45,.051,.052],[1.08,.037,.035]],0x496780);
      loft(start+2,start+2,connections.get(start+2)!,[[-.40,.008,.013],[-.22,.043,.026],[.10,.035,.025],[.18,.005,.01]],0xc39878);
    }
    for(const start of [10,13]) {
      loft(start,start,start+1,[[-.15,.10,.10],[0,.105,.10],[.5,.088,.085],[1.05,.068,.065]],0x333b48);
      loft(start+1,start+1,start+2,[[-.06,.066,.065],[.45,.075,.07],[1.08,.042,.045]],0x333b48);
      loft(start+2,start+2,start+1,[[-.10,.04,.06],[0,.065,.12],[.15,.063,.12],[.25,.035,.065]],0x3b302b);
    }
    const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(positions,3));
    geo.setAttribute('color',new T.Float32BufferAttribute(colors,3));geo.setAttribute('skinIndex',new T.Uint16BufferAttribute(indices,4));
    geo.setAttribute('skinWeight',new T.Float32BufferAttribute(weights,4));geo.setIndex(triangles);geo.computeVertexNormals();
    this.mesh=new T.SkinnedMesh(geo,new T.MeshStandardMaterial({vertexColors:true,roughness:.86,side:T.DoubleSide}));
    this.root.add(this.mesh);this.root.updateMatrixWorld(true);this.mesh.bind(new T.Skeleton(this.bones));
    this.mesh.frustumCulled=false;this.mesh.castShadow=true;this.mesh.receiveShadow=true;
    const detail=(bone:T.Bone,geometry:T.BufferGeometry,color:number,x:number,y:number,z:number)=>{
      const mesh=new T.Mesh(geometry,new T.MeshStandardMaterial({color,roughness:.8}));mesh.position.set(x,y,z);bone.add(mesh);
    };
    const head=this.bones[3]!;
    detail(head,new T.SphereGeometry(.116,18,12,0,Math.PI*2,0,Math.PI*.48),0x352d27,0,.025,0);
    for(const side of [-1,1]) {
      detail(head,new T.SphereGeometry(.014,10,8),0x262424,side*.043,-.015,-.112);
      detail(head,new T.SphereGeometry(.025,12,8),0xb98a6d,side*.112,-.012,0);
    }
    detail(head,new T.SphereGeometry(.025,12,8),0xb98a6d,0,-.032,-.127);
  }
  apply(joints:readonly number[]):void {
    for(let i=0;i<16;i++) {
      const b=this.bones[i]!,end=this.ends[i]!;b.position.fromArray(joints,i*3);
      if(end!==i){this.direction.fromArray(joints,end*3).sub(b.position);
        const length=this.direction.length();if(length>.001){this.rotation.setFromUnitVectors(up,this.direction.multiplyScalar(1/length));b.quaternion.copy(this.rotation);b.scale.y=length/Math.max(.001,this.length[i]!);}}
      else {
        const parent=HUMAN_BONES.find(([,child])=>child===i)?.[0]??2;
        this.direction.copy(b.position).sub(this.parentPosition.fromArray(joints,parent*3)).normalize();
        b.quaternion.setFromUnitVectors(up,this.direction);
      }
    }
    this.root.updateMatrixWorld(true);
  }
  dispose():void {this.mesh.skeleton.dispose();disposeSpecialVisual(this.root);}
}

function bikeVisual(ebike:boolean):{root:T.Group;apply:(joints:readonly number[],angle:number)=>void} {
  const root=new T.Group(),metal=new T.MeshStandardMaterial({color:ebike?0x485f62:0xac573c,metalness:.5,roughness:.4}),
    tire=new T.MeshStandardMaterial({color:0x222426,roughness:.95}),steel=new T.MeshStandardMaterial({color:0xaaaaa5,metalness:.8,roughness:.3});
  const tube=(a:T.Vector3,b:T.Vector3,radius:number,material:T.Material)=>{
    const mesh=new T.Mesh(new T.CylinderGeometry(radius,radius,1,10),material);root.add(mesh);
    return()=>{mesh.position.copy(a).add(b).multiplyScalar(.5);mesh.scale.y=a.distanceTo(b);mesh.quaternion.setFromUnitVectors(up,new T.Vector3().subVectors(b,a).normalize());};
  };
  const frame=Array.from({length:5},()=>new T.Vector3()),updates:(()=>void)[]=[];
  for(const [a,b]of [[0,2],[2,3],[3,4],[4,0],[4,1],[1,3]] as const)updates.push(tube(frame[a]!,frame[b]!,.027,metal));
  const axle=new T.Vector3(),left=new T.Vector3(),right=new T.Vector3(),footLeft=new T.Vector3(),footRight=new T.Vector3();
  updates.push(tube(left,right,.022,steel),tube(frame[4]!,footLeft,.012,steel),tube(frame[4]!,footRight,.012,steel));
  const wheels=[0,1].map(()=>{
    const g=new T.Group(),t=new T.Mesh(new T.TorusGeometry(.31,.03,10,40),tire);t.rotation.y=Math.PI/2;g.add(t);
    const rim=new T.Mesh(new T.TorusGeometry(.285,.01,6,40),steel);rim.rotation.y=Math.PI/2;g.add(rim);
    for(let i=0;i<12;i++){const theta=i*Math.PI/6;const spoke=new T.Mesh(new T.CylinderGeometry(.003,.003,.57,5),steel);spoke.rotation.x=theta;g.add(spoke);}
    root.add(g);return g;
  });
  const seat=new T.Mesh(new T.SphereGeometry(1,16,10),tire);seat.scale.set(.13,.045,.22);root.add(seat);
  const battery=ebike?new T.Mesh(new T.BoxGeometry(.14,.32,.28),tire):undefined;if(battery)root.add(battery);
  const pedals=[new T.Mesh(new T.BoxGeometry(.12,.025,.075),tire),new T.Mesh(new T.BoxGeometry(.12,.025,.075),tire)];root.add(...pedals);
  root.traverse(o=>{if(o instanceof T.Mesh){o.castShadow=true;o.receiveShadow=true;}});
  return {root,apply:(joints,angle)=>{
    for(let i=0;i<5;i++)frame[i]!.fromArray(joints,(16+i)*3);
    const forward=new T.Vector3().subVectors(frame[0]!,frame[1]!).normalize(),vertical=new T.Vector3().subVectors(frame[3]!,frame[4]!).normalize();
    axle.crossVectors(forward,vertical).normalize();vertical.crossVectors(axle,forward).normalize();
    left.copy(frame[2]!).addScaledVector(axle,.28);right.copy(frame[2]!).addScaledVector(axle,-.28);
    footLeft.fromArray(joints,12*3);footRight.fromArray(joints,15*3);
    updates.forEach(update=>update());
    for(let i=0;i<2;i++) {const w=wheels[i]!;w.position.copy(frame[i]!);const matrix=new T.Matrix4().makeBasis(axle,vertical,forward.clone().negate());w.quaternion.setFromRotationMatrix(matrix);w.rotateX(angle);}
    seat.position.copy(frame[3]!);seat.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(axle,vertical,forward.clone().negate()));
    if(battery){battery.position.copy(frame[4]!).lerp(frame[3]!,.45);battery.quaternion.copy(seat.quaternion);}
    pedals[0]!.position.fromArray(joints,12*3);pedals[1]!.position.fromArray(joints,15*3);
  }};
}

function truckVisual():T.Group {
  const root=new T.Group(),d=DELIVERY_TRUCK,paint=new T.MeshStandardMaterial({color:0xd6d2c4,roughness:.68}),
    glass=new T.MeshStandardMaterial({color:0x364b55,metalness:.25,roughness:.25}),dark=new T.MeshStandardMaterial({color:0x272a2b});
  const box=(w:number,h:number,l:number,x:number,y:number,z:number,material:T.Material)=>{const m=new T.Mesh(new T.BoxGeometry(w,h,l),material);m.position.set(x,y,z);root.add(m);};
  box(2.28,2.25,4.65,0,2.02,.9,paint);box(2.3,.3,6.7,0,.65,0,dark);
  box(2.22,1.8,1.95,0,1.55,-2.48,paint);box(2,.7,.04,0,1.95,-3.47,glass);
  for(const side of [-1,1]) {
    box(.025,.65,1.15,side*1.12,1.95,-2.45,glass);box(.08,.25,.5,side*1.135,1.9,-3.1,dark);
    box(.35,.17,.05,side*.76,.98,-3.475,new T.MeshStandardMaterial({color:0xf3edcb}));
    for(const z of [-d.wheelBase/2,d.wheelBase/2]) {
      const pivot=new T.Group(),spin=new T.Group();pivot.position.set(side*d.track/2,d.wheelRadius,z);
      pivot.userData.wheelId=z<0?(side<0?'frontLeft':'frontRight'):(side<0?'rearLeft':'rearRight');
      const wheel=new T.Mesh(new T.CylinderGeometry(d.wheelRadius,d.wheelRadius,.24,24),dark);wheel.rotation.z=Math.PI/2;
      const hub=new T.Mesh(new T.CylinderGeometry(.23,.23,.25,16),paint);hub.rotation.z=Math.PI/2;spin.add(wheel,hub);pivot.add(spin);root.add(pivot);
    }
  }
  for(let z=-1.2;z<3.1;z+=.32)box(2.31,.024,.035,0,1.25,z,dark);
  root.traverse(o=>{if(o instanceof T.Mesh){o.castShadow=true;o.receiveShadow=true;}});return root;
}

/** Sole visual owner in Renderer Worker. Scenario revision controls obstacle replacement. */
export class SpecialTrafficVisuals {
  readonly root=new T.Group();
  private readonly actors=new Map<string,VisualActor>();
  private readonly transitions=new Map<string,{current:ParticipantRenderState;target:ParticipantRenderState;remaining:number}>();
  private readonly assets=new VehicleAssetRegistry();
  private obstacles=new T.Group();
  private revision=-1;
  constructor(){this.root.name='special_physical_traffic';this.root.add(this.obstacles);}
  apply(packet:SpecialRenderPacket|null):void {
    if(!packet){this.clear();return;}
    if(this.revision!==packet.revision) {
      this.clear();
      disposeSpecialVisual(this.obstacles);this.obstacles=buildSpecialSolids(packet.obstacles);this.root.add(this.obstacles);this.revision=packet.revision;
    }
    const live=new Set(packet.actors.map(a=>a.id));
    for(const [id,a]of this.actors)if(!live.has(id)){a.dispose();this.actors.delete(id);this.transitions.delete(id);}
    for(const state of packet.actors) {
      let actor=this.actors.get(state.id);
      if(!actor){actor=this.create(state);this.actors.set(state.id,actor);this.root.add(actor.root);this.transitions.set(state.id,{current:structuredClone(state),target:state,remaining:0});actor.apply(state);}
      else {const transition=this.transitions.get(state.id)!;transition.target=state;transition.remaining=.05;}
    }
  }
  frame(dt:number):void {
    for(const [id,t]of this.transitions) {
      const alpha=t.remaining>0?Math.min(1,dt/t.remaining):1,current=t.current,target=t.target;
      for(const key of ['x','y','z','pitch','roll','wheelAngle','steer'] as const)current[key]+=(target[key]-current[key])*alpha;
      current.yaw+=Math.atan2(Math.sin(target.yaw-current.yaw),Math.cos(target.yaw-current.yaw))*alpha;
      if(target.joints&&current.joints)for(let i=0;i<target.joints.length;i++)current.joints[i]!+=(target.joints[i]!-current.joints[i]!)*alpha;
      if(target.wheels&&current.wheels)for(let i=0;i<target.wheels.length;i++)current.wheels[i]!+=(target.wheels[i]!-current.wheels[i]!)*alpha;
      t.remaining=Math.max(0,t.remaining-dt);this.actors.get(id)!.apply(current);
    }
  }
  private create(state:ParticipantRenderState):VisualActor {
    const root=new T.Group();
    if(state.type!=='vehicle') {
      const human=new SpecialHumanVisual();root.add(human.root);
      const bike=state.type==='pedestrian'?undefined:bikeVisual(state.type==='ebike');if(bike)root.add(bike.root);
      return{root,apply:s=>{if(s.joints){human.apply(s.joints);bike?.apply(s.joints,s.wheelAngle);}},dispose:()=>{human.dispose();disposeSpecialVisual(root);}};
    }
    if(state.truck){root.add(truckVisual());const pivots:T.Group[]=[],point=new T.Vector3();
      root.traverse(o=>{if(o instanceof T.Group&&o.userData.wheelId)pivots.push(o);});
      return {root,apply:s=>{root.position.set(s.x,s.y,s.z);root.rotation.set(s.pitch,s.yaw,s.roll,'YXZ');root.updateMatrixWorld(true);
        if(s.wheels)for(const pivot of pivots){const at=['frontLeft','frontRight','rearLeft','rearRight'].indexOf(String(pivot.userData.wheelId))*5;
          pivot.position.copy(pivot.parent!.worldToLocal(point.fromArray(s.wheels,at)));
          pivot.rotation.y=-s.wheels[at+3]!;pivot.children[0]!.rotation.x=-s.wheels[at+4]!;
        }
      },dispose:()=>disposeSpecialVisual(root)};}
    const config=getVehicleDescriptor(state.vehicleId??'test-6at-sedan').visualConfig;
    this.assets.retain(config);
    root.add(this.assets.section(config,'traffic-exterior',r=>buildVehicleStaticExterior(r,config,this.assets)));
    root.add(this.assets.section(config,'traffic-wheels',r=>{buildVehicleStaticWheels(r,config);}));
    const pivots:T.Group[]=[],wheelMeshes:T.Object3D[]=[];
    root.traverse(o=>{if(o instanceof T.Group&&o.userData.wheelId){pivots.push(o);wheelMeshes.push(o.children[0]!);}});
    const wheelPoint=new T.Vector3();
    return{root,apply:s=>{root.position.set(s.x,s.y,s.z);root.rotation.set(s.pitch,s.yaw,s.roll,'YXZ');root.updateMatrixWorld(true);
      for(let i=0;i<pivots.length;i++) {
        const pivot=pivots[i]!,at=(['frontLeft','frontRight','rearLeft','rearRight'].indexOf(String(pivot.userData.wheelId)))*5;
        if(s.wheels){pivot.position.copy(pivot.parent!.worldToLocal(wheelPoint.fromArray(s.wheels,at)));pivot.rotation.y=-s.wheels[at+3]!;wheelMeshes[i]!.rotation.x=-s.wheels[at+4]!;}
        else {if(String(pivot.userData.wheelId).startsWith('front'))pivot.rotation.y=-s.steer;wheelMeshes[i]!.rotation.x=-s.wheelAngle;}
      }
    },dispose:()=>{this.assets.release(config); // Static builder resources are instance-owned unless explicitly registered.
      const geometries=new Set<T.BufferGeometry>(),materials=new Set<T.Material>();root.traverse(o=>{if(o instanceof T.Mesh){if(!this.assets.owns(o.geometry))geometries.add(o.geometry);for(const m of Array.isArray(o.material)?o.material:[o.material])if(!this.assets.owns(m))materials.add(m);}});
      for(const m of materials){for(const v of Object.values(m))if(v instanceof T.Texture&&!this.assets.owns(v))v.dispose();m.dispose();}geometries.forEach(g=>g.dispose());root.removeFromParent();root.clear();}};
  }
  clear():void {
    if(this.revision<0&&!this.actors.size&&!this.obstacles.children.length)return;
    for(const a of this.actors.values())a.dispose();this.actors.clear();this.transitions.clear();this.assets.prune(0);
    disposeSpecialVisual(this.obstacles);this.obstacles=new T.Group();this.root.add(this.obstacles);this.revision=-1;
  }
  dispose():void {this.clear();this.assets.dispose();this.root.removeFromParent();}
}
