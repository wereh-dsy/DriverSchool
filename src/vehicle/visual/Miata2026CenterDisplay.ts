import * as T from 'three';
import type { InstrumentTelemetry } from './InstrumentCluster';
import { miataInstrumentReadings } from './Miata2026Instruments';

/** Read-only game status pages in the ND3 wide display surround. Borrows existing
 * telemetry; this is not a simulated Mazda infotainment operating system. */
export class Miata2026CenterDisplay {
  private readonly canvas=document.createElement('canvas');
  public readonly texture:T.CanvasTexture;
  public readonly material:T.MeshBasicMaterial;
  private page=0;
  private elapsed=1;
  public constructor() {
    this.canvas.width=880;this.canvas.height=330;
    this.texture=new T.CanvasTexture(this.canvas);this.texture.colorSpace=T.SRGBColorSpace;
    this.material=new T.MeshBasicMaterial({map:this.texture,toneMapped:false});
    this.update({rpm:0,speedKmh:0,gear:'N',ignitionOn:false},1);
  }
  public cyclePage():void {this.page=(this.page+1)%3;this.elapsed=1;}
  public update(t:InstrumentTelemetry,dt:number):void {
    this.elapsed+=dt;if(this.elapsed<.2)return;this.elapsed=0;
    const c=this.canvas.getContext('2d');if(!c)return;
    c.fillStyle='#080b0e';c.fillRect(0,0,880,330);
    const on=t.ignitionOn??t.engineRunning??false;
    const night=t.ambientDaylight!==undefined?t.ambientDaylight<.3:!!(t.indicators?.headlights||t.indicators?.positionLights);
    this.material.color.setScalar(on?(night ? .55 : 1):.08);
    if(!on){this.texture.needsUpdate=true;return;}
    const text=(s:string,x:number,y:number,size=22,color='#e3e5e5')=>{
      c.font=`${size}px Arial, sans-serif`;c.fillStyle=color;c.fillText(s,x,y);
    };
    c.textAlign='left';c.textBaseline='middle';
    const titles=['VEHICLE STATUS','DRIVING INFORMATION','TYRE PRESSURE'];
    c.fillStyle='#ae293b';c.fillRect(0,0,880,4);text(titles[this.page]!,32,35,25);
    c.strokeStyle='#343941';c.beginPath();c.moveTo(30,65);c.lineTo(850,65);c.stroke();
    const data=miataInstrumentReadings(t);
    const row=(label:string,value:string,y:number,x=34)=>{text(label,x,y,18,'#a8b0b7');text(value,x+155,y,24);};
    if(this.page===0){
      row('RANGE',data.range,105);row('FUEL',data.fuel===null?'---':`${Math.round(data.fuel*100)} %`,157);
      row('COOLANT',data.temperatureC===null?'---':`${Math.round(data.temperatureC)} °C`,209);
      const roof=t.softTop;
      row('SOFT TOP',!roof?'---':roof.fraction<.001?'LATCHED':roof.fraction>.999?'STOWED':'IN MOTION',105,460);
      row('CRUISE',t.indicators?.cruise&&t.cruiseTargetSpeedKmh!==undefined?`${Math.round(t.cruiseTargetSpeedKmh)} km/h`:'OFF',157,460);
      if(roof&&roof.rain>.35&&roof.fraction>.01)text('RAIN / CABIN EXPOSED',460,209,21,'#e8b858');
      else row('OUTSIDE',data.outside,209,460);
      row('ODOMETER',data.odometer,259);
    }else if(this.page===1){
      for(const [n,trip] of [t.trip?.tripA,t.trip?.tripB].entries()){
        const x=34+n*430;text(`TRIP ${n?'B':'A'}`,x,98,22,'#bd5967');
        row('DISTANCE',trip?`${trip.distanceKm.toFixed(1)} km`:'---',144,x);
        row('AVG SPEED',trip?.averageSpeedKmh!=null?`${trip.averageSpeedKmh.toFixed(1)} km/h`:'---',190,x);
        row('AVG FUEL',trip?.averageFuelConsumptionLPer100km!=null?`${trip.averageFuelConsumptionLPer100km.toFixed(1)} L/100km`:'---',236,x);
      }
    }else{
      const state=t.tpmsState;
      if(!state?.available)text('PRESSURE DATA UNAVAILABLE',34,150,24,'#a8b0b7');
      else for(const [id,label,x,y] of [['frontLeft','FRONT LEFT',34,119],['frontRight','FRONT RIGHT',464,119],
        ['rearLeft','REAR LEFT',34,215],['rearRight','REAR RIGHT',464,215]] as const){
        const tyre=state[id];text(label,x,y-25,17,'#a8b0b7');
        text(tyre.valid&&tyre.pressureKPa!==null?`${Math.round(tyre.pressureKPa)} kPa`:'---',x,y+10,29,
          tyre.pressureState==='NORMAL'?'#e3e5e5':'#e8b858');
      }
    }
    text(`${this.page+1} / 3   ·   U  NEXT PAGE`,34,305,15,'#858e97');
    this.texture.needsUpdate=true;
  }
}
