import type { CollisionContact, CollisionDimensions } from '../../vehicle/physics/CollisionSystem';
import type { VehicleDynamics } from '../../vehicle/physics/VehicleDynamics';
import type { Powertrain } from '../../vehicle/powertrain/Powertrain';
import type { ArticulatedBody } from './ArticulatedBody';
import { centerOfMassOffsetZ } from '../../vehicle/VehicleDimensions';

export interface PhysicalCar { dynamics:VehicleDynamics<Powertrain>;dimensions:CollisionDimensions;id:string }
function velocity(car:PhysicalCar):{x:number;z:number} {
  const d=car.dynamics;return{x:-Math.sin(d.yaw)*d.speed+Math.cos(d.yaw)*d.lateralVelocity,z:-Math.cos(d.yaw)*d.speed-Math.sin(d.yaw)*d.lateralVelocity};
}
function change(car:PhysicalCar,dx:number,dz:number,ix:number,iz:number,px:number,pz:number):void {
  const d=car.dynamics,v=velocity(car),m=d.effectiveVehicleMass,cgZ=centerOfMassOffsetZ(d.config),sin=Math.sin(d.yaw),cos=Math.cos(d.yaw);
  const yawLimit=d.config.steering.maximumYawRate;
  const yawRate=Math.max(-yawLimit,Math.min(yawLimit,d.yawRate+((pz-d.z-cos*cgZ)*ix-(px-d.x-sin*cgZ)*iz)/d.config.yawInertia));
  // The shared contact correction accepts body-origin velocity; impulses are applied at CG.
  d.applyContactCorrection({x:d.x+dx,z:d.z+dz,velocityX:v.x+ix/m-cos*yawRate*cgZ,
    velocityZ:v.z+iz/m+sin*yawRate*cgZ,yawRate});
}
/** Moving OBB vs moving OBB; finite masses, relative point velocity and yaw inertia on both sides. */
export function resolveCarPair(a:PhysicalCar,b:PhysicalCar):CollisionContact|undefined {
  const da=a.dynamics,db=b.dynamics;
  if(Math.abs(da.chassisY-db.chassisY)>Math.max(a.dimensions.height??1.5,b.dimensions.height??1.5))return;
  const dx=da.x-db.x,dz=da.z-db.z;
  if(Math.hypot(dx,dz)>(a.dimensions.length+b.dimensions.length)*.6)return;
  let depth=Infinity,nx=0,nz=0;
  for(const yaw of [da.yaw,db.yaw])for(let axis=0;axis<2;axis++) {
    const x=axis?Math.sin(yaw):Math.cos(yaw),z=axis?Math.cos(yaw):-Math.sin(yaw);
    const ra=Math.abs(Math.cos(da.yaw)*x-Math.sin(da.yaw)*z)*a.dimensions.width/2+Math.abs(Math.sin(da.yaw)*x+Math.cos(da.yaw)*z)*a.dimensions.length/2;
    const rb=Math.abs(Math.cos(db.yaw)*x-Math.sin(db.yaw)*z)*b.dimensions.width/2+Math.abs(Math.sin(db.yaw)*x+Math.cos(db.yaw)*z)*b.dimensions.length/2;
    const separation=dx*x+dz*z,overlap=ra+rb-Math.abs(separation);if(overlap<0)return;
    if(overlap<depth){depth=overlap;nx=x*Math.sign(separation||1);nz=z*Math.sign(separation||1);}
  }
  const va=velocity(a),vb=velocity(b),px=(da.x+db.x)/2,pz=(da.z+db.z)/2;
  const cgA=centerOfMassOffsetZ(da.config),cgB=centerOfMassOffsetZ(db.config);
  const armA=(pz-da.z-Math.cos(da.yaw)*cgA)*nx-(px-da.x-Math.sin(da.yaw)*cgA)*nz;
  const armB=(pz-db.z-Math.cos(db.yaw)*cgB)*nx-(px-db.x-Math.sin(db.yaw)*cgB)*nz;
  const rel=(va.x-vb.x)*nx+(va.z-vb.z)*nz+da.yawRate*armA-db.yawRate*armB;
  const invA=1/da.effectiveVehicleMass,invB=1/db.effectiveVehicleMass;
  const impulse=Math.max(0,-1.08*rel/(invA+invB+armA*armA/da.config.yawInertia+armB*armB/db.config.yawInertia));
  const correction=Math.max(0,depth+.001)/(invA+invB);
  change(a,nx*correction*invA,nz*correction*invA,nx*impulse,nz*impulse,px,pz);
  change(b,-nx*correction*invB,-nz*correction*invB,-nx*impulse,-nz*impulse,px,pz);
  return {colliderId:b.id,point:{x:px,z:pz},normal:{x:nx,z:nz},penetration:depth,inwardSpeed:Math.max(0,-rel)};
}

/** Limb sphere/capsule samples against the swept moving vehicle envelope.
 * The swept slab prevents narrow pedestrians being skipped at the fixed 120Hz timestep. */
