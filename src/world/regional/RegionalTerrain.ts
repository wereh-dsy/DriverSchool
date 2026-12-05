import { BufferGeometry, DataTexture, Float32BufferAttribute, Group, Mesh, MeshLambertMaterial, NearestFilter, Vector2 } from 'three';
import type { CityMapData, CityPoint } from '../city/CityMapData';
import { RegionalTerrainClearance } from './RegionalTerrainClearance';
import { importVisualGeometry, type TerrainVisualData } from '../city/VisualStreamingData';
import {cityTerrainOffsetAt} from '../city/CityTerrain';
import {roadCrossfallAt} from '../city/RoadCrossfall';
import {mountainReliefHeight} from './MountainRelief';
import {roadEdgeChains} from '../city/RoadEdgeChain';
import {roadEdges} from '../city/geometry';
import {roadPavementTriangle} from '../city/RoadPavementSurface';
import { drain } from '../../loading/Loading';

interface EarthworkSegment { a: CityPoint; b: CityPoint; halfWidth: number; tunnel: boolean; bridge:boolean; ramp:boolean; bankReserve:number; bankA:number;bankB:number; bridgeDropA:number; bridgeDropB:number }
interface FormationPlane {contains:(x:number,z:number)=>boolean;heightAt:(x:number,z:number)=>number}
interface ParkingFormation {x:number;z:number;y:number;cos:number;sin:number;width:number;depth:number}
const samplerCache=new WeakMap<CityMapData,RegionalTerrainSampler>();
export function regionalTerrainSampler(map:CityMapData):RegionalTerrainSampler {let sampler=samplerCache.get(map);if(!sampler){sampler=new RegionalTerrainSampler(map);samplerCache.set(map,sampler);}return sampler;}
export function* prepareRegionalTerrainSamplerSteps(map: CityMapData): Generator<void> {
  if (samplerCache.has(map)) return;
  const sampler = new RegionalTerrainSampler(map, true);
  yield* sampler.initialization;
  samplerCache.set(map, sampler);
}
const blend=(v:number)=>{v=Math.max(0,Math.min(1,v));return v*v*(3-2*v);};
const MOUNTAIN_TERRAIN_STEPS=160;
/** Shared terrain support profile and 100m spatial buckets. No whole-region contact scan. */
export class RegionalTerrainSampler {
  readonly cityAreas: {minX:number;maxX:number;minZ:number;maxZ:number}[];
  private readonly buckets=new Map<string,EarthworkSegment[]>();
  private readonly formationPlanes=new Map<string,FormationPlane[]>();
  private readonly parkingFormations=new Map<string,ParkingFormation[]>();
  private readonly supportGrid=new Map<string,number>();
  private readonly westCrossings:CityPoint[];
  readonly initialization: Generator<void>;
  constructor(readonly map:CityMapData, deferred = false) {
    this.cityAreas=[map.regional!.cityBounds,...map.regional!.cityExtensions??[]];
    this.westCrossings=map.regional!.structures.filter(s=>s.kind==='bridge'&&s.routes.includes('S37')).map(s=>s.center).sort((a,b)=>a.z-b.z);
    this.initialization = this.initialize(map);
    if (!deferred) drain(this.initialization);
  }
  private *initialize(map: CityMapData): Generator<void> {
    const profile=map.regional?.terrainProfile;
    const influence=profile?.roadCutWidth!==undefined?profile.roadCutWidth+30:profile?250:90;
    for(const road of map.roads) {
      if(!road.id.startsWith('regional:'))continue;
      let station=0;
      const bridgeLength=road.corridorSection==='BRIDGE'?road.centerline.reduce((d,p,i,a)=>i?d+Math.hypot(p.x-a[i-1]!.x,p.z-a[i-1]!.z):d,0):0;
      const bridgeDrop=(d:number)=>bridgeLength?12*blend(Math.min(d,bridgeLength-d)/25):0;
      for(let i=1;i<road.centerline.length;i++) {
        if (i % 64 === 1) yield;
        const pavedHalfWidth=road.laneCount*road.laneWidth/2+Math.max(road.shoulders?.left??0,road.shoulders?.right??0);
        const a=road.centerline[i-1]!,b=road.centerline[i]!,next=station+Math.hypot(b.x-a.x,b.z-a.z),s={a,b,halfWidth:profile?.roadCutWidth!==undefined?pavedHalfWidth:road.laneCount*road.laneWidth/2+4,tunnel:road.corridorSection==='TUNNEL',bridge:road.corridorSection==='BRIDGE',ramp:road.corridorSection==='RAMP',bankReserve:Math.max(Math.abs(roadCrossfallAt(road,station)),Math.abs(roadCrossfallAt(road,next)))*pavedHalfWidth,bankA:roadCrossfallAt(road,station),bankB:roadCrossfallAt(road,next),bridgeDropA:bridgeDrop(station),bridgeDropB:bridgeDrop(next)};
        station=next;
        for(let x=Math.floor((Math.min(a.x,b.x)-influence)/100);x<=Math.floor((Math.max(a.x,b.x)+influence)/100);x++)for(let z=Math.floor((Math.min(a.z,b.z)-influence)/100);z<=Math.floor((Math.max(a.z,b.z)+influence)/100);z++) {
          const key=`${x},${z}`,bucket=this.buckets.get(key)??[];bucket.push(s);this.buckets.set(key,bucket);
        }
      }
      if(profile?.roadCutWidth!==undefined&&road.corridorSection!=='TUNNEL'&&road.corridorSection!=='BRIDGE'){
        // Pavement and two soft verges use the production edge chain, including
        // its bank and shared road-ID seams. Keep the asphalt's own diagonal.
        const edges=roadEdges(road),chain=roadEdgeChains(map),offsets=[edges.left-4,edges.left,edges.right,edges.right+4],strips=offsets.map(offset=>chain.edge(road,offset));
        for(let strip=1;strip<strips.length;strip++)for(let i=1;i<strips[strip]!.length;i++){
          if(i%64===1)yield;
          const left=strips[strip-1]!,right=strips[strip]!;
          for(const [a,b,c]of [[left[i-1]!,right[i-1]!,left[i]!],[right[i-1]!,right[i]!,left[i]!]]){
            if(Math.abs((b!.x-a!.x)*(c!.z-a!.z)-(b!.z-a!.z)*(c!.x-a!.x))<1e-8)continue;
            const plane=roadPavementTriangle(a!,b!,c!,1),patch={contains:plane.contains(0),heightAt:plane.heightAt};
            for(let x=Math.floor(Math.min(a!.x,b!.x,c!.x)/20);x<=Math.floor(Math.max(a!.x,b!.x,c!.x)/20);x++)for(let z=Math.floor(Math.min(a!.z,b!.z,c!.z)/20);z<=Math.floor(Math.max(a!.z,b!.z,c!.z)/20);z++){
              const key=`${x},${z}`,bucket=this.formationPlanes.get(key)??[];bucket.push(patch);this.formationPlanes.set(key,bucket);
            }
          }
        }
      }
    }
    if(profile?.roadCutWidth!==undefined)for(const object of map.objects)if(object.prefabId==='parking'){
      const pad={x:object.position.x,z:object.position.z,y:(object.position.y??0)-.015,cos:Math.cos(object.rotation),sin:Math.sin(object.rotation),width:15*(object.scale?.x??1),depth:12*(object.scale?.z??1)},radius=Math.hypot(pad.width,pad.depth)+20;
      for(let x=Math.floor((pad.x-radius)/100);x<=Math.floor((pad.x+radius)/100);x++)for(let z=Math.floor((pad.z-radius)/100);z<=Math.floor((pad.z+radius)/100);z++){
        const key=`${x},${z}`,bucket=this.parkingFormations.get(key)??[];bucket.push(pad);this.parkingFormations.set(key,bucket);
      }
      yield;
    }
  }
  /** Smooth, low-frequency shoreline shared by terrain, water tiles and diagnostics. */
  shoreAt(x:number):number|undefined {
    const coast=this.map.regional?.coast;if(!coast||x<coast.minX||x>coast.maxX)return undefined;
    for(let i=1;i<coast.shoreline.length;i++){const a=coast.shoreline[i-1]!,b=coast.shoreline[i]!;if(x<=b.x){const t=blend((x-a.x)/(b.x-a.x));return a.z+(b.z-a.z)*t;}}
    return coast.shoreline.at(-1)?.z;
  }
  waterAt(x:number,z:number):boolean {
    if(this.map.regional?.terrainProfile)return false;
    const shore=this.shoreAt(x);if(shore!==undefined)return z>shore;
    const east=6250+z*.08+80*Math.sin(z/1300);
    const a=this.westCrossings[0],b=this.westCrossings[1],t=a&&b?(z-a.z)/(b.z-a.z):0;
    const west=a&&b?a.x+(b.x-a.x)*t+220*Math.sin(t*Math.PI*2):-3450-500*Math.sin(z/850);
    return x>4000&&Math.abs(x-east)<260 || x < -2600&&Math.abs(x-west)<42 || x>6800&&Math.abs((z+50)%900)<12;
  }
  macroHeight(x:number,z:number):number {
    const profile=this.map.regional?.terrainProfile;
    if(profile?.ridges)return mountainReliefHeight(profile,x,z)-.04;
    if(profile)return profile.baseHeight+cityTerrainOffsetAt(this.map.environment.landforms,x,z)-.04;
    if(this.cityAreas.some(city=>x>=city.minX&&x<=city.maxX&&z>=city.minZ&&z<=city.maxZ))return -.04+cityTerrainOffsetAt(this.map.environment.landforms,x,z);
    const north=blend((-z-2100)/2200);
    const ridge=55*Math.exp(-(((z+3250)/380)**2))+65*Math.exp(-(((z+5050)/540)**2));
    const valley=12+10*Math.sin(x/1600)**2;
    let height=north*(ridge+valley)+blend((-x-2500)/1600)*10*(.6+.4*Math.sin(z/780));
    if(this.map.regional?.highways&&x>4500&&z<-5300)height+=55*Math.exp(-(((x-5350)/1500)**2)-(((z+6500)/650)**2));
    if(this.waterAt(x,z))height=-7;
    const coast=this.map.regional?.coast,shore=this.shoreAt(x);
    if(coast&&shore!==undefined){const distance=z-shore,width=coast.transitionWidth/2;
      const coastal=coast.seaLevel+(distance<0?coast.landHeight-coast.seaLevel:8)*Math.tanh(-distance/width);
      height+=(coastal-height)*blend((x-coast.minX)/1000);
    }
    return height-.04;
  }
  private projection(x:number,z:number,s:EarthworkSegment) {
    const dx=s.b.x-s.a.x,dz=s.b.z-s.a.z,t=Math.max(0,Math.min(1,((x-s.a.x)*dx+(z-s.a.z)*dz)/(dx*dx+dz*dz)));
    return {distance:Math.hypot(x-s.a.x-dx*t,z-s.a.z-dz*t),height:(s.a.y??0)+((s.b.y??0)-(s.a.y??0))*t-s.bankReserve,bridgeDrop:s.bridgeDropA+(s.bridgeDropB-s.bridgeDropA)*t};
  }
  nearRoad(x:number,z:number,margin:number):boolean {return (this.buckets.get(`${Math.floor(x/100)},${Math.floor(z/100)}`)??[]).some(s=>this.projection(x,z,s).distance<s.halfWidth+margin);}
  heightAt(x:number,z:number):number {
    const formation=this.map.regional?.terrainProfile?.roadCutWidth;
    if(formation!==undefined){
      const natural=this.macroHeight(x,z);let cut=0,fill=0,bed=Infinity;
      for(const plane of this.formationPlanes.get(`${Math.floor(x/20)},${Math.floor(z/20)}`)??[])if(plane.contains(x,z))bed=Math.min(bed,plane.heightAt(x,z)-.015);
      for(const pad of this.parkingFormations.get(`${Math.floor(x/100)},${Math.floor(z/100)}`)??[]){
        const dx=x-pad.x,dz=z-pad.z,px=dx*pad.cos-dz*pad.sin,pz=dx*pad.sin+dz*pad.cos,d=Math.hypot(Math.max(0,Math.abs(px)-pad.width),Math.max(0,Math.abs(pz)-pad.depth));
        if(d<=4)bed=Math.min(bed,pad.y);
        else{const w=1-blend((d-4)/16);cut=Math.max(cut,(natural-pad.y)*w);fill=Math.max(fill,(pad.y-natural)*w);}
      }
      if(bed!==Infinity)return bed;
      for(const s of this.buckets.get(`${Math.floor(x/100)},${Math.floor(z/100)}`)??[]){
        if(s.tunnel||s.bridge)continue;
        const dx=s.b.x-s.a.x,dz=s.b.z-s.a.z,squared=dx*dx+dz*dz,length=Math.sqrt(squared),t=((x-s.a.x)*dx+(z-s.a.z)*dz)/squared;
        const q=this.projection(x,z,s),d=q.distance-s.halfWidth,extension=Math.max(0,-t,t-1)*length;
        if(d>=formation||extension>=8)continue;
        const lateral=(-(x-s.a.x)*dz+(z-s.a.z)*dx)/length,bank=s.bankA+(s.bankB-s.bankA)*Math.max(0,Math.min(1,t));
        const level=(s.a.y??0)+((s.b.y??0)-(s.a.y??0))*t+bank*lateral-.015,w=(1-blend((d-4)/(formation-4)))*(1-blend(extension/8));
        // Compact continuous cut/fill envelopes replace nearest-road switches.
        // A clamped segment endpoint must not become a horizontal stair tread.
        cut=Math.max(cut,(natural-level)*w);fill=Math.max(fill,(level-natural)*w);
      }
      return natural-cut+fill;
    }
    const radius=this.map.regional?.terrainProfile?220:65,flat=this.map.regional?.terrainProfile?10:25;
    let result=this.macroHeight(x,z),best=Infinity,selected:EarthworkSegment|undefined,height=0;
    let selectedDrop=0;
    let weighted=result*.002,weightSum=.002;
    for(const s of this.buckets.get(`${Math.floor(x/100)},${Math.floor(z/100)}`)??[]) {
      const q=this.projection(x,z,s),distance=q.distance-s.halfWidth;
      if(distance<best){best=distance;selected=s;height=q.height;selectedDrop=q.bridgeDrop;}
      if(this.map.regional?.terrainProfile&&!s.tunnel&&!s.bridge&&q.distance<radius){const w=(1-q.distance/radius)**4/(25+q.distance*q.distance);weighted+=(q.height-.04)*w;weightSum+=w;}
    }
    if(this.map.regional?.terrainProfile){
      // Compact weights vanish before bucket boundaries. A road's immediate
      // formation is exact; wider cuts/fills blend continuously into the ridge.
      // Do not repeatedly cap against clamped endpoints further along a grade:
      // that compounds hundreds of influences and hollows out the roadbed.
      result=weighted/weightSum;
      if(selected&&best<radius){
        if(selected.tunnel)result=Math.max(result,height+10);
        else if(selected.bridge)result=(height-.04-selectedDrop)*(1-blend(best/65))+result*blend(best/65);
        else {const u=blend((best-flat)/55);result=(height-.04)*(1-u)+result*u;}
      }
      for(const s of this.buckets.get(`${Math.floor(x/100)},${Math.floor(z/100)}`)??[]){
        if(s.tunnel)continue;
        const dx=s.b.x-s.a.x,dz=s.b.z-s.a.z,t=((x-s.a.x)*dx+(z-s.a.z)*dz)/(dx*dx+dz*dz);
        const tolerance=1/Math.hypot(dx,dz);
        if(t < -tolerance || t > 1+tolerance)continue;
        const q=this.projection(x,z,s),d=q.distance-s.halfWidth;
        if(d<flat){const cap=(s.a.y??0)+((s.b.y??0)-(s.a.y??0))*t-s.bankReserve-.04-(s.bridge?q.bridgeDrop:0);result=Math.min(result,cap);}
      }
      return result;
    }
    if(selected&&best<radius) {
      // Tunnels retain ridge cover; portals blend to the floor in short open approaches.
      if(selected.tunnel)return Math.max(result,height+10);
      // An elevated ramp keeps natural ground below it, but its approach must
      // cut through a hillside. Leaving ramps out of earthworks buried the T hubs.
      else if(selected.ramp)result=Math.min(result,height-.65)*(1-blend((best-25)/40))+result*blend((best-25)/40);
      else if(selected.bridge)result=Math.min(result,height-12)*(1-blend(best/65))+result*blend(best/65);
      else {const u=blend((best-flat)/(this.map.regional?.terrainProfile?radius-flat:65));result=(height-.04)*(1-u)+result*u;}
    }
    // A neighbouring higher deck must not raise a terrain triangle through a
    // lower road. Keep a full grid-cell margin under all open road footprints.
    for(const s of this.buckets.get(`${Math.floor(x/100)},${Math.floor(z/100)}`)??[]) {
      if(s.tunnel)continue;const q=this.projection(x,z,s),d=q.distance-s.halfWidth;
      if(d<radius){const u=blend((d-flat)/(radius-flat)),cap=q.height-(s.ramp||s.bridge ? .65 : .04);result=Math.min(result,cap*(1-u)+result*u);}
    }
    return result;
  }
  /** Collision and near terrain share one fixed triangulation. Analytic height
   * plus a finite-difference normal disagreed with the displayed cut/fill faces. */
  surfaceAt(x:number,z:number):{height:number;gx:number;gz:number}{
    const step=this.map.sectorSize/MOUNTAIN_TERRAIN_STEPS,a=Math.floor(x/step)*step,b=Math.floor(z/step)*step,u=(x-a)/step,v=(z-b)/step;
    const h00=this.supportHeightAt(a,b),h01=this.supportHeightAt(a,b+step),h11=this.supportHeightAt(a+step,b+step),h10=this.supportHeightAt(a+step,b);
    const gx=(u<=v?h11-h01:h10-h00)/step,gz=(u<=v?h01-h00:h11-h10)/step;
    return{height:u<=v?h00*(1-v)+h01*(v-u)+h11*u:h00*(1-u)+h11*v+h10*(u-v),gx,gz};
  }
  private supportHeightAt(x:number,z:number):number{
    const step=this.map.sectorSize/MOUNTAIN_TERRAIN_STEPS,key=`${Math.round(x/step)},${Math.round(z/step)}`;
    let value=this.supportGrid.get(key);
    if(value===undefined){value=this.heightAt(x,z);if(this.supportGrid.size>=4096)this.supportGrid.delete(this.supportGrid.keys().next().value!);this.supportGrid.set(key,value);}
    return value;
  }
}

