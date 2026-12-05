import { buildMiataWindshieldSurround, miataClosedRoofPoint } from './Miata2026Canopy';
import * as T from 'three';
import { box, tube, surface, ring, type Point } from './Miata2026Geometry';
import { createMiataExteriorAtlas, atlasUV, shapeAtlasUV } from './Miata2026ExteriorDetails';
import type { VehicleVisualConfig } from './VehicleVisualConfig';
import { localWheelPositions, VEHICLE_WHEEL_IDS, type VehicleWheelId } from '../VehicleDimensions';

/** Shape-preserving Hermite sections; no zero-slope kink at every authoring station. */
function bodyChannel(stations:readonly (readonly number[])[],column:number):(z:number)=>number {
  const slopes=stations.slice(1).map((b,i)=>(b[column]!-stations[i]![column]!)/(b[0]!-stations[i]![0]!));
  const tangents=stations.map((_,i)=>{
    if(i===0)return slopes[0]!;
    if(i===stations.length-1)return slopes[i-1]!;
    const a=slopes[i-1]!,b=slopes[i]!;
    return a*b<=0?0:2*a*b/(a+b);
  });
  return z=>{
    if(z<=stations[0]![0]!)return stations[0]![column]!;
    for(let i=1;i<stations.length;i++){
      const a=stations[i-1]!,b=stations[i]!;
      if(z<=b[0]!){const h=b[0]!-a[0]!,t=(z-a[0]!)/h,t2=t*t,t3=t2*t;
        return (2*t3-3*t2+1)*a[column]!+(t3-2*t2+t)*h*tangents[i-1]!+
          (-2*t3+3*t2)*b[column]!+(t3-t2)*h*tangents[i]!;
      }
    }return stations[stations.length-1]![column]!;
  };
}

/** ND soft-top body: swept nose/tail caps meet the flanks at common boundaries.
 * Axles, cockpit aperture and roof anchors remain on the existing vehicle datums. */