export function resolveCarBody(car:PhysicalCar,body:ArticulatedBody,id:string,dt:number):CollisionContact|undefined {
  const reach=car.dimensions.length*.5+3+(Math.abs(car.dynamics.speed)+Math.hypot(body.velocity.x,body.velocity.z))*dt;
  if(Math.abs(car.dynamics.x-body.center.x)>reach||Math.abs(car.dynamics.z-body.center.z)>reach)return;
  const d=car.dynamics,v=velocity(car),c=Math.cos(d.yaw),s=Math.sin(d.yaw),bottom=d.chassisY+(car.dimensions.groundClearance??.12),cgZ=centerOfMassOffsetZ(d.config);
  let contact:CollisionContact|undefined;
  for(let i=0;i<body.nodes.length;i++) {
    const p=body.nodes[i]!,q=p.position;
    if(q.y+p.radius<bottom||q.y-p.radius>d.chassisY+(car.dimensions.height??1.5))continue;
    const dx=q.x-d.x,dz=q.z-d.z,x=c*dx-s*dz,z=s*dx+c*dz;
    const hw=car.dimensions.width/2+p.radius,hl=car.dimensions.length/2+p.radius;
    let hit=Math.abs(x)<hw&&Math.abs(z)<hl;
    let sweptX=0,sweptZ=0;
    if(!hit) {
      const startX=x+(c*(v.x-p.velocity.x)-s*(v.z-p.velocity.z)-d.yawRate*cgZ)*dt;
      const startZ=z+(s*(v.x-p.velocity.x)+c*(v.z-p.velocity.z))*dt;
      let enter=0,exit=1;
      for(const [axis,start,end,half]of [[0,startX,x,hw],[1,startZ,z,hl]]) {
        const delta=end!-start!;
        if(Math.abs(delta)<1e-9){if(Math.abs(start!)>half!){exit=-1;break;}continue;}
        const a=(-half!-start!)/delta,b=(half!-start!)/delta;
        const near=Math.min(a,b);if(near>=enter){enter=near;sweptX=axis===0?-Math.sign(delta):0;sweptZ=axis===1?-Math.sign(delta):0;}
        exit=Math.min(exit,Math.max(a,b));
      }
      hit=enter<=exit&&enter<=1&&exit>=0;
    }
    if(!hit)continue;
    const px=hw-Math.abs(x),pz=hl-Math.abs(z);
    const localX=sweptX||sweptZ?sweptX:px<pz?Math.sign(x||1):0,localZ=sweptX||sweptZ?sweptZ:px<pz?0:Math.sign(z||1);
    const nx=c*localX+s*localZ,nz=-s*localX+c*localZ;
    const arm=(q.z-d.z-c*cgZ)*nx-(q.x-d.x-s*cgZ)*nz,impactVelocity=velocity(car);
    const rel=(p.velocity.x-impactVelocity.x)*nx+(p.velocity.z-impactVelocity.z)*nz-d.yawRate*arm;
    const impulse=Math.max(0,-1.02*rel/(1/p.mass+1/d.effectiveVehicleMass+arm*arm/d.config.yawInertia));
    if(impulse>0){body.impulse(i,nx*impulse,0,nz*impulse);change(car,0,0,-nx*impulse,-nz*impulse,q.x,q.z);}
    const depth=Math.max(0,Math.min(px,pz));q.x+=nx*(depth+.002);q.z+=nz*(depth+.002);
    if(!contact)contact={colliderId:id,point:{x:q.x,z:q.z},normal:{x:-nx,z:-nz},penetration:depth,inwardSpeed:Math.max(0,-rel)};
  }
  return contact;
}
export function resolveBodies(a:ArticulatedBody,b:ArticulatedBody):void {
  if(a.center.distanceToSquared(b.center)>16)return;
  for(let i=0;i<a.nodes.length;i++)for(let j=0;j<b.nodes.length;j++) {
    const p=a.nodes[i]!,q=b.nodes[j]!,dx=p.position.x-q.position.x,dy=p.position.y-q.position.y,dz=p.position.z-q.position.z;
    const length=Math.hypot(dx,dy,dz),overlap=p.radius+q.radius-length;if(overlap<=0||length<1e-8)continue;
    const nx=dx/length,ny=dy/length,nz=dz/length,inv=1/p.mass+1/q.mass;
    const aShift=overlap/p.mass/inv,bShift=overlap/q.mass/inv;
    p.position.x+=nx*aShift;p.position.y+=ny*aShift;p.position.z+=nz*aShift;
    q.position.x-=nx*bShift;q.position.y-=ny*bShift;q.position.z-=nz*bShift;
    const rel=(p.velocity.x-q.velocity.x)*nx+(p.velocity.y-q.velocity.y)*ny+(p.velocity.z-q.velocity.z)*nz;
    const impulse=Math.max(0,-rel/inv);
    a.impulse(i,nx*impulse,ny*impulse,nz*impulse);b.impulse(j,-nx*impulse,-ny*impulse,-nz*impulse);
  }
}
