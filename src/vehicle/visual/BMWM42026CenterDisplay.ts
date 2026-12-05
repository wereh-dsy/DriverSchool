import * as T from 'three';
import { AdaptiveMapZoom } from '../../ui/LocalRoadMap';
import { drawNavigationBanner } from '../../ui/NavigationDisplay';
import { BMW_M4_PRESETS, bmwM4Preset } from './BMWM42026Performance';
import type { DisplayClickAction } from './Cockpit';
import { pressureText, tpmsDisplayKey, tyrePressureReading, tyrePressureWarning } from './LuxuryVehicleStatusPage';
import { drawSurroundCameraViewportFrame, drawSurroundRadarWidget, surroundNearestLabel } from './SurroundViewDisplayHelper';
import type { InstrumentTelemetry } from './InstrumentCluster';

const width = 1280;
const height = 480;
const camera = { x: 25, y: 64, width: 882, height: 340 };
export const BMW_M4_CAMERA_VIEWPORT = { x: camera.x / width, y: camera.y / height,
  width: camera.width / width, height: camera.height / height };
const pages = ['地图', '车辆状态', '行程', 'M SETUP'] as const;
const tabWidth = 226;
const setup = { columnsX: 322, columnsY: 90, columnWidth: 249, bottom: 362 };
const palette = { bg: '#0b1220', card: '#171f30', border: '#38475f', text: '#edf2fa', muted: '#a1aec5',
  accent: '#8db4f8', carBody: '#374051', carGlass: '#101a2a' };

/** Driver-oriented M centre display. Reads the same map, trip, radar and tyre data as the HUD. */
export class BMWM42026CenterDisplay {
  public readonly texture: T.CanvasTexture;
  public effectiveParking = false;
  private readonly canvas = document.createElement('canvas');
  private readonly zoom = new AdaptiveMapZoom();
  private elapsed = Infinity;
  private lastKey = '';
  private page = 0;
  private powered = false;

  public constructor() {
    this.canvas.width = width;
    this.canvas.height = height;
    this.texture = new T.CanvasTexture(this.canvas);
    this.texture.colorSpace = T.SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.canvas.getContext('2d')?.fillRect(0, 0, width, height);
  }

  public cyclePage(): boolean {
    if (!this.powered || this.effectiveParking) return false;
    this.page = (this.page + 1) % pages.length;
    this.elapsed = Infinity;
    return true;
  }

  public openSetup(): boolean {
    if (!this.powered || this.effectiveParking) return false;
    this.page = pages.length - 1;
    this.elapsed = Infinity;
    return true;
  }

  public click(uv: T.Vector2): DisplayClickAction {
    if (!this.powered || this.effectiveParking) return { consumed: false };
    const x = uv.x * width, y = (1 - uv.y) * height;
    if (y >= 420 && x < tabWidth * pages.length) {
      this.page = Math.floor(x / tabWidth);
      this.elapsed = Infinity;
      return { consumed: true };
    }
    if (this.page === 3 && y >= setup.columnsY && y <= setup.bottom) {
      const index = Math.floor((x - setup.columnsX) / setup.columnWidth);
      const preset = BMW_M4_PRESETS[index];
      if (preset) return { consumed: true, driveMode: preset.mode };
    }
    return { consumed: false };
  }

