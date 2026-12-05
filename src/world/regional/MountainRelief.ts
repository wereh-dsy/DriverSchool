import type {RegionalData} from './RegionalData';
type Profile=NonNullable<RegionalData['terrainProfile']>;
const smooth=(v:number)=>v*v*(3-2*v);
function noise(x:number,z:number):number {
 const ix=Math.floor(x),iz=Math.floor(z),u=smooth(x-ix),v=smooth(z-iz);
 const hash=(a:number,b:number)=>{let n=Math.imul(a,374761393)^Math.imul(b,668265263)^731; n=Math.imul(n^(n>>>13),1274126177);return ((n^(n>>>16))>>>0)/4294967295;};
 const a=hash(ix,iz),b=hash(ix+1,iz),c=hash(ix,iz+1),d=hash(ix+1,iz+1);
 return ((a+(b-a)*u)*(1-v)+(c+(d-c)*u)*v)*2-1;
}
/** Terrain has no road dependency. Ridges, drainage divides and detail remain
 * fixed when a road is moved or deleted. Shared by authoring and live terrain. */
export function mountainReliefHeight(profile:Profile,x:number,z:number):number {
 let mountain=0;
 for(const ridge of profile.ridges??[])for(let i=1;i<ridge.points.length;i++){
  const a=ridge.points[i-1]!,b=ridge.points[i]!,dx=b.x-a.x,dz=b.z-a.z,t=Math.max(0,Math.min(1,((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz))),d=Math.hypot(x-a.x-dx*t,z-a.z-dz*t);
  const crest=(a.y??0)+((b.y??0)-(a.y??0))*t;
  mountain=Math.max(mountain,crest*Math.exp(-Math.pow(d/ridge.width,1.65)));
 }
 let valley=0;
 for(const channel of profile.valleys??[]){let distance=Infinity;for(let i=1;i<channel.points.length;i++){const a=channel.points[i-1]!,b=channel.points[i]!,dx=b.x-a.x,dz=b.z-a.z,t=Math.max(0,Math.min(1,((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz)));distance=Math.min(distance,Math.hypot(x-a.x-dx*t,z-a.z-dz*t));}valley+=channel.depth*Math.exp(-Math.pow(distance/channel.width,2));}
 const detail=(profile.detailAmplitude??10)*(noise(x/410,z/410)+.38*noise(x/135+37,z/135-19)+.1*noise(x/45-23,z/45+51));
 return profile.baseHeight+Math.max(0,mountain-valley)+detail*Math.min(1,mountain/120);
}
