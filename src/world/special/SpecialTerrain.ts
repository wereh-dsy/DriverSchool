/** Continuous authored terrain; roads, scenery foundations and physics sample the same field.
 * No nearest-road switches and no curb steps in the terrain mesh. */
const patches = [
  {x:-178,z:10,halfX:17,featherX:9,halfZ:0,featherZ:55,height:4},
  {x:-143,z:3,halfX:6,featherX:8,halfZ:0,featherZ:35,height:.5},
  {x:140,z:10,halfX:2.5,featherX:4,halfZ:15,featherZ:10,height:.5},
  {x:165,z:-207,halfX:4,featherX:6,halfZ:13,featherZ:35,height:-2},
] as const;
function blend(distance:number,flat:number,feather:number):number {
  const t=Math.max(0,Math.min(1,(distance-flat)/feather));
  return 1-t*t*(3-2*t);
}
export function specialTerrainHeight(x:number,z:number):number {
  let height=0;
  for(const p of patches)height+=p.height*blend(Math.abs(x-p.x),p.halfX,p.featherX)*blend(Math.abs(z-p.z),p.halfZ,p.featherZ);
  return height;
}
export function specialSidewalkAt(x:number,z:number):boolean {
  return specialSidewalkHeight(x,z)>1e-5;
}
function curbBlend(t:number):number {const u=Math.max(0,Math.min(1,t));return u*u*(3-2*u);}
export const SPECIAL_CURB_PROFILE={height:.13,innerBevel:.45,outerBevel:.4,endBevel:.45} as const;
/** Actual beveled curb profile, including lowered pavement through the side street.
 * The old zero-distance 13cm height jump was paired with an UP normal; it entered
 * the suspension stop as a large corrective launch impulse. Mesh and contact
 * now share a finite face and its gradient, with no speed/pose clamping. */
export function specialSidewalkHeight(x:number,z:number):number {
  const side=Math.abs(x);if(side<=3.5||side>=5.3||z<=-65||z>=85)return 0;
  const p=SPECIAL_CURB_PROFILE;
  const across=Math.min(curbBlend((side-3.5)/p.innerBevel),curbBlend((5.3-side)/p.outerBevel));
  const ends=Math.min(curbBlend((z+65)/p.endBevel),curbBlend((85-z)/p.endBevel));
  const junction=curbBlend((Math.abs(z+2)-3)/p.endBevel);
  return p.height*across*Math.min(ends,junction);
}