export function buildMiata2026Exterior(root:T.Group,c:VehicleVisualConfig):void {
  const paint=new T.MeshPhysicalMaterial({color:c.body.color,roughness:.29,metalness:.55,
    clearcoat:.85,clearcoatRoughness:.17,side:T.DoubleSide});
  const black=new T.MeshStandardMaterial({color:0x101216,roughness:.42,side:T.DoubleSide});
  const chrome=new T.MeshStandardMaterial({color:0xaab0b8,metalness:.92,roughness:.25});
  const glass=new T.MeshStandardMaterial({color:0x9cb5bd,transparent:true,opacity:.13,
    roughness:.08,depthWrite:false,side:T.DoubleSide});
  const lamp=new T.MeshStandardMaterial({color:0xb6cbd9,roughness:.19,metalness:.45});
  const red=new T.MeshStandardMaterial({color:0x7d0719,roughness:.22,metalness:.18});
  const atlas=createMiataExteriorAtlas();
  const grilleMat=new T.MeshStandardMaterial({map:atlas,color:0xffffff,roughness:.76,side:T.DoubleSide});
  const lensMat=new T.MeshStandardMaterial({map:atlas,color:0xaebbc6,roughness:.17,metalness:.25,side:T.DoubleSide});
  const tailMat=new T.MeshStandardMaterial({map:atlas,color:0xffffff,roughness:.19,side:T.DoubleSide});
  const badgeMat=new T.MeshBasicMaterial({map:atlas,transparent:true,depthWrite:false,side:T.DoubleSide});
  const seamMat=new T.MeshStandardMaterial({color:0x240b11,roughness:.8});
  const linerMat=new T.MeshStandardMaterial({color:0x050506,roughness:1,side:T.DoubleSide});
  const stations=[[-1.73,.790,.665,.230],[-1.50,.835,.731,.205],[-1.155,.8675,.790,.190],
    [-.73,.825,.735,.180],[0,.800,.735,.175],[.62,.835,.765,.190],
    [1.155,.8675,.800,.205],[1.50,.832,.750,.225],[1.78,.790,.690,.250]] as const;
  const width=bodyChannel(stations,1),shoulder=bodyChannel(stations,2),sill=bodyChannel(stations,3);
  const sideX=(z:number,v:number)=>width(z)-.045*(1-v)**2-.018*v**8-
    .022*Math.exp(-((z/.82)**4))*Math.sin(v*Math.PI)**2;
  const capSpan=(v:number,rear:boolean)=>sideX(rear?1.78-.025*(1-v)**2:-1.73+.035*(1-v)**2,v);
  const capY=(q:number,v:number,rear:boolean)=>{
    const z=rear?1.78-.025*(1-v)**2:-1.73+.035*(1-v)**2,t=Math.sin(v*Math.PI*.5);
    const center=rear?.25+(.715-.25)*t:.23+(.610-.23)*t;
    const edge=sill(z)+(shoulder(z)-sill(z))*t;
    return center+(edge-center)*Math.abs(q)**(rear?2:3);
  };
  // Invert the same welded cap section so insets remain on the curved surface.
  const capZ=(x:number,y:number,rear:boolean):number=>{
    let lo=0,hi=1;
    for(let n=0;n<14;n++){
      const v=(lo+hi)*.5,q=x/capSpan(v,rear);
      if(capY(q,v,rear)<y)lo=v;else hi=v;
    }
    const v=(lo+hi)*.5,q=Math.abs(x)/capSpan(v,rear);
    return rear?1.9575-.1775*q**2.4-.025*(1-v)**2:-1.9575+.2275*q**2.4+.035*(1-v)**2;
  };
  const frontZ=(x:number,y:number)=>capZ(x,y,false),rearZ=(x:number,y:number)=>capZ(x,y,true);
  const sideAtHeight=(z:number,y:number)=>sideX(z,Math.asin(T.MathUtils.clamp((y-sill(z))/(shoulder(z)-sill(z)),0,1))*2/Math.PI);
  const hoodPoint=(u:number,v:number):Point=>{
    const q=u*2-1,a=Math.abs(q),front=-1.9575+.2275*a**2.4,z=front+(-.78-front)*v;
    const center=.61+.135*T.MathUtils.smoothstep(v,0,1);
    return [q*(width(z)-.018),center+(shoulder(z)-center)*a**3,z];
  };
  const body=(mesh:T.Mesh)=>{mesh.userData.vehicleBodyPart='body';mesh.userData.miataContour=true;return mesh;};
  body(surface(root,'ND sculpted hood',32,18,hoodPoint,paint));
  for(const side of [-1,1]){
    body(surface(root,'ND curved flank with wheel openings',96,12,(u,v)=>{
      const front=-1.73+.035*(1-v)**2,rear=1.78-.025*(1-v)**2,z=front+(rear-front)*u;
      const r=.333,fy=Math.abs(z+1.155)<r?.299+Math.sqrt(Math.max(0,r*r-(z+1.155)**2)):sill(z);
      const ry=Math.abs(z-1.155)<r?.299+Math.sqrt(Math.max(0,r*r-(z-1.155)**2)):sill(z);
      const bottom=Math.max(sill(z),fy,ry);
      return [side*sideX(z,v),bottom+(shoulder(z)-bottom)*Math.sin(v*Math.PI*.5),z];
    },paint));
    body(surface(root,'ND fender crown and cockpit shoulder',8,48,(u,v)=>{
      const z=-.78+v*2.25,outer=width(z)-.018;
      return [side*(.704+(outer-.704)*u),.751+(shoulder(z)-.751)*u+.006*Math.sin(Math.PI*u),z];
    },paint));
    for(const z of [-1.155,1.155]){
      const linerGeo=new T.CylinderGeometry(.332,.332,.22,48,1,true,0,Math.PI);
      linerGeo.rotateZ(Math.PI*.5);
      const liner=new T.Mesh(linerGeo,linerMat);liner.name='ND inner wheel house liner';
      liner.position.set(side*.727,.299,z);root.add(liner);
    }
    box(root,'ND narrow rocker closure',[.027,.022,1.42],[side*.775,.183,.02],black);
    // The real door shut line follows the recessed flank, rather than floating on a flat plane.
    const doorPoints=[[-.66,.733],[-.64,.56],[-.58,.29],[-.50,.218],[.49,.218],[.65,.29],[.69,.60],[.68,.768]];
    const curve=new T.CatmullRomCurve3(doorPoints.map(([z,y])=>{
      return new T.Vector3(side*(sideAtHeight(z!,y!)+.001),y!,z!);
    }));
    const seam=new T.Mesh(new T.TubeGeometry(curve,56,.00115,4,false),seamMat);seam.name='ND fitted door perimeter';root.add(seam);
    const handle=box(root,'ND body color door handle',[.018,.026,.115],[side*(sideAtHeight(.46,.677)+.004),.677,.46],paint);
    box(handle,'ND door handle finger recess',[.004,.008,.078],[side*.011,-.007,0],black);
    const creasePoints:T.Vector3[]=[];
    for(let i=0;i<=24;i++){
      const v=.13+i/24*.83,p=hoodPoint(side<0?.13:.87,v);
      creasePoints.push(new T.Vector3(p[0],p[1]+.0012,p[2]));
    }
    const crease=new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(creasePoints),40,.00085,4,false),seamMat);
    crease.name='ND flush bonnet panel gap';root.add(crease);

    const eye=new T.Group();eye.name='Swept ND LED headlamp';eye.position.set(side*.607,.634,frontZ(.607,.634)-.005);
    eye.rotation.set(.22,-side*.40,-side*.07);root.add(eye);
    const outline=new T.Shape();outline.moveTo(side*-.145,.007);outline.quadraticCurveTo(side*-.080,.045,side*.080,.030);
    outline.quadraticCurveTo(side*.151,.022,side*.156,-.002);outline.quadraticCurveTo(side*.035,-.034,side*-.10,-.015);outline.closePath();
    const lensGeo=new T.ShapeGeometry(outline,28);shapeAtlasUV(lensGeo,0,256,1024,256);
    const lens=new T.Mesh(lensGeo,lensMat);lens.name='ND textured swept headlamp optics';eye.add(lens);
    const projector=new T.Mesh(new T.SphereGeometry(.026,24,16),lamp);
    projector.scale.set(1,.78,.33);projector.position.set(side*-.022,-.001,-.010);projector.userData.lightingKey='head';eye.add(projector);
    ring(eye,'ND projector iris trim',[side*-.022,-.001,-.009],.029,.0025,chrome);
    const drl=tube(eye,'ND upper LED optical guide',[side*-.121,.012,-.008],[side*.111,.021,-.008],.0027,lamp);drl.userData.lightingKey='position';
    const lower=box(root,'ND lower DRL dark inset',[.145,.026,.014],[side*.628,.437,frontZ(.628,.437)-.005],black);
    lower.rotation.y=-side*.43;
    box(lower,'ND lower LED daytime running light',[.123,.006,.003],[0,0,-.008],lamp).userData.lightingKey='position';
    const signal=box(root,'ND front amber lamp',[.055,.012,.005],[side*.715,.473,frontZ(.715,.473)-.006],lamp);
    signal.rotation.y=-side*.60;signal.userData.lightingKey=side<0?'left':'right';

    const tail=new T.Group();tail.name='ND rear circular and tapered lamp housing';tail.position.set(side*.592,.649,rearZ(.592,.649)+.005);
    tail.rotation.y=side*.40;root.add(tail);
    const backing=new T.Mesh(new T.CircleGeometry(.079,40),black);backing.name='ND rear lamp dark optical recess';tail.add(backing);
    const diskGeo=new T.CircleGeometry(.069,40);shapeAtlasUV(diskGeo,0,512,700,256);
    const disk=new T.Mesh(diskGeo,tailMat);disk.name='ND textured rear LED matrix';disk.position.z=.002;tail.add(disk);
    ring(tail,'ND round rear lamp',[0,0,.006],.059,.008,red).userData.lightingKey='tail';
    ring(tail,'ND rear brake ring',[0,0,.008],.039,.006,red).userData.lightingKey='brake';
    const wing=new T.Shape();wing.moveTo(side*.048,.027);wing.lineTo(side*.184,.019);wing.lineTo(side*.196,.005);wing.lineTo(side*.048,-.010);wing.closePath();
    const wingGeo=new T.ShapeGeometry(wing);shapeAtlasUV(wingGeo,0,512,1024,256);
    const wingMesh=new T.Mesh(wingGeo,tailMat);wingMesh.name='ND tapered rear optical wing';tail.add(wingMesh);
    box(tail,'ND rear amber element',[.081,.007,.004],[side*.110,.009,.006],red).userData.lightingKey=side<0?'left':'right';
    const reverse=box(root,'ND rear reverse lens',[.065,.019,.005],[side*.49,.335,rearZ(.49,.335)+.005],lamp);
    reverse.rotation.y=side*.3;reverse.userData.lightingKey='reverse';
    box(root,'ND rear reflector',[.096,.014,.005],[side*.658,.312,rearZ(.658,.312)+.005],red).rotation.y=side*.5;
  }
  body(surface(root,'ND swept rounded nose cap',40,14,(u,v)=>{
    const q=u*2-1,x=q*capSpan(v,false),y=capY(q,v,false);
    return [x,y,-1.9575+.2275*Math.abs(q)**2.4+.035*(1-v)**2];
  },paint));
  // Interior tessellation is required: a boundary-only polygon sinks behind the convex nose.
  const grillePoint=(u:number,v:number):Point=>{
    const half=.365+.12*Math.sin(Math.min(1,v*3)*Math.PI*.5),q=u*2-1,x=q*half;
    const y=.282+.245*v-.020*q*q*(2*v-1);
    return [x,y,frontZ(x,y)-.004];
  };
  const grille=surface(root,'ND recessed textured honeycomb grille',40,12,grillePoint,grilleMat);
  atlasUV(grille.geometry,0,0,1024,256);
  const mouthEdge:T.Vector3[]=[];
  for(let i=0;i<=24;i++)mouthEdge.push(new T.Vector3(...grillePoint(0,i/24)));
  for(let i=1;i<=48;i++)mouthEdge.push(new T.Vector3(...grillePoint(i/48,1)));
  for(let i=1;i<=24;i++)mouthEdge.push(new T.Vector3(...grillePoint(1,1-i/24)));
  for(let i=1;i<48;i++)mouthEdge.push(new T.Vector3(...grillePoint(1-i/48,0)));
  const grilleRim=new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(mouthEdge,true),144,.0035,6,true),black);
  grilleRim.name='ND rounded grille surround';root.add(grilleRim);
  surface(root,'Club curved gloss black front air dam',64,4,(u,v)=>{
    const x=(u*2-1)*.744,y=.224-.008*v;return [x,y,frontZ(x,.245)+v*.105];
  },black);
  body(surface(root,'ND rear trunk lid',28,14,(u,v)=>{
    const q=u*2-1,a=Math.abs(q),end=1.9575-.1775*a**2.4,z=1.47+(end-1.47)*v;
    const center=.765-(.765-.715)*T.MathUtils.smoothstep(v,0,1);
    return [q*(width(z)-.018),center+(shoulder(z)-center)*(a**3+(a*a-a**3)*v),z];
  },paint));
  body(surface(root,'ND tucked rounded rear bumper',40,14,(u,v)=>{
    const q=u*2-1,x=q*capSpan(v,true),y=capY(q,v,true);
    return [x,y,1.9575-.1775*Math.abs(q)**2.4-.025*(1-v)**2];
  },paint));
  surface(root,'ND inset rear lower valance',56,6,(u,v)=>{
    const x=(u*2-1)*.65,y=.257+v*.055;return [x,y,rearZ(x,y)+.004];
  },black);
  surface(root,'Club curved rear lip spoiler',48,4,(u,v)=>{
    const q=u*2-1,x=q*.61,z=1.902-.105*q*q-v*.047;
    return [x,.733-.019*q*q+v*.013,z];
  },black);
  const plateGeo=new T.PlaneGeometry(.31,.10);atlasUV(plateGeo,16,906,992,110);
  const plate=new T.Mesh(plateGeo,grilleMat);plate.name='ND rear plate inset';plate.position.set(0,.457,rearZ(0,.457)+.005);root.add(plate);
  const badgeGeo=new T.PlaneGeometry(.115,.027);atlasUV(badgeGeo,0,780,512,105);
  const rearBadge=new T.Mesh(badgeGeo,badgeMat);rearBadge.name='ND MX-5 rear badge';rearBadge.position.set(-.38,.598,rearZ(.38,.598)+.007);rearBadge.rotation.y=-.19;root.add(rearBadge);
  for(const x of [.48,.565]){
    tube(root,'ND dual polished exhaust tip',[x,.276,1.79],[x,.276,1.979],.033,chrome);
    const hole=new T.Mesh(new T.CircleGeometry(.0255,24),black);hole.position.set(x,.276,1.981);root.add(hole);
  }
  box(root,'Soft top storage well',[1.37,.035,.68],[0,.60,1.13],black);
  for(const side of [-1,1])box(root,'ND soft top well side wall',[.028,.15,.68],[side*.685,.68,1.13],black);
  box(root,'ND soft top well rear wall',[1.37,.15,.028],[0,.68,1.47],black);
  // Permanent glass, soft-top aperture and mirror/camera datums are unchanged.
  surface(root,'MX-5 bonded windshield',20,10,(u,v)=>[(u*2-1)*(.714-.11*v),.82+.38*v,-.83+.37*v],glass);
  buildMiataWindshieldSurround(root,paint);
  surface(root,'ND integrated lower windshield gasket',24,2,(u,v)=>[(u*2-1)*.714,.816-v*.010,-.832+v*.018],black);
  for(const side of [-1,1])surface(root,'MX-5 side window',14,5,(u,v)=>{
    const topZ=-.46+u*1.10;
    const top=topZ<=.10?miataClosedRoofPoint(2,side,(.10-topZ)/.56):miataClosedRoofPoint(1,side,(.64-topZ)/.54);
    const z0=-.78+v*.32,z1=.75-v*.11;
    return [side*.708+(top.x-side*.708)*v,.753+(top.y-.012-.753)*v,z0+(z1-z0)*u];
  },glass);
  const emblem=(name:string,y:number,z:number,rear:boolean)=>{
    const badge=ring(root,name,[0,y,z],.026,.0035,chrome);badge.scale.x=1.35;
    const a=rear?1:-1;
    tube(root,name+' left wing',[-.028,y+.006,z+a*.003],[0,y-.009,z+a*.003],.0025,chrome);
    tube(root,name+' right wing',[0,y-.009,z+a*.003],[.028,y+.006,z+a*.003],.0025,chrome);
  };
  emblem('Mazda nose badge',.574,frontZ(0,.574)-.004,false);
  emblem('Mazda rear badge',.602,rearZ(0,.602)+.004,true);
}

