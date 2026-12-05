import * as T from 'three';
import type { InstrumentTelemetry } from './InstrumentCluster';
import { AdaptiveMapZoom } from '../../ui/LocalRoadMap';
import { drawNavigationBanner } from '../../ui/NavigationDisplay';
import {
  drawSurroundCameraViewportFrame,
  surroundNearestColor,
  surroundNearestLabel,
  surroundSideClearanceText,
  surroundTriggerLabel,
  type SurroundDisplayPalette,
} from './SurroundViewDisplayHelper';

const NAV_PALETTE: SurroundDisplayPalette = {
  bg: '#0d1820',
  card: '#102332',
  border: '#2b475c',
  text: '#e3edf5',
  muted: '#8da6b8',
  accent: '#68b4e8',
  carBody: '#274257',
  carGlass: '#122230',
};

/** Canvas adapter for an existing equipped centre screen; owns no map/sensors. */
export class NavigationCenterDisplay {
  private readonly canvas=document.createElement('canvas');
  public readonly texture:T.CanvasTexture;
  public effectiveParking=false;
  private readonly zoom=new AdaptiveMapZoom();
  private elapsed=Infinity;
  private key='';
  public constructor() {
    this.canvas.width=1024;this.canvas.height=370;this.texture=new T.CanvasTexture(this.canvas);this.texture.colorSpace=T.SRGBColorSpace;this.texture.anisotropy=4;
    this.canvas.getContext('2d')?.fillRect(0,0,1024,370);
  }
  public update(t:InstrumentTelemetry,dt:number):void {
    this.elapsed+=dt;const n=t.sharedVehicle?.navigation,on=t.ignitionOn??true;
    const sv=t.sharedVehicle?.surroundView;
    const parkingActive=on&&(sv?.supported?sv.active:String(t.gear).charAt(0)==='R');
    this.effectiveParking=parkingActive;
    const key=`${on}|${parkingActive}|${sv?.reason}|${sv?.cameraAngle}|${t.sharedVehicle?.parking?.nearestDistanceM?.toFixed(2)}|${t.sharedVehicle?.version}|${n?.guidance?.version}`;
    if(key===this.key||this.elapsed<.1)return;const elapsed=Number.isFinite(this.elapsed)?this.elapsed:.1;this.elapsed=0;this.key=key;
    const c=this.canvas.getContext('2d');if(!c)return;
    c.fillStyle='#0d1820';c.fillRect(0,0,1024,370);
    if(on){
      if(parkingActive){
        const prox=t.sharedVehicle?.parking??t.drivingScene?.proximity;
        drawSurroundCameraViewportFrame(c,16,58,992,304,true,sv?.cameraAngle,NAV_PALETTE);
        const nearM=sv?.nearestDistanceM??prox?.nearestDistanceM;
        c.fillStyle='#102332';c.fillRect(0,0,1024,52);c.fillStyle='#e3edf5';c.font='21px "Segoe UI", "Microsoft YaHei", sans-serif';c.textBaseline='middle';c.textAlign='left';
        c.fillText(surroundTriggerLabel(sv?.reason,sv?.cameraAngle),20,26,520);
        c.fillStyle='#8da6b8';c.font='500 17px "Segoe UI", "Microsoft YaHei", sans-serif';c.textAlign='right';
        c.fillText(surroundSideClearanceText(sv),770,26);
        c.fillStyle=surroundNearestColor(nearM,'#71b899');c.font='600 18px "Segoe UI", "Microsoft YaHei", sans-serif';
        c.fillText(surroundNearestLabel(nearM,prox?.active??false),1000,26);
      }else{
        if(n?.map.available){const metres=Math.max(300,this.zoom.update(elapsed,t.speedKmh/3.6,n.complexity,String(t.gear).charAt(0))*2);n.map.draw(c,{x:0,y:0,width:1024,height:370},n.pose.x,n.pose.z,n.pose.yaw,metres);}
        c.fillStyle='#102332';c.fillRect(0,0,1024,52);c.fillStyle='#e3edf5';c.font='24px "Segoe UI", "Microsoft YaHei", sans-serif';c.textBaseline='middle';c.textAlign='left';c.fillText(n?.roadName??'Navigation · F10 地图',20,26,980);
        drawNavigationBanner(c,n?.guidance,{x:20,y:68,width:510,height:136});
      }
    }
    this.texture.needsUpdate=true;
  }
}
