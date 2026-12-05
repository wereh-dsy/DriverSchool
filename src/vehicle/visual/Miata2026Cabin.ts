import * as T from 'three';
import { box, tube, ring, surface } from './Miata2026Geometry';
import { InstrumentCluster } from './InstrumentCluster';
import type { InstrumentTelemetry } from './InstrumentCluster';
import type { VehicleVisualConfig } from './VehicleVisualConfig';
import type { Cockpit } from './Cockpit';
import { buildMiataWindshieldSurround } from './Miata2026Canopy';
import { Miata2026CenterDisplay } from './Miata2026CenterDisplay';

/** Two-seat ND cockpit; steering/gear nodes belong to the normal cockpit adapter. */
export function buildMiata2026Cabin(root: Cockpit, c: VehicleVisualConfig) {
  const trim=new T.MeshStandardMaterial({color:0x18191c,roughness:.86,side:T.DoubleSide});
  const leather=new T.MeshStandardMaterial({color:0x28282b,roughness:.8,side:T.DoubleSide});
  const suede=new T.MeshStandardMaterial({color:0x343437,roughness:1,side:T.DoubleSide});
  const satin=new T.MeshStandardMaterial({color:0x737a82,roughness:.4,metalness:.7});
  const paint=new T.MeshStandardMaterial({color:c.body.color,roughness:.3,metalness:.4});
  const glass=new T.MeshStandardMaterial({color:0x63808a,transparent:true,opacity:.17,side:T.DoubleSide,depthWrite:false});
  box(root,'ND cabin floor',[1.43,.040,1.55],[0,.196,.055],trim);
  box(root,'ND sealed front footwell firewall',[1.39,.45,.055],[0,.430,-.66],trim);
  box(root,'ND transmission tunnel',[.26,.22,1.30],[0,.32,.23],trim);
  box(root,'ND padded center armrest',[.22,.055,.39],[0,.46,.53],leather);
  surface(root,'ND padded curved dashboard',28,12,(u,v)=>{
    const x=(u*2-1)*.70,a=v*Math.PI*2;
    const end=T.MathUtils.smoothstep(Math.abs(x),.50,.70);
    const instrumentRecess=.10*(1-T.MathUtils.smoothstep(Math.abs(x+.35),.245,.305));
    return [x,.71+.085*Math.cos(a)-.025*end,
      -.57+.19*Math.sin(a)+.045*end-instrumentRecess*Math.max(0,Math.sin(a))];
  },trim);
  // Close the dashboard ends and the cowl-to-windshield return; no open tube edges.
  for(const side of [-1,1])surface(root,'ND closed dashboard end cap',20,2,(u,v)=>{
    const a=u*Math.PI*2;return [side*.70,.685+.085*v*Math.cos(a),-.525+.19*v*Math.sin(a)];
  },trim);
  surface(root,'ND sealed windshield cowl return',24,6,(u,v)=>{
    const x=(u*2-1)*(.714-.014*v),end=T.MathUtils.smoothstep(Math.abs(x),.50,.70);
    return [x,.816+(.795-.025*end-.816)*v,-.830+(.260+.045*end)*v];
  },trim);
  buildMiataWindshieldSurround(root,trim,true);
  box(root,'ND passenger lower dash',[.47,.16,.12],[.425,.585,-.445],trim);
  surface(root,'ND passenger dash underside return',8,3,(u,v)=>[.185+u*.51,.505-.012*v,-.385-.28*v],trim);
  const stackPoint=(u:number,v:number,back=false):[number,number,number]=>[
    (u*2-1)*(.127+.048*v),.430+.260*v,-.190-.205*v-.012*Math.sin(v*Math.PI)-(back?.035:0)];
  surface(root,'ND connected climate stack fascia',12,8,(u,v)=>stackPoint(u,v),trim);
  for(const side of [0,1])surface(root,'ND closed climate stack side',2,8,(u,v)=>{
    const p=stackPoint(side,v);p[2]-=u*.035;return p;
  },trim);
  // The fascia ends overlap the dashboard and tunnel only behind their visible skins.

  const instrument=new InstrumentCluster(c.instrumentCluster);
  instrument.position.set(...c.instrumentClusterTransform.position);
  instrument.rotation.set(...c.instrumentClusterTransform.rotation);
  instrument.scale.setScalar(c.instrumentClusterTransform.scale??1);root.add(instrument);
  // Round turbine vents, physical three-dial climate bank, raised 8.8 inch display.
  for(const x of [-.620,.12,.29,.620]) {
    const vent=ring(root,'ND round air vent',[x,.715,-.335],.042,.0035,satin);
    const barrel=new T.Mesh(new T.CylinderGeometry(.038,.038,.016,20),trim);
    barrel.name='ND recessed circular vent barrel';barrel.rotation.x=Math.PI/2;barrel.position.z=-.008;vent.add(barrel);
    ring(vent,'ND vent seated outer socket',[0,0,-.010],.043,.006,trim);
    for(const y of [-.019,0,.019])box(vent,'Vent directional vane',[2*Math.sqrt(.036**2-y*y),.002,.008],[0,y,.006],satin);
  }
  box(root,'ND center screen bezel',[.222,.095,.019],[.19,.839,-.49],trim);
  box(root,'ND center display mounting foot',[.112,.025,.045],[.19,.789,-.492],trim);
  const center=new Miata2026CenterDisplay();
  // A plane avoids repeating the complete screen on every side of a rounded box.
  const display=new T.Mesh(new T.PlaneGeometry(.207,.078),center.material);
  display.name='ND 8.8 inch center screen';display.position.set(.19,.841,-.478);root.add(display);
  for(const x of [-.095,0,.095]) {
    const v=(.59-.430)/.260,p=stackPoint(.5,v);
    const dial=ring(root,'Physical climate control dial',[x,.59,p[2]+.015],.029,.004,satin);
    const center=new T.Mesh(new T.CylinderGeometry(.025,.025,.020,20),trim);
    center.name='ND climate dial cylindrical grip';center.rotation.x=Math.PI/2;dial.add(center);
    box(dial,'Climate dial white index',[.003,.008,.002],[0,.017,.0115],satin);
  }
  root.steeringWheelBase.position.set(...c.steeringWheelPosition);
  root.steeringWheelBase.rotation.set(...c.steeringWheelRotation);
  root.steeringWheelBase.add(root.steeringWheelRotationGroup);root.add(root.steeringWheelBase);
  ring(root.steeringWheelRotationGroup,'ND leather steering rim',[0,0,0],.164,.016,leather);
  const hub=new T.Mesh(new T.CylinderGeometry(.059,.053,.035,24),trim);
  hub.name='ND rounded steering airbag hub';hub.rotation.x=Math.PI/2;root.steeringWheelRotationGroup.add(hub);
  for(const angle of [0,Math.PI,Math.PI*1.5]) {
    const spoke=box(root.steeringWheelRotationGroup,'ND three spoke steering',[.105,.028,.02],[Math.cos(angle)*.098,Math.sin(angle)*.098,0],trim);
    box(spoke,'ND thin satin spoke trim',[.082,.004,.004],[0,.008,.013],satin);
    spoke.rotation.z=angle;
  }
  if(c.centerMirrorTransform){
    const m=c.centerMirrorTransform;
    const mirror=box(root,'ND interior mirror rounded housing',[m.size[0]+.018,m.size[1]+.013,.024],m.position,trim);
    mirror.rotation.set(...m.rotation);
    tube(root,'ND interior mirror stalk',[m.position[0],1.185,-.46],[m.position[0],m.position[1],m.position[2]-.014],.008,trim);
  }
  ring(root.steeringWheelRotationGroup,'Mazda wheel badge',[0,0,.03],.024,.003,satin).scale.x=1.3;
  tube(root,'Steering column',[-.35,.61,-.44],[-.35,.69,-.14],.025,trim);
  root.gearLever.position.set(...c.gearLeverPosition); root.add(root.gearLever);
  box(root,'ND leather shifter gaiter',[.105,.035,.12],[c.gearLeverPosition[0],c.gearLeverPosition[1]-.02,c.gearLeverPosition[2]],leather);
  tube(root.gearLever,'Short throw manual gear lever',[0,0,0],[0,.08,0],.012,satin);
  const knob=new T.Mesh(new T.SphereGeometry(.029,20,12),leather);knob.name='ND six speed shift knob';knob.position.y=.09;root.gearLever.add(knob);
  // Engraved H gate is geometry, avoiding a new dynamic canvas.
  for(const x of [-.013,0,.013])tube(root.gearLever,'Six speed H pattern',[x,.119,-.010],[x,.119,.010],.001,satin);
  tube(root.gearLever,'H gate crossbar',[-.013,.119,0],[.013,.119,0],.001,satin);
  const handbrake=new T.Group();handbrake.name='ND handbrake hinge';handbrake.position.set(-.145,.439,.28);root.add(handbrake);
  box(root,'ND handbrake recessed mounting boot',[.049,.022,.105],[-.145,.430,.26],trim);
  tube(handbrake,'ND mechanical handbrake',[0,0,0],[0,.035,-.205],.014,leather);
  const pedals:T.Mesh[]=[];
  for(const x of [-.51,-.36,-.23]) {
    const pedal=box(root,x<-.45?'Clutch pedal':x<-.3?'Brake pedal':'Accelerator pedal',[.055,.075,.018],[x,.31,-.55],satin);
    pedal.rotation.x=-.3;pedals.push(pedal);
  }
  const wet=new T.MeshStandardMaterial({color:0x67808c,transparent:true,opacity:0,roughness:.1,depthWrite:false,
    side:T.DoubleSide,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1});
  const wetPatches:T.Mesh[]=[];
  for(const side of [-1,1]) {
    const x=side*.35;
    // Modest section count: one flowing seat shell rather than stacked box bolsters.
    const widthAt=(v:number)=>v<.58?.205-.012*v:v<.76?.198-(v-.58)*.20:v<.9?.162-(v-.76)*.40:.106-(v-.9)*.24;
    const seatPoint=(q:number,v:number,back=false):[number,number,number]=>[
      x+q*widthAt(v),.355+.655*v-.018*q*q*T.MathUtils.smoothstep(v,.83,1),
      .505+.115*v-.040*Math.abs(q)**3+(back?.052:0)-.014*Math.sin(v*Math.PI)];
    trimmedSurface(root,'ND sculpted continuous seat back',12,16,(u,v)=>seatPoint(u*2-1,v),
      (u,v)=>Math.abs(u*2-1)<.67&&((v>.07&&v<.71)||(v>.82&&v<.98)),leather,suede);
    surface(root,'ND enclosed seat back shell',12,10,(u,v)=>seatPoint(u*2-1,v,true),leather);
    for(const sign of [-1,1])surface(root,'ND seat back edge',2,14,(u,v)=>{
      const p=seatPoint(sign,v);p[2]+=.052*u;return p;
    },leather);
    for(const v of [0,1])surface(root,'ND closed seat back end',12,2,(u,t)=>{
      const p=seatPoint(u*2-1,v);p[2]+=.052*t;return p;
    },leather);
    const cushion=trimmedSurface(root,'ND shaped seat cushion',12,10,(u,v)=>{
      const q=u*2-1;return [x+q*(.205-.018*v),.346+.034*Math.abs(q)**3+.012*Math.sin(v*Math.PI),.51-.46*v];
    },(u,v)=>Math.abs(u*2-1)<.67&&v>.08&&v<.92,leather,suede);
    // Wet sheen uses the same triangles, offset less than a millimetre along Y.
    // This cannot become a floating rectangular sheet above a curved cushion.
    const wetGeometry=cushion.geometry.clone();wetGeometry.clearGroups();wetGeometry.translate(0,.0008,0);
    const patch=new T.Mesh(wetGeometry,wet);patch.name=side<0?'Cabin rain on driver seat':'Cabin rain on passenger seat';
    root.add(patch);wetPatches.push(patch);
    box(root,'ND seat cushion lower shell',[.39,.065,.42],[x,.313,.28],leather);
    // Permanent rollover hoops are behind seats, outside the swept roof storage.
    const curve=new T.CatmullRomCurve3([new T.Vector3(x-.14,.75,.69),new T.Vector3(x-.14,1.030,.69),
      new T.Vector3(x,1.085,.69),new T.Vector3(x+.14,1.030,.69),new T.Vector3(x+.14,.75,.69)]);
    const hoop=new T.Mesh(new T.TubeGeometry(curve,24,.024,10,false),trim);hoop.name='ND fixed rollover hoop';root.add(hoop);
    box(root,'ND door card',[.055,.52,1.42],[side*.713,.465,.04],trim);
    box(root,'ND body color door upper insert',[.047,.075,.88],[side*.713,.735,.04],paint);
    box(root,'ND padded door armrest',[.07,.04,.39],[side*.663,.49,.14],leather);
    box(root,'ND interior door pull',[.02,.02,.09],[side*.680,.59,-.30],satin);
  }
  box(root,'ND rear bulkhead',[1.38,.50,.05],[0,.495,.79],trim);
  box(root,'ND closed seatback parcel shelf',[1.37,.025,.18],[0,.7475,.73],trim);
  surface(root,'ND wind blocker',12,3,(u,v)=>[(u*2-1)*.17,.81+v*.18,.70],glass);
  for(const x of [-.165,.165])tube(root,'ND wind blocker mounting foot',[x,.76,.70],[x,.815,.70],.005,trim);
  box(root,'ND seatback storage console',[.23,.21,.12],[0,.66,.73],trim);
  let wetness=0;
  return { instrument, cyclePage():void {center.cyclePage();}, update(t:InstrumentTelemetry,dt:number):void {
    center.update(t,dt);
    const roof=t.softTop, rain=roof?(roof.rain*roof.fraction):0;
    wetness=T.MathUtils.clamp(wetness+dt*(rain*.13-(1-rain)*.005),0,1);wet.opacity=wetness*.24;
    for(const p of wetPatches)p.visible=wetness>.001;
    const brake=t.brake??0, clutch=t.clutchEngagement??1;
    pedals[0]!.rotation.x=-.3-(1-clutch)*.25;pedals[1]!.rotation.x=-.3-brake*.25;
    handbrake.rotation.x=(t.handbrake??0)*.24;
    const gear=typeof t.gear==='number'?t.gear:0;
    const gate=gear>0?Math.floor((gear-1)/2)-1: t.gear==='R'?1.5:0;
    root.gearLever.rotation.z=T.MathUtils.damp(root.gearLever.rotation.z,-gate*.15,18,dt);
    root.gearLever.rotation.x=T.MathUtils.damp(root.gearLever.rotation.x,gear>0?(gear%2?-.15:.15):0,18,dt);
  } };
}

/** Split one triangulated skin into trim regions. Shared boundary vertices eliminate
 * crossing overlays and z-fighting; material groups are two contiguous draw ranges. */
function trimmedSurface(root:T.Object3D,name:string,nu:number,nv:number,
  sample:(u:number,v:number)=>readonly [number,number,number],cloth:(u:number,v:number)=>boolean,
  leather:T.Material,suede:T.Material):T.Mesh {
  const mesh=surface(root,name,nu,nv,sample,leather),index=mesh.geometry.index!;
  const borders:number[]=[],inserts:number[]=[];
  for(let j=0;j<nv;j++)for(let i=0;i<nu;i++){
    const list=cloth((i+.5)/nu,(j+.5)/nv)?inserts:borders,start=(j*nu+i)*6;
    for(let k=0;k<6;k++)list.push(index.getX(start+k));
  }
  mesh.geometry.setIndex([...borders,...inserts]);mesh.geometry.clearGroups();
  mesh.geometry.addGroup(0,borders.length,0);mesh.geometry.addGroup(borders.length,inserts.length,1);
  mesh.material=[leather,suede];return mesh;
}