export function buildMiata2026Wheels(root:T.Group,c:VehicleVisualConfig):{pivots:Record<VehicleWheelId,T.Group>;wheels:T.Mesh[]} {
  const pivots={} as Record<VehicleWheelId,T.Group>, wheels:T.Mesh[]=[];
  const rubber=new T.MeshStandardMaterial({color:0x141518,roughness:.9});
  const alloy=new T.MeshStandardMaterial({color:0x292b30,roughness:.26,metalness:.8});
  const steel=new T.MeshStandardMaterial({color:0x777b80,roughness:.4,metalness:.8});
  const tyre=new T.CylinderGeometry(c.wheelRadius,c.wheelRadius,.205,40);tyre.rotateZ(Math.PI/2);
  const pos=localWheelPositions(c.dimensions);
  for(const id of VEHICLE_WHEEL_IDS) {
    const p=pos[id], side=p.x<0?-1:1, pivot=new T.Group();pivot.userData.wheelId=id;pivot.name=id+' ND wheel pivot';
    pivot.position.set(p.x,p.y-(c.staticBodyOffsetY??0),p.z);root.add(pivot);pivots[id]=pivot;
    const wheel=new T.Mesh(tyre,rubber);wheel.name='205/45 R17 tyre';pivot.add(wheel);wheels.push(wheel);
    const rim=ring(wheel,'17 inch black rim',[side*.106,0,0],.216,.012,alloy);rim.rotation.y=Math.PI/2;
    const disc=new T.Mesh(new T.CylinderGeometry(.138,.138,.008,32),steel);disc.rotation.z=Math.PI/2;wheel.add(disc);
    for(let i=0;i<8;i++) {
      const a=i*Math.PI/4,spoke=box(wheel,'Club eight spoke alloy',[.024,.025,.185],[side*.107,Math.sin(a)*.105,Math.cos(a)*.105],alloy);
      spoke.rotation.x=-a;
    }
    const hub=new T.Mesh(new T.CylinderGeometry(.045,.045,.025,20),alloy);hub.rotation.z=Math.PI/2;hub.position.x=side*.11;wheel.add(hub);
    for(let i=0;i<4;i++){
      const a=i*Math.PI/2;box(wheel,'Four lug fastener',[.01,.008,.008],[side*.125,Math.sin(a)*.032,Math.cos(a)*.032],steel);
    }
  }
  return {pivots,wheels};
}