  public update(t: InstrumentTelemetry, dt: number): void {
    const on = t.ignitionOn ?? t.engineRunning ?? true;
    const parking = on && String(t.gear).startsWith('R');
    this.elapsed += dt;
    if (on === this.powered && parking === this.effectiveParking && this.elapsed < .085) return;
    const elapsed = Number.isFinite(this.elapsed) ? this.elapsed : .1;
    this.elapsed = 0;
    this.powered = on;
    this.effectiveParking = parking;
    const shared = t.sharedVehicle;
    const nav = shared?.navigation;
    const trip = t.trip?.tripA;
    const tpm = t.tpmsState ?? shared?.tpmsState;
    const key = !on ? 'off' : parking ? `R|${shared?.version}|${shared?.parking?.nearestDistanceM?.toFixed(2)}`
      : this.page === 0 ? `map|${shared?.version}|${nav?.guidance?.version}|${t.driveMode}|${t.fuelRangeKm?.toFixed(0)}`
      : this.page === 1 ? `status|${t.driveMode}|${t.coolantTemperatureC?.toFixed(0)}|${t.fuelLevel?.toFixed(2)}|${tpmsDisplayKey(tpm, t.tyres)}`
      : this.page === 2 ? `trip|${t.driveMode}|${trip?.distanceKm.toFixed(2)}|${trip?.averageSpeedKmh?.toFixed(1)}|${trip?.averageFuelConsumptionLPer100km?.toFixed(1)}|${t.trip?.totalDistanceKm.toFixed(1)}`
      : `setup|${t.driveMode}`;
    if (key === this.lastKey) return;
    this.lastKey = key;
    const c = this.canvas.getContext('2d');
    if (!c) return;
    this.texture.needsUpdate = true;
    c.fillStyle = on ? palette.bg : '#03050a';
    c.fillRect(0, 0, width, height);
    if (!on) return;
    const text = (value: string, x: number, y: number, size: number, color = palette.text,
      align: CanvasTextAlign = 'left', weight = 530): void => {
      c.fillStyle = color;
      c.textAlign = align;
      c.textBaseline = 'middle';
      c.font = `${weight} ${size}px "Segoe UI", "Microsoft YaHei", sans-serif`;
      c.fillText(value, x, y);
    };
    const card = (x: number, y: number, w: number, h: number): void => {
      c.fillStyle = palette.card; c.strokeStyle = palette.border; c.lineWidth = 1;
      c.beginPath(); c.roundRect(x, y, w, h, 14); c.fill(); c.stroke();
    };
    c.fillStyle = '#101827'; c.fillRect(0, 0, width, 55);
    for (const [i, color] of ['#88b5ff', '#4e66c9', '#ec525f'].entries()) {
      c.fillStyle = color;
      c.beginPath(); c.moveTo(27 + i * 12, 19); c.lineTo(36 + i * 12, 19);
      c.lineTo(30 + i * 12, 36); c.lineTo(21 + i * 12, 36); c.closePath(); c.fill();
    }
    const selected = bmwM4Preset(t.driveMode);
    text(parking ? '倒车影像' : pages[this.page]!, 77, 28, 24);
    text(selected.mode === 'NORMAL' ? 'ROAD' : `${selected.key}   ${selected.engine}`, 1248, 29, 19, palette.accent, 'right', 630);
    if (parking) {
      drawSurroundCameraViewportFrame(c, camera.x, camera.y, camera.width, camera.height, true, 'REAR', palette);
      card(925, 64, 328, 340);
      const prox = shared?.parking;
      drawSurroundRadarWidget(c, 1088, 211, .96, prox, undefined, palette);
      text(surroundNearestLabel(prox?.nearestDistanceM, prox?.active ?? false), 1088, 351, 25, palette.muted, 'center');
    } else if (this.page === 0) {
      card(25, 66, 893, 338);
      if (nav?.map.available) {
        const range = Math.max(300, this.zoom.update(elapsed, Math.abs(t.speedKmh) / 3.6, nav.complexity, String(t.gear).charAt(0)) * 2);
        c.save(); c.beginPath(); c.roundRect(26, 67, 891, 336, 13); c.clip();
        nav.map.draw(c, { x: 26, y: 67, width: 891, height: 336 }, nav.pose.x, nav.pose.z, nav.pose.yaw, range);
        drawNavigationBanner(c, nav.guidance, { x: 38, y: 80, width: 460, height: 91 });
        c.restore();
      } else {
        text('本场地暂无导航地图', 470, 236, 33, palette.text, 'center');
      }
      card(935, 66, 318, 338);
      text('路线', 960, 102, 25, palette.accent);
      const road = nav?.roadName || '当前道路未知';
      text(road.length > 14 ? `${road.slice(0, 13)}…` : road, 960, 162, 25);
      const speedLimit = nav?.speedLimit;
      text(speedLimit === undefined || speedLimit === null ? '道路限速 —' : `道路限速 ${Math.round(speedLimit)} km/h`, 960, 211, 20, palette.muted);
      text(t.fuelRangeKm === undefined ? '续航 —' : `续航 ${Math.round(t.fuelRangeKm)} km`, 960, 339, 21, palette.muted);
    } else if (this.page === 1) {
      card(25, 66, 582, 338);
      text('实时状态', 52, 104, 26, palette.accent);
      text('冷却液温度', 52, 175, 22, palette.muted);
      text(t.coolantTemperatureC === undefined ? '— °C' : `${Math.round(t.coolantTemperatureC)} °C`, 555, 175, 32, palette.text, 'right');
      text('燃油', 52, 236, 22, palette.muted);
      text(t.fuelLevel === undefined ? '— %' : `${Math.round(t.fuelLevel * 100)} %`, 555, 236, 32, palette.text, 'right');
      text('当前传动', 52, 300, 22, palette.muted);
      text('M xDrive', 555, 300, 30, palette.text, 'right');
      card(624, 66, 629, 338);
      text('轮胎压力 · kPa', 651, 104, 25, palette.accent);
      const status = { vehicleName: 'M4', tpmsState: tpm, tyres: t.tyres };
      drawSurroundRadarWidget(c, 937, 249, .78, undefined, undefined, palette);
      for (const [i, name] of ['左前', '右前', '左后', '右后'].entries()) {
        const x = i % 2 ? 1126 : 759;
        const y = i < 2 ? 178 : 319;
        text(name, x, y - 23, 19, palette.muted, 'center');
        text(pressureText(tyrePressureReading(status, i)), x, y + 18, 41,
          tyrePressureWarning(status, i) ? '#ffb875' : palette.text, 'center', 650);
      }
    } else if (this.page === 2) {
      const values = [
        ['行程 A', trip ? `${trip.distanceKm.toFixed(2)} km` : '—'],
        ['平均车速', trip?.averageSpeedKmh == null ? '—' : `${trip.averageSpeedKmh.toFixed(1)} km/h`],
        ['平均油耗', trip?.averageFuelConsumptionLPer100km == null ? '—' : `${trip.averageFuelConsumptionLPer100km.toFixed(1)} L/100 km`],
      ];
      for (const [i, [name, value]] of values.entries()) {
        const x = 25 + i * 411;
        card(x, 66, 385, 256);
        text(name!, x + 27, 119, 25, palette.muted);
        text(value!, x + 27, 225, 43, palette.text, 'left', 620);
      }
      text(t.trip ? `总里程   ${t.trip.totalDistanceKm.toFixed(1)} km` : '总里程   —', 54, 371, 25, palette.muted);
    } else {
      const wash = c.createLinearGradient(0, 56, width, 408);
      wash.addColorStop(0, '#0d1827');
      wash.addColorStop(.58, '#101925');
      wash.addColorStop(1, '#171726');
      c.fillStyle = wash;
      c.fillRect(0, 55, width, 365);
      const slash = (x: number, y: number, w: number, h: number, slant: number, color: string) => {
        c.fillStyle = color; c.beginPath(); c.moveTo(x + slant, y);
        c.lineTo(x + w + slant, y); c.lineTo(x + w, y + h); c.lineTo(x, y + h); c.closePath(); c.fill();
      };
      slash(915, 55, 57, 365, 168, '#142b48');
      slash(976, 55, 46, 365, 168, '#17243d');
      slash(1026, 55, 67, 365, 168, '#2d1c2e');
      const activeColumn = setup.columnsX + BMW_M4_PRESETS.indexOf(selected) * setup.columnWidth;
      c.fillStyle = '#17273b'; c.fillRect(activeColumn, 128, setup.columnWidth - 10, setup.bottom - 128);
      slash(activeColumn, setup.columnsY, setup.columnWidth - 28, 38, 17, '#24588a');
      c.fillStyle = selected.mode === 'SPORT_PLUS' ? '#ed6571' : '#7cbcfc';
      c.fillRect(activeColumn, 128, setup.columnWidth - 11, 2);
      for (const [row, label] of ['油门响应', '底盘阻尼', '换挡逻辑', '排气声浪'].entries()) {
        const y = 162 + row * 58;
        c.fillStyle = '#263244'; c.fillRect(52, y + 27, 1010, 1);
        text(label, 66, y, 24, '#bac7d7');
      }
      for (const [index, preset] of BMW_M4_PRESETS.entries()) {
        const x = setup.columnsX + (index + .5) * setup.columnWidth - 5;
        const active = selected === preset;
        text(preset.key, x, 111, 24, active ? palette.text : '#8fa7c6', 'center', 680);
        for (const [row, value] of [preset.engine, preset.chassis, preset.gearbox, preset.exhaust].entries()) {
          text(value, x, 162 + row * 58, 22, active ? '#e6effb' : '#93a6bf', 'center', active ? 620 : 520);
        }
      }
    }
    c.fillStyle = '#141d2d'; c.fillRect(0, 420, width, 60);
    if (parking) {
      text('观察车后环境', width / 2, 451, 23, palette.muted, 'center');
    } else {
      pages.forEach((entry, i) => {
        if (i === this.page) {
          c.fillStyle = '#263955'; c.fillRect(10 + i * tabWidth, 424, tabWidth - 20, 51);
          c.fillStyle = '#87b1ff'; c.fillRect(22 + i * tabWidth, 424, tabWidth - 44, 2);
        }
        text(entry, tabWidth * (i + .5), 452, 23, i === this.page ? palette.text : palette.muted, 'center', 620);
      });
      text('T 驾驶模式    U 页面', 1248, 452, 20, palette.muted, 'right');
    }
  }
}
