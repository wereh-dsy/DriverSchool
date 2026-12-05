import * as T from 'three';
import { surface, ring } from './Miata2026Geometry';
import type { InstrumentTelemetry } from './InstrumentCluster';

const MILES_PER_KM=.621371192;
const measured=(n:number|undefined):number|null=>n!==undefined&&Number.isFinite(n)?n:null;
/** Formats borrowed readings only; no independent odometer, range or temperature model. */
export function miataInstrumentReadings(t:InstrumentTelemetry) {
  const fuel=measured(t.fuelLevel),temp=measured(t.coolantTemperatureC),range=measured(t.fuelRangeKm),trip=t.trip;
  return {
    fuel:fuel===null?null:T.MathUtils.clamp(fuel,0,1),temperatureC:temp,
    range:range===null?'--- mi':`${Math.round(Math.max(0,range)*MILES_PER_KM)} mi`,
    odometer:trip&&Number.isFinite(trip.totalDistanceKm)?`${Math.floor(trip.totalDistanceKm*MILES_PER_KM)} mi`:'--- mi',
    tripA:trip&&Number.isFinite(trip.tripA.distanceKm)?`${(trip.tripA.distanceKm*MILES_PER_KM).toFixed(1)} mi`:'--- mi',
    outside:measured(t.outsideTemperatureC)===null?'-- °F':`${Math.round(t.outsideTemperatureC!*1.8+32)} °F`,
  };
}
/** ND3 three-pod reference layout. One transparent canvas at 20 Hz, no bloom pass or extra lights. */
export class Miata2026Instruments extends T.Group {
  private readonly canvas=document.createElement('canvas');
  private readonly texture:T.CanvasTexture;
  private readonly faceMaterial:T.MeshBasicMaterial;
  private elapsed=1;
  private rpm=0;
  private speed=0;
  public constructor() {
    super();this.name='ND three pod center tachometer';
    this.canvas.width=1200;this.canvas.height=460;
    this.texture=new T.CanvasTexture(this.canvas);this.texture.colorSpace=T.SRGBColorSpace;
    this.faceMaterial=new T.MeshBasicMaterial({map:this.texture,toneMapped:false,transparent:true,depthWrite:false});
    const mesh=new T.Mesh(new T.PlaneGeometry(.59,.2262),this.faceMaterial);
    mesh.name='ND independent analogue instrument face';this.add(mesh);
    const housing=new T.MeshStandardMaterial({color:0x111215,roughness:.92});
    const bezel=new T.MeshStandardMaterial({color:0x737a82,metalness:.72,roughness:.32});
    for(const [x,y,r] of [[-.185,-.012,.077],[0,.015,.101],[.185,-.012,.077]]){
      const pod=new T.Mesh(new T.CylinderGeometry(r!,r!*.91,.055,32),housing);
      pod.name='ND recessed instrument barrel';pod.rotation.x=Math.PI/2;pod.position.set(x!,y!,-.032);this.add(pod);
      ring(this,'ND satin instrument bezel',[x!,y!,.001],r!+.001,.0028,bezel);
    }
    const outline=new T.CatmullRomCurve3([new T.Vector3(-.288,-.075,0),new T.Vector3(-.277,.040,0),
      new T.Vector3(-.20,.092,0),new T.Vector3(-.115,.080,0),new T.Vector3(-.075,.123,0),
      new T.Vector3(0,.139,0),new T.Vector3(.075,.123,0),new T.Vector3(.115,.080,0),
      new T.Vector3(.20,.092,0),new T.Vector3(.277,.040,0),new T.Vector3(.288,-.075,0)]);
    surface(this,'ND continuous three pod instrument hood',40,5,(u,v)=>{
      const p=outline.getPoint(u);return [p.x,p.y-.018*v,-.005-.105*v];
    },housing);
    const rearOutline=new T.Shape();
    rearOutline.moveTo(-.288,-.10);
    for(const p of outline.getPoints(40))rearOutline.lineTo(p.x,p.y);
    rearOutline.lineTo(.288,-.10);rearOutline.closePath();
    const backing=new T.Mesh(new T.ShapeGeometry(rearOutline),housing);
    backing.name='ND closed instrument cowl backing';backing.position.z=-.012;this.add(backing);
    this.update({rpm:0,speedKmh:0,gear:'N',ignitionOn:false},1);
  }
  public update(t:InstrumentTelemetry,dt:number):void {
    const on=t.ignitionOn??t.engineRunning??false;
    this.rpm=T.MathUtils.damp(this.rpm,on&&Number.isFinite(t.rpm)?Math.max(0,t.rpm):0,15,dt);
    this.speed=T.MathUtils.damp(this.speed,on&&Number.isFinite(t.speedKmh)?Math.abs(t.speedKmh):0,15,dt);
    this.elapsed+=dt;if(this.elapsed<.05)return;this.elapsed=0;
    const c=this.canvas.getContext('2d');if(!c)return;
    const night=t.ambientDaylight!==undefined?t.ambientDaylight<.3:!!(t.indicators?.headlights||t.indicators?.positionLights);
    this.faceMaterial.color.setScalar(on?(night ? .78 : .96):.24);
    c.clearRect(0,0,1200,460);c.textAlign='center';c.textBaseline='middle';
    const white=on?'#eef0ec':'#6d7277',red=on?'#ee433c':'#663233';
    const text=(s:string,x:number,y:number,size:number,color=white)=>{
      c.fillStyle=color;c.font=`${size}px "Arial Narrow", Arial, sans-serif`;c.fillText(s,x,y);
    };
    const angle=(f:number)=>Math.PI*(.5+260/180*f);
    const line=(x:number,y:number,a:number,r0:number,r1:number,color:string,w:number)=>{
      c.strokeStyle=color;c.lineWidth=w;c.beginPath();c.moveTo(x+Math.cos(a)*r0,y+Math.sin(a)*r0);
      c.lineTo(x+Math.cos(a)*r1,y+Math.sin(a)*r1);c.stroke();
    };
    const background=(x:number,y:number,r:number)=>{
      const g=c.createRadialGradient(x,y,r*.1,x,y,r);g.addColorStop(0,'#080d10');g.addColorStop(.84,'#080b0e');g.addColorStop(1,'#252b32');
      c.fillStyle=g;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill();
    };
    const lx=224,ly=254,lr=156,tx=600,ty=200,tr=205,sx=976,sy=254,sr=156;
    background(lx,ly,lr);background(tx,ty,tr);background(sx,sy,sr);
    for(let i=0;i<=40;i++){
      const f=i/40,a=angle(f),major=i%5===0;
      line(tx,ty,a,tr-10,tr-(major?28:19),f>=.9375?red:white,major?3.4:1.6);
      if(major)text(String(i/5),tx+Math.cos(a)*(tr-47),ty+Math.sin(a)*(tr-47),34);
    }
    c.strokeStyle=red;c.lineWidth=7;c.beginPath();c.arc(tx,ty,tr-5,angle(7.5/8),angle(1));c.stroke();
    for(let i=0;i<=32;i++){
      const f=i/32,a=angle(f),major=i%4===0;
      line(sx,sy,a,sr-10,sr-(major?24:16),white,major?2.8:1.2);
      if(major)text(String(i*5),sx+Math.cos(a)*(sr-42),sy+Math.sin(a)*(sr-42),22);
    }
    for(let km=40;km<=240;km+=40){
      const a=angle(km/1.609344/160);text(String(km),sx+Math.cos(a)*83,sy+Math.sin(a)*83,14,on?'#b4bec6':'#515860');
    }
    text('x1000',tx+126,ty+11,15);text('r/min',tx+126,ty+30,14);
    text('mph',sx+72,sy+14,16);text('km/h',sx+72,sy+33,12,on?'#9faab5':'#515860');
    const needle=(x:number,y:number,r:number,f:number)=>{
      const a=angle(T.MathUtils.clamp(f,0,1));line(x,y,a,-18,r,on?'#f8f5e8':'#63676c',3.6);
      c.fillStyle=on?'#333b44':'#20252b';c.beginPath();c.arc(x,y,12,0,Math.PI*2);c.fill();
    };
    needle(tx,ty,tr-32,this.rpm/8000);needle(sx,sy,sr-27,this.speed/1.609344/160);
    const data=miataInstrumentReadings(t);
    const smallArc=(cy:number,start:number,end:number,value:number|null,labelA:string,labelB:string,temp=false)=>{
      c.lineWidth=6;c.strokeStyle='#555e68';c.beginPath();c.arc(lx,cy,120,start,end);c.stroke();
      for(let i=0;i<=8;i++)line(lx,cy,start+(end-start)*i/8,112,122,white,i%4===0?2:1);
      text(labelA,lx+Math.cos(start)*99,cy+Math.sin(start)*99,14);
      text(labelB,lx+Math.cos(end)*99,cy+Math.sin(end)*99,14);
      if(temp){c.strokeStyle='#3c78bd';c.beginPath();c.arc(lx,cy,120,start,start+.20);c.stroke();c.strokeStyle=red;c.beginPath();c.arc(lx,cy,120,end-.20,end);c.stroke();}
      if(on&&value!==null){const a=start+(end-start)*T.MathUtils.clamp(value,0,1);line(lx,cy,a,103,124,white,3);}
    };
    smallArc(ly+6,Math.PI*1.23,Math.PI*1.77,data.temperatureC===null?null:(data.temperatureC-40)/90,'120','260',true);
    smallArc(ly-3,Math.PI*.23,Math.PI*.77,data.fuel===null?null:1-data.fuel,'F','E');
    text('°F',lx,ly-93,12);text('FUEL',lx,ly+77,12);
    if(on){
      const fuelIcon=(x:number,y:number,color=white)=>{
        c.strokeStyle=color;c.lineWidth=2;c.strokeRect(x-5,y-7,10,14);c.beginPath();c.moveTo(x+5,y-5);c.lineTo(x+10,y-1);c.lineTo(x+10,y+6);c.stroke();
      };
      text('RANGE',lx,ly-54,13,'#b5bec8');fuelIcon(lx-73,ly-17);text(data.range,lx+9,ly-17,25);
      c.strokeStyle='#69747e';c.lineWidth=1;c.beginPath();c.moveTo(lx-94,ly+8);c.lineTo(lx+94,ly+8);c.stroke();
      text(data.outside,lx-60,ly+29,16);text(data.odometer,lx+42,ly+29,17);
      text(`A ${data.tripA}`,lx,ly+53,14,'#bdc7cf');
      c.fillStyle='#11171b';c.fillRect(tx+42,ty+53,72,56);text(String(t.gear??'N'),tx+78,ty+82,39);
      text(`${Math.round(this.speed)} km/h`,sx-15,sy+29,16,'#c6cdd4');
      const i=t.indicators;
      const label=(s:string,x:number,y:number,active:boolean|undefined,color:string)=>{if(active)text(s,x,y,15,color);};
      label('◀',tx-113,ty-108,i?.leftTurn,'#47ce7a');label('▶',tx+113,ty-108,i?.rightTurn,'#47ce7a');
      label('BRAKE',tx+69,ty+6,i?.parkingBrake,'#ef4c46');
      label('ABS',sx-28,sy+54,i?.absWarning,'#edb552');label('DSC',sx+43,sy+54,i?.tcsActive||i?.escActive,'#edb552');
      label('TCS OFF',sx-57,sy+80,i?.tcsOff,'#edb552');label('ESC OFF',sx+36,sy+80,i?.escOff,'#edb552');
      label('ENGINE',tx-71,ty+48,i?.engineWarning,'#edb552');label('BATTERY',tx-71,ty+69,i?.batteryWarning,'#ef4c46');
      label('HIGH',tx+80,ty-59,i?.highBeam,'#5b9eff');label('LAMPS',tx-78,ty-59,i?.headlights&&!i.highBeam,'#4aca82');
      label('CRUISE',tx-78,ty+91,i?.cruise,'#4aca82');label('SHIFT ↑',tx,ty+127,t.upshiftRecommended,'#b7d0dc');
      if(data.fuel!==null&&data.fuel<.12)fuelIcon(lx+92,ly-17,'#efb855');
      label('TPMS',lx+83,ly-54,t.tpmsState?.available&&t.tpmsState.warning,'#edb552');
      const roof=t.softTop;
      if(roof&&roof.fraction>.001&&roof.fraction<.999)text('TOP IN MOTION',tx,ty-37,16,'#e9b95d');
      if(roof&&roof.fraction>.01&&roof.rain>.35)text('RAIN / TOP OPEN',tx,ty-15,13,'#e9b95d');
    }
    this.texture.needsUpdate=true;
  }
}