/** Independent 500m chunks, rebuilt only when their distance tier changes. */
export class RegionalTerrain {
  private readonly land=new MeshLambertMaterial({vertexColors:true});
  private readonly water=new MeshLambertMaterial({color:0x507d87,transparent:true,opacity:.92});
  private readonly ocean=new MeshLambertMaterial({color:0x365f79});
  readonly farLand:MeshLambertMaterial;
  readonly farRoad:MeshLambertMaterial;
  private readonly farWater:MeshLambertMaterial;
  private readonly farOcean:MeshLambertMaterial;
  private readonly mask:DataTexture;
  private readonly maskData:Uint8Array;
  private readonly origin:Vector2;
  private readonly maskSize:Vector2;
  readonly sampler:RegionalTerrainSampler;
  readonly clearance:RegionalTerrainClearance;
  constructor(readonly map:CityMapData,clearance?:RegionalTerrainClearance){
    this.sampler=regionalTerrainSampler(map);
    this.clearance=clearance??new RegionalTerrainClearance(map);
    const b=map.regional!.terrainBounds,size=map.sectorSize;
    this.origin=new Vector2(Math.floor(b.minX/size),Math.floor(b.minZ/size));
    this.maskSize=new Vector2(Math.ceil(b.maxX/size)-this.origin.x,Math.ceil(b.maxZ/size)-this.origin.y);
    this.maskData=new Uint8Array(this.maskSize.x*this.maskSize.y*4);this.mask=new DataTexture(this.maskData,this.maskSize.x,this.maskSize.y);this.mask.magFilter=this.mask.minFilter=NearestFilter;this.mask.needsUpdate=true;
    this.farLand=this.land.clone();this.farWater=this.water.clone();this.farOcean=this.ocean.clone();
    for(const material of [this.farLand,this.farWater,this.farOcean]) {
      material.customProgramCacheKey=()=> 'regional-sector-mask-v1';
      material.onBeforeCompile=shader=>{
        shader.uniforms.regionalMask={value:this.mask};shader.uniforms.regionalOrigin={value:this.origin};shader.uniforms.regionalMaskSize={value:this.maskSize};shader.uniforms.regionalSectorSize={value:size};
        shader.vertexShader='varying vec2 regionalXZ;\n'+shader.vertexShader.replace('#include <worldpos_vertex>','#include <worldpos_vertex>\nregionalXZ=(modelMatrix*vec4(transformed,1.0)).xz;');
        shader.fragmentShader='varying vec2 regionalXZ;uniform sampler2D regionalMask;uniform vec2 regionalOrigin;uniform vec2 regionalMaskSize;uniform float regionalSectorSize;\n'+shader.fragmentShader.replace('#include <clipping_planes_fragment>','#include <clipping_planes_fragment>\nvec2 regionalUV=(floor(regionalXZ/regionalSectorSize)-regionalOrigin+0.5)/regionalMaskSize;if(texture2D(regionalMask,regionalUV).r>0.5)discard;');
      };
    }
    this.farRoad=this.farLand.clone();this.farRoad.onBeforeCompile=this.farLand.onBeforeCompile;this.farRoad.customProgramCacheKey=this.farLand.customProgramCacheKey;this.farRoad.polygonOffset=true;this.farRoad.polygonOffsetFactor=-1;this.farRoad.polygonOffsetUnits=-1;
    this.farRoad.userData.regionalTerrain=true;
  }
  setActive(key:string,active:boolean):void {const [x,z]=key.split(',').map(Number),index=((z!-this.origin.y)*this.maskSize.x+x!-this.origin.x)*4;if(index<0||index>=this.maskData.length)return;this.maskData[index]=active?255:0;this.mask.needsUpdate=true;}
  /** Coarse road ribbons follow their tier's rendered ground, retaining higher bridge decks. */
  drapeSilhouette(geometry:BufferGeometry,tier:'mid'|'far'):void {
    const positions=geometry.getAttribute('position'),size=this.map.sectorSize,step=size/(tier==='mid'?8:3),bounds=this.map.regional!.terrainBounds;
    const heights=new Map<string,number>(),height=(x:number,z:number)=>{const key=x+','+z;let h=heights.get(key);if(h===undefined){h=this.sampler.heightAt(x,z);heights.set(key,h);}return h;};
    for(let i=0;i<positions.count;i++){
      const x=positions.getX(i),z=positions.getZ(i),sx=Math.floor(x/size)*size,sz=Math.floor(z/size)*size;
      const gx=sx+Math.floor((x-sx)/step)*step,gz=sz+Math.floor((z-sz)/step)*step;
      const a=Math.max(bounds.minX,gx),b=Math.max(bounds.minZ,gz),c=Math.min(bounds.maxX,gx+step),d=Math.min(bounds.maxZ,gz+step);
      const u=(x-a)/(c-a),v=(z-b)/(d-b),h00=height(a,b),h01=height(a,d),h11=height(c,d),h10=height(c,b);
      const h=u<=v?h00*(1-v)+h01*(v-u)+h11*u:h00*(1-u)+h11*v+h10*(u-v);
      positions.setY(i,Math.max(positions.getY(i),h+.04));
    }
    positions.needsUpdate=true;geometry.computeVertexNormals();geometry.computeBoundingSphere();
  }
  build(key:string,tier:'near'|'mid'|'far'):Group {
    return drain(this.buildSteps(key, tier));
  }
  *buildSteps(key:string,tier:'near'|'mid'|'far'):Generator<void, Group> {
    const [sx,sz]=key.split(',').map(Number),size=this.map.sectorSize,x=sx!*size,z=sz!*size;
    const coast=this.map.regional?.coast,shoreA=this.sampler.shoreAt(x),shoreB=this.sampler.shoreAt(x+size);
    const oceanOnly=shoreA!==undefined&&shoreB!==undefined&&z>Math.max(shoreA,shoreB)+coast!.transitionWidth;
    const formation=this.map.regional?.terrainProfile?.roadCutWidth!==undefined;
    const steps=oceanOnly?1:tier==='near'?(formation?MOUNTAIN_TERRAIN_STEPS:40):tier==='mid'?8:3,step=size/steps,positions:number[]=[],colors:number[]=[],water:number[]=[];
    const terrainHeight=(px:number,pz:number)=>formation&&(Math.abs(px-x)<1e-6||Math.abs(px-x-size)<1e-6||Math.abs(pz-z)<1e-6||Math.abs(pz-z-size)<1e-6)?this.sampler.surfaceAt(px,pz).height:this.sampler.heightAt(px,pz);
    // Adjacent triangles share grid corners. Evaluate earthworks once per
    // corner instead of six times per cell; keep the existing triangulation.
    const heights=new Float64Array((steps+1)**2);heights.fill(NaN);
    const gridHeight=(px:number,pz:number)=>{
      const index=Math.round((px-x)/step)*(steps+1)+Math.round((pz-z)/step);
      let h=heights[index]!;if(Number.isNaN(h)){h=terrainHeight(px,pz);heights[index]=h;}return h;
    };
    const vertex=(px:number,pz:number,h:number)=>{
      positions.push(px,h,pz);
      const field=(Math.floor(px/210)+Math.floor(pz/170))%3;
      const profile=this.map.regional?.terrainProfile;
      if(profile?.ridges?.length){
        const patch=.5+.22*Math.sin(px/170+Math.sin(pz/210))+.18*Math.sin(pz/140+Math.sin(px/290));
        const ridge=blend((h-340)/470),stone=blend((h-650+patch*160)/200)*blend((patch-.38)/.45);
        const meadow=patch*(1-ridge);
        const red=.067+meadow*.052+ridge*.013,green=.126+meadow*.085+ridge*.027,blue=.046+meadow*.029+ridge*.033;
        colors.push(red+(.26-red)*stone,green+(.25-green)*stone,blue+(.218-blue)*stone);
        return;
      }
      const strata=.5+.5*Math.sin(px/53+pz/87+h/11);
      const color=profile ? h>285?[.38+strata*.1,.39+strata*.08,.32+strata*.07]:h>160?[.29+strata*.06,.37+strata*.04,.23+strata*.04]:[.34+strata*.06,.43+strata*.05,.27+strata*.03] : pz<-2400?[.29,.39,.24]:pz>2500?[.43,.44,.33]:px>3900?field===0?[.58,.59,.34]:field===1?[.46,.55,.29]:[.62,.56,.35]:[.37,.46,.29];colors.push(...color);
    };
    for(let i=0;i<steps;i++)for(let j=0;j<steps;j++){
      if ((i * steps + j) % 16 === 0) yield;
      const bounds=this.map.regional!.terrainBounds,a=Math.max(bounds.minX,x+i*step),b=Math.max(bounds.minZ,z+j*step),a1=Math.min(bounds.maxX,x+(i+1)*step),b1=Math.min(bounds.maxZ,z+(j+1)*step);
      if(a1<=a||b1<=b)continue;
      // Existing city's flat mesh owns city terrain and authored open cuts.
      if(this.sampler.cityAreas.some(city=>a>=city.minX&&a1<=city.maxX&&b>=city.minZ&&b1<=city.maxZ))continue;
      const triangle=(ax:number,az:number,bx:number,bz:number,cx:number,cz:number)=>{
        const original=[{x:ax,y:gridHeight(ax,az),z:az},{x:bx,y:gridHeight(bx,bz),z:bz},{x:cx,y:gridHeight(cx,cz),z:cz}];
        for(const polygon of this.clearance.clip(original))for(let k=1;k+1<polygon.length;k++)for(const p of [polygon[0]!,polygon[k]!,polygon[k+1]!])vertex(p.x,p.z,p.y??0);
      };
      if(this.map.regional?.terrainProfile&&(!formation||tier!=='near')&&(i===0||j===0||i===steps-1||j===steps-1)){
        // All three existing LOD tiers share identical authored-terrain edges.
        // Distant tiers follow the near tier's piecewise-linear boundary.
        // Interior cells retain their normal budgets.
        const perimeter:{x:number;z:number}[]=[{x:a,z:b}];
        const edge=(ax:number,az:number,bx:number,bz:number,refine:boolean)=>{
          if(refine){const horizontal=az===bz,start=horizontal?ax:az,end=horizontal?bx:bz,origin=horizontal?x:z;
            const divisions=formation?MOUNTAIN_TERRAIN_STEPS:120;
            const values:number[]=[];for(let k=1;k<divisions;k++){const v=origin+size*k/divisions;if(v>Math.min(start,end)+1e-7&&v<Math.max(start,end)-1e-7)values.push(v);}if(end<start)values.reverse();
            for(const v of values)perimeter.push(horizontal?{x:v,z:az}:{x:ax,z:v});
          }
          perimeter.push({x:bx,z:bz});
        };
        edge(a,b,a,b1,i===0);edge(a,b1,a1,b1,j===steps-1);edge(a1,b1,a1,b,i===steps-1);edge(a1,b,a,b,j===0);perimeter.pop();
        const centre={x:(a+a1)/2,z:(b+b1)/2},point=(p:{x:number;z:number})=>({...p,y:terrainHeight(p.x,p.z)});
        for(let k=0;k<perimeter.length;k++)for(const polygon of this.clearance.clip([point(centre),point(perimeter[k]!),point(perimeter[(k+1)%perimeter.length]!)]))for(let n=1;n+1<polygon.length;n++)for(const p of [polygon[0]!,polygon[n]!,polygon[n+1]!])vertex(p.x,p.z,p.y??0);
      }else{triangle(a,b,a,b1,a1,b1);triangle(a,b,a1,b1,a1,b);}
      // Existing rivers retain their old footprint; ocean geometry is authored below.
      if(this.sampler.shoreAt((a+a1)/2)===undefined&&this.sampler.waterAt((a+a1)/2,(b+b1)/2))water.push(a,-1,b,a,-1,b1,a1,-1,b1,a,-1,b,a1,-1,b1,a1,-1,b);
    }
    if(coast&&x+size>coast.minX&&x<coast.maxX){
      const bounds=this.map.regional!.terrainBounds,sea=coast.seaLevel;
      const minX=Math.max(x,coast.minX),maxX=Math.min(x+size,coast.maxX),minZ=Math.max(z,bounds.minZ),maxZ=Math.min(z+size,bounds.maxZ);
      // Two triangles on open sea; at most eight near the broad shoreline.
      const strips=oceanOnly?1:4;
      for(let i=0;i<strips;i++){const a=minX+(maxX-minX)*i/strips,b=minX+(maxX-minX)*(i+1)/strips;
        const sa=this.sampler.shoreAt(a)!,sb=this.sampler.shoreAt(b)!;
        const polygon=[{x:a,z:minZ,d:minZ-sa},{x:a,z:maxZ,d:maxZ-sa},{x:b,z:maxZ,d:maxZ-sb},{x:b,z:minZ,d:minZ-sb}],clipped:{x:number;z:number}[]=[];
        for(let j=0;j<polygon.length;j++){const p=polygon[j]!,q=polygon[(j+1)%polygon.length]!;if(p.d>=0)clipped.push(p);if((p.d>=0)!==(q.d>=0)){const t=p.d/(p.d-q.d);clipped.push({x:p.x+(q.x-p.x)*t,z:p.z+(q.z-p.z)*t});}}
        for(let k=1;k+1<clipped.length;k++)for(const p of [clipped[0]!,clipped[k]!,clipped[k+1]!])water.push(p.x,sea,p.z);
      }
    }
    const root=new Group();root.name=`Regional terrain ${key} ${tier}`;
    const geometry=new BufferGeometry();geometry.setAttribute('position',new Float32BufferAttribute(positions,3));geometry.setAttribute('color',new Float32BufferAttribute(colors,3));geometry.computeVertexNormals();
    const mesh=new Mesh(geometry,tier==='far'?this.farLand:this.land);mesh.receiveShadow=true;root.add(mesh);
    if(water.length){const g=new BufferGeometry();g.setAttribute('position',new Float32BufferAttribute(water,3));g.computeVertexNormals();root.add(new Mesh(g,this.materialFor(tier,1,key)));}
    return root;
  }
  get backgroundMaterials(){return [this.farLand,this.farWater,this.farOcean,this.farRoad];}
  public materialFor(tier: 'near' | 'mid' | 'far', index: number, key?:string) {
    const x=key?Number(key.split(',')[0])*this.map.sectorSize+this.map.sectorSize/2:undefined;
    const ocean=x!==undefined&&this.sampler.shoreAt(x)!==undefined;
    return index === 0 ? tier === 'far' ? this.farLand : this.land : ocean?tier==='far'?this.farOcean:this.ocean:tier === 'far' ? this.farWater : this.water;
  }
  public fromCompiled(data: TerrainVisualData): Group {
    const root = new Group(); root.name = `Regional terrain ${data.key} ${data.tier}`;
    data.geometries.forEach((g, i) => { const mesh = new Mesh(importVisualGeometry(g), this.materialFor(data.tier, i,data.key)); mesh.receiveShadow = i === 0; root.add(mesh); });
    return root;
  }
  dispose(){this.land.dispose();this.water.dispose();this.ocean.dispose();this.farLand.dispose();this.farRoad.dispose();this.farWater.dispose();this.farOcean.dispose();this.mask.dispose();}
}
