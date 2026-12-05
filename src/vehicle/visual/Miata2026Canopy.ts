import * as T from 'three';

/** Shared ND windshield surround. Eight-sided, tapered sheet section instead
 * of separate cylinders at the pillars/header. Only initialization allocates. */
export function buildMiataWindshieldSurround(root:T.Object3D,material:T.Material,interior=false):T.Mesh {
  const points=[[-.714,.818,-.830],[-.683,.923,-.728],[-.617,1.155,-.492],[-.594,1.192,-.462],
    [-.48,1.200,-.460],[0,1.205,-.460],[.48,1.200,-.460],[.594,1.192,-.462],
    [.617,1.155,-.492],[.683,.923,-.728],[.714,.818,-.830]];
  const path=new T.CatmullRomCurve3(points.map(p=>new T.Vector3(p[0],p[1],p[2])),false,'centripetal');
  const normal=new T.Vector3(0,.698,-.716).normalize(),vertices:number[]=[],indices:number[]=[];
  const bevel=[[-1,-.55],[-.65,-1],[.65,-1],[1,-.55],[1,.55],[.65,1],[-.65,1],[-1,.55]];
  const count=40;
  for(let i=0;i<=count;i++){
    const t=i/count,p=path.getPoint(t),tangent=path.getTangent(t),side=new T.Vector3().crossVectors(tangent,normal).normalize();
    const upper=T.MathUtils.smoothstep(p.y,1.10,1.195),w=interior?.016:.027-upper*.006,d=interior?.008:.017-upper*.003;
    if(interior)p.addScaledVector(normal,-.013);
    for(const [a,b] of bevel)vertices.push(p.x+side.x*a!*w+normal.x*b!*d,p.y+side.y*a!*w+normal.y*b!*d,p.z+side.z*a!*w+normal.z*b!*d);
  }
  for(let i=0;i<count;i++)for(let j=0;j<8;j++){
    const a=i*8+j,b=i*8+(j+1)%8,c=a+8,e=b+8;indices.push(a,b,c,b,e,c);
  }
  const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
  geometry.setIndex(indices);geometry.computeVertexNormals();
  const mesh=new T.Mesh(geometry,material);mesh.name=interior?'ND continuous interior windshield trim':'ND tapered continuous windshield surround';
  mesh.castShadow=mesh.receiveShadow=true;root.add(mesh);return mesh;
}

/** Closed roof hinge datums. +Z rearward; angles are each chord above -Z. */
export const MIATA_ROOF_POINTS=[new T.Vector2(.940,.815),new T.Vector2(.640,1.150),
  new T.Vector2(.100,1.215),new T.Vector2(-.460,1.195)] as const;
export const MIATA_ROOF_ANGLES=MIATA_ROOF_POINTS.slice(1).map((p,i)=>
  Math.atan2(p.y-MIATA_ROOF_POINTS[i]!.y,MIATA_ROOF_POINTS[i]!.x-p.x));
export const MIATA_ROOF_LENGTHS=MIATA_ROOF_POINTS.slice(1).map((p,i)=>p.distanceTo(MIATA_ROOF_POINTS[i]!));

/** Hermite profile shares tangents at the bow seams, with a shallow transverse crown. */
export function miataClosedRoofPoint(panel:number,q:number,t:number):T.Vector3 {
  const a=MIATA_ROOF_POINTS[panel]!,b=MIATA_ROOF_POINTS[panel+1]!,dz=a.x-b.x;
  const slopes=[1.0,.32,-.005,-.07],t2=t*t,t3=t2*t;
  const y=(2*t3-3*t2+1)*a.y+(t3-2*t2+t)*dz*slopes[panel]!+
    (-2*t3+3*t2)*b.y+(t3-t2)*dz*slopes[panel+1]!;
  const widths=[.560,.605,.615,.604],w=widths[panel]!+(widths[panel+1]!-widths[panel]!)*t;
  return new T.Vector3(q*w,y+.010*(1-q*q),a.x+(b.x-a.x)*t);
}

export function miataRoofLocal(panel:number,p:T.Vector3):T.Vector3 {
  const a=MIATA_ROOF_POINTS[panel]!,angle=MIATA_ROOF_ANGLES[panel]!,y=p.y-a.y,z=p.z-a.x;
  return new T.Vector3(p.x,y*Math.cos(angle)+z*Math.sin(angle),-y*Math.sin(angle)+z*Math.cos(angle));
}
